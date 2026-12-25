import math

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.security import create_access_token, verify_password
from app.services import oidc
from app.services.login_throttle import LoginThrottle
from app.db.session import get_db
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.user import MeUpdate, UserRead

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login")
def login(
    request: Request,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
) -> dict:
    """ID/パスワード認証 (F-33)。MFA/SSO は将来拡張 (F-34)。"""
    user = db.scalar(select(User).where(User.email == form.username))
    # 接続元は、前段のプロキシが付ける X-Real-IP を使う（プロキシがなければ直接の接続元）
    ip = request.headers.get("x-real-ip") or (request.client.host if request.client else None)
    throttle = LoginThrottle(user.id if user else None, form.username, ip)
    wait = throttle.retry_after()
    if wait is not None:
        raise HTTPException(
            status_code=429,
            detail=f"ログインの失敗が続いています。{math.ceil(wait / 60)}分ほど待ってから、もう一度お試しください",
            headers={"Retry-After": str(wait)},
        )
    if not verify_password(form.password, user.hashed_password if user else None):
        throttle.fail()
        raise HTTPException(status_code=401, detail="メールアドレスまたはパスワードが不正です")
    throttle.succeed()
    # 「SSO だけ」の人は、パスワードが合っていても断る（パスワードが違えば上の 401 のまま。設定は漏らさない）
    if not oidc.login_method_allowed(user, "pwd"):
        raise HTTPException(
            status_code=403,
            detail=f"このアカウントは {oidc.display_name()} でのログインだけが許可されています",
        )
    token = create_access_token(subject=str(user.id), role=user.role.value)
    return {"access_token": token, "token_type": "bearer"}


def _me_read(current: User, db: Session) -> UserRead:
    """全体管理者は操作中のテナントを tenant_id / tenant_name で返す（未選択なら None）。"""
    tenant_id = current.scope_tenant_id
    tenant = db.get(Tenant, tenant_id) if tenant_id else None
    return UserRead.model_validate(current).model_copy(update={
        "tenant_id": tenant.id if tenant else None,
        "tenant_name": tenant.name if tenant else None,
    })


@router.get("/me", response_model=UserRead)
def me(current: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """ログイン中ユーザーの情報（権限ゲート・所属テナントの表示に利用）。"""
    return _me_read(current, db)


@router.patch("/me", response_model=UserRead)
def update_me(
    payload: MeUpdate,
    current: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """自分の表示名を変える。子供アカウントも含め、ログイン中の本人なら誰でも変えられる。

    家族の確認状況・コメントの名前は表示のたびに引くので、過去のコメントにも新しい名前が出る。
    """
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="名前を入力してください")
    current.name = name
    db.commit()
    db.refresh(current)
    return _me_read(current, db)
