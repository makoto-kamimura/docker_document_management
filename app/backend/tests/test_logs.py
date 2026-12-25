"""閲覧記録の検索と CSV (F-30, F-31)。"""

import csv
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.core.security import create_access_token
from app.db.session import get_db
from app.main import app
from app.models.access_log import AccessLog, Action
from app.models.category import Category, CategoryVisibility
from app.models.document import Document
from app.models.tenant import Tenant
from app.models.user import Role, User

T0 = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)


@pytest.fixture
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def w(db):
    a, b = Tenant(slug="a", name="A家"), Tenant(slug="b", name="B家")
    db.add_all([a, b])
    db.commit()

    def user(tenant, name, role):
        u = User(email=f"{name}@example.com", name=name, role=role, hashed_password="x", tenant_id=tenant.id)
        db.add(u)
        db.commit()
        return u

    admin, mom, other = user(a, "admin", Role.admin), user(a, "mom", Role.registrar), user(b, "other", Role.admin)
    private = Category(tenant_id=a.id, name="本人だけ", visibility=CategoryVisibility.owner)
    db.add(private)
    db.commit()
    docs = {
        "letter": Document(tenant_id=a.id, title="学校のおたより", owner_id=mom.id),
        "formula": Document(tenant_id=a.id, title="=1+1", owner_id=mom.id),
        "percent": Document(tenant_id=a.id, title="100%引き", owner_id=mom.id),
        "secret": Document(tenant_id=a.id, title="秘密", owner_id=mom.id, category_id=private.id),
        "b": Document(tenant_id=b.id, title="B家の書類", owner_id=other.id),
    }
    db.add_all(docs.values())
    db.commit()
    rows = [("letter", mom, Action.view), ("letter", admin, Action.download), ("formula", mom, Action.print),
            ("percent", mom, Action.edit), ("secret", mom, Action.view), ("b", other, Action.view)]
    for i, (key, who, action) in enumerate(rows):
        db.add(AccessLog(document_id=docs[key].id, user_id=who.id, action=action,
                         operated_at=T0 + timedelta(hours=i)))
    db.commit()
    return {"admin": admin, "mom": mom, "other": other, "docs": docs}


def _h(user):
    return {"Authorization": f"Bearer {create_access_token(str(user.id), user.role.value)}"}


def _titles(client, user, **params):
    r = client.get("/api/v1/logs", params=params, headers=_h(user))
    assert r.status_code == 200, r.text
    return [i["document_title"] for i in r.json()["items"]]


def test_lists_newest_first_within_what_the_admin_can_see(client, w):
    assert _titles(client, w["admin"]) == ["100%引き", "=1+1", "学校のおたより", "学校のおたより"]
    assert _titles(client, w["other"]) == ["B家の書類"]


def test_filters(client, w):
    admin = w["admin"]
    assert _titles(client, admin, q="おたより") == ["学校のおたより"] * 2
    assert _titles(client, admin, q="ADMIN@") == ["学校のおたより"]  # 人でも引ける。大文字小文字は区別しない
    assert _titles(client, admin, q="%") == ["100%引き"]             # % は文字として扱う
    assert _titles(client, admin, action="print") == ["=1+1"]
    assert _titles(client, admin, user_id=str(w["mom"].id), document_id=str(w["docs"]["letter"].id)) == ["学校のおたより"]
    # since は含み、until は含まない。日本時間で渡しても同じ
    jst = timezone(timedelta(hours=9))
    since, until = (T0 + timedelta(hours=1)).astimezone(jst), (T0 + timedelta(hours=3)).astimezone(jst)
    assert _titles(client, admin, since=since.isoformat(), until=until.isoformat()) == ["=1+1", "学校のおたより"]


def test_paging_keeps_the_total(client, w):
    r = client.get("/api/v1/logs", params={"limit": 1, "offset": 1}, headers=_h(w["admin"])).json()
    assert r["total"] == 4
    assert [i["document_title"] for i in r["items"]] == ["=1+1"]
    assert r["items"][0]["user_name"] == "mom"


def test_csv_uses_the_same_filters_and_local_time(client, w):
    r = client.get("/api/v1/logs/export", params={"q": "mom", "utc_offset": 540}, headers=_h(w["admin"]))
    assert r.status_code == 200
    assert r.content.startswith(b"\xef\xbb\xbf")
    rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    assert rows[0][:3] == ["日時", "操作", "書類"]
    assert [x[1:3] for x in rows[1:]] == [["編集", "100%引き"], ["印刷", "'=1+1"], ["閲覧", "学校のおたより"]]
    assert rows[-1][0] == "2026-12-01 09:00:00"


@pytest.mark.parametrize("path", ["/api/v1/logs", "/api/v1/logs/export"])
def test_only_admins(client, w, path):
    assert client.get(path, headers=_h(w["mom"])).status_code == 403
    assert client.get(path).status_code == 401


def test_rejects_unknown_action(client, w):
    assert client.get("/api/v1/logs", params={"action": "x"}, headers=_h(w["admin"])).status_code == 422
    assert client.get("/api/v1/logs", params={"user_id": str(uuid.uuid4())}, headers=_h(w["admin"])).json()["total"] == 0
