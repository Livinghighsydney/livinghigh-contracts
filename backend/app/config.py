from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=[".env", "../.env"], extra="ignore")

    # Documenso
    documenso_api_key: str
    documenso_base_url: str = "https://app.documenso.com/api/v2"
    documenso_webhook_secret: str = ""

    # Database — Neon
    database_url: str

    # Supabase storage
    supabase_url: str
    supabase_service_key: str
    supabase_storage_bucket: str = "contracts"

    # Outgoing email — all tenant emails come from Living High's own mailbox (SMTP).
    # Google Workspace: smtp.gmail.com / 587 + an app password.
    # Microsoft 365:    smtp.office365.com / 587.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    resend_api_key: str = ""        # optional; with Resend the SMTP password is already the API key
    # Send queue + start-up catch-up. Turn OFF for a local backend that shares the production DB.
    background_jobs: bool = True
    email_from: str = ""            # e.g. contracts@livinghigh.com.au
    email_from_name: str = "Living High"
    email_reply_to: str = ""        # optional; defaults to email_from

    # App
    app_base_url: str = "http://localhost:8000"
    # Comma-separated browser origins allowed to call the API (staff frontend).
    cors_origins: str = "http://localhost:5173,http://localhost:8080,http://localhost:3000"
    session_secret: str = "change-me-in-production"

    # Staff login
    frontend_url: str = "http://localhost:8080"   # used in invite links
    session_days: int = 14
    invite_days: int = 5                          # same as PandaDoc invite links
    # Cookie: frontend and backend on different domains in production need SameSite=None + Secure.
    cookie_secure: bool = False
    cookie_samesite: str = "lax"                  # "lax" for localhost; "none" when cross-site in production

    # seed.py — super admin (account owner). Password only from .env, never in code.
    seed_admin_email: str = "contracts@livinghigh.com.au"
    seed_admin_name: str = "Living High Admin"
    seed_admin_password: str = ""
    debug: bool = False

    # Finished modules that are switched on; the rest show "Coming soon" (app/modules.py). "all" = everything.
    modules: str = ""

    # ---- Our own signing engine (replaces Documenso, ROADMAP Phase 13) ----
    # Prefix for NEW files we write to Supabase. Local dev on the Neon dev branch uses "dev/" so test files
    # never mix with production ones. Existing keys are read exactly as stored.
    storage_prefix: str = ""
    # Encrypts signing links at rest so staff can "Copy link". Falls back to a key derived from SESSION_SECRET.
    link_secret: str = ""
    signing_link_days: int = 30
    # Seal certificate for the signed PDF (PKCS#12, base64) — made by generate_seal_cert.py. Never commit.
    seal_p12_base64: str = ""
    seal_p12_password: str = ""
    # Who gets an email when the server reports an error (comma separated). Empty = people who may switch modules.
    alert_emails: str = ""
    # ID / photo uploads
    max_upload_mb: int = 15


settings = Settings()
