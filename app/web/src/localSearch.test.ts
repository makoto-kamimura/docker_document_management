import { describe, expect, it } from "vitest";
import type { DocumentRead } from "./api/client";
import { buildLocalIndex, filterLocally, normalizeForMatch } from "./localSearch";

const doc = (title: string, over: Partial<DocumentRead> = {}) =>
  ({ id: title, title, tags: [], category: null, document_type: null, ...over }) as unknown as DocumentRead;
const titles = (docs: DocumentRead[], query: string) => filterLocally(buildLocalIndex(docs), query).map((h) => h.doc.title);

describe("入力中の絞り込み", () => {
  it("全角半角・大文字小文字・カタカナとひらがなを同じに扱う", () => {
    expect(normalizeForMatch("ﾁﾗｼＡ")).toBe("ちらしa");
    expect(titles([doc("スーパーのチラシ")], "ちらし")).toHaveLength(1);
  });

  it("空白で区切った語を、別々の項目に当ててもよい。1 つでも外れたら出さない", () => {
    const docs = [doc("保険証券", { category: "家計", tags: ["2026"] as never }), doc("保険の案内")];
    expect(titles(docs, "保険 家計")).toEqual(["保険証券"]);
    expect(titles(docs, "保険　2026")).toEqual(["保険証券"]);
  });

  it("タイトルに当たったものを先に出し、その中の順は変えない", () => {
    const docs = [doc("A", { category: "学校" }), doc("学校だより 1"), doc("学校だより 2")];
    const hits = filterLocally(buildLocalIndex(docs), "学校");
    expect(hits.map((h) => [h.doc.title, h.matchedIn])).toEqual([["学校だより 1", "title"], ["学校だより 2", "title"], ["A", "category"]]);
  });

  it("何も入力していなければ出さない", () => {
    expect(titles([doc("A")], " 　")).toEqual([]);
  });
});
