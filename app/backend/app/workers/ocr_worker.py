"""OCR ワーカー (F-13)。

ステータス pending のドキュメントを取得し、ページ画像のスキャン処理(台形補正/補正/モード)→
複数ページの検索可能PDF統合→OCRテキスト→検索索引登録→プレビュー/品質の保存 を行う。
雛形ではシンプルなポーリングループ。本番は Celery / メッセージキュー化を推奨。
"""

import json
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

import cv2
import numpy as np
from sqlalchemy import select

from app.core.config import settings
from app.db.session import SessionLocal
from app.models.category import Category
from app.models.document import Document, OcrStatus
from app.models.document_tag import DocumentTag
from app.models.family import DocumentInsight
from app.services import (
    deletion, family, image_processing, ocr_text, paddle_ocr, pdf_export, search, storage,
)

POLL_INTERVAL_SEC = 5
REMINDER_INTERVAL_SEC = 600  # 家族へのリマインド判定の間隔


def document_pdf_key(doc: Document) -> str:
    """生成した検索可能PDF(電子資料)の保存キー（決定的）。"""
    return f"{doc.id}/document.pdf"


def _to_jpeg(image_bytes: bytes) -> bytes:
    """任意画像バイトをプレビュー用JPEGに正規化する。"""
    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return image_bytes
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 88])
    return buf.tobytes() if ok else image_bytes


def _load_pages(doc: Document) -> list[bytes]:
    """`{id}/pages/{i:03d}` を page_count 分読み込む。"""
    pages = []
    for i in range(max(doc.page_count, 1)):
        try:
            pages.append(storage.get_object(doc, f"{doc.id}/pages/{i:03d}"))
        except storage.StorageNotFound:
            break  # 保存先に繋がらない等は例外のまま上げ、失敗として記録する
    return pages


def _read_mode(doc: Document) -> str:
    try:
        return storage.get_object(doc, f"{doc.id}/mode").decode().strip()
    except Exception:
        return image_processing.MODE_COLOR


def _paddle_pages(text: str, sources: list[bytes]) -> tuple[str, list[str]]:
    """画像のページの本文を PaddleOCR で読む。読めなかったページは Tesseract の結果を使う。

    ocrmypdf の sidecar（Tesseract）はページを \f で区切っているので、ページごとに選ぶ。
    PDF に載るテキスト層（PDF 内の検索）は Tesseract のまま。戻り値は (全文, ページごとのエンジン)。
    """
    pages = text.split("\f")
    if len(pages) == len(sources) + 1 and not pages[-1].strip():
        pages = pages[:-1]
    engines = ["tesseract"] * len(pages)
    if settings.ocr_text_engine != "paddle" or len(pages) != len(sources):
        return text, engines
    alts = paddle_ocr.run(
        sources, preset=settings.ocr_paddle_preset, max_side=settings.ocr_paddle_max_side
    )
    if alts is None:
        return text, engines
    for i, alt in enumerate(alts):
        pages[i], engines[i] = paddle_ocr.choose_text(pages[i], alt)
    return "\f".join(pages), engines


def _pdf_preview(pdf: bytes) -> bytes:
    """PDF の 1 ページ目を JPEG にする（poppler）。作れなければ空（document.pdf を返す側で対応する）。"""
    try:
        with tempfile.TemporaryDirectory() as tmp:
            source, preview = Path(tmp, "in.pdf"), Path(tmp, "pv.jpg")
            source.write_bytes(pdf)
            subprocess.run(
                ["pdftoppm", "-jpeg", "-r", "120", "-singlefile", source, preview.with_suffix("")],
                check=True,
            )
            return preview.read_bytes() if preview.exists() else b""
    except Exception:
        return b""


def _process_document(doc: Document) -> tuple[str, bytes, bytes, dict]:
    """ドキュメントを処理し (ocr_text, document_pdf, preview_jpeg, quality) を返す。"""
    pages = _load_pages(doc)
    if not pages:
        raise RuntimeError("ページが見つかりません")

    # 既存PDFの取込 (F-10): 1ファイルでPDFのとき
    if doc.file_format == "pdf" and len(pages) == 1:
        pdf_bytes, text = pdf_export.build_searchable_pdf_from_pdf(pages[0], settings.ocr_lang)
        return text, pdf_bytes, _pdf_preview(pages[0]), {"warnings": [], "page_count": 1, "source": "pdf"}

    # 画像ページ: スキャン処理 → 統合PDF
    mode = _read_mode(doc)
    processed: list[bytes] = []
    sources: list[bytes] = []  # PaddleOCR 用（台形補正だけの画像。白黒の仕上げ前）
    first_quality: dict = {}
    for i, raw in enumerate(pages):
        proc, q, src = image_processing.scan_page_with_ocr_source(raw, mode)
        processed.append(proc)
        sources.append(src or raw)
        storage.put_object(doc, f"{doc.id}/proc/{i:03d}", proc, "image/jpeg")
        if i == 0:
            first_quality = q

    if mode == image_processing.MODE_BW:
        # 二値化した画像は OCR の誤りが大きく増えるので、グレーで OCR してから PDF の画像を白黒にする
        ocr_inputs = [image_processing.gray_for_ocr(s) for s in sources]
        pdf_bytes, text = pdf_export.build_searchable_pdf_from_images(ocr_inputs, settings.ocr_lang)
        try:
            pdf_bytes = pdf_export.binarize_pdf_images(pdf_bytes, image_processing.binarize)
        except Exception as exc:  # noqa: BLE001 - 白黒にできなくても PDF（グレー）は使える
            print(f"[ocr-worker] binarize pdf failed {doc.id}: {type(exc).__name__}: {exc}")
    else:
        pdf_bytes, text = pdf_export.build_searchable_pdf_from_images(processed, settings.ocr_lang)
    text, engines = _paddle_pages(text, sources)
    preview = _to_jpeg(processed[0])
    first_quality["page_count"] = len(processed)
    first_quality["ocr_engine"] = engines  # ページごとに使った OCR エンジン
    return text, pdf_bytes, preview, first_quality


def _exists(db, doc_id) -> bool:
    """書類の行が残っているか（処理中に利用者が削除することがある）。"""
    return db.scalar(select(Document.id).where(Document.id == doc_id)) is not None


def process_pending() -> None:
    db = SessionLocal()
    try:
        doc = db.scalar(
            select(Document).where(Document.ocr_status == OcrStatus.pending).limit(1)
        )
        if doc is None:
            return
        doc_id = doc.id  # 処理中に削除されると doc の属性は読めなくなる

        doc.ocr_status = OcrStatus.processing
        db.commit()

        try:
            text, pdf_bytes, preview, quality = _process_document(doc)
            text = ocr_text.clean_ocr_text(text)  # OCRノイズ除去・カタカナ誤認識の補正

            doc.ocr_text = text
            doc.ocr_status = OcrStatus.done
            db.commit()

            # 文書解析（重要度・期限・対象）。自動命名のタイトル/未設定カテゴリもここで補う
            try:
                family.apply_analysis(db, doc, text)
            except Exception as ana_exc:  # noqa: BLE001
                db.rollback()
                print(f"[ocr-worker] analyze failed {doc.id}: {ana_exc}")

            # タグを索引へ含める (F-17/F-24)
            tags = list(
                db.scalars(
                    select(DocumentTag.tag).where(DocumentTag.document_id == doc.id)
                ).all()
            )

            # 検索索引へ登録（OCR本文 + タグ + メタデータ, F-23〜F-26）
            search.index_document(
                str(doc.id),
                {
                    "title": doc.title,
                    "ocr_text": text,
                    "tags": tags,
                    "document_type": doc.document_type,
                    "owner_id": str(doc.owner_id),
                    "tenant_id": str(doc.tenant_id) if doc.tenant_id else None,
                    "created_at": doc.created_at.isoformat(),
                },
            )

            # 成果物の保存（OCR成功済みのため失敗してもステータスは落とさない）
            try:
                storage.put_object(
                    doc, document_pdf_key(doc), pdf_bytes, "application/pdf"
                )
                if preview:
                    storage.put_object(
                        doc, f"{doc.id}/preview.jpg", preview, "image/jpeg"
                    )
                storage.put_object(
                    doc, f"{doc.id}/quality.json",
                    json.dumps(quality, ensure_ascii=False).encode(), "application/json",
                )
                print(f"[ocr-worker] processed {doc.id} pages={quality.get('page_count')} "
                      f"warnings={quality.get('warnings')}")
            except Exception as art_exc:  # noqa: BLE001
                print(f"[ocr-worker] artifact save failed {doc.id}: {art_exc}")
            if not _exists(db, doc_id):
                # 処理中に削除された。削除 API がファイルを消した後に書いた成果物を残さない
                storage.document_remover(doc)()
                print(f"[ocr-worker] {doc_id} was deleted while processing")
                return
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            if not _exists(db, doc_id):  # 処理中に削除された（状態を書き込む先が無い）
                print(f"[ocr-worker] {doc_id} was deleted while processing")
                return
            doc.ocr_status = OcrStatus.failed
            db.commit()
            print(f"[ocr-worker] failed {doc.id}: {exc}")
            # 文字を読めなくても「紙が届いた」ことは家族に知らせる
            if db.get(DocumentInsight, doc.id) is None:
                db.add(DocumentInsight(document_id=doc.id, keywords=[], reasons=["文字を読み取れませんでした"]))
                db.commit()

        # 家族へ初回通知（1書類1回。解析結果の重要度・期限を添える）
        try:
            family.notify_new_document(db, doc)
        except Exception as ntf_exc:  # noqa: BLE001
            db.rollback()
            print(f"[ocr-worker] notify failed {doc.id}: {ntf_exc}")
    finally:
        db.close()


def backfill_insights(limit: int = 20) -> None:
    """解析結果の無い処理済みドキュメント（機能追加前の既存分）を解析する。通知はしない。"""
    db = SessionLocal()
    try:
        has = select(DocumentInsight.document_id)
        docs = db.scalars(
            select(Document)
            .where(Document.ocr_status == OcrStatus.done, Document.id.not_in(has))
            .limit(limit)
        ).all()
        for doc in docs:
            family.apply_analysis(db, doc, doc.ocr_text)
            db.get(DocumentInsight, doc.id).notified = True
            db.commit()
        if docs:
            print(f"[ocr-worker] backfilled insights: {len(docs)}")
    finally:
        db.close()


def backfill_search_tenant(limit: int = 500) -> None:
    """テナント導入前に索引したドキュメントへ tenant_id を埋める（検索から漏れないように）。"""
    ids = search.ids_missing_tenant(limit)
    if not ids:
        return
    db = SessionLocal()
    try:
        parsed = []
        for i in ids:
            try:
                parsed.append(uuid.UUID(i))
            except ValueError:  # 索引に想定外のIDが入っていても止めない
                continue
        rows = db.execute(
            select(Document.id, Document.tenant_id).where(Document.id.in_(parsed))
        ).all()
        done = 0
        for doc_id, tenant_id in rows:
            if tenant_id:
                search.set_tenant([str(doc_id)], str(tenant_id))
                done += 1
        if done:
            print(f"[ocr-worker] backfilled search tenant: {done}")
    finally:
        db.close()


def backfill_search_reading(limit: int = 200) -> None:
    """読み（ひらがな検索用）の入っていない索引ドキュメントに読みを入れる。"""
    n = search.backfill_reading(limit)
    if n:
        print(f"[ocr-worker] backfilled search reading: {n}")


def send_reminders() -> None:
    db = SessionLocal()
    try:
        n = family.run_reminders(db)
        if n:
            print(f"[ocr-worker] reminders sent: {n}")
    finally:
        db.close()


def delete_expired_flyers(limit: int = 50) -> int:
    """期限からカテゴリの設定の日数が過ぎたチラシを完全に削除する (F-41)。削除した件数を返す。

    期限を読み取れなかったチラシは消さない。差し替えの処理中は前の版の期限が残っているので待つ。
    """
    db = SessionLocal()
    try:
        today = family.today()
        rows = db.execute(
            select(Document, Category, DocumentInsight)
            .join(Category, Category.id == Document.category_id)
            .join(DocumentInsight, DocumentInsight.document_id == Document.id)
            .where(
                Category.is_flyer.is_(True),
                Category.auto_delete_days.is_not(None),
                DocumentInsight.deadline < today,
                Document.ocr_status.in_((OcrStatus.done, OcrStatus.failed)),
            )
            .order_by(DocumentInsight.deadline.asc())
        ).all()
        # 1件ずつ commit すると読み込んだ行が無効になるので、消す書類は先に ID で決めておく
        due = [doc.id for doc, cat, ins in rows if family.auto_delete_on(cat, ins) <= today][:limit]
        for doc_id in due:
            doc = db.get(Document, doc_id)
            if doc is not None:
                deletion.delete_document(db, doc)
                print(f"[ocr-worker] deleted expired flyer {doc_id}")
        return len(due)
    finally:
        db.close()


def main() -> None:
    print("[ocr-worker] started")
    search.ensure_index()
    last_reminder = 0.0  # 起動直後に定期処理（読みの入れ直し等）を一度回す
    while True:
        try:
            process_pending()
        except Exception as exc:  # noqa: BLE001 - 1件の想定外の失敗で OCR 全体を止めない
            print(f"[ocr-worker] process_pending failed: {type(exc).__name__}: {exc}")
        if time.time() - last_reminder >= REMINDER_INTERVAL_SEC:
            last_reminder = time.time()
            for job in (backfill_insights, backfill_search_tenant, backfill_search_reading, send_reminders,
                        delete_expired_flyers):
                try:
                    job()
                except Exception as exc:  # noqa: BLE001 - 定期処理の失敗で OCR を止めない
                    print(f"[ocr-worker] {job.__name__} failed: {type(exc).__name__}: {exc}")
        time.sleep(POLL_INTERVAL_SEC)


if __name__ == "__main__":
    main()
