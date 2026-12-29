"""書類の完全削除（D18）。削除の API と、期限切れのチラシの自動削除で共有する。"""

from __future__ import annotations

from collections.abc import Callable

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.models.access_log import AccessLog
from app.models.document import Document
from app.models.document_permission import DocumentPermission
from app.models.document_tag import DocumentTag
from app.models.document_version import DocumentVersion
from app.models.family import (
    DocumentAction, DocumentComment, DocumentInsight, DocumentMark, Notification,
)
from app.models.read_receipt import DocumentReadReceipt
from app.services import search, storage

# 書類と一緒に消す行。タグ・版・閲覧ログには ON DELETE CASCADE が無いため、すべて明示的に消す
DOCUMENT_ROWS = (
    DocumentTag, DocumentVersion, AccessLog, DocumentPermission, DocumentReadReceipt,
    DocumentInsight, DocumentAction, DocumentComment, DocumentMark, Notification,
)


def delete_document(db: Session, doc: Document) -> None:
    """書類を参照する行と書類を消して commit し、保存先のファイルと検索索引を消す。元に戻せない。

    ファイルを消せなくても削除は成功させる（DB に無い書類のファイルは読まれない）。
    """
    doc_id = doc.id
    remove_files: Callable[[], None] = storage.document_remover(doc)
    for model in DOCUMENT_ROWS:
        db.execute(delete(model).where(model.document_id == doc_id))
    db.delete(doc)
    db.commit()

    remove_files()
    search.delete_document(str(doc_id))
