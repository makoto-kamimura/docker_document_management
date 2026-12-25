import { beforeEach, describe, expect, it, vi } from "vitest";
import { uploadDocument } from "./api/client";
import { enqueueUpload, flushQueue, pendingCount } from "./offline";

const h = vi.hoisted(() => ({ store: new Map<string, string>(), files: new Set<string>(), copyFails: false }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => h.store.get(k) ?? null,
    setItem: async (k: string, v: string) => void h.store.set(k, v),
  },
}));
vi.mock("expo-file-system", () => {
  class Directory { uri: string; constructor(...parts: string[]) { this.uri = parts.join("/"); } create() {} }
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/"); }
    get exists() { return h.files.has(this.uri); }
    async copy(dest: File) { if (h.copyFails) throw new Error("コピーできません"); h.files.add(dest.uri); }
    delete() { h.files.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: "doc" } };
});
vi.mock("./api/client", () => ({ uploadDocument: vi.fn() }));

const upload = vi.mocked(uploadDocument);
const jpg = { uri: "cache/a.jpg", name: "a.jpg", type: "image/jpeg" };
const pdf = { uri: "cache/b.pdf", name: "b.pdf", type: "application/pdf" };
const enqueue = (title: string, pages = [jpg]) => enqueueUpload(title, pages, "scan" as never, "c1");

beforeEach(() => {
  h.store.clear();
  h.files.clear();
  h.copyFails = false;
  upload.mockReset();
});

describe("オフラインの登録の再送", () => {
  it("ページを端末に残し、元の名前と種類のまま送る。送れたら消す", async () => {
    await enqueue("保険証券", [jpg, pdf]);
    expect(h.files.size).toBe(2);
    await expect(flushQueue()).resolves.toMatchObject({ sent: 1, remaining: 0 });
    const [title, pages, , categoryId] = upload.mock.calls[0];
    expect([title, categoryId]).toEqual(["保険証券", "c1"]);
    expect(pages.map((p) => [p.name, p.type])).toEqual([["a.jpg", "image/jpeg"], ["b.pdf", "application/pdf"]]);
    expect(pages[1].uri).toMatch(/\.pdf$/);
    expect(h.files.size).toBe(0);
    await expect(pendingCount()).resolves.toBe(0);
  });

  it("途中で失敗したら止め、送れていない分を順番のまま残す", async () => {
    await enqueue("1");
    await enqueue("2");
    await enqueue("3");
    upload.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error("offline"));
    await expect(flushQueue()).resolves.toMatchObject({ sent: 1, remaining: 2, error: new Error("offline") });
    upload.mockReset();
    await flushQueue();
    expect(upload.mock.calls.map((c) => c[0])).toEqual(["2", "3"]);
  });

  it("1 件目で失敗したら、何も減らさない", async () => {
    await enqueue("1");
    upload.mockRejectedValue(new Error("offline"));
    await expect(flushQueue()).resolves.toMatchObject({ sent: 0, remaining: 1 });
    await expect(pendingCount()).resolves.toBe(1);
  });

  it("端末に写せないページは、元の場所のまま積む", async () => {
    h.copyFails = true;
    await enqueue("1");
    await flushQueue();
    expect(upload.mock.calls[0][1][0].uri).toBe("cache/a.jpg");
  });

  it("以前の形で残っていた分も送る", async () => {
    h.store.set("dms_pending_uploads", JSON.stringify([{ id: "x", title: "旧", mode: "scan", files: ["doc/x.jpg"], createdAt: 0 }]));
    await flushQueue();
    expect(upload).toHaveBeenCalledWith("旧", [{ uri: "doc/x.jpg", name: "page_0.jpg", type: "image/jpeg" }], "scan", null);
  });
});
