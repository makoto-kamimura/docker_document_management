import { daysUntil, type DocumentRead } from "./api/client";

// 「まとめて削除」の対象: 期限を過ぎたチラシのうち、自分が削除できるもの。
// 期限を読み取れなかったチラシは入れない（まだ使えるかもしれないため）
export function expiredFlyers(docs: DocumentRead[]): DocumentRead[] {
  return docs.filter((d) => d.is_flyer && d.can_delete && !!d.deadline && daysUntil(d.deadline) < 0);
}

// 確認のダイアログに出す題名の一覧（多いときは残りの件数だけ）
export function titleList(docs: DocumentRead[], max = 5): string {
  const lines = docs.slice(0, max).map((d) => `・${d.title}`);
  if (docs.length > max) lines.push(`ほか ${docs.length - max}件`);
  return lines.join("\n");
}
