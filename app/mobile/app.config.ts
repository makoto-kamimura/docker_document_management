import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json の設定に、環境ごとの値を上書きする。.env (git 管理外) か EAS の env で設定する。
// EXPO_PUBLIC_ を付けないので、値はアプリのバンドルには含まれない
// （EAS_PROJECT_ID だけは、プッシュ通知のトークンを取るためにアプリの設定に入る。秘密の値ではない）。
//
// - APP_BUNDLE_ID: iOS の bundleIdentifier と Android の package。未設定なら app.json の仮の値のまま
// - EAS_PROJECT_ID: Expo のプロジェクト ID。設定するとプッシュ通知が有効になる (src/push.ts)
// - GOOGLE_SERVICES_JSON: Android のプッシュ通知に使う google-services.json のパス
export default ({ config }: ConfigContext): ExpoConfig => {
  const appId = process.env.APP_BUNDLE_ID;
  const projectId = process.env.EAS_PROJECT_ID;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

  return {
    ...config,
    ios: { ...config.ios, ...(appId ? { bundleIdentifier: appId } : {}) },
    android: {
      ...config.android,
      ...(appId ? { package: appId } : {}),
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    ...(projectId ? { extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } } } : {}),
  } as ExpoConfig;
};
