# Handover: Living High Contracts

For the developer or IT person who looks after the system. Staff instructions: [staff-guide.md](staff-guide.md). What is built and what is left: [ROADMAP.md](../ROADMAP.md).

No passwords or keys are in this document or in git. They are in `.env` (local) and in the Railway variables (live).

## What runs where
| Part | Service | Notes |
|---|---|---|
| Website | Vercel, project `livinghigh-contracts` | https://contracts.livinghigh.com.au · forwards `/api/*` to the backend |
| Backend | Railway, project `livinghigh-contracts`, service `api` | FastAPI in Docker, one replica, health check at `/health` |
| Database | Neon Postgres (Sydney) | Separate branches for live and development |
| Files | Supabase Storage, private bucket `contracts` | Opened only through short-lived links |
| Email | Resend (HTTPS API) | Railway blocks SMTP |
| Old signing | Documenso | Only until the last old contracts finish |

Run **one** backend replica only. Live updates, form codes, request limits and the per-contract lock are kept in its memory.

## How it works
1. A contract made from an editor template keeps its own copy of the document, so later template changes never affect it.
2. Each person gets a secret link. The database stores only a hash and an encrypted copy of it.
3. When the last person has signed, `finalise_service.py` makes the PDF with headless Chromium, adds the certificate, seals it, stores everything with SHA-256 hashes and emails the copies.
4. Every step is written to `events`. It is append-only, and each row contains the hash of the one before.

Backend code: `backend/app` (controllers → services → models). Website code: `frontend/src` (`api`, `components`, `routes`).

## Run it locally
Use the **development** database branch and the `dev/` storage prefix. Never point a local backend at the live database.

```bash
cd backend
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python -m playwright install chromium
DATABASE_URL=<DATABASE_URL_DEV> STORAGE_PREFIX=dev/ BACKGROUND_JOBS=false .venv/Scripts/python -m uvicorn app.main:app --port 8000

cd frontend && npm install && npm run dev      # http://localhost:8080
```

On Windows, don't use `--reload`, and start the frontend from a path with a capital drive letter (`D:`).

Tests: `pytest` in `backend`; `npx tsc --noEmit -p .` and `npx vitest run` in `frontend`. Four backend tests (`test_documenso_client`, `test_webhooks`) and one frontend test (`contracts.test.ts`) are outdated and fail.

## Deploy
Order: backend, then website. New tables and columns are added when the backend starts (list in `backend/app/main.py`).

```bash
cd backend && railway up --service api --detach       # up to about a minute of 502 while it starts

# website: from a clean copy of the commit, not from the working folder
mkdir /tmp/site && git archive HEAD frontend | tar -x -C /tmp/site
mkdir -p /tmp/site/.vercel && cp frontend/.vercel/project.json /tmp/site/.vercel/
cd /tmp/site && npx vercel deploy --prod --yes
```

**Don't push to `main` yet.** Vercel deploys `main`, which still holds the old website, and the GitHub repository is public. Make it private first, then push `pandadoc-migration` and merge.

To go back: Railway → Deployments → redeploy the previous one; Vercel → Deployments → Promote the previous one. Database changes only add things, so the older version keeps working.

## Settings (environment variables)
| Variable | What it does |
|---|---|
| `DATABASE_URL` | Live database (`DATABASE_URL_DEV` is only used locally) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_STORAGE_BUCKET` | File storage. The service key can read everything: backend only |
| `STORAGE_PREFIX` | Empty on live, `dev/` locally |
| `SESSION_SECRET` | Encrypts the stored signing links while `LINK_SECRET` isn't set (logins don't depend on it) |
| `LINK_SECRET` | Optional separate key for signing links |
| `SEAL_P12_BASE64`, `SEAL_P12_PASSWORD` | Certificate that seals signed PDFs (`generate_seal_cert.py`). Keep a safe copy |
| `SMTP_PASSWORD` or `RESEND_API_KEY` | Resend key |
| `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | Sender. The name and reply-to saved in Settings win |
| `FRONTEND_URL`, `CORS_ORIGINS` | Website address, used in email links, and who may call the API |
| `COOKIE_SECURE`, `COOKIE_SAMESITE` | Login cookie |
| `BACKGROUND_JOBS` | Reminders, retries and the Documenso queue. On for live, `false` locally |
| `ALERT_EMAILS` | Who gets error emails (comma separated). Empty: everyone who may switch modules |
| `MODULES` | Starting point for hidden modules. The choice saved in Settings → Modules wins |
| `SIGNING_LINK_DAYS`, `MAX_UPLOAD_MB`, `CHROMIUM_PATH` | Optional limits and paths |
| `DOCUMENSO_*` | Old signing service; remove with its code |

Changing `SESSION_SECRET` while `LINK_SECRET` isn't set means the stored links of contracts already sent can't be read any more, which affects "Copy link" and resending. **Setting `LINK_SECRET` for the first time has the same effect on open contracts**, so do it when none are open.

## Accounts and modules
- Invite people on the Team page. Without email: `backend/create_user.py`.
- Settings → Modules is visible only to accounts made with `create_user.py --switch-modules`.
- Links already sent to signers keep working when a module is switched off.

## When something goes wrong
| Sign | What to do |
|---|---|
| You get an "error" email | It names the place in the code, without personal data. Look at the Railway logs for that time. The same error is emailed at most once an hour |
| The site shows "Can't reach the server" | Open `/health` on the backend, then check Railway → Deployments and logs |
| A contract stays on "Completed" | Making the PDF failed. It is tried again every 10 minutes, up to 6 times. After that, press "Resend signed copy" and read the log |
| A signed-copy email failed | Also retried, and only to the people who didn't get it. Check the address and Resend → Emails |
| No emails at all | Resend dashboard: key, domain (DNS) and limits. Staff can use "Copy link" meanwhile |
| Signed PDFs aren't sealed | The two `SEAL_*` variables are missing. Settings → Modules shows a warning |
| PDF readers say "signer not trusted" | Normal: the certificate is self-made. "Document not modified" is what counts. A paid certificate can replace it later through the same variables |

### A key has leaked
1. Make a new key at the service: Resend, Supabase or Neon.
2. Change the variable on Railway and in the local `.env`. Railway restarts by itself.
3. Delete the old key at the service.
4. Read the logs for use you don't recognise. If personal data may have been seen, the Australian Privacy Act may require a report: ask a lawyer.

## Data and privacy
- Personal data is in the database (names, emails, answers) and in storage (signed PDFs, ID files, photos).
- Logs and alerts contain ids and error types only. Keep it that way.
- How long ID files are kept isn't decided yet, and nothing is deleted automatically.
- `docs/pandadoc_backup/` and `docs/agreements/` hold real tenant data. They exist on one computer only and are not in git.

## Open points
See "What is remaining" at the top of [ROADMAP.md](../ROADMAP.md).
