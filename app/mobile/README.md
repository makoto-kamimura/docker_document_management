# mobile — 撮影・閲覧モバイルアプリ

React Native (Expo) + TypeScript。紙資料の撮影・取り込み・閲覧を行う。

## 技術スタック
- Expo SDK 58 / React Native 0.88 / React 19.3 / TypeScript 6（Expo Go で起動できる構成。SDK 58 版の Expo Go が必要）
- expo-camera（撮影）, expo-image-manipulator（補正/最適化の足場）
- expo-file-system（新 API の `File` / `Directory` / `Paths`。ダウンロード・オフライン退避）
- expo-notifications / expo-constants（プッシュ通知。projectId 設定時のみ有効）
- React Navigation 7（下タブ: 撮影 / 書類 / 検索 / お知らせ）, @expo/vector-icons（Ionicons）, axios

依存の更新は `npx expo install --fix`、確認は `npx expo-doctor@latest` で行う（Node.js 22.13 以上または 24.3 以上）。

## ディレクトリ
```
App.tsx                    # ナビゲーション（下タブ）/ 401時のログイン復帰 / プッシュのタップ処理
src/
├── api/client.ts          # APIクライアント（アップロード・家族・通知）
├── theme.ts               # 色・角丸のトークン（Web の index.css と同じ値）
├── unread.tsx             # 未読のお知らせ件数（タブのバッジ）
├── offline.ts             # オフライン撮影の退避と再送 (F-11)
├── push.ts                # プッシュ通知の登録（EAS projectId 設定時のみ有効）
├── pageImage.ts           # 画像の印の位置・送る画像のファイル名の計算
├── flyers.ts              # 期限切れのチラシの見分け（Web と同じ内容）
├── components/            # サムネイル・重要/期限バッジ・家族パネル・画像の印の一覧
│   ├── CaptureModal.tsx   # 撮影 → 確認（タイトル・モード・ページ）の全画面モーダル (F-01, F-06, F-08)
│   └── ImageViewer.tsx    # 画像の全画面表示（拡大・印を付ける）
└── screens/
    ├── CameraScreen.tsx        # 撮影タブ: 撮影ボタン・写真/PDF取込・最近登録した書類 (F-01, F-12)
    ├── DocumentListScreen.tsx  # 一覧（すべて/未読/重要/期限あり/既読）、期限切れのチラシのまとめて削除 (F-21, F-22)
    ├── DocumentDetailScreen.tsx# 詳細・画像の印・家族の確認状況・対応・コメント・画像の共有・PDF出力
    ├── NotificationsScreen.tsx # お知らせ一覧
    └── SearchScreen.tsx        # 全文検索 (F-23〜F-26)
```

## 起動
```bash
npm install
EXPO_PUBLIC_API_BASE_URL=http://<開発機のIP>:8000 npm start
```
→ Expo Go アプリ、または iOS/Android エミュレータで実行。

## プッシュ通知の有効化

任意。未設定でも**アプリ内通知**（お知らせ一覧・タブの未読バッジ・再通知・リマインド）は動く。
スマートフォンの通知として届けるには、Expo のプロジェクト ID を設定する。

### iPhone（Expo Go で試せる）

1. Expo のアカウントで、プロジェクトを作って ID を取得する（[expo.dev](https://expo.dev) の画面からでもよい）
   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```
2. `app/mobile/.env` に書く（`app.config.ts` が読む。`app.json` には書かない）
   ```
   EAS_PROJECT_ID=<プロジェクト ID>
   ```
3. アプリを起動し直してログインし、通知を許可する。端末のトークンがサーバーに登録され、プッシュが届くようになる

### Android（ビルドしたアプリが要る）

Expo Go は、Android のプッシュに対応していない（SDK 53 から）。上の 1〜2 に続けて、次を行う。

1. `APP_BUNDLE_ID` を自分のものに決め、[Firebase](https://console.firebase.google.com) で同じパッケージ名の Android アプリを作って `google-services.json` を取得する（git に入れない）
2. Firebase のサービスアカウントの鍵（FCM V1）を `npx eas-cli@latest credentials` で登録する
3. ビルドで使う値を EAS に登録する（`.env` と `google-services.json` は git 管理外なので、ビルドには送られない）
   ```bash
   npx eas-cli@latest env:create --environment preview --name APP_BUNDLE_ID --value <パッケージ名> --visibility plaintext
   npx eas-cli@latest env:create --environment preview --name EAS_PROJECT_ID --value <プロジェクト ID> --visibility plaintext
   npx eas-cli@latest env:create --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
   ```
4. APK をビルドして、端末に入れる
   ```bash
   npx eas-cli@latest build --profile preview --platform android
   ```

### 共通

- プッシュ本文には書類の中身を載せない（Expo/Apple/Google のサーバーを経由するため）。
  内容はアプリ内通知で確認する。
- ログアウトすると、その端末へのプッシュを止める。
- サーバー側で止める場合は `PUSH_ENABLED=false`（アプリ内通知は残る）。

## 未実装
- 輪郭検出・台形補正・画質最適化 (F-03〜F-05) … 端末側 OpenCV/画像処理
- 影/指写り検出 (F-07)、品質チェック (F-09)、オフライン同期 (F-11)
