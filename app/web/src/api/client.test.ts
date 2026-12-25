import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, apiErrorMessage, clearToken, daysUntil, formatMonthDay, getToken, isAuthenticated, listDocuments, login, setToken } from "./client";

let sent: InternalAxiosRequestConfig[];
let respond: (path: string) => { status: number; data?: unknown };

/** サーバーの代わり。4xx・5xx は、本物と同じく例外にする */
const adapter: AxiosAdapter = async (config) => {
  sent.push(config);
  const { status, data } = respond(config.url ?? "");
  const response = { status, data: data ?? {}, statusText: "", headers: {}, config };
  if (status >= 400) throw new AxiosError("error", undefined, config, null, response);
  return response;
};

beforeEach(() => {
  sent = [];
  respond = () => ({ status: 200, data: [] });
  api.defaults.adapter = adapter;
  window.history.replaceState(null, "", "/login"); // ログイン画面にいれば、401 でも画面を移さない
});
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe("トークン", () => {
  it("ログインすると残し、次の要求から付ける", async () => {
    respond = (path) => (path === "/auth/login" ? { status: 200, data: { access_token: "t1" } } : { status: 200, data: [] });
    await login("a@example.com", "p&w");
    expect(String(sent[0].data)).toBe("username=a%40example.com&password=p%26w");
    expect(getToken()).toBe("t1");
    await listDocuments();
    expect(sent[1].headers.Authorization).toBe("Bearer t1");
  });

  it("切れていたら (401) 消す。ログインの失敗では何もしない", async () => {
    setToken("old");
    respond = () => ({ status: 401 });
    await expect(listDocuments()).rejects.toMatchObject({ response: { status: 401 } });
    expect(isAuthenticated()).toBe(false);
    await expect(login("a", "b")).rejects.toBeInstanceOf(AxiosError);
    expect(getToken()).toBeNull();
  });

  it("以前の版が残した値も、ログアウトで消す", () => {
    localStorage.setItem("active_tenant", "x");
    clearToken();
    expect(localStorage.length).toBe(0);
  });
});

describe("表示", () => {
  it("エラーは API の理由を出し、なければ決まった文にする", () => {
    expect(apiErrorMessage({ response: { data: { detail: "権限がありません" } } }, "失敗")).toBe("権限がありません");
    expect(apiErrorMessage(new Error("offline"), "失敗")).toBe("失敗");
  });

  it("期限までの日数は、時刻によらず日付で数える", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 23, 30) });
    expect(daysUntil("2026-12-25")).toBe(0);
    expect(daysUntil("2026-12-26")).toBe(1);
    expect(daysUntil("2026-12-20")).toBe(-5);
    expect(formatMonthDay("2026-09-05")).toBe("9/5");
  });
});
