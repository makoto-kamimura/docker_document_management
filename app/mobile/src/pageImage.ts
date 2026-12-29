// 書類のページ画像の計算（印の位置・送るときのファイル名）。画面を描かずにテストできるよう分けてある

// 印は、ページ画像の左上を 0、右下を 1 とした割合で保存する（端末の大きさや拡大に左右されない）。
// 全画面表示で押した点 (px, py) を、枠・画像・拡大の状態から割合に直す。画像の外を押したら null。
// 画像は枠の中央に置き、中央を基準に scale 倍して (tx, ty) だけ動かしている（ImageViewer と同じ）
export function pointToRatio(
  px: number,
  py: number,
  view: { boxW: number; boxH: number; fitW: number; fitH: number; scale: number; tx: number; ty: number }
): { x: number; y: number } | null {
  "worklet";
  const { boxW, boxH, fitW, fitH, scale, tx, ty } = view;
  if (fitW <= 0 || fitH <= 0 || scale <= 0) return null;
  const x = (px - boxW / 2 - tx) / scale / fitW + 0.5;
  const y = (py - boxH / 2 - ty) / scale / fitH + 0.5;
  return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
}

// 印の並び（ページ順、付けた順。API と同じ）。番号はこの並びで付け、画像の上と一覧で同じにする
export function sortMarks<T extends { page: number; created_at: string }>(marks: T[]): T[] {
  return [...marks].sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
}

// 画像の種類を先頭のバイトで見分ける（白黒モードは PNG で保存されていて、API の種類の表示とは違う）。
// 拡張子は、iOS が種類ごとに決めているもの（jpeg / png）にそろえる。違うと「題名.jpg.jpeg」になる
export function imageType(bytes: Uint8Array): { ext: string; mimeType: string; UTI: string } {
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  return png
    ? { ext: "png", mimeType: "image/png", UTI: "public.png" }
    : { ext: "jpeg", mimeType: "image/jpeg", UTI: "public.jpeg" };
}

// 題名からファイル名を作る。ファイル名に使えない文字は除く
export function imageFileName(title: string, page: number, ext: string): string {
  // 絵文字の途中で切らないよう、文字の単位で数える
  const safe = Array.from(title.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim())
    .slice(0, 40)
    .join("")
    .replace(/^\.+/, "")
    .trim();
  return `${safe || "書類"}_${page + 1}.${ext}`;
}
