import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json の設定に、環境ごとの値を上書きする。
// APP_BUNDLE_ID は iOS の bundleIdentifier と Android の package に使う。
// .env (git 管理外) か EAS の env で設定し、未設定なら app.json の仮の値のまま。
// EXPO_PUBLIC_ を付けないので、アプリのバンドルには含まれない。
export default ({ config }: ConfigContext): ExpoConfig => {
  const appId = process.env.APP_BUNDLE_ID;
  if (!appId) return config as ExpoConfig;

  return {
    ...config,
    ios: { ...config.ios, bundleIdentifier: appId },
    android: { ...config.android, package: appId },
  } as ExpoConfig;
};
