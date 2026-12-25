import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login } from "../api/client";
import { fetchSsoName } from "../api/sso";
import { LoginPage } from "./LoginPage";

vi.mock("../api/client", async (original) => ({ ...(await original<typeof import("../api/client")>()), login: vi.fn() }));
vi.mock("../api/sso", async (original) => ({ ...(await original<typeof import("../api/sso")>()), fetchSsoName: vi.fn() }));

const open = (url = "/login") => render(<MemoryRouter initialEntries={[url]}><LoginPage /></MemoryRouter>);
const submit = () => {
  fireEvent.change(screen.getByLabelText("メールアドレス"), { target: { value: "a@example.com" } });
  fireEvent.change(screen.getByLabelText("パスワード"), { target: { value: "pw" } });
  fireEvent.click(screen.getByRole("button", { name: "サインイン" }));
};

beforeEach(() => void vi.mocked(fetchSsoName).mockResolvedValue(null));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("LoginPage", () => {
  it("失敗したら API の理由を出し、もう一度押せる", async () => {
    vi.mocked(login).mockRejectedValue({ response: { data: { detail: "メールアドレスかパスワードが違います" } } });
    open();
    submit();
    await screen.findByText("メールアドレスかパスワードが違います");
    expect(login).toHaveBeenCalledWith("a@example.com", "pw");
    expect((screen.getByRole("button", { name: "サインイン" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("待っている間は押せない", async () => {
    vi.mocked(login).mockReturnValue(new Promise(() => {}));
    open();
    submit();
    await waitFor(() => expect((screen.getByRole("button", { name: "サインイン中…" }) as HTMLButtonElement).disabled).toBe(true));
  });

  it("SSO は使えるときだけ出し、戻ってきた理由を文にする", async () => {
    vi.mocked(fetchSsoName).mockResolvedValue("共通アカウント");
    open("/login?sso_error=cancelled");
    await screen.findByRole("button", { name: "共通アカウント でログイン" });
    screen.getByText("共通アカウント でのログインを中止しました。");
  });
});
