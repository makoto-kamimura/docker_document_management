// 読み込み中の表示。label を空にすると、回る印だけを出す
export function Loading({ label = "読み込み中…" }: { label?: string }) {
  return (
    <div className="state">
      <div className="spinner" />
      {label && <p>{label}</p>}
    </div>
  );
}
