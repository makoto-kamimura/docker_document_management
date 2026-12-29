import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addMark, api, deleteMark, getDocument, listMarks, type DocumentDetail, type Mark } from "../api/client";
import { ViewerModal } from "./DocViewer";

vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  getDocument: vi.fn(),
  listMarks: vi.fn(),
  addMark: vi.fn(),
  deleteMark: vi.fn(),
}));

const mark = (over: Partial<Mark> = {}): Mark => ({
  id: "m1", user_id: "u1", user_name: "はなこ", page: 0, x: 0.25, y: 0.5, label: "欲しい",
  created_at: "2026-12-29T01:00:00Z", can_delete: false, ...over,
});
const detail = (over: Partial<DocumentDetail> = {}) =>
  ({ page_count: 1, file_format: "jpg", ocr_status: "done", ...over }) as DocumentDetail;
const open = () => render(<ViewerModal doc={{ id: "d1", title: "特売" }} onClose={() => {}} />);

beforeEach(() => {
  vi.spyOn(api, "get").mockResolvedValue({ data: new Blob(["img"]) });
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.mocked(getDocument).mockResolvedValue(detail());
  vi.mocked(listMarks).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("画像の印", () => {
  it("クリックした場所を、画像の中の割合で保存する", async () => {
    vi.mocked(addMark).mockImplementation(async (_id, m) => mark({ ...m, id: "new" }));
    open();
    const img = await screen.findByAltText("書類の画像");
    // 200% に拡大し、左上が画面の外に出ている状態
    img.getBoundingClientRect = () => ({ left: -100, top: 50, width: 400, height: 800 }) as DOMRect;

    fireEvent.click(img, { clientX: 0, clientY: 250 });
    expect(screen.queryByLabelText("印のメモ")).toBeNull(); // 「印を付ける」を押すまでは付けない

    fireEvent.click(await screen.findByRole("button", { name: "印を付ける" }));
    fireEvent.click(img, { clientX: 0, clientY: 250 });
    fireEvent.change(screen.getByLabelText("印のメモ"), { target: { value: " 2つ欲しい " } });
    fireEvent.click(screen.getByRole("button", { name: "付ける" }));

    await screen.findByText("2つ欲しい");
    expect(addMark).toHaveBeenCalledWith("d1", { page: 0, x: 0.25, y: 0.25, label: "2つ欲しい" });
  });

  it("画像の上には開いているページの印だけを出し、番号は一覧とそろえる", async () => {
    vi.mocked(getDocument).mockResolvedValue(detail({ page_count: 2 }));
    vi.mocked(listMarks).mockResolvedValue([mark(), mark({ id: "m2", page: 1, label: "行きたい" })]);
    open();
    await screen.findByAltText("書類の画像");
    await screen.findByText("行きたい");
    const pins = () => [...document.querySelectorAll(".mark-pin")].map((e) => e.textContent);
    expect(pins()).toEqual(["1"]);
    fireEvent.click(screen.getByText("行きたい"));
    await waitFor(() => expect(pins()).toEqual(["2"]));
  });

  it("消せる印にだけ、消すボタンを出す", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(deleteMark).mockResolvedValue();
    vi.mocked(listMarks).mockResolvedValue([mark(), mark({ id: "m2", label: "行きたい", can_delete: true })]);
    open();
    await screen.findByText("行きたい");
    expect(screen.queryByRole("button", { name: "印 1 を消す" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "印 2 を消す" }));
    await waitFor(() => expect(screen.queryByText("行きたい")).toBeNull());
    expect(deleteMark).toHaveBeenCalledWith("d1", "m2");
  });

  it.each([{ file_format: "pdf" }, { ocr_status: "processing" }])("%o の書類には付けられない", async (over) => {
    vi.mocked(getDocument).mockResolvedValue(detail(over));
    open();
    await screen.findByAltText("書類の画像");
    await waitFor(() => expect(getDocument).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "印を付ける" })).toBeNull();
  });
});
