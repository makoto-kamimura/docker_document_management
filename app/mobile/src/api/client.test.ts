import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, apiErrorMessage, clearToken, getMe, isAuthenticated, isTransientError, login, setToken, setUnauthorizedHandler, unregisterPushToken } from "./client";

vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));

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
  api.defaults.adapter = adapter;
});
afterEach(() => {
  clearToken();
  setUnauthorizedHandler(null);
});

describe("トークン", () => {
  it("ログインすると、次の要求から付ける", async () => {
    respond = (path) => ({ status: 200, data: path === "/auth/login" ? { access_token: "t1" } : { id: "1" } });
    await login("a@example.com", "pw");
    await getMe();
    expect(sent[1].headers.Authorization).toBe("Bearer t1");
  });

  it("切れていたら (401) 消して、ログイン画面に戻す。ログインの失敗では戻さない", async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    respond = () => ({ status: 401 });
    await expect(login("a", "b")).rejects.toBeInstanceOf(AxiosError);
    expect(onUnauthorized).not.toHaveBeenCalled();
    setToken("old");
    await expect(getMe()).rejects.toBeInstanceOf(AxiosError);
    expect(isAuthenticated()).toBe(false);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("自分の情報は 1 回だけ取り、別の人でログインし直したら取り直す", async () => {
    respond = () => ({ status: 200, data: { id: String(sent.length) } });
    setToken("a");
    await expect(getMe()).resolves.toEqual({ id: "1" });
    await expect(getMe()).resolves.toEqual({ id: "1" });
    setToken("b");
    await expect(getMe()).resolves.toEqual({ id: "2" });
  });
});

it("プッシュの解除は、直後にログアウトしても、呼んだときの人として送る", async () => {
  respond = () => ({ status: 204 });
  setToken("t1");
  const done = unregisterPushToken("ExponentPushToken[abc]");
  clearToken();
  await done;
  expect(sent[0].headers.Authorization).toBe("Bearer t1");
  expect(sent[0].url).toBe("/push-tokens/ExponentPushToken%5Babc%5D");
});

describe("エラーの見分け", () => {
  it("大きすぎるファイルは、分け方を案内する", () => {
    expect(apiErrorMessage({ response: { status: 413 } }, "失敗")).toContain("何回かに分けて");
    expect(apiErrorMessage({ response: { status: 400, data: { detail: "形式が違います" } } }, "失敗")).toBe("形式が違います");
    expect(apiErrorMessage(new Error("offline"), "失敗")).toBe("失敗");
  });

  it("再送して通る可能性があるのは、応答がないときとサーバーのエラーだけ", () => {
    expect(isTransientError(new Error("offline"))).toBe(true);
    expect(isTransientError({ response: { status: 503 } })).toBe(true);
    expect(isTransientError({ response: { status: 422 } })).toBe(false);
  });
});
