import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ os: "ios", expoGo: true, projectId: "p1" as string | undefined }));
const notifications = vi.hoisted(() => ({
  AndroidImportance: { HIGH: 6 },
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getPermissionsAsync: vi.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: vi.fn(async () => ({ status: "granted" })),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: "ExponentPushToken[abc]" })),
}));
const client = vi.hoisted(() => ({
  registerPushToken: vi.fn(async () => {}),
  unregisterPushToken: vi.fn(async () => {}),
}));

vi.mock("expo", () => ({ isRunningInExpoGo: () => env.expoGo }));
vi.mock("expo-constants", () => ({
  default: { get expoConfig() { return { extra: env.projectId ? { eas: { projectId: env.projectId } } : {} }; } },
}));
vi.mock("expo-notifications", () => notifications);
vi.mock("react-native", () => ({ Platform: { get OS() { return env.os; } } }));
vi.mock("./api/client", () => client);

/** 設定は読み込み時に見るので、条件を変えるたびに読み直す */
const load = (over: Partial<typeof env> = {}) => {
  Object.assign(env, { os: "ios", expoGo: true, projectId: "p1" }, over);
  vi.resetModules();
  return import("./push");
};

beforeEach(() => vi.clearAllMocks());

describe("プッシュの登録", () => {
  it("projectId がなければ何もしない", async () => {
    const push = await load({ projectId: undefined });
    await push.registerForPush();
    expect(push.pushEnabled).toBe(false);
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it("Android の Expo Go では、許可も求めない", async () => {
    const push = await load({ os: "android" });
    await push.registerForPush();
    expect(push.pushEnabled).toBe(false);
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it("iPhone は Expo Go でも登録する", async () => {
    await (await load()).registerForPush();
    expect(notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: "p1" });
    expect(client.registerPushToken).toHaveBeenCalledWith("ExponentPushToken[abc]", "ios");
    expect(notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it("ビルドした Android のアプリは、許可を求める前にチャンネルを作る", async () => {
    await (await load({ os: "android", expoGo: false })).registerForPush();
    const [channel] = notifications.setNotificationChannelAsync.mock.invocationCallOrder;
    const [permission] = notifications.getPermissionsAsync.mock.invocationCallOrder;
    expect(channel).toBeLessThan(permission);
    expect(client.registerPushToken).toHaveBeenCalledWith("ExponentPushToken[abc]", "android");
  });
});

it("ログアウトで、登録した端末だけを1回解除する。通信できなくても失敗にしない", async () => {
  const push = await load();
  await push.unregisterFromPush();
  expect(client.unregisterPushToken).not.toHaveBeenCalled();
  await push.registerForPush();
  client.unregisterPushToken.mockRejectedValueOnce(new Error("offline"));
  await push.unregisterFromPush();
  await push.unregisterFromPush();
  expect(client.unregisterPushToken.mock.calls).toEqual([["ExponentPushToken[abc]"]]);
});
