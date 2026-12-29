import { useEffect, useState } from "react";
import type { IconType } from "react-icons";
import {
  IoAdd,
  IoChevronBack,
  IoChevronForward,
  IoDocumentOutline,
  IoDocumentTextOutline,
  IoLocationOutline,
  IoPrintOutline,
  IoReaderOutline,
  IoRemove,
  IoTrashOutline,
} from "react-icons/io5";
import {
  addMark,
  api,
  apiErrorMessage,
  deleteMark,
  downloadPdf,
  getDocument,
  listMarks,
  logPrint,
  type Mark,
  type PdfKind,
} from "../api/client";
import { Loading } from "./Loading";

// 認証付きで画像を取得し objectURL にする（アンマウント/切替時に revoke）
function useAuthedObjectUrl(path: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    setUrl(null);
    api
      .get(path, { responseType: "blob" })
      .then((r) => {
        const u = URL.createObjectURL(r.data as Blob);
        revoke = u;
        setUrl(u);
      })
      .catch(() => {});
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [path]);
  return url;
}

// /content（処理済みプレビュー）のサムネイル
export function DocThumb({ id, className }: { id: string; className?: string }) {
  const url = useAuthedObjectUrl(`/documents/${id}/content`);
  return url ? (
    <img className={className ?? "thumb-img"} src={url} alt="" />
  ) : (
    // 読み込み前・取得できないときは書類アイコン（モバイルと同じ）
    <div className={`${className ?? "thumb-img"} thumb-ph`}>
      <IoDocumentOutline />
    </div>
  );
}

// PDF出力ボタン（モバイル詳細画面と同じ2種・同じ文言・同じアイコン）
const PDF_BUTTONS: { kind: PdfKind; label: string; icon: IconType; notReadyMsg: string }[] = [
  {
    kind: "document",
    label: "電子資料PDF",
    icon: IoDocumentTextOutline,
    notReadyMsg: "電子資料PDFはまだ生成されていません（OCR処理の完了後に自動生成されます）。",
  },
  {
    kind: "ocr",
    label: "OCRテキストPDF",
    icon: IoReaderOutline,
    notReadyMsg: "OCRがまだ完了していません。少し待って再度お試しください。",
  },
];

const DEFAULT_LABEL = "欲しい";

// 印は中心の位置で置く。画像と一緒に拡大されるので、大きさだけ元に戻す
const pinStyle = (at: { x: number; y: number }, zoom: number) => ({
  left: `${at.x * 100}%`,
  top: `${at.y * 100}%`,
  transform: `translate(-50%, -50%) scale(${1 / zoom})`,
});

// ページめくり・拡大縮小ビューア (F-22)。
// 開いた時点で詳細を取得し、閲覧ログ記録・既読化を行う（モバイル詳細画面と同じ, F-28/F-32）。
// 「印を付ける」を押してから画像をクリックすると、その場所にメモ付きの印を付けられる（モバイルと同じ）。
export function ViewerModal({
  doc,
  onClose,
  onDelete,
}: {
  doc: { id: string; title: string; page_count?: number };
  onClose: () => void;
  onDelete?: () => void; // 渡したときだけ「削除」を出す（削除できる人にだけ渡す）
}) {
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [total, setTotal] = useState(Math.max(doc.page_count ?? 1, 1));
  const [pdfBusy, setPdfBusy] = useState<PdfKind | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [canMark, setCanMark] = useState(false);
  const [marking, setMarking] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [label, setLabel] = useState(DEFAULT_LABEL);
  const [markBusy, setMarkBusy] = useState(false);
  const url = useAuthedObjectUrl(`/documents/${doc.id}/pages/${page}/content`);

  useEffect(() => {
    getDocument(doc.id)
      .then((d) => {
        setTotal(Math.max(d.page_count, 1));
        // 読み取りが終わると補正後の画像に替わり、印の場所がずれるので、終わってから付けられるようにする
        setCanMark(d.file_format !== "pdf" && (d.ocr_status === "done" || d.ocr_status === "failed"));
      })
      .catch(() => {});
    listMarks(doc.id).then(setMarks).catch(() => {});
  }, [doc.id]);

  function changePage(p: number) {
    setDraft(null);
    setPage(p);
  }

  function pick(e: React.MouseEvent<HTMLImageElement>) {
    if (!marking || markBusy) return;
    const r = e.currentTarget.getBoundingClientRect(); // 拡大・スクロールした後の、画面の上の位置
    const ratio = (v: number) => Math.min(1, Math.max(0, v));
    setDraft({ x: ratio((e.clientX - r.left) / r.width), y: ratio((e.clientY - r.top) / r.height) });
  }

  async function saveMark(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !label.trim()) return;
    setMarkBusy(true);
    try {
      const added = await addMark(doc.id, { page, ...draft, label: label.trim() });
      setMarks((ms) =>
        [...ms, added].sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at))
      );
      setDraft(null);
      setLabel(DEFAULT_LABEL);
    } catch (err) {
      alert(apiErrorMessage(err, "印を付けられませんでした。"));
    } finally {
      setMarkBusy(false);
    }
  }

  async function removeMark(m: Mark) {
    if (!window.confirm(`${m.user_name}さんの印「${m.label}」を消しますか？`)) return;
    try {
      await deleteMark(doc.id, m.id);
      setMarks((ms) => ms.filter((x) => x.id !== m.id));
    } catch (err) {
      alert(apiErrorMessage(err, "印を消せませんでした。"));
    }
  }

  async function onPdf(b: (typeof PDF_BUTTONS)[number]) {
    setPdfBusy(b.kind);
    try {
      await downloadPdf(doc.id, b.kind, doc.title);
    } catch (e: any) {
      const status = e?.response?.status;
      alert(status === 404 || status === 409 ? b.notReadyMsg : "PDFの出力に失敗しました。");
    } finally {
      setPdfBusy(null);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="viewer-head">
          <h2 style={{ margin: 0 }}>{doc.title}</h2>
          <div className="viewer-tools">
            <button className="icon-btn" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="縮小" aria-label="縮小">
              <IoRemove />
            </button>
            <span style={{ minWidth: 48, textAlign: "center", fontSize: 13 }}>{Math.round(zoom * 100)}%</span>
            <button className="icon-btn" onClick={() => setZoom((z) => Math.min(4, z + 0.25))} title="拡大" aria-label="拡大">
              <IoAdd />
            </button>
            {PDF_BUTTONS.map((b) => {
              const Icon = b.icon;
              return (
                <button key={b.kind} className="btn btn-sm" onClick={() => onPdf(b)} disabled={pdfBusy !== null}>
                  <Icon />
                  {pdfBusy === b.kind ? "出力中…" : b.label}
                </button>
              );
            })}
            {canMark && (
              <button
                className={"btn btn-sm" + (marking ? " btn-primary" : "")}
                aria-pressed={marking}
                onClick={() => { setMarking((m) => !m); setDraft(null); }}
              >
                <IoLocationOutline />
                {marking ? "印を付け終わる" : "印を付ける"}
              </button>
            )}
            <button className="btn btn-sm" onClick={() => { logPrint(doc.id); window.print(); }}>
              <IoPrintOutline />
              印刷
            </button>
            {onDelete && (
              <button className="btn btn-sm btn-danger" onClick={onDelete}>
                <IoTrashOutline />
                削除
              </button>
            )}
          </div>
        </div>
        <div className="viewer-stage">
          {url ? (
            <div className="viewer-page" style={{ transform: `scale(${zoom})` }}>
              <img className={"viewer-img" + (marking ? " marking" : "")} src={url} alt="書類の画像" onClick={pick} />
              {marks.map((m, i) =>
                m.page === page ? (
                  <span key={m.id} className="mark-pin" title={`${m.user_name}: ${m.label}`} style={pinStyle(m, zoom)}>
                    {i + 1}
                  </span>
                ) : null
              )}
              {draft && <span className="mark-pin draft" style={pinStyle(draft, zoom)}>＋</span>}
            </div>
          ) : (
            <Loading label="" />
          )}
        </div>
        {marking && !draft && <p className="mark-hint">画像の、印を付けたい場所をクリックしてください。</p>}
        {draft && (
          <form className="mark-form" onSubmit={saveMark}>
            <input
              className="input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onFocus={(e) => e.target.select()}
              aria-label="印のメモ"
              placeholder="家族へのメモ（例: 2つ欲しい）"
              maxLength={100}
              autoFocus
            />
            <button type="button" className="btn" onClick={() => setDraft(null)} disabled={markBusy}>キャンセル</button>
            <button type="submit" className="btn btn-primary" disabled={markBusy || !label.trim()}>付ける</button>
          </form>
        )}
        {marks.length > 0 && (
          <ul className="mark-list" aria-label="画像の印">
            {marks.map((m, i) => (
              <li key={m.id}>
                <button type="button" className="mark-item" onClick={() => changePage(m.page)}>
                  <span className="mark-no">{i + 1}</span>
                  <strong>{m.label}</strong>
                  <span>{m.user_name}{total > 1 ? `・${m.page + 1}ページ目` : ""}</span>
                </button>
                {m.can_delete && (
                  <button type="button" className="icon-btn" onClick={() => removeMark(m)} title="印を消す" aria-label={`印 ${i + 1} を消す`}>
                    <IoTrashOutline />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="viewer-nav">
          <div className="pager">
            <button className="icon-btn" disabled={page <= 0} onClick={() => changePage(page - 1)} title="前のページ" aria-label="前のページ">
              <IoChevronBack />
            </button>
            <span>{page + 1} / {total}</span>
            <button className="icon-btn" disabled={page >= total - 1} onClick={() => changePage(page + 1)} title="次のページ" aria-label="次のページ">
              <IoChevronForward />
            </button>
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn btn-primary" onClick={onClose}>閉じる</button>
        </div>
      </div>
    </div>
  );
}
