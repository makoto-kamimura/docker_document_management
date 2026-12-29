import { useEffect, useState } from "react";
import {
  apiErrorMessage,
  deleteDocument,
  getDocument,
  listCategories,
  listDocuments,
  listUsers,
  listPermissions,
  upsertPermission,
  removePermission,
  updateDocument,
  updateInsight,
  formatMonthDay,
  listVersions,
  isAdminRole,
  IMPORTANCE_LABEL,
  VISIBILITY_HELP,
  VISIBILITY_LABEL,
  type Category,
  type DocumentRead,
  type DocumentVersion,
  type Importance,
  type User,
  type PermissionLevel,
} from "../api/client";
import { ALL_ICON, CategoryIcon, categoryColor, categoryIcon } from "../categoryStyle";
import {
  IoAlertCircleOutline,
  IoChevronForward,
  IoCreateOutline,
  IoFileTrayOutline,
  IoGridOutline,
  IoListOutline,
  IoLockClosedOutline,
  IoPeopleOutline,
  IoTimeOutline,
  IoTrashOutline,
} from "react-icons/io5";
import { DocThumb, ViewerModal } from "../components/DocViewer";
import { DeadlineChip, FamilyModal, ImportanceBadge } from "../components/FamilyPanel";
import { expiredFlyers, titleList } from "../flyers";
import { useMe } from "../me";
import { Loading } from "../components/Loading";

const OCR_LABEL: Record<string, { text: string; cls: string }> = {
  done: { text: "完了", cls: "badge-done" },
  processing: { text: "処理中", cls: "badge-processing" },
  pending: { text: "待機中", cls: "badge-pending" },
  failed: { text: "失敗", cls: "badge-failed" },
};

function OcrBadge({ status }: { status: string }) {
  const m = OCR_LABEL[status] ?? { text: status, cls: "badge-neutral" };
  return <span className={`badge ${m.cls}`}>{m.text}</span>;
}

// 家に届いた紙の箱: 未読 / 重要 / 期限あり で見逃しを防ぐ（モバイルの一覧と同じ区分）
type Filter = "all" | "unread" | "important" | "deadline" | "read";
const FILTERS: { key: Filter; label: string; match: (d: DocumentRead) => boolean }[] = [
  { key: "all", label: "すべて", match: () => true },
  { key: "unread", label: "未読", match: (d) => !d.is_read },
  { key: "important", label: "重要", match: (d) => d.importance === "high" },
  { key: "deadline", label: "期限あり", match: (d) => !!d.deadline },
  { key: "read", label: "既読", match: (d) => d.is_read },
];

// カテゴリ名のチップ（カテゴリのアイコン・色つき）。「本人だけ」は鍵の印を付ける
function CategoryChip({ doc }: { doc: DocumentRead }) {
  if (!doc.category) return null;
  const Icon = categoryIcon(doc.category_icon);
  const c = categoryColor(doc.category_color);
  return (
    <span
      className="chip chip-cat"
      style={{ background: c.bg, color: c.fg }}
      title={`見られる人: ${VISIBILITY_LABEL[doc.category_visibility]}`}
    >
      <Icon />
      {doc.category}
      {doc.category_visibility === "owner" && <IoLockClosedOutline />}
    </span>
  );
}

// カテゴリの絞り込み（"all" = すべて、"none" = 未分類、それ以外はカテゴリID）
type CategoryFilter = "all" | "none" | string;

// ドキュメント一覧 (F-21)
export function DocumentsPage() {
  const [docs, setDocs] = useState<DocumentRead[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { me } = useMe();
  const [aclDoc, setAclDoc] = useState<DocumentRead | null>(null);
  const [familyDoc, setFamilyDoc] = useState<DocumentRead | null>(null);
  const [editDoc, setEditDoc] = useState<DocumentRead | null>(null);
  const [viewerDoc, setViewerDoc] = useState<DocumentRead | null>(null);
  const [versionsDoc, setVersionsDoc] = useState<DocumentRead | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"list" | "grid">("list");
  const [cleaning, setCleaning] = useState(false);

  function reload() {
    listDocuments().then(setDocs).catch(() => {});
  }

  useEffect(() => {
    listDocuments()
      .then(setDocs)
      .catch(() => setError("一覧の取得に失敗しました。バックエンドの接続状態をご確認ください。"))
      .finally(() => setLoading(false));
    listCategories().then(setCategories).catch(() => setCategories([]));
  }, []);

  // 権限設定・既読者の確認は（テナント）管理者または所有者のみ。サーバー側でも同じ判定をする
  const canManage = (d: DocumentRead) => isAdminRole(me?.role) || me?.id === d.owner_id;

  // 書類の完全削除（元に戻せない）。ボタンは削除できる人（can_delete）にだけ出す
  async function onDelete(d: DocumentRead) {
    if (
      !window.confirm(
        `「${d.title}」を削除しますか？\nページ画像・PDF・コメント・印・家族の確認状況もすべて消え、元に戻せません。`
      )
    )
      return;
    try {
      await deleteDocument(d.id);
      setViewerDoc(null);
      setDocs((ds) => ds.filter((x) => x.id !== d.id));
    } catch (e: any) {
      alert(apiErrorMessage(e, "削除に失敗しました。"));
    }
  }

  // 期限切れのチラシをまとめて削除する（モバイルと同じ）
  async function onClean(targets: DocumentRead[]) {
    if (
      !window.confirm(
        `期限切れのチラシ ${targets.length}件を削除しますか？\n${titleList(targets)}\n\n` +
          "画像・コメント・印もすべて消え、元に戻せません。"
      )
    )
      return;
    setCleaning(true);
    let failed = 0;
    for (const d of targets) {
      await deleteDocument(d.id).catch((e) => {
        if (e?.response?.status !== 404) failed += 1; // 404 は家族が先に消したもの
      });
    }
    setCleaning(false);
    reload();
    if (failed > 0) alert(`${failed}件を削除できませんでした。時間をおいてもう一度お試しください。`);
  }

  if (loading) {
    return <Loading />;
  }

  if (error) {
    return (
      <div className="state error">
        <IoAlertCircleOutline className="state-icon" />
        <h3>読み込みに失敗しました</h3>
        <p>{error}</p>
      </div>
    );
  }

  const current = FILTERS.find((f) => f.key === filter)!;
  const inCategory = (d: DocumentRead) =>
    categoryFilter === "all" || (categoryFilter === "none" ? !d.category_id : d.category_id === categoryFilter);
  const shown = docs.filter((d) => current.match(d) && inCategory(d));
  // チラシのカテゴリを開いているときだけ、まとめて削除を出す
  const expired = categories.some((c) => c.id === categoryFilter && c.is_flyer)
    ? expiredFlyers(docs.filter(inCategory))
    : [];
  const countOf = (f: (typeof FILTERS)[number]) => (f.key === "all" || f.key === "read" ? 0 : docs.filter(f.match).length);
  const categoryChips: { key: CategoryFilter; label: string; n: number; icon: string | null; color: string | null }[] = [
    { key: "all", label: "すべて", n: 0, icon: null, color: null },
    ...categories.map((c) => ({
      key: c.id, label: c.name, n: docs.filter((d) => d.category_id === c.id).length, icon: c.icon, color: c.color,
    })),
    { key: "none", label: "未分類", n: docs.filter((d) => !d.category_id).length, icon: "folder", color: "slate" },
  ];

  return (
    <section>
      {/* カテゴリの絞り込み（モバイルと同じく状態の絞り込みより上） */}
      {categories.length > 0 && (
        <div className="filter-chips" style={{ marginBottom: 12 }}>
          {categoryChips.map((c) => (
            <button
              key={c.key}
              className={"filter-chip cat-filter" + (categoryFilter === c.key ? " active" : "")}
              onClick={() => setCategoryFilter(c.key)}
            >
              {c.key === "all" ? (
                <span className="cat-icon" style={{ width: 22, height: 22, fontSize: 13 }}><ALL_ICON /></span>
              ) : (
                <CategoryIcon icon={c.icon} color={c.color} size={22} />
              )}
              {c.label}
              {c.n > 0 && <span className="filter-count">{c.n}</span>}
            </button>
          ))}
        </div>
      )}
      {/* 未読/重要/期限 のフィルタ と リスト/サムネイル の切替（モバイルと同じ） */}
      <div className="listbar">
        <div className="filter-chips">
          {FILTERS.map((f) => {
            const n = countOf(f);
            return (
              <button
                key={f.key}
                className={"filter-chip" + (filter === f.key ? " active" : "")}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
                {n > 0 && <span className="filter-count">{n}</span>}
              </button>
            );
          })}
        </div>
        <div style={{ flex: 1 }} />
        <button
          className="icon-btn"
          onClick={() => setView(view === "list" ? "grid" : "list")}
          title={view === "list" ? "サムネイル表示" : "リスト表示"}
          aria-label={view === "list" ? "サムネイル表示" : "リスト表示"}
        >
          {view === "list" ? <IoGridOutline /> : <IoListOutline />}
        </button>
      </div>
      {expired.length > 0 && (
        <div className="clean-bar">
          <span>期限切れのチラシ {expired.length}件</span>
          <button className="btn btn-sm btn-danger" onClick={() => onClean(expired)} disabled={cleaning}>
            <IoTrashOutline />
            {cleaning ? "削除中…" : "まとめて削除"}
          </button>
        </div>
      )}
      {docs.length === 0 ? (
        <div className="card">
          <div className="state">
            <IoFileTrayOutline className="state-icon" />
            <h3>ドキュメントがありません</h3>
            <p>モバイルアプリで紙資料を撮影・取り込みすると、ここに一覧表示されます。</p>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <div className="state">
          <IoFileTrayOutline className="state-icon" />
          <p>該当する紙がありません。</p>
        </div>
      ) : view === "grid" ? (
        <div className="thumb-grid">
          {shown.map((d) => (
            <div key={d.id} className="thumb-card" title={d.title} onClick={() => setViewerDoc(d)}>
              <DocThumb id={d.id} />
              {!d.is_read && <span className="thumb-unread" />}
              {d.importance === "high" && (
                <span className="thumb-important">
                  <ImportanceBadge importance={d.importance} />
                </span>
              )}
              <div className={"thumb-cap" + (d.is_read ? "" : " unread")}>{d.title}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="doc-rows">
          {shown.map((d) => (
            // 行をクリックするとビューア。右のボタンは家族・対応と（管理者・所有者のみ）編集・履歴・権限、
            // （削除できる人のみ）削除
            <div key={d.id} className={"doc-row" + (d.is_read ? "" : " unread")} onClick={() => setViewerDoc(d)}>
              <div className="doc-row-thumb">
                <DocThumb id={d.id} />
                {!d.is_read && <span className="doc-row-unread" />}
              </div>
              <div className="doc-row-body">
                <div className="doc-row-title">{d.title}</div>
                {(d.category || d.tags?.length > 0 || d.importance === "high" || d.deadline) && (
                  <div className="chips doc-row-chips">
                    <ImportanceBadge importance={d.importance} />
                    <DeadlineChip deadline={d.deadline} />
                    <CategoryChip doc={d} />
                    {d.tags?.map((t) => (
                      <span key={t} className="chip">#{t}</span>
                    ))}
                  </div>
                )}
                <div className="doc-row-meta">
                  {d.family_total > 1 && (
                    <span className={"family-count" + (d.family_confirmed < d.family_total ? " pending" : "")}>
                      家族 {d.family_confirmed}/{d.family_total} 確認
                    </span>
                  )}
                  {d.ocr_status !== "done" && <OcrBadge status={d.ocr_status} />}
                  <span>{d.storage_location === "onprem" ? "オンプレ" : "クラウド"}</span>
                  <span>{new Date(d.created_at).toLocaleString("ja-JP")}</span>
                  {d.auto_delete_on && <span>{formatMonthDay(d.auto_delete_on)} に自動で削除</span>}
                </div>
              </div>
              <div className="doc-row-actions" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" onClick={() => setFamilyDoc(d)} title="家族・対応" aria-label="家族・対応">
                  <IoPeopleOutline />
                </button>
                {canManage(d) && (
                  <>
                    <button className="icon-btn" onClick={() => setEditDoc(d)} title="編集" aria-label="編集">
                      <IoCreateOutline />
                    </button>
                    <button className="icon-btn" onClick={() => setVersionsDoc(d)} title="履歴" aria-label="履歴">
                      <IoTimeOutline />
                    </button>
                    <button className="icon-btn" onClick={() => setAclDoc(d)} title="権限設定" aria-label="権限設定">
                      <IoLockClosedOutline />
                    </button>
                  </>
                )}
                {d.can_delete && (
                  <button className="icon-btn" onClick={() => onDelete(d)} title="削除" aria-label="削除">
                    <IoTrashOutline />
                  </button>
                )}
              </div>
              <IoChevronForward className="doc-row-chevron" />
            </div>
          ))}
        </div>
      )}

      {aclDoc && <PermissionsModal doc={aclDoc} onClose={() => setAclDoc(null)} />}
      {familyDoc && (
        <FamilyModal
          doc={familyDoc}
          onClose={() => {
            setFamilyDoc(null);
            reload(); // 自分の対応・既読を一覧に反映
          }}
        />
      )}
      {viewerDoc && (
        <ViewerModal
          doc={viewerDoc}
          onDelete={viewerDoc.can_delete ? () => onDelete(viewerDoc) : undefined}
          onClose={() => {
            setViewerDoc(null);
            reload(); // 閲覧で既読化されたバッジを反映（モバイルは画面フォーカス時に再取得）
          }}
        />
      )}
      {editDoc && (
        <EditDocModal
          doc={editDoc}
          categories={categories}
          onClose={() => setEditDoc(null)}
          onSaved={() => {
            setEditDoc(null);
            reload();
          }}
        />
      )}
      {versionsDoc && <VersionsModal doc={versionsDoc} onClose={() => setVersionsDoc(null)} />}
    </section>
  );
}

// メタデータ/タグ/OCRテキスト編集 (F-16/F-17)
function EditDocModal({
  doc,
  categories,
  onClose,
  onSaved,
}: {
  doc: DocumentRead;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(doc.title);
  // カテゴリで見られる人が決まる（"" = 未分類）
  const [categoryId, setCategoryId] = useState(doc.category_id ?? "");
  const picked = categories.find((c) => c.id === categoryId);
  const [docType, setDocType] = useState(doc.document_type ?? "");
  const [sensitivity, setSensitivity] = useState(doc.sensitivity);
  const [tagsText, setTagsText] = useState((doc.tags ?? []).join(", "));
  // 文書解析の結果（重要度・期限・対象）。変えたときだけ手動修正として保存する
  const [importance, setImportance] = useState<Importance | "">(doc.importance ?? "");
  const [deadline, setDeadline] = useState(doc.deadline ?? "");
  const [audience, setAudience] = useState(doc.audience ?? "");
  const [ocrText, setOcrText] = useState<string>("");
  // 読み込めた元のOCRテキスト。null の間（未取得/取得失敗）は ocr_text を送らない
  const [ocrOriginal, setOcrOriginal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ocrLoaded = ocrOriginal !== null;

  // OCRテキストは詳細取得で読み込む（一覧には含めていないため）
  useEffect(() => {
    getDocument(doc.id)
      .then((d) => {
        setOcrText(d.ocr_text ?? "");
        setOcrOriginal(d.ocr_text ?? "");
      })
      .catch(() => {});
  }, [doc.id]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await updateDocument(doc.id, {
        title: title.trim() || doc.title,
        category_id: categoryId || null,
        document_type: docType.trim() || null,
        sensitivity,
        tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
        // 手動修正したときだけ送る（未変更で送ると再OCR等の結果を上書きしうるため）
        ocr_text: ocrLoaded && ocrText !== ocrOriginal ? ocrText : undefined,
      });
      const insightChanged =
        (importance || null) !== doc.importance ||
        (deadline || null) !== doc.deadline ||
        (audience.trim() || null) !== doc.audience;
      if (insightChanged) {
        await updateInsight(doc.id, {
          ...(importance ? { importance } : {}),
          deadline: deadline || null,
          audience: audience.trim() || null,
        });
      }
      onSaved();
    } catch (e: any) {
      setError(apiErrorMessage(e, "保存に失敗しました（編集権限が必要です）。"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <h2>ドキュメントを編集</h2>
        {error && <div className="login-error">{error}</div>}
        <label className="field">
          <span>タイトル</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>カテゴリ</span>
            <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">未分類</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}（{VISIBILITY_LABEL[c.visibility]}）
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>書類種別</span>
            <input className="input" value={docType} onChange={(e) => setDocType(e.target.value)} />
          </label>
          <label className="field">
            <span>機密度</span>
            <select className="select" value={sensitivity} onChange={(e) => setSensitivity(e.target.value)}>
              <option value="public">公開</option>
              <option value="internal">社内</option>
              <option value="confidential">機密（オンプレ保存）</option>
            </select>
          </label>
        </div>
        <p className="muted" style={{ marginTop: -6, fontSize: 13 }}>
          見られる人: {VISIBILITY_HELP[picked?.visibility ?? "family"]}
        </p>
        <div className="field-row">
          <label className="field">
            <span>重要度</span>
            <select className="select" value={importance} onChange={(e) => setImportance(e.target.value as Importance)}>
              {!importance && <option value="">（解析前）</option>}
              {(Object.keys(IMPORTANCE_LABEL) as Importance[]).map((k) => (
                <option key={k} value={k}>{IMPORTANCE_LABEL[k]}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>期限</span>
            <input className="input" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </label>
          <label className="field">
            <span>対象</span>
            <input className="input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="保護者 など" />
          </label>
        </div>
        <label className="field">
          <span>タグ（カンマ区切り）</span>
          <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="契約, 2026年度, 経理" />
        </label>
        <label className="field">
          <span>OCRテキスト（手動修正）</span>
          <textarea
            className="input"
            rows={8}
            value={ocrText}
            onChange={(e) => setOcrText(e.target.value)}
            placeholder={ocrLoaded ? "" : "読み込み中…"}
            style={{ fontFamily: "monospace", resize: "vertical" }}
          />
        </label>
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={saving}>キャンセル</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "保存中…" : "保存して再索引"}
          </button>
        </div>
      </div>
    </div>
  );
}

// バージョン履歴 (F-19)
function VersionsModal({ doc, onClose }: { doc: DocumentRead; onClose: () => void }) {
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listVersions(doc.id)
      .then(setVersions)
      .catch(() => setError("履歴の取得に失敗しました。"))
      .finally(() => setLoading(false));
  }, [doc.id]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>バージョン履歴</h2>
        <p style={{ color: "var(--text-muted)", marginTop: -4 }}>
          {doc.title}（現在 v{doc.version}）
        </p>
        {error && <div className="login-error">{error}</div>}
        {loading ? (
          <Loading label="" />
        ) : versions.length === 0 ? (
          <p style={{ color: "var(--text-subtle)" }}>
            差し替え履歴はありません。APIで差し替え（新バージョン登録）すると履歴が残ります。
          </p>
        ) : (
          <div className="acl-list">
            {versions.map((v) => (
              <div className="acl-row" key={v.id}>
                <div className="acl-user">
                  <strong>v{v.version}</strong>
                  <span>{v.page_count}ページ・{v.file_format}{v.note ? `・${v.note}` : ""}</span>
                </div>
                <span style={{ color: "var(--text-muted)", fontSize: 13 }}>
                  {new Date(v.created_at).toLocaleString("ja-JP")}
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="modal-actions">
          <button className="btn btn-primary" onClick={onClose}>閉じる</button>
        </div>
      </div>
    </div>
  );
}

const LEVELS: { value: PermissionLevel | "none"; label: string }[] = [
  { value: "none", label: "権限なし" },
  { value: "view", label: "閲覧のみ" },
  { value: "edit", label: "編集可" },
  { value: "delete", label: "削除可" },
];

// ドキュメント単位ACL の設定 (F-36, F-37)
function PermissionsModal({ doc, onClose }: { doc: DocumentRead; onClose: () => void }) {
  const [users, setUsers] = useState<User[]>([]);
  // userId -> level（"none" は未付与）
  const [levels, setLevels] = useState<Record<string, PermissionLevel | "none">>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([listUsers(), listPermissions(doc.id)])
      .then(([us, perms]) => {
        setUsers(us);
        const map: Record<string, PermissionLevel | "none"> = {};
        us.forEach((u) => (map[u.id] = "none"));
        perms.forEach((p) => (map[p.user_id] = p.level));
        setLevels(map);
      })
      .catch(() => setError("権限情報の取得に失敗しました（管理者または所有者のみ操作できます）。"))
      .finally(() => setLoading(false));
  }, [doc.id]);

  async function change(userId: string, next: PermissionLevel | "none") {
    const prev = levels[userId] ?? "none";
    setLevels((m) => ({ ...m, [userId]: next }));
    setSavingId(userId);
    try {
      if (next === "none") {
        await removePermission(doc.id, userId);
      } else {
        await upsertPermission(doc.id, userId, next);
      }
    } catch (e: any) {
      setLevels((m) => ({ ...m, [userId]: prev })); // ロールバック
      alert(apiErrorMessage(e, "権限の更新に失敗しました。"));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>権限設定</h2>
        <p style={{ color: "var(--text-muted)", marginTop: -4 }}>{doc.title}</p>
        <p style={{ color: "var(--text-subtle)", fontSize: 13 }}>
          所有者と管理者は常にフル権限です。ここでは他ユーザーのアクセスを設定します。
        </p>
        {doc.category_visibility === "owner" && (
          <p style={{ color: "var(--text-subtle)", fontSize: 13 }}>
            カテゴリ「{doc.category}」（本人だけ）の書類は、ここで共有しても登録した本人以外は見られません。
          </p>
        )}
        {doc.category_visibility === "adults" && (
          <p style={{ color: "var(--text-subtle)", fontSize: 13 }}>
            カテゴリ「{doc.category}」（子供以外）の書類は、子供の印が付いた人に共有しても見られません。
          </p>
        )}

        {error && <div className="login-error">{error}</div>}
        {loading ? (
          <Loading label="" />
        ) : (
          <div className="acl-list">
            {users
              .filter((u) => u.id !== doc.owner_id)
              .map((u) => (
                <div className="acl-row" key={u.id}>
                  <div className="acl-user">
                    <strong>{u.name}</strong>
                    <span>{u.email}</span>
                  </div>
                  <select
                    className="select"
                    value={levels[u.id] ?? "none"}
                    disabled={savingId === u.id}
                    onChange={(e) => change(u.id, e.target.value as PermissionLevel | "none")}
                  >
                    {LEVELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            {users.filter((u) => u.id !== doc.owner_id).length === 0 && (
              <p style={{ color: "var(--text-subtle)" }}>付与できる他ユーザーがいません。</p>
            )}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn btn-primary" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
