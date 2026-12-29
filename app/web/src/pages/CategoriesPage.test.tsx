import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listCategories, updateCategory, type Category } from "../api/client";
import { CategoriesPage } from "./CategoriesPage";

vi.mock("../api/client", async (original) => ({
  ...(await original<typeof import("../api/client")>()),
  listCategories: vi.fn(),
  updateCategory: vi.fn(),
}));

const flyer: Category = {
  id: "c1", name: "投函チラシ", visibility: "everyone", sort_order: 0, icon: null, color: null,
  is_flyer: true, auto_delete_days: null, created_at: "2026-12-29T00:00:00Z", document_count: 3,
};
const select = () => screen.getByLabelText("投函チラシ の期限切れの自動削除") as HTMLSelectElement;

beforeEach(() => {
  vi.mocked(listCategories).mockResolvedValue([flyer]);
  vi.mocked(updateCategory).mockImplementation(async (_id, patch) => ({ ...flyer, ...patch }) as Category);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("自動削除は、確かめてから始める。やめるときは確かめない", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<CategoriesPage />);
  await screen.findByText("投函チラシ");
  expect(select().value).toBe("");

  fireEvent.change(select(), { target: { value: "7" } });
  expect(confirm.mock.calls[0][0]).toContain("元に戻せません");
  expect(updateCategory).not.toHaveBeenCalled();

  confirm.mockReturnValue(true);
  fireEvent.change(select(), { target: { value: "7" } });
  await waitFor(() => expect(select().value).toBe("7"));
  expect(updateCategory).toHaveBeenCalledWith("c1", { auto_delete_days: 7 });

  fireEvent.change(select(), { target: { value: "" } });
  await waitFor(() => expect(select().value).toBe(""));
  expect(updateCategory).toHaveBeenLastCalledWith("c1", { auto_delete_days: null });
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("チラシではないカテゴリには、自動削除を出さない", async () => {
  render(<CategoriesPage />);
  await screen.findByText("投函チラシ");
  fireEvent.click(screen.getByRole("checkbox", { name: "チラシ" }));
  await waitFor(() => expect(screen.queryByLabelText("投函チラシ の期限切れの自動削除")).toBeNull());
  expect(updateCategory).toHaveBeenCalledWith("c1", { is_flyer: false });
});
