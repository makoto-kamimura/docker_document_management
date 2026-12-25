import { useEffect, useRef, useState } from "react";
import {
  apiErrorMessage,
  exportLogs,
  listLogs,
  LOG_ACTION_LABEL,
  type AccessLogRead,
  type LogAction,
  type LogFilter,
} from "../api/client";

const PAGE = 100;

// "YYYY-MM-DD" を、この端末の時刻でのその日の 0 時にする（days を足せる）
function startOfDay(date: string, days = 0): string | undefined {
  if (!date) return undefined;
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d + days).toISOString();
}

// 閲覧記録の検索と CSV (F-30, F-31)。見られる書類の分だけが出る（API が絞る）
export function LogsPage() {
  const [q, setQ] = useState("");
  const [action, setAction] = useState<LogAction | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [items, setItems] = useState<AccessLogRead[]>([]);
  const [total, setTotal] = useState(0);
  // 最後に検索した条件。「さらに表示」と CSV は、入力中の値ではなくこれを使う
  const [applied, setApplied] = useState<LogFilter>({});
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 遅れて届いた古い結果で上書きしない
  const latest = useRef(0);

  async function load(filter: LogFilter, offset: number) {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const page = await listLogs({ ...filter, limit: PAGE, offset });
      if (id !== latest.current) return;
      setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]));
      setTotal(page.total);
      setApplied(filter);
    } catch (e) {
      if (id === latest.current) setError(apiErrorMessage(e, "閲覧記録の取得に失敗しました。"));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }

  useEffect(() => {
    load({}, 0);
  }, []);

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    load(
      {
        q: q.trim() || undefined,
        action: action || undefined,
        since: startOfDay(from),
        until: startOfDay(to, 1), // 終わりの日も含める
      },
      0,
    );
  }

  async function onExport() {
    setExporting(true);
    setError(null);
    try {
      await exportLogs(applied);
    } catch (e) {
      setError(apiErrorMessage(e, "CSV の書き出しに失敗しました。"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <section>
      <form className="toolbar" style={{ flexWrap: "wrap", justifyContent: "flex-start" }} onSubmit={onSearch}>
        <input
          className="input"
          style={{ flex: "1 1 220px", width: "auto" }}
          type="search"
          value={q}
          maxLength={200}
          onChange={(e) => setQ(e.target.value)}
          placeholder="書類のタイトル・名前・メールアドレス"
          aria-label="書類のタイトル・名前・メールアドレス"
        />
        <select
          className="select"
          value={action}
          onChange={(e) => setAction(e.target.value as LogAction | "")}
          aria-label="操作"
        >
          <option value="">すべての操作</option>
          {(Object.keys(LOG_ACTION_LABEL) as LogAction[]).map((a) => (
            <option key={a} value={a}>
              {LOG_ACTION_LABEL[a]}
            </option>
          ))}
        </select>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input
            className="select"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="この日から"
          />
          〜
          <input
            className="select"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            aria-label="この日まで"
          />
        </span>
        <button className="btn btn-primary" type="submit" disabled={loading}>
          検索
        </button>
        <button className="btn" style={{ whiteSpace: "nowrap" }} type="button" disabled={exporting || loading || total === 0} onClick={onExport}>
          {exporting ? "書き出し中…" : "CSV で書き出す"}
        </button>
      </form>

      {error && <div className="login-error">{error}</div>}

      <p style={{ marginBottom: 8 }}>{loading && items.length === 0 ? "読み込み中…" : `${total.toLocaleString()} 件`}</p>

      {items.length > 0 && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>日時</th>
                <th>操作</th>
                <th>書類</th>
                <th>名前</th>
                <th>メールアドレス</th>
              </tr>
            </thead>
            <tbody>
              {items.map((l) => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(l.operated_at).toLocaleString("ja-JP")}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{LOG_ACTION_LABEL[l.action] ?? l.action}</td>
                  <td className="cell-title">{l.document_title}</td>
                  <td>{l.user_name}</td>
                  <td>{l.user_email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {items.length < total && (
        <div style={{ textAlign: "center", marginTop: 16 }}>
          <button className="btn" disabled={loading} onClick={() => load(applied, items.length)}>
            {loading ? "読み込み中…" : "さらに表示"}
          </button>
        </div>
      )}
    </section>
  );
}
