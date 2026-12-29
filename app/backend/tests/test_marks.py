"""画像の印（「この商品が欲しい」）と、画像の共有の記録。"""

import pytest
from sqlalchemy import select

from app.models.access_log import AccessLog, Action
from app.models.category import CategoryVisibility
from app.models.document import OcrStatus, StorageLocation
from app.models.family import DocumentMark, Notification, NotificationKind
from tests.test_category_visibility import _auth, client, w  # noqa: F401 - フィクスチャを共有する
from tests.test_document_delete import stores  # noqa: F401

MARK = {"page": 0, "x": 0.25, "y": 0.5, "label": " 欲しい "}


@pytest.fixture
def doc(db, w):  # noqa: F811
    d = w.docs[CategoryVisibility.everyone]
    d.ocr_status, d.page_count, d.file_format = OcrStatus.done, 2, "jpg"
    db.commit()
    return d


def _url(doc, tail="marks"):
    return f"/api/v1/documents/{doc.id}/{tail}"


def _told(db, user) -> int:
    return len(db.scalars(select(Notification).where(
        Notification.user_id == user.id, Notification.kind == NotificationKind.mark)).all())


def test_family_marks_and_sees_each_others_marks(client, db, w, doc):  # noqa: F811
    r = client.post(_url(doc), json=MARK, headers=_auth(w.child))
    assert r.status_code == 201
    assert (r.json()["label"], r.json()["user_name"]) == ("欲しい", "child")
    client.post(_url(doc), json={**MARK, "page": 1}, headers=_auth(w.owner))

    marks = client.get(_url(doc), headers=_auth(w.adult)).json()
    assert [(m["page"], m["x"], m["y"], m["can_delete"]) for m in marks] == [
        (0, 0.25, 0.5, False), (1, 0.25, 0.5, False)
    ]
    # 付けた本人と、書類を編集できる人（登録した人）は消せる
    assert [m["can_delete"] for m in client.get(_url(doc), headers=_auth(w.child)).json()] == [True, False]
    assert client.delete(_url(doc, f"marks/{marks[1]['id']}"), headers=_auth(w.child)).status_code == 403
    assert client.delete(_url(doc, f"marks/{marks[0]['id']}"), headers=_auth(w.owner)).status_code == 204
    assert len(client.get(_url(doc), headers=_auth(w.child)).json()) == 1


def test_mark_notifies_once_until_read(client, db, w, doc):  # noqa: F811
    for _ in range(3):
        client.post(_url(doc), json=MARK, headers=_auth(w.child))
    assert (_told(db, w.owner), _told(db, w.adult), _told(db, w.child)) == (1, 1, 0)
    client.post("/api/v1/notifications/read-all", headers=_auth(w.owner))
    client.post(_url(doc), json=MARK, headers=_auth(w.child))
    assert (_told(db, w.owner), _told(db, w.adult)) == (2, 1)


@pytest.mark.parametrize("change, status", [
    ({"x": 1.2}, 422), ({"y": -0.1}, 422), ({"label": ""}, 422), ({"label": "  "}, 400),
    ({"label": "あ" * 101}, 422), ({"page": 2}, 400),
])
def test_invalid_marks(client, w, doc, change, status):  # noqa: F811
    assert client.post(_url(doc), json={**MARK, **change}, headers=_auth(w.owner)).status_code == status


def test_marks_need_a_finished_image(client, db, w, doc):  # noqa: F811
    doc.ocr_status = OcrStatus.processing
    db.commit()
    assert client.post(_url(doc), json=MARK, headers=_auth(w.owner)).status_code == 409
    doc.ocr_status, doc.file_format = OcrStatus.done, "pdf"
    db.commit()
    assert client.post(_url(doc), json=MARK, headers=_auth(w.owner)).status_code == 400


def test_marks_follow_the_document_visibility(client, db, w, doc, stores):  # noqa: F811
    assert client.get(_url(doc), headers=_auth(w.other)).status_code == 404
    assert client.post(_url(doc), json=MARK, headers=_auth(w.other)).status_code == 404
    mark = client.post(_url(doc), json=MARK, headers=_auth(w.owner)).json()
    # 別の書類の URL からは消せない
    assert client.delete(
        _url(w.docs["none"], f"marks/{mark['id']}"), headers=_auth(w.owner)
    ).status_code == 404
    # 書類を消すと印も消える
    assert client.delete(f"/api/v1/documents/{doc.id}", headers=_auth(w.owner)).status_code == 204
    assert db.scalars(select(DocumentMark)).all() == []


def test_replacing_the_image_clears_marks(client, db, w, doc, stores):  # noqa: F811
    client.post(_url(doc), json=MARK, headers=_auth(w.owner))
    r = client.post(
        _url(doc, "versions"), files=[("files", ("a.jpg", b"x", "image/jpeg"))], headers=_auth(w.owner)
    )
    assert r.status_code == 201
    assert db.scalars(select(DocumentMark)).all() == []


def test_sharing_a_page_image_is_logged_as_download(client, db, w, doc, stores):  # noqa: F811
    stores[0][StorageLocation.cloud].put(f"{doc.id}/proc/000", b"img", "image/jpeg")
    downloads = select(AccessLog).where(AccessLog.action == Action.download)
    assert client.get(_url(doc, "pages/0/content"), headers=_auth(w.adult)).content == b"img"
    assert db.scalars(downloads).all() == []
    r = client.get(_url(doc, "pages/0/content?download=true"), headers=_auth(w.adult))
    assert (r.status_code, r.content) == (200, b"img")
    assert [log.user_id for log in db.scalars(downloads).all()] == [w.adult.id]
    # 画像が無ければ記録しない
    assert client.get(_url(doc, "pages/1/content?download=true"), headers=_auth(w.adult)).status_code == 404
    assert len(db.scalars(downloads).all()) == 1
