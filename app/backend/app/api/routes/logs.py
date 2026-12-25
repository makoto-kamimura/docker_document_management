import csv
import io
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_role, tenant_scope, visible_documents_clause
from app.db.session import get_db
from app.models.access_log import AccessLog, Action
from app.models.document import Document
from app.models.user import Role, User

router = APIRouter(prefix="/logs", tags=["logs"])

# CSV に出す最大の件数（新しい順）
EXPORT_LIMIT = 50_000

ACTION_LABEL = {
    Action.view: "閲覧",
    Action.download: "ダウンロード",
    Action.print: "印刷",
    Action.edit: "編集",
    Action.delete: "削除",
}


class LogRead(BaseModel):
    id: uuid.UUID
    operated_at: datetime
    action: Action
    document_id: uuid.UUID
    document_title: str
    user_id: uuid.UUID
    user_name: str
    user_email: str


class LogPage(BaseModel):
    total: int
    items: list[LogRead]


def _utc(value: datetime) -> datetime:
    """UTC にそろえる。タイムゾーンの無い値は UTC とみなす。"""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def filtered_logs(
    q: str | None = Query(None, max_length=200, description="書類のタイトル・人の名前・メールアドレスの一部"),
    action: Action | None = Query(None),
    document_id: uuid.UUID | None = Query(None),
    user_id: uuid.UUID | None = Query(None),
    since: datetime | None = Query(None, description="この日時から（含む）"),
    until: datetime | None = Query(None, description="この日時まで（含まない）"),
    db: Session = Depends(get_db),
    _: User = Depends(require_role(Role.admin)),
    user: User = Depends(get_current_user),
    _scope: uuid.UUID = Depends(tenant_scope),
) -> Select:
    """一覧と CSV で共通の絞り込み。管理者のみ、操作中のテナントの見られるドキュメントの分だけ
    （公開範囲が「本人だけ」の他人の書類などは含めない）。"""
    stmt = (
        select(AccessLog, Document.title, User.name, User.email)
        .join(Document, Document.id == AccessLog.document_id)
        .join(User, User.id == AccessLog.user_id)
        .where(visible_documents_clause(db, user))
    )
    if q and (word := q.strip()):
        stmt = stmt.where(
            or_(*(c.icontains(word, autoescape=True) for c in (Document.title, User.name, User.email)))
        )
    if action:
        stmt = stmt.where(AccessLog.action == action)
    if document_id:
        stmt = stmt.where(AccessLog.document_id == document_id)
    if user_id:
        stmt = stmt.where(AccessLog.user_id == user_id)
    if since:
        stmt = stmt.where(AccessLog.operated_at >= _utc(since))
    if until:
        stmt = stmt.where(AccessLog.operated_at < _utc(until))
    return stmt


def _newest_first(stmt: Select) -> Select:
    return stmt.order_by(AccessLog.operated_at.desc(), AccessLog.id)


@router.get("", response_model=LogPage)
def list_logs(
    stmt: Select = Depends(filtered_logs),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    """閲覧記録の照会と検索 (F-30, F-31)。新しい順。"""
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.execute(_newest_first(stmt).limit(limit).offset(offset)).all()
    return LogPage(
        total=total,
        items=[
            LogRead(
                id=log.id,
                operated_at=_utc(log.operated_at),
                action=log.action,
                document_id=log.document_id,
                document_title=title,
                user_id=log.user_id,
                user_name=name,
                user_email=email,
            )
            for log, title, name, email in rows
        ],
    )


def _cell(value: str) -> str:
    """表計算ソフトが式として扱う文字で始まる値は、文字列として開くように ' を付ける。"""
    return f"'{value}" if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


@router.get("/export")
def export_logs(
    stmt: Select = Depends(filtered_logs),
    utc_offset: int = Query(0, ge=-14 * 60, le=14 * 60, description="日時を書くときの UTC との差（分）"),
    db: Session = Depends(get_db),
):
    """閲覧記録の CSV (F-31)。一覧と同じ条件で絞り込める。"""
    zone = timezone(timedelta(minutes=utc_offset))
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["日時", "操作", "書類", "書類の ID", "名前", "メールアドレス"])
    for log, title, name, email in db.execute(_newest_first(stmt).limit(EXPORT_LIMIT)):
        writer.writerow([
            _utc(log.operated_at).astimezone(zone).strftime("%Y-%m-%d %H:%M:%S"),
            ACTION_LABEL[log.action],
            _cell(title),
            str(log.document_id),
            _cell(name),
            _cell(email),
        ])
    # Excel が UTF-8 と分かるように BOM を付ける
    return Response(
        content=out.getvalue().encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="access_logs.csv"'},
    )
