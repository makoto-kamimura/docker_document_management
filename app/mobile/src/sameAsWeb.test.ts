/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import webFlyers from "../../web/src/flyers.ts?raw";
import webLocalSearch from "../../web/src/localSearch.ts?raw";
import flyers from "./flyers.ts?raw";
import localSearch from "./localSearch.ts?raw";

/** コメントと空白を除いた中身 */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/\s+/g, " ").trim();

// 入力中の絞り込みと、期限切れのチラシの見分けは、Web とモバイルに同じ内容で置く。片方だけ直したときに
// 気づけるようにする。動きのテストは app/web/src/localSearch.test.ts と app/mobile/src/flyers.test.ts にある
describe("Web と同じ内容", () => {
  it("localSearch.ts", () => {
    expect(code(localSearch).length).toBeGreaterThan(500);
    expect(code(localSearch)).toBe(code(webLocalSearch));
  });
  it("flyers.ts", () => {
    expect(code(flyers).length).toBeGreaterThan(200);
    expect(code(flyers)).toBe(code(webFlyers));
  });
});
