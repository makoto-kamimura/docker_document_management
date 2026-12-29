import { describe, expect, it } from "vitest";
import { imageFileName, imageType, pointToRatio, sortMarks } from "./pageImage";

describe("押した場所 → 画像の中の割合", () => {
  // 400×800 の枠に、300×600 に収めた画像。左右に 50、上下に 100 の余白がある
  const view = { boxW: 400, boxH: 800, fitW: 300, fitH: 600, scale: 1, tx: 0, ty: 0 };

  it("等倍", () => {
    expect(pointToRatio(200, 400, view)).toEqual({ x: 0.5, y: 0.5 });
    expect(pointToRatio(50, 100, view)).toEqual({ x: 0, y: 0 });
    expect(pointToRatio(350, 700, view)).toEqual({ x: 1, y: 1 });
  });

  it("余白を押したら付けない", () => {
    expect(pointToRatio(49, 400, view)).toBeNull();
    expect(pointToRatio(200, 701, view)).toBeNull();
    expect(pointToRatio(200, 400, { ...view, fitW: 0 })).toBeNull();
  });

  it("拡大・移動していても、画像の同じ場所を指す", () => {
    const [x, y, scale, tx, ty] = [0.2, 0.7, 2.5, 60, -90];
    // ImageViewer と同じ置き方（中央を基準に拡大してから移動）で、画面の座標を求める
    const px = 200 + (x - 0.5) * 300 * scale + tx;
    const py = 400 + (y - 0.5) * 600 * scale + ty;
    const at = pointToRatio(px, py, { ...view, scale, tx, ty });
    expect(at?.x).toBeCloseTo(x);
    expect(at?.y).toBeCloseTo(y);
  });
});

it("印は、ページ順・付けた順に並べる", () => {
  const m = (id: string, page: number, created_at: string) => ({ id, page, created_at });
  const sorted = sortMarks([m("c", 1, "2026-12-29T01:00"), m("b", 0, "2026-12-29T03:00"), m("a", 0, "2026-12-29T02:00")]);
  expect(sorted.map((x) => x.id)).toEqual(["a", "b", "c"]);
});

describe("送る画像のファイル", () => {
  it("種類は中身で見分ける", () => {
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).mimeType).toBe("image/png");
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff]))).toEqual({ ext: "jpeg", mimeType: "image/jpeg", UTI: "public.jpeg" });
  });

  it("題名をファイル名にする。使えない文字は除く", () => {
    expect(imageFileName("歳末セール", 0, "jpeg")).toBe("歳末セール_1.jpeg");
    expect(imageFileName("12/29(火) 〜 50%OFF: A\\B", 1, "png")).toBe("12 29(火) 〜 50 OFF A B_2.png");
    expect(imageFileName(" ../ ", 0, "jpeg")).toBe("書類_1.jpeg");
    expect(imageFileName("🍎".repeat(60), 0, "jpeg")).toBe(`${"🍎".repeat(40)}_1.jpeg`);
  });
});
