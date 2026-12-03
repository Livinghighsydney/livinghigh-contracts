import asyncio
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from tortoise import Tortoise
from tortoise.contrib.fastapi import RegisterTortoise

from app.database import TORTOISE_ORM
from app.services import alert_service, contract_service, settings_service
from app.config import settings
from app.modules import require
from app.controllers import health, contracts, webhooks, templates, auth, team, signing, live as live_ctrl, settings as settings_ctrl, folders, content_items, assets, attachments, forms

_MIGRATIONS = [
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS doc JSONB",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS template_id UUID",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS title VARCHAR(255)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS variables JSONB NOT NULL DEFAULT '{}'",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_by VARCHAR(255)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_at TIMESTAMPTZ",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS approval_note TEXT",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS suggestions JSONB NOT NULL DEFAULT '[]'",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS role_id VARCHAR(40)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS role_name VARCHAR(60)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS sign_order INT NOT NULL DEFAULT 1",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS last_emailed_at TIMESTAMPTZ",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS pdf_storage_key VARCHAR(500)",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS fields_json JSONB NOT NULL DEFAULT '[]'",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS recipient_map JSONB NOT NULL DEFAULT '{}'",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS documenso_recipient_id INT",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS signing_url VARCHAR(1000)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS idx_contracts_owner ON contracts(owner_id)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS custom_values JSONB NOT NULL DEFAULT '{}'",
    # Contract details are optional when the template doesn't print them.
    "ALTER TABLE contracts ALTER COLUMN weekly_rent DROP NOT NULL",
    "ALTER TABLE contracts ALTER COLUMN bond_amount DROP NOT NULL",
    "ALTER TABLE contracts ALTER COLUMN start_date DROP NOT NULL",
    "ALTER TABLE contracts ALTER COLUMN property_address SET DEFAULT ''",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS send_subject VARCHAR(255)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS send_message TEXT",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS next_send_at TIMESTAMPTZ",
    "CREATE INDEX IF NOT EXISTS idx_contracts_queue ON contracts(status, next_send_at)",
    "CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)",
    # ---- Own signing engine (ROADMAP Phase 13) ----
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS engine VARCHAR(20) NOT NULL DEFAULT 'documenso'",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS reference VARCHAR(32)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_reference ON contracts(reference)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS engine VARCHAR(20) NOT NULL DEFAULT 'documenso'",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS slot INT NOT NULL DEFAULT 1",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'waiting'",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS token_hash VARCHAR(64)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_recipients_token ON recipients(token_hash)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS token_enc TEXT",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS link_expires_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS require_code BOOLEAN NOT NULL DEFAULT TRUE",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS otp_hash VARCHAR(64)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS otp_attempts INT NOT NULL DEFAULT 0",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS otp_sent_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS otp_verified_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS session_hash VARCHAR(64)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS session_expires_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS consent_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS declined_at TIMESTAMPTZ",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS decline_reason TEXT",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS values JSONB NOT NULL DEFAULT '{}'",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS signature_kind VARCHAR(10)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS sign_ip VARCHAR(64)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS sign_device VARCHAR(120)",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now()",
    "ALTER TABLE recipients ADD COLUMN IF NOT EXISTS identity_method VARCHAR(20)",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS recipient_id UUID",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS actor VARCHAR(255)",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS ip VARCHAR(64)",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS device VARCHAR(120)",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64)",
    "ALTER TABLE events ADD COLUMN IF NOT EXISTS hash VARCHAR(64)",
    # Phase 14: editor templates, folders, archive
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'pdf'",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS content JSONB NOT NULL DEFAULT '{}'",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS page_settings JSONB NOT NULL DEFAULT '{}'",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS folder_id UUID",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS source_id VARCHAR(64)",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ",
    "ALTER TABLE templates ADD COLUMN IF NOT EXISTS document_saved_at TIMESTAMPTZ",
    "CREATE INDEX IF NOT EXISTS folders_section_parent ON folders (section, parent_id)",
    "ALTER TABLE contracts ADD COLUMN IF NOT EXISTS send_on_approval BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS can_switch_modules BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_emails BOOLEAN NOT NULL DEFAULT TRUE",
]


async def run_migrations() -> None:
    """Create new tables (safe — existing ones untouched), then add new columns. Also used by seed.py."""
    await Tortoise.generate_schemas(safe=True)
    conn = Tortoise.get_connection("default")
    for stmt in _MIGRATIONS:
        await conn.execute_query(stmt)


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with RegisterTortoise(app, config=TORTOISE_ORM):
        await run_migrations()
        await settings_service.load()  # email sender name / reply-to saved on the Settings page
        # Sends contracts that were queued because Documenso rate-limited us.
        worker = alerts = None
        jobs: list[asyncio.Task] = []
        if settings.background_jobs:
            alerts = alert_service.install()  # email us when the server logs an error
            worker = asyncio.create_task(contract_service.send_queue_loop())
            # One-time catch-up for anything that happened in Documenso while the backend was off.
            asyncio.create_task(contract_service.catch_up_on_start())
            # Automatic reminders: Workflow → reminders (editor templates), Settings → reminders (uploaded PDFs)
            from app.services import finalise_service, signing_service
            jobs = [asyncio.create_task(signing_service.reminder_loop()),
                    # Signed PDFs and signed-copy emails that failed or were cut off by a restart
                    asyncio.create_task(finalise_service.retry_loop())]
        try:
            yield
        finally:
            for j in jobs:
                j.cancel()
            if alerts:
                alert_service.remove(alerts)
            if worker:
                worker.cancel()


app = FastAPI(title="Living High Contract API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, tags=["health"])
app.include_router(contracts.router, prefix="/api/contracts", tags=["contracts"])
app.include_router(templates.router, prefix="/api/templates", tags=["templates"])
app.include_router(folders.router, prefix="/api/folders", tags=["folders"])
app.include_router(content_items.router, prefix="/api/content-items", tags=["content library"])
app.include_router(webhooks.router, prefix="/api/webhooks", tags=["webhooks"])
app.include_router(settings_ctrl.router, prefix="/api/settings", tags=["settings"])
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(team.router, prefix="/api/team", tags=["team"])
app.include_router(live_ctrl.router, prefix="/api", tags=["live"])
# Public (no staff login): signing links + verify page. Protected by the link token / email code.
app.include_router(signing.router, prefix="/api", tags=["signing"])
app.include_router(forms.router, prefix="/api/forms", tags=["forms"])
app.include_router(forms.public, prefix="/api/form", tags=["forms"])  # public: /form/<token> links
app.include_router(assets.router, prefix="/api", tags=["assets"])
app.include_router(attachments.router, prefix="/api", tags=["attachments"], dependencies=[Depends(require("editor"))])
