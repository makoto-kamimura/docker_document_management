from urllib.parse import urlsplit

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """環境変数から読み込むアプリ設定。"""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Document Management System"
    api_v1_prefix: str = "/api/v1"

    # DB
    database_url: str = "postgresql+psycopg://dms:dms_password@localhost:5432/dms"

    # 検索
    opensearch_url: str = "http://localhost:9200"
    search_index: str = "documents"

    # ストレージ (S3互換)
    s3_endpoint: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin"
    s3_bucket_cloud: str = "dms-cloud"      # 非機密
    s3_bucket_onprem: str = "dms-onprem"    # 機密（オンプレ相当）

    # 外部ストレージ連携（テナントごとの保存先: Cloudflare R2 / Google ドライブ / WebDAV(Synology NAS)）
    # 保存先の認証情報を DB に暗号化して保存するための Fernet 鍵。未設定だと外部保存先を登録できない。
    # 生成: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    storage_secret_key: str = ""
    # Google ドライブ連携 (OAuth 2.0)。Google Cloud で「ウェブ アプリケーション」の OAuth クライアントを作成し、
    # 承認済みのリダイレクト URI に google_oauth_redirect_uri と同じ値を登録する。
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""
    google_oauth_redirect_uri: str = "http://localhost:8000/api/v1/storage/google/callback"
    # 連携完了後に戻す Web 管理画面の URL
    web_base_url: str = "http://localhost:5173"
    # API をブラウザから呼ぶことを許すオリジン（カンマ区切り）。空なら web_base_url のオリジンだけ
    cors_allow_origins: str = ""

    # 認証
    jwt_secret: str = "change_me_in_production"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60

    # SSO（共通の認証サーバー。OpenID Connect）。仕様は認証サーバーのリポジトリの
    # docs/runbooks/app-integration.md。発行元・クライアント ID・秘密・公開 URL がそろったときだけ有効。
    # 認証サーバーに登録するリダイレクト URI は {public_base_url}/api/v1/auth/sso/callback
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    public_base_url: str = ""
    oidc_require_mfa: bool = True           # 認証サーバーにパスキー（2 段階認証）で入った人だけを通す
    oidc_display_name: str = "SSO"
    oidc_scope: str = "openid email profile"
    oidc_mobile_redirect_prefixes: str = "dms://,exp://"   # モバイルの戻り先として許す URL の先頭
    oidc_link_deny_email_domains: str = "example.com"      # このドメインの利用者（デモ用）には連携させない
    oidc_allow_password_for_sso_only: bool = False         # 非常用: 「SSO だけ」の人にもパスワードを許す

    # SSO（共通の認証サーバー。OpenID Connect）。共通の仕様は認証サーバーのリポジトリの
    # docs/runbooks/app-integration.md。発行元・クライアント ID・秘密・公開 URL がそろったときだけ有効。
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    # 外から見えるアプリの URL。認証サーバーに登録するリダイレクト URI は {public_base_url}/api/v1/auth/sso/callback
    public_base_url: str = ""
    oidc_display_name: str = "SSO"
    oidc_scope: str = "openid email profile"
    # 2 段階認証（ID トークンの amr に mfa）でログインした人だけを通す
    oidc_require_mfa: bool = True
    # モバイルの戻り先として許す URL の先頭（カンマ区切り。ビルド版と Expo Go）
    oidc_mobile_redirect_prefixes: str = "dms://,exp://"
    # このドメインのメールアドレスの利用者には連携させない（誰でも入れるデモ用アカウント）
    oidc_link_deny_email_domains: str = "example.com"
    # 非常用: true なら「SSO だけ」の人にもパスワードのログインを許す
    oidc_allow_password_for_sso_only: bool = False

    # OCR（縦書き jpn_vert + 横書き jpn + 英数 eng。traineddata は worker イメージに導入済）
    ocr_lang: str = "jpn+jpn_vert+eng"
    # 撮影した書類の本文を読むエンジン。paddle なら PaddleOCR（RapidOCR / ONNX Runtime）で読み、
    # 読めなかったページは Tesseract に戻す。tesseract なら Tesseract だけ。検索可能 PDF の
    # テキスト層は常に Tesseract。モデル・縮小の大きさは scripts/ocr_eval.py の結果で決めた
    # （docs/design/plan-capture-viewer-account.md）
    ocr_text_engine: str = "paddle"            # paddle | tesseract
    ocr_paddle_preset: str = "v6-small"        # app.services.paddle_ocr.PRESETS（イメージに焼き込んだもの）
    ocr_paddle_max_side: int = 1600            # 長辺をこの大きさまで縮めて読む（メモリと速さ）

    # 家族への通知 (アプリ内通知 + Expo プッシュ)
    # プッシュは端末が Expo Push Token を登録したときだけ送る（EAS の projectId を設定したアプリのみ登録される）。
    # プッシュ本文には書類の中身を載せない（Expo/Apple/Google のサーバーを経由するため）。
    push_enabled: bool = True
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"
    expo_access_token: str = ""          # Expo の「Enhanced Security for Push」を使う場合のみ
    reminder_interval_hours: int = 24    # 未確認の家族へのリマインド間隔
    reminder_max_count: int = 3          # 1人・1書類あたりのリマインド上限
    deadline_notice_days: int = 1        # 期限の何日前に「期限が近い」通知を送るか
    renotify_cooldown_minutes: int = 5   # 同じ相手への「もう一度通知」の連打防止
    tz_offset_hours: int = 9             # 期限判定に使うタイムゾーン（日本時間）

    # ---- テナント (データ分離の単位) ----
    # 起動時に「実利用」と「デモ」の2テナントを用意する。デモ用アカウントは公開しているため、
    # 実利用の書類が見えないようテナントを分ける。
    tenant_primary_slug: str = "family"
    tenant_primary_name: str = "我が家"
    tenant_demo_slug: str = "demo"
    tenant_demo_name: str = "デモ"
    # テナント導入前からあるデータ（ユーザー/グループ/ドキュメント）の移行先テナント。
    # 既定は実利用テナント。デモへ寄せたい場合は "demo" を指定する。
    seed_legacy_tenant_slug: str = "family"

    # 初期ユーザー (開発用シード)
    # 全体管理者: テナントに属さずすべてのテナントを管理できる**非公開**アカウント。
    # 既定では作成しない（既存ユーザーを DB で super_admin に昇格させて運用する）。
    # メールを指定すると作成し、パスワード未設定なら自動生成してログへ1度だけ出力する。
    seed_super_admin_email: str = ""
    seed_super_admin_password: str = ""
    # 実利用テナントの管理者
    seed_admin_email: str = "admin@example.com"
    seed_admin_password: str = "admin123"

    # デモテナントの公開アカウント（案内はポートフォリオ側に載せ、アプリには出さない）。
    # ロールごとの見え方を試せるよう 管理者/登録者/閲覧者 と、カテゴリの公開範囲を試す子供
    # （登録者・子供の印つき）を用意し、同じグループに入れる。
    # 空にしたアカウントは作成しない。パスワードは共通。
    seed_demo_password: str = "demo123"
    seed_demo_admin_email: str = "demo@example.com"
    seed_demo_registrar_email: str = "demo-registrar@example.com"
    seed_demo_viewer_email: str = "demo-viewer@example.com"
    seed_demo_child_email: str = "demo-child@example.com"
    seed_demo_group_name: str = "デモ家族"

    @property
    def cors_origins(self) -> list[str]:
        origins = [o.strip().rstrip("/") for o in self.cors_allow_origins.split(",") if o.strip()]
        if origins:
            return origins
        web = urlsplit(self.web_base_url)
        return [f"{web.scheme}://{web.netloc}"]


settings = Settings()
