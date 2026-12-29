"""テーブル作成・テナント移行・初期ユーザー投入（マイグレーション基盤導入までの暫定措置）。

テナント分離の導入にあたり、バックエンド起動時に次を行う:

1. テーブル作成 (`create_all`) と既存テーブルへの `tenant_id` 追加 (`migrate`)
2. 実利用テナント / デモテナントの作成
3. テナント導入前のデータを `SEED_LEGACY_TENANT_SLUG` のテナントへ割り当て
4. 初期ユーザーの投入（認証情報は環境変数で上書き可能）
   - 全体管理者: **非公開**。`SEED_SUPER_ADMIN_EMAIL` を指定したときだけ作成する。
     操作中のテナントが未選択の全体管理者は、実利用テナントを操作中にする
   - 実利用テナント: 管理者1人
   - デモテナント: 公開する 管理者 / 登録者 / 閲覧者 / 子供 の4アカウント + デモ用グループ
5. カテゴリ: 新しく作るテナントと、カテゴリ導入前からあるテナントにサンプル（投函チラシ・
   重要書類・処方箋・取扱説明書）を用意し、旧カテゴリの文字列を書類種別・タグへ移す。
   サンプルを後から増やしても、すでにあるテナントには足さない（管理者が消したものを戻さないため）

uvicorn を複数ワーカーで起動すると各プロセスが `init_db` を呼ぶため、PostgreSQL の
アドバイザリロックで直列化する。最初のプロセスが初期化を済ませ、後続は完了を待ってから
冪等な再実行（実質 no-op）になる。
"""

import secrets

from sqlalchemy import inspect, select, text, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import hash_password
from app.db import migrate
from app.db.session import Base, engine, SessionLocal
from app.models.category import Category
from app.models.group import Group, GroupMember
from app.models.tenant import Tenant
from app.models.user import User, Role
from app.services import categories, family


def ensure_tenant(db: Session, slug: str, name: str, is_demo: bool) -> Tenant:
    tenant = db.scalar(select(Tenant).where(Tenant.slug == slug))
    if tenant is None:
        tenant = Tenant(slug=slug, name=name, is_demo=is_demo)
        db.add(tenant)
        db.commit()
        db.refresh(tenant)
        categories.create_defaults(db, tenant.id)
        print(f"[init] tenant created: {slug} ({name})")
    return tenant


def ensure_user(
    db: Session, email: str, name: str, role: Role, password: str, tenant_id,
    is_child: bool = False,
) -> User | None:
    """未登録なら作成して返す。password が空なら自動生成してログへ1度だけ出力する。"""
    if not email:
        return None
    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        return existing
    generated = not password
    if generated:
        password = secrets.token_urlsafe(12)
    user = User(
        email=email,
        name=name,
        role=role,
        tenant_id=tenant_id,
        is_child=is_child,
        hashed_password=hash_password(password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    if generated:
        print(f"[init] {role.value} created: {email} / {password}  ← 初回のみ表示。控えて変更すること")
    else:
        print(f"[init] {role.value} created: {email}")
    return user


def seed_demo_accounts(db: Session, tenant_id) -> None:
    """デモテナントの公開アカウント（管理者/登録者/閲覧者/子供）とグループを用意する。

    ロールごとの見え方を試せるよう作り、同じグループへ入れる（グループ自動共有 F-36 で
    管理者が登録した書類を登録者・閲覧者も見られる状態にする）。子供（登録者・子供の印つき）は
    カテゴリの公開範囲（「重要書類」は子供以外）の違いを試すためのもの。
    """
    members = []
    for email, name, role, is_child in (
        (settings.seed_demo_admin_email, "デモ管理者", Role.admin, False),
        (settings.seed_demo_registrar_email, "デモ登録者", Role.registrar, False),
        (settings.seed_demo_viewer_email, "デモ閲覧者", Role.viewer, False),
        (settings.seed_demo_child_email, "デモ子供", Role.registrar, True),
    ):
        user = ensure_user(
            db, email, name, role, settings.seed_demo_password, tenant_id, is_child=is_child
        )
        if user is not None:
            members.append(user)
    if not members or not settings.seed_demo_group_name:
        return

    group = db.scalar(
        select(Group).where(
            Group.tenant_id == tenant_id, Group.name == settings.seed_demo_group_name
        )
    )
    if group is None:
        group = Group(tenant_id=tenant_id, name=settings.seed_demo_group_name,
                      description="デモ用。ロールごとの見え方を試せます")
        db.add(group)
        db.commit()
        db.refresh(group)
    for user in members:
        exists = db.scalar(
            select(GroupMember).where(
                GroupMember.group_id == group.id, GroupMember.user_id == user.id
            )
        )
        if exists is None:
            db.add(GroupMember(group_id=group.id, user_id=user.id))
    db.commit()


# init_db 用のアドバイザリロックのキー（アプリ内で一意な任意の値）
_INIT_LOCK_KEY = 0x646D735F696E6974  # "dms_init"


def init_db() -> None:
    """起動時の初期化（冪等）。同時に1プロセスしか実行しない。"""
    if engine.dialect.name != "postgresql":
        _init_db()
        return
    # セッションレベルのロックなので、初期化中はこの接続を保持し続ける
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("SELECT pg_advisory_lock(:k)"), {"k": _INIT_LOCK_KEY})
        try:
            _init_db()
        finally:
            conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": _INIT_LOCK_KEY})


def _init_db() -> None:
    # カテゴリ導入前の DB か（初回だけ、今あるテナントにサンプルのカテゴリを用意する）
    had_categories = inspect(engine).has_table("categories")
    Base.metadata.create_all(bind=engine)
    migrate.add_tenant_columns()
    migrate.add_storage_columns()
    migrate.add_category_columns()
    migrate.add_category_style_columns()
    migrate.add_sso_columns()
    migrate.add_mark_notification()
    flyers_added = migrate.add_flyer_columns()

    with SessionLocal() as db:
        primary = ensure_tenant(
            db, settings.tenant_primary_slug, settings.tenant_primary_name, is_demo=False
        )
        demo = ensure_tenant(
            db, settings.tenant_demo_slug, settings.tenant_demo_name, is_demo=True
        )
        # テナント導入前のデータの引き取り先（既定は実利用テナント）
        legacy = demo if settings.seed_legacy_tenant_slug == demo.slug else primary
        migrate.backfill(db, legacy.id)
        if not had_categories:
            for tenant in db.scalars(select(Tenant)).all():
                categories.create_defaults(db, tenant.id)
        migrate.move_free_text_categories(db)
        if flyers_added:
            # 登録済みのチラシの重要度・期限を、チラシとして判定し直す（最初の1回だけ）
            for category in db.scalars(select(Category).where(Category.is_flyer.is_(True))).all():
                family.reanalyze_category(db, category)

        # 全体管理者（テナントに属さず、すべてのテナントを管理できる**非公開**アカウント）
        ensure_user(
            db, settings.seed_super_admin_email, "全体管理者", Role.super_admin,
            settings.seed_super_admin_password, None,
        )
        # 全体管理者も1つのテナントの中で動く。未選択なら実利用テナントを操作中にする
        # （切り替えは Web のテナント管理から）
        db.execute(
            update(User)
            .where(User.role == Role.super_admin, User.active_tenant_id.is_(None))
            .values(active_tenant_id=primary.id)
        )
        db.commit()
        # 実利用テナントの管理者
        ensure_user(
            db, settings.seed_admin_email, "管理者", Role.admin,
            settings.seed_admin_password, primary.id,
        )
        # デモテナントの公開アカウント（管理者/登録者/閲覧者）とデモ用グループ
        seed_demo_accounts(db, demo.id)

    migrate.finalize()
