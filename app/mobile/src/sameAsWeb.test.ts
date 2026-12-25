/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import webLocalSearch from "../../web/src/localSearch.ts?raw";
import localSearch from "./localSearch.ts?raw";

/** コメントと空白を除いた中身 */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/\s+/g, " ").trim();

// 入力中の絞り込みは、Web とモバイルに同じ内容で置く。片方だけ直したときに気づけるようにする。
// 動きのテストは app/web/src/localSearch.test.ts にある
describe("Web と同じ内容", () => {
  it("localSearch.ts", () => {
    expect(code(localSearch).length).toBeGreaterThan(500);
    expect(code(localSearch)).toBe(code(webLocalSearch));
  });
});
