# platform — Docker 実行基盤

ハイブリッド構成のローカル/開発環境を Docker Compose で起動する。

## 構成サービス

| サービス | 役割 | ポート |
|---|---|---|
| postgres | メタDB（ドキュメント/ユーザ/権限/ログ） | 5432 |
| opensearch | 全文検索エンジン（OCRテキスト索引） | 9200 |
| garage | S3 互換のオブジェクトストレージ（Garage。書類の画像・PDF） | 3900 |
| backend | FastAPI バックエンドAPI | 8000 |
| ocr-worker | OCR/画像前処理ワーカー（Tesseract + OpenCV） | - |
| web | React + Vite Webアプリ | 5173 |

> mobile (React Native) は端末/エミュレータで実行するため Compose には含めない。

## 起動手順

```bash
cd platform
cp .env.example .env       # 必要に応じ値を編集
docker compose up --build
```

- API ドキュメント: http://localhost:8000/docs
- Web: http://localhost:5173
- オブジェクトストレージ（S3 API）: http://localhost:3900（Garage には管理画面が無い。中身は `docker compose exec garage /garage bucket info dms-cloud` などで見る）

## ディレクトリ

```
platform/
├── docker-compose.yml      # 全サービス定義
├── .env.example            # 環境変数テンプレート
├── garage.toml             # Garage（S3 互換ストレージ）の設定
└── dockerfiles/
    ├── backend.Dockerfile
    ├── ocr-worker.Dockerfile
    └── web.Dockerfile
```

## 本番 / オンプレ補足

- 機密ドキュメントはオンプレミスのストレージ（別の S3 互換ストレージ・NAS など）へ振り分ける想定。
- 本番では `DISABLE_SECURITY_PLUGIN` を無効化し、TLS・認証を有効にすること。
