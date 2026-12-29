import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean, DateTime, Enum, ForeignKey, Integer, String, UniqueConstraint, false, func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class CategoryVisibility(str, enum.Enum):
    """カテゴリの公開範囲。その中の書類を見られる人の上限（管理者・全体管理者にも適用する）。"""

    everyone = "everyone"  # テナントの全員
    adults = "adults"      # 子供を除く全員（登録者本人は子供でも見られる）
    family = "family"      # 従来どおり: 登録者・同じグループ・個別共有・管理者（未分類の書類も同じ）
    owner = "owner"        # 登録者本人だけ


class Category(Base):
    """書類のカテゴリ (F-17, F-39)。テナントの管理者が追加し、公開範囲を決める。

    カテゴリはテナント内に閉じる。同名のカテゴリはテナントが違えば作成できる。
    """

    __tablename__ = "categories"
    __table_args__ = (UniqueConstraint("tenant_id", "name", name="uq_category_tenant_name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(50))
    visibility: Mapped[CategoryVisibility] = mapped_column(
        Enum(CategoryVisibility), default=CategoryVisibility.family
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    # 一覧・撮影画面で見分けるためのアイコンと色。アイコンは Ionicons の名前（-outline を除いた形。
    # 例: "medkit"）、色は CATEGORY_COLORS のどれか。未設定なら画面側で既定のアイコン・色を出す。
    icon: Mapped[str | None] = mapped_column(String(40), nullable=True)
    color: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # チラシを入れるカテゴリ。中の書類は重要にせず、リマインドも送らず、掲載期間の終わりを期限として読む
    is_flyer: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # 期限からこの日数が過ぎたチラシを自動で削除する。NULL は自動では削除しない（is_flyer のときだけ効く）
    auto_delete_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# カテゴリの色（画面側で文字色・背景色に対応させる）
CATEGORY_COLORS = ("slate", "indigo", "sky", "emerald", "amber", "orange", "rose", "violet")

# サンプルのうち、チラシとして扱う（is_flyer）カテゴリの名前
FLYER_CATEGORY_NAME = "投函チラシ"

# 新しいテナントに用意するサンプル（名前, 公開範囲, アイコン, 色）
DEFAULT_CATEGORIES: tuple[tuple[str, CategoryVisibility, str, str], ...] = (
    (FLYER_CATEGORY_NAME, CategoryVisibility.everyone, "newspaper", "amber"),
    ("重要書類", CategoryVisibility.adults, "shield-checkmark", "indigo"),
    ("処方箋", CategoryVisibility.owner, "medkit", "rose"),
    ("取扱説明書", CategoryVisibility.everyone, "book", "emerald"),
)
