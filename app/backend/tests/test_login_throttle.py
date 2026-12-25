"""パスワードでのログインの失敗の回数の制限。"""

import pytest
from fastapi.testclient import TestClient

from app.core.security import hash_password
from app.db.session import get_db
from app.main import app
from app.models.tenant import Tenant
from app.models.user import Role, User
from app.services import login_throttle
from app.services.login_throttle import PER_ACCOUNT, PER_SOURCE, WINDOW_SECONDS


@pytest.fixture
def login(db):
    login_throttle.reset()
    app.dependency_overrides[get_db] = lambda: db
    tenant = Tenant(slug="h", name="H家")
    db.add(tenant)
    db.commit()
    hashed = hash_password("pw-1234")
    for name in ("me", "you"):
        db.add(User(email=f"{name}@family.test", name=name, role=Role.viewer, hashed_password=hashed, tenant_id=tenant.id))
    db.commit()
    client = TestClient(app)

    def _login(email, password, ip="203.0.113.1"):
        return client.post(
            "/api/v1/auth/login", data={"username": email, "password": password}, headers={"X-Real-IP": ip}
        )

    yield _login
    app.dependency_overrides.clear()
    login_throttle.reset()


def test_stops_only_the_source_that_keeps_failing(login, monkeypatch):
    for _ in range(PER_SOURCE):
        assert login("me@family.test", "wrong").status_code == 401
    res = login("me@family.test", "pw-1234")
    assert res.status_code == 429 and "分ほど待ってから" in res.json()["detail"]
    assert 0 < int(res.headers["Retry-After"]) <= WINDOW_SECONDS
    # ほかの接続元と、ほかのアカウントは止めない
    assert login("me@family.test", "pw-1234", ip="203.0.113.2").status_code == 200
    assert login("you@family.test", "pw-1234").status_code == 200
    # 時間がたてば、またログインできる
    later = login_throttle._now() + WINDOW_SECONDS + 1
    monkeypatch.setattr(login_throttle, "_now", lambda: later)
    assert login("me@family.test", "pw-1234").status_code == 200


def test_stops_the_account_when_failures_come_from_many_sources(login):
    for n in range(PER_ACCOUNT):
        assert login("me@family.test", "wrong", ip=f"198.51.100.{n}").status_code == 401
    assert login("me@family.test", "pw-1234", ip="203.0.113.9").status_code == 429
    assert login("you@family.test", "pw-1234", ip="203.0.113.9").status_code == 200


def test_counts_unknown_accounts_in_the_same_way(login):
    for n in range(PER_SOURCE):
        assert login("nobody@family.test" if n % 2 else "NOBODY@family.test", "wrong").status_code == 401
    assert login("nobody@family.test", "wrong").status_code == 429


def test_success_resets_the_source(login):
    for _ in range(2):
        for _ in range(PER_SOURCE - 1):
            assert login("me@family.test", "wrong").status_code == 401
        assert login("me@family.test", "pw-1234").status_code == 200
