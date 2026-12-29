import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DocumentRead } from "./api/client";
import { expiredFlyers, titleList } from "./flyers";

vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));

const doc = (id: string, over: Partial<DocumentRead> = {}) =>
  ({ id, title: id, is_flyer: true, can_delete: true, deadline: "2026-12-28", ...over }) as DocumentRead;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T00:30:00+09:00"));
});
afterEach(() => vi.useRealTimers());

it("期限を過ぎた、自分が消せるチラシだけをまとめて削除の対象にする", () => {
  const docs = [
    doc("期限切れ"),
    doc("今日まで", { deadline: "2026-12-29" }),
    doc("期限が読めない", { deadline: null }),
    doc("消せない", { can_delete: false }),
    doc("チラシではない", { is_flyer: false }),
  ];
  expect(expiredFlyers(docs).map((d) => d.id)).toEqual(["期限切れ"]);
});

it("題名は5件まで出し、残りは件数だけにする", () => {
  const docs = Array.from({ length: 7 }, (_, i) => doc(`d${i}`));
  expect(titleList(docs).split("\n")).toEqual(["・d0", "・d1", "・d2", "・d3", "・d4", "ほか 2件"]);
  expect(titleList(docs.slice(0, 1))).toBe("・d0");
});
