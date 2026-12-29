"""チラシのカテゴリ: 重要度・期限の判定、リマインド、期限切れの自動削除。"""

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.models.category import CategoryVisibility
from app.models.document import Document, OcrStatus
from app.models.family import (
    ActionStatus, DocumentAction, DocumentInsight, Notification, NotificationKind,
)
from app.services import analyze, categories, family
from app.workers import ocr_worker
from tests.test_category_visibility import _auth, client, w  # noqa: F401 - フィクスチャを共有する
from tests.test_document_delete import stores  # noqa: F401

REF = date(2026, 12, 29)
SALE = "スーパーマルヤ 歳末セール\n12月31日(木)まで\nお支払いは各種クレジットカードが使えます"


@pytest.mark.parametrize("text, deadline", [
    (SALE, date(2026, 12, 31)),
    ("年末大売出し\n12/29(火)〜12/31(木)\n牛切り落とし 398円", date(2026, 12, 31)),
    ("12/29(火)～31(木) 広告の品", date(2026, 12, 31)),
    ("12月29日〜31日 特売", date(2026, 12, 31)),
    ("初売り 12/30(水)ー1/3(日)", date(2027, 1, 3)),                     # 「〜」の読み違いと年またぎ
    ("2026年12月30日から2027年1月5日まで", date(2027, 1, 5)),
    ("12/29(火)・30(水)・31(木) 3日間限り", date(2026, 12, 31)),
    ("12月31日(木)限り", date(2026, 12, 31)),
    ("前半 12/29(火)〜12/31(木)\n後半 1/2(土)〜1/4(月)", date(2027, 1, 4)),  # 最後の日まで残す
    ("クーポン有効期限 2027年1月31日\n必ずご提示ください", date(2027, 1, 31)),
    # 日付の終わりが分からないもの・日付ではない数
    ("1月8日(金) 午前10時 グランドオープン", None),
    ("12/29(火)〜20:00まで営業", None),
    ("12/29(火)〜10時開店", None),
    ("キャベツ 1/2・1/4カット 78円", None),
    ("1/2〜1/4カット 各78円", None),
    ("鮮魚コーナー 刺身盛り合わせ 980円", None),
])
def test_flyer_deadline_is_the_last_day_of_the_sale(text, deadline):
    ins = analyze.analyze(text, REF, flyer=True)
    assert ins.deadline == deadline
    assert ins.importance == "low"


def test_flyer_words_do_not_make_it_important():
    # カテゴリに入れていなければ、これまでどおり「期限つきの支払い」と読む
    assert analyze.analyze(SALE, REF).importance == "high"
    ins = analyze.analyze(SALE + "\nご予約は必ず店頭で", REF, flyer=True)
    assert ins.importance == "low"
    assert ins.keywords == ["申込"]
    assert analyze.analyze("", REF, flyer=True).importance == "low"


def test_flyer_title_is_not_taken_from_the_kind_of_document():
    text = "冬期講習 生徒募集\n無料体験 申込受付中 1/15締切\n小学生・中学生"
    assert analyze.analyze(text, REF).title == "学校からのお知らせ"
    ins = analyze.analyze(text, REF, flyer=True)
    assert (ins.title, ins.category) == ("冬期講習 生徒募集".replace(" ", ""), None)


def _flyer(db, w, days=None):  # noqa: F811
    """「全員」のカテゴリをチラシにして、中の書類を読み取り済みにする。"""
    cat, doc = w.cats[CategoryVisibility.everyone], w.docs[CategoryVisibility.everyone]
    cat.is_flyer, cat.auto_delete_days = True, days
    doc.ocr_status = OcrStatus.done
    db.commit()
    return cat, doc


def _insight(db, doc, deadline=None, **kw):
    ins = DocumentInsight(
        document_id=doc.id, keywords=[], reasons=[], notified=True, deadline=deadline, **kw
    )
    db.add(ins)
    db.commit()
    return ins


def _sent(db, kind) -> set:
    return set(db.scalars(select(Notification.user_id).where(Notification.kind == kind)).all())


def test_no_reminders_for_flyers(db, w):  # noqa: F811
    _, doc = _flyer(db, w)
    _insight(db, doc, family.today() + timedelta(days=1))
    assert family.run_reminders(db) == 0

    # 「対応する」を選んだ人にだけ、期限の前に知らせる
    db.add(DocumentAction(document_id=doc.id, user_id=w.adult.id, status=ActionStatus.will_do))
    db.commit()
    assert family.run_reminders(db) == 1
    assert _sent(db, NotificationKind.deadline) == {w.adult.id}
    assert _sent(db, NotificationKind.reminder) == set()


def test_flyer_marked_important_by_hand_is_reminded(db, w):  # noqa: F811
    _, doc = _flyer(db, w)
    _insight(db, doc, importance="high", manual=True)
    family.run_reminders(db)
    assert w.adult.id in _sent(db, NotificationKind.reminder)


def test_other_documents_are_still_reminded(db, w):  # noqa: F811
    doc = w.docs[CategoryVisibility.family]
    doc.ocr_status = OcrStatus.done
    _insight(db, doc, family.today() + timedelta(days=1))
    family.run_reminders(db)
    assert w.adult.id in _sent(db, NotificationKind.reminder)
    assert w.adult.id in _sent(db, NotificationKind.deadline)


def test_switching_the_category_to_flyer_rejudges_its_documents(client, db, w, stores):  # noqa: F811
    cat, doc = w.cats[CategoryVisibility.everyone], w.docs[CategoryVisibility.everyone]
    doc.ocr_status, doc.ocr_text = OcrStatus.done, SALE
    db.commit()
    family.apply_analysis(db, doc, SALE)
    url = f"/api/v1/categories/{cat.id}"

    def importance():
        db.expire_all()
        return db.get(DocumentInsight, doc.id).importance

    assert importance() == "high"
    assert client.patch(url, json={"is_flyer": True}, headers=_auth(w.adult)).status_code == 403
    r = client.patch(url, json={"is_flyer": True, "auto_delete_days": 7}, headers=_auth(w.admin))
    assert (r.json()["is_flyer"], r.json()["auto_delete_days"]) == (True, 7)
    assert importance() == "low"
    # 名前だけを変えても設定は残り、null を送ると自動削除をやめる
    r = client.patch(url, json={"name": "広告"}, headers=_auth(w.admin))
    assert r.json()["auto_delete_days"] == 7
    r = client.patch(url, json={"auto_delete_days": None}, headers=_auth(w.admin))
    assert r.json()["auto_delete_days"] is None
    assert client.patch(url, json={"auto_delete_days": 0}, headers=_auth(w.admin)).status_code == 422

    # チラシをやめると自動削除の設定も消え、チラシに戻しても動き出さない
    client.patch(url, json={"auto_delete_days": 7}, headers=_auth(w.admin))
    client.patch(url, json={"is_flyer": False}, headers=_auth(w.admin))
    assert importance() == "high"
    r = client.patch(url, json={"is_flyer": True}, headers=_auth(w.admin))
    assert r.json()["auto_delete_days"] is None


def test_moving_a_document_into_the_flyer_category_rejudges_it(client, db, w, stores):  # noqa: F811
    cat, _ = _flyer(db, w)
    doc = w.docs["none"]
    doc.ocr_status, doc.ocr_text = OcrStatus.done, SALE
    db.commit()
    family.apply_analysis(db, doc, SALE)
    r = client.patch(
        f"/api/v1/documents/{doc.id}", json={"category_id": str(cat.id)}, headers=_auth(w.owner)
    )
    assert (r.json()["importance"], r.json()["is_flyer"]) == ("low", True)


def test_new_tenant_has_a_flyer_category(db, w):  # noqa: F811
    categories.create_defaults(db, w.b.id)
    cats = {c.name: c for c in db.scalars(select(categories.Category).where(
        categories.Category.tenant_id == w.b.id)).all()}
    assert [n for n, c in cats.items() if c.is_flyer] == ["投函チラシ"]
    assert cats["投函チラシ"].auto_delete_days is None  # 自動削除は管理者が選ぶまで動かない


@pytest.mark.parametrize("days, ago, deleted", [
    (7, 7, True), (7, 6, False), (None, 300, False), (1, 0, False),
])
def test_expired_flyers_are_deleted_after_the_grace_days(db, w, stores, days, ago, deleted):  # noqa: F811
    _, doc = _flyer(db, w, days)
    _insight(db, doc, family.today() - timedelta(days=ago))
    doc_id = doc.id
    assert ocr_worker.delete_expired_flyers() == int(deleted)
    db.expire_all()
    assert (db.get(Document, doc_id) is None) == deleted


def test_only_flyers_with_a_deadline_are_deleted(db, w, stores):  # noqa: F811
    _, doc = _flyer(db, w, 1)
    _insight(db, doc)  # 期限を読み取れなかったチラシ
    other = w.docs[CategoryVisibility.adults]  # チラシではないカテゴリ
    w.cats[CategoryVisibility.adults].auto_delete_days = 1
    other.ocr_status = OcrStatus.done
    _insight(db, other, family.today() - timedelta(days=30))
    assert ocr_worker.delete_expired_flyers() == 0


def test_replaced_flyer_waits_for_the_new_deadline(db, w, stores):  # noqa: F811
    _, doc = _flyer(db, w, 1)
    _insight(db, doc, family.today() - timedelta(days=30))
    doc.ocr_status = OcrStatus.pending
    db.commit()
    assert ocr_worker.delete_expired_flyers() == 0


def test_document_tells_when_it_will_be_deleted(client, db, w, stores):  # noqa: F811
    _, doc = _flyer(db, w, 3)
    _insight(db, doc, date(2026, 12, 31))
    docs = {d["id"]: d for d in client.get("/api/v1/documents", headers=_auth(w.adult)).json()}
    assert docs[str(doc.id)]["auto_delete_on"] == "2027-01-03"
    assert docs[str(w.docs["none"].id)]["auto_delete_on"] is None
