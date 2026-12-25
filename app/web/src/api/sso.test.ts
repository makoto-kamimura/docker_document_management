import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToken, setToken } from "./client";
import { completeSso } from "./sso";

const fetchMock = vi.fn<typeof fetch>();
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
/** このタブで始めた流れを保存する（startSso と同じ形） */
const started = (mode: "login" | "link", at = Date.now()) =>
  sessionStorage.setItem("dms-sso-pkce", JSON.stringify({ mode, verifier: "v", at }));

beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("completeSso", () => {
  it("このタブで始めていない・10 分を過ぎた流れは、交換せずに断る", async () => {
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/login?sso_error=expired");
    started("login", Date.now() - 11 * 60 * 1000);
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/login?sso_error=expired");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ログイン: 結果コードを交換して、トークンを残す。流れは 1 回しか使えない", async () => {
    started("login");
    fetchMock.mockResolvedValue(json(200, { access_token: "t1" }));
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/documents");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ code: "c", code_verifier: "v" });
    expect(getToken()).toBe("t1");
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/login?sso_error=expired");
  });

  it("連携: ログイン中のトークンを添え、トークンは替えない", async () => {
    setToken("mine");
    started("link");
    fetchMock.mockResolvedValue(json(200, { access_token: "other" }));
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/documents?sso=linked");
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer mine");
    expect(getToken()).toBe("mine");
  });

  it("失敗の理由を、始めた画面に渡す", async () => {
    started("link");
    fetchMock.mockResolvedValueOnce(json(409));
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/documents?sso_error=conflict");
    started("login");
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/login?sso_error=failed");
    started("login");
    fetchMock.mockResolvedValueOnce(json(200, {}));
    await expect(completeSso(new URLSearchParams("code=c"))).resolves.toBe("/login?sso_error=failed");
  });
});
