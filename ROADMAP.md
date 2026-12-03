# ROADMAP — Living High Contract Signing System

The single list of what is built and what is left. **Tick items here when they are done** (`[x]` + date) and keep `CLAUDE.md` §13 in sync.

Legend: `[x]` done · `[ ]` to do · `[~]` partly done · **(ask)** = confirm with the user before building

Last updated: 2026-12-03

---

## Coming soon modules — built, switched off on the live site **(user decision 2026-12-03)**
These parts are **finished and tested, but hidden** until the user asks for them. **Never delete this code** — only the switch changes.

**How to show one:** Railway → service `api` → Variables → `MODULES`, comma separated (`MODULES=new_contract,own_signing`; `all` = everything; empty or missing = all four hidden). Railway restarts by itself; staff reload the page. No frontend deploy needed. Local `.env` has `MODULES=all`.
**Where it lives:** `backend/app/modules.py` (list + `require()` on the API routes) · `frontend/src/api/modules.ts` (names staff see) · `components/workspace/coming-soon.tsx` · tests `backend/tests/test_modules.py`.

| Switch | Shown as | What it contains | Needs first |
|---|---|---|---|
| `new_contract` | New contract (button says "Coming soon") | The New contract button + page (dashboard, side menu, template menu), Duplicate contract. Alone it works with uploaded PDF templates through Documenso (live has none visible now: the "Info Sys" test template was hidden, so upload one first) | — |
| `editor` | Document editor | Create/edit document templates and content blocks: blocks, drag and drop, tables, pictures, pricing tables, cover page / + menu, table of contents, fields, roles + Manage window, conditions, variables, Design (themes, header/footer), Workflow settings, Attachments | — |
| `own_signing` | Living High signing | Replaces Documenso for **new** contracts: signing page, email code, operator/tenants/viewers, ID + photo uploads, certificate, audit log, sealed PDF, verify page; "switch template to our signing"; duplicating PDF templates. While off, uploaded PDFs and new contracts go through Documenso as before | `SEAL_P12_BASE64` + `SEAL_P12_PASSWORD` on Railway (else PDFs aren't sealed) |
| `editor_sending` | Send editor documents | New contract from a document template: person per role, CC, variables, draft editing, approval, sending, signing on the document, reminders, forwarding, suggested edits, Chromium PDF | `new_contract` + `editor` + `own_signing` |

**Always visible:** the whole Templates page with everything migrated from PandaDoc — document templates + folders, content library, archived (open view-only; folders, move, rename, archive work), Forms / Email templates / Shared with me (empty in PandaDoc; its 3 forms were unused sample drafts).
**Not affected by the switches:** links already sent to signers, the verify page, Documenso contracts (code stays until the last open one finishes — 2 open in production on 2026-12-03).

**Going live with this state**
- [x] `requirements.txt` + Dockerfile complete (pyHanko, cryptography, Playwright + Chromium were missing) (2026-12-03)
- [x] Deploy backend to Railway, all modules off (2026-12-03)
- [x] Test templates and test content blocks removed from the dev database (2026-12-03)
- [x] Pictures copied to live storage (`backend/tools/pandadoc/copy_to_live.py --files`) (2026-12-03)
- [x] Website live on Vercel (deployed with the Vercel CLI from a clean copy, not through GitHub) (2026-12-03)
- [ ] Make the GitHub repo private, then push to `main`
- [x] `copy_to_live.py --data` (2026-12-03) — copy the migrated templates, folders, content library and pictures into the live database (they are only in the dev database; leave out the "ZZ …" test templates)

---

## Phase 14 — Full PandaDoc replacement: own document editor + template migration 🔶 **(decided 2026-12-01, branch `pandadoc-migration`)**
Peter (GM, 2026-12-01): the new app replaces PandaDoc and **all** its features; every PandaDoc template moves across with the **same names, folders and subfolders** and works like it did in PandaDoc. Old sent/signed documents stay in PandaDoc. Templates are **built and 100% editable inside our app** (not uploaded PDFs). Payments / pricing tables come later. Email templates + "Shared with me" are empty in PandaDoc — leave them.

**Decisions (user, 2026-12-01):** build the complete editor first, migrate after; migration auto-places fields, then we run a full automated check on every template, then the team double-checks. Editor engine and PDF renderer were left to us → **TipTap v3 (free/MIT parts only, no Pro)** + our own page canvas; the **same HTML + one shared stylesheet** drives the editor, the tenant signing page and the PDF, printed by **headless Chromium (Playwright)** so the PDF looks exactly like the template. Work stays local on `pandadoc-migration`; production (Documenso) is untouched until we switch.

**What's in PandaDoc (API scan 2026-12-01):** 110 templates in 14 top folders (3 levels; incl. BACKUPS, C H I N E S E, S P A N I S H mirror trees), 62 archived templates, 15 content-library items, 3 draft forms. Fields: 1,176 text · 618 dropdown · 168 checkbox · 150 date · 109 signature · 74 collect file · 11 radio. 1–3 roles per template (Manager/Tenant/Occupant/Operator…), signing order in 78. Variables (`Document.CreatedDate`, `Tenant.FirstName`, `Occu.Fees`…) in ~70. Pricing tables in 6 (credit card).

**PandaDoc API facts (tested 2026-12-01):** creating documents via API is blocked ("document usage limit") → we never create anything there. Template details give roles/fields/variables/pricing but **no content and no positions**. Existing documents give: **DOCX export** (beta, full text/tables/images, works) + fields with type/role/settings/**dropdown options** but `layout: null`; empty fields are absent from the export. → Importer places fields by matching the filled values in the latest completed document's DOCX (values replaced by empty fields — no personal data kept); unmatched fields go to a "Fields to place" tray + report.

**Step 14.1 — Workspace + folders (PandaDoc left menu)**
- [x] Sections: Document templates · Content library · Forms · Email templates (empty) · Shared with me (empty) · Archived
- [x] Folders + subfolders (any depth) per section: create, rename, move, delete (empty only), breadcrumbs, "All templates" root
- [x] Templates/content items: move to folder, rename, duplicate, archive + restore, search · **+ Template** menu = Create template / Upload PDF (2026-12-02)

**Step 14.2 — Document model + renderer**
- [ ] Template body stored as TipTap JSON (`templates.content`), page settings (size, orientation, margins), sections
- [x] One `document.css` shared by editor, signing page, PDF — the same React document view everywhere (`doc-viewer.tsx`); no separate Python renderer needed (Chromium prints the frontend's `/render/<id>` page) (2026-12-03)
- [x] Chromium PDF (`render_service.py`, Playwright) with page breaks, header/footer + page numbers on every page, answers + signatures in place; certificate + pyHanko seal unchanged (2026-12-03) — **deploy: Railway image needs Chromium (`playwright install --with-deps chromium`) or `CHROMIUM_PATH`**
- [ ] Old PDF-upload templates keep working

**Step 14.3 — Editor shell (PandaDoc look)**
- [x] Part 1 (2026-12-02): TipTap v3 editor opens for editor templates — top bar (rename, TEMPLATE badge, folder path, save status, zoom, Save), formatting toolbar (styles, font, size, B/I/U/S, colour, highlight, link, align, line spacing, lists, quote, divider, page break, tables with merge/split), A4 page canvas, right rail with all 10 panels, Add blocks + Design (page size/orientation/margins/default font) working, autosave 1.5 s + Ctrl+S + conflict check. Backend `GET/PUT /api/templates/{id}/document`.
- [x] Blocks like PandaDoc (2026-12-02): hover outline + drag handle to move blocks, dark block toolbar (move up/down, duplicate, delete), drag blocks from the panel onto the page, PandaDoc-style tiles
- [x] 2026-12-02: page = list of blocks (`section` node) — Enter adds a line inside the block, new blocks only from Add blocks; PandaDoc defaults (Arial 15px, black, line 1.5, no paragraph gaps, table border #666, px font sizes); table cell colour; saves queued + conflict check uses `document_saved_at` (renames no longer trigger "someone else saved")
- [x] 2026-12-02: test rebuild of PandaDoc "Credit Card Payments - Occupancy" from its DOCX export (exact sizes/colours/page) — matches; pricing table is a normal table until payments
- [x] 2026-12-02: **Pricing table block** (PandaDoc model, checked via API: 6 credit-card templates, hidden 3.65 % Tax per row): rows (red +), + Section, row settings (qty, discount, tax/fee % or $), columns show/hide/rename (hidden still count), header colour, summary lines discount/tax/fee (green +), live total in AUD — `editor/pricing/`. Still to do: staff enter the amount on New Contract (14.8), backend renderer for signing/PDF (14.2), card payment (later)
- [~] Part 2: images ✓, table of contents ✓ (2026-12-02); video, columns, signature block, automatic page splitting to do
- [ ] Top bar: name (rename), "TEMPLATES" badge, folder breadcrumb, updated time, undo/redo, zoom, page count, Save / "Create document"
- [ ] Page canvas (white pages on dotted background, page breaks, page thumbnails), left page list
- [ ] Right icon rail + panels: Add blocks · Roles · Fields · Content library · Variables · Design · Workflow · Attachments · Automations · Pricing (later) · Apps (skip)

**Step 14.4 — Blocks + text**
- [ ] Text (bold/italic/underline/strike, font, size, colour, highlight, align, line height, lists, links), headings, quote
- [ ] Image (upload, resize, align), video (embed), table (merge/split cells, header row, colours, borders), divider, spacer, page break, columns, table of contents
- [ ] Drag handle to move blocks, duplicate/delete block, copy/paste from Word keeps formatting

**Step 14.5 — Fields (all PandaDoc types + settings)**
- [x] Signature, Initials, Text, Date, Checkbox, Radio buttons, Dropdown, Collect files, Stamp (2026-12-02) (+ Card details later)
- [x] Settings (2026-12-02): role, required, placeholder, field name, pre-filled value, masked, several lines, character limit, date format, options + pre-selected, radio layout, max files, font size, width/height (todo: alignment, paste option list)
- [x] Conditional fields (2026-12-02): "Show only if" another dropdown/radio/checkbox answer; loops blocked; renamed options keep their conditions; "if" badge on the page (signing page must apply it — 14.8)
- [x] Floating fields (2026-12-02): drag from panel, move, resize, duplicate, delete; anchored to their block (moves with it); click a tile = add at the text cursor. PandaDoc templates use floating only (checked via API) — inline not needed

**Step 14.6 — Roles + Workflow**
- [x] Roles panel (2026-12-02): add/rename/delete/order, colour, type staff/signer/viewer (stored in page_settings.roles; default Operator + Tenant)
- [x] Workflow panel (2026-12-02): sign in order on/off + reorder roles, redirect after last signature (https only), reminders every N days, link expiry days, default email subject/message (page_settings.workflow; used when sending — 14.8)
- [x] "Preview as [role]" in the editor (2026-12-02): own fields active, others greyed + locked, conditions applied. Signing order OFF = everyone (staff too) gets the link at once; signing page (14.8) must lock other people's fields until they have filled them
- [x] Variables (2026-12-02): inline [Name] chips (typing [Tenant.FirstName] converts), Variables panel — custom (with default values, page_settings.variables), people (Role.FirstName/LastName/Email/Phone/Company per role), system (Document.CreatedDate/Name, Sender.*); values filled when sending (14.8)
- [x] Images (2026-12-02): Image tile / drop / paste → upload (PNG/JPG/WEBP/GIF, 5 MB, magic bytes) to storage, table template_assets, public GET /api/assets/{uuid} (cached); stored as "/api/assets/<id>"; resizable corners, alignment via paragraph; drag the Image tile to place it exactly → empty picture box (click or drop a file) turns into the picture there
- [x] Roles: add/rename/delete/reorder, colour, signer/approver/CC, pre-assigned person (document sender / fixed email) — "Manage" window (2026-12-02)
- [~] Signing order, approval required, redirect after completion, document forwarding, signature forwarding, suggest edits / resolve, download, attach PDF to email, reminders, expiry — settings stored + edited (2026-12-02); acted on in 14.8 sending

**Step 14.7 — Variables, Content library, Design, Attachments, Automations**
- [~] Variables: system (`Document.CreatedDate/ExpirationDate/RefNumber/SentDate/SeqNumber/Value/Name`, `Sender.*`, `<Role>.*`) + custom; `[Variable]` chips in text ✓ (2026-12-02); filled on New Contract → 14.8
- [ ] Content library: reusable blocks with folders; insert into a template; edit in the same editor
- [x] Design (PandaDoc layout): theme save-as-new / choose, theme colour, headings + text typography, Table / Pricing table / Table of contents styles (borders H/V/outline, style, width, colour, row + alternate colour, padding, header/section/text/description typography), page setup, background, header + footer with page numbers (2026-12-02)
- [x] Attachments: up to 10 files per template (PDF, pictures, Word/Excel/PowerPoint, 15 MB, magic-byte checked, private storage), rename, reorder, download (2026-12-02); shown on signing page → 14.8
- [ ] Automations: on completed / viewed → notify staff, email copy, move to folder

**Step 14.8 — Sending from editor templates**
- [x] New Contract for editor templates: person per role (pre-assigned / sender / staff default), CC, custom variables, email → "Review & edit document" (draft in the editor) or Send; approval flow; contract page (document, preview PDF, approval, suggestions) (2026-12-03)
- [x] Signing page shows the real document (variables filled, own fields live, others greyed until done) + attachments, download, forward a copy, pass signing on, suggest/resolve edits, redirect after signing (2026-12-03). Workflow: signing order on/off, reminders (background job), link expiry, default email, PDF-or-link completion email — all tested end to end

**Step 14.9 — Forms** (PandaDoc forms = public-link documents anyone can fill and sign)
- [ ] Form = template + public link; submissions become contracts

**Step 14.10 — Migration (after the app is complete)**
- [x] 2026-12-02 **Full read-only PandaDoc backup** (PandaDoc subscription ends soon): `docs/pandadoc_backup/` (git-ignored, personal data, delete after migration) — 110 active + 63 archived templates (details, pictures, one document's DOCX + PDF + fields), folder tree, content library, forms; pass 2 = up to 3 completed documents per template (PDF + answers) to find field positions. Scripts in the session scratchpad (pd_backup*.py)
- [x] 2026-12-02 Converter `backend/tools/pandadoc/convert.py` (DOCX → TipTap): blocks = PandaDoc spacer lines, page breaks = sectPr, px sizes, line spacing (atLeast ≥ 1.149), empty lines, space before/after, indents, paragraph backgrounds, highlights, links, lists, tables (spans, colours), pictures, pricing tables, variable values → chips. Checked against PandaDoc PDF positions: lines within ~3–7 px
- [x] 2026-12-02 Importer `backend/tools/pandadoc/import_templates.py` (re-runnable, `import_map.json`): same folders/subfolders, same names, roles (document-sender role = staff), custom variables, archived → archived; report `import_report.json`
- [x] Fields: read from PandaDoc's own editor (pd_capture.py) + positions measured on its page (pd_geometry.py) → every field with its exact place; 97 active templates re-imported with all fields (2026-12-03)
- [ ] Templates never sent in PandaDoc (no document to export): placeholder text + roles/variables; rebuild by hand (list in report)
- [x] Automatic page flow: the PDF continues long text on new pages (Chromium print); editor + signing page show dashed "Page N starts here in the PDF" lines (2026-12-03)
- [~] Archived templates → Archived ✓; content library → Content library ✓ (15 items read from PandaDoc's editor, roles kept, 2026-12-02); forms → Forms
- [ ] Automated check of every template (field count/type per role vs PandaDoc, each field's text context vs the PandaDoc PDF, page count) + report; team double-checks

**Later:** pricing tables + credit card payments (the 6 credit-card templates use a pricing table with a 3.65% merchant fee).

---

## Phase 13 — Own signing engine (remove Documenso) 🔶 **(decided 2026-11-30)**
Living High no longer needs Documenso. We sign, seal and archive everything ourselves. The phases below that mention Documenso describe the old system.

**Decisions (user, 2026-11-30):** any number of signers per template (Tenant 1, Tenant 2 … + optional "Living High rep"); everyone signs at the same time by default, "in order" optional per template; extra signers can be optional; one decline stops the contract; email code (OTP via Resend) before signing; free self-made seal certificate to start (pyHanko); photos/attachments stored separately and listed with SHA-256 on the certificate; IP/device shown to everyone who can see the contract; certificate + audit log are our own design (PandaDoc-style layout, no Living High logo, no PandaDoc branding) with a QR code + public verify page per certificate; dashboard/contract page keep the same timeline and the same 3 download buttons.

**Step 1 — Certificate + audit log design**
- [x] `app/services/certificate_pdf.py` — Certificate of Completion (signer cards with signature, times, IP, device, identity, consent; attachments; SHA-256 fingerprints; QR) + Audit Log (same steps/words as the activity timeline, IP/device details, integrity hashes). fpdf2 + segno, Manrope/DM Sans/Dancing Script (OFL) in `app/assets/fonts` (2026-11-30)
- [x] `generate_sample_certificate.py` — sample PDFs with fake data (2 signers) (2026-11-30)
- [ ] User approves the design

**Step 2 — Backend signing core**
- [ ] Template signers list (`templates.signers`), fields belong to a signer; drop `documenso_*` use for new templates
- [ ] Per-recipient signing token (random, SHA-256 stored, expiry, revocable), signing order, status per recipient
- [ ] Public signing API (`/api/sign/{token}`): load document + own fields, email code, consent, save values, uploads (attachments, live photos), finish, decline
- [ ] Events become the audit trail: IP + device columns, hash chain (`prev_hash`/`hash`), same names for timeline and audit log
- [ ] Finalise: draw values + signatures onto the PDF (pypdf + fpdf2), seal with pyHanko, certificate + audit log, store with SHA-256, email signed copy to every signer
- [ ] Public verify page `/verify/{reference}` (shows status, signers, fingerprints — no personal details beyond names)

**Step 3 — Tenant signing page (mobile first)**
- [ ] `/sign/<token>`: email code → consent → guided fields ("Next field") → draw or type signature → finish; decline option
- [ ] Attachment upload + live photo (camera with live preview, not the gallery)

**Step 4 — Editor + sending**
- [ ] Editor: signers (Tenant 1/2/…, Living High rep, Staff), colour per signer, new **Attachment** and **Live photo** fields; save no longer calls Documenso
- [ ] New Contract: name + email per signer; "Signed 1 of 2" status
- [ ] Sending switches to our system; contracts already sent through Documenso finish there

**Step 5 — Remove Documenso**
- [ ] When no open Documenso contracts remain: delete `documenso_client.py`, webhooks, send queue, catch-up; cancel the Documenso plan
- [ ] Then: reminders, expiry, staff notifications (our own scheduler)

**Open:** how long to keep ID photos (ask client); lawyer check of the new signing process.

---

## Phase 0 — Foundation ✅
- [x] MVC backend (FastAPI + Tortoise) and React/Vite/Tailwind frontend scaffold
- [x] Neon PostgreSQL connected, tables created, startup migrations (`ALTER TABLE … IF NOT EXISTS`)
- [x] Supabase Storage: private `contracts` bucket created (2026-11-26), upload / download / signed URL / delete
- [x] All Documenso calls isolated in `documenso_client.py`, retry on 429/5xx, friendly `DocumensoError`
- [x] Health check `GET /health`
- [x] Real `DOCUMENSO_WEBHOOK_SECRET` set in `.env` and Documenso dashboard (2026-11-26)
- [x] Supabase CORS checked — signed URLs already allow browser access (2026-11-26)

## Phase 1 — Templates (PandaDoc-style editor) ✅
- [x] Upload PDF → Supabase + Documenso template with placeholder Tenant recipient
- [x] PDF normalised on upload (explicit MediaBox per page) — fixes A4 text landing low/right (2026-11-26)
- [x] Editor: right-hand field panel, drag & drop or click to add, move, resize, delete, arrow-key nudge
- [x] Two field groups: **Tenant fills in** (signature, initials, date, name, email, text) and **Filled from contract** (data boxes)
- [x] Save replaces Documenso fields (no duplicates) and stores `documensoFieldId` per field
- [x] At least one Signature required to save; unsaved-changes warning
- [x] All PandaDoc field types Documenso supports: + Number, Checkbox, Radio buttons, Dropdown (2026-11-26, verified on live API)
- [x] Field settings panel: label, placeholder, required on/off, font size, alignment, character limit, min/max, options, pre-selected option, layout (stacked / in a row) (2026-11-26)
- [x] Editor: multi-select (shift-click, Ctrl+A), move together, duplicate (Ctrl+D), copy/cut/paste (Ctrl+C/X/V), bulk required/optional (2026-11-26)
- [x] Same data box can be placed several times (each copy is filled) (2026-11-26)
- [ ] Not possible with Documenso (skip unless we build our own): file uploads ("Collect files"), conditional fields, linked tenant fields, mask data. Card details / Stamp are out of scope.
- [ ] Re-upload real templates after the PDF fix (old uploads keep the placement bug)
- [ ] "Needs a witness" flag on templates, shown in the UI (legal: CLAUDE.md §17)
- [ ] Template preview / rename / replace PDF without losing fields

## Phase 2 — Sending contracts ✅
- [x] 3-step wizard: choose template → tenant details → review & send
- [x] Live PDF preview with data boxes filled (AU formats `$350.00`, `01/12/2026`); warns about blank boxes
- [x] Prefill data boxes by Documenso field ID (verified on live API)
- [x] `/envelope/use` sent as multipart with JSON `payload` (per spec)
- [x] Optional email subject + message
- [~] Australian date format (dd/MM/yyyy) + Australia/Sydney timezone sent on every contract — code done, live check blocked by Documenso 429 (re-check on next real send)
- [x] Save as draft; retries reuse the draft (no duplicate contracts)
- [x] Clear validation and error messages (no `[object Object]`)

## Phase 3 — Emails from our own domain ✅
- [x] Documenso sends **no** emails (`distributionMethod: NONE`, all `emailSettings` false) — verified live
- [x] Email 1: signing request with personal `signingUrl`, from `contracts@livinghigh.com.au`
- [x] Email 2: signed copy (PDF attached) after completion
- [x] Resend SMTP connected (`smtp.resend.com`, user `resend`, API key as password) — login verified 2026-11-26
- [x] "Resend email" button (signing link if unsigned, signed copy if completed)
- [ ] Set `EMAIL_REPLY_TO` to a real inbox (tenant replies otherwise go to contracts@, which is not a mailbox)
- [ ] First real email received from Living High (click Resend on the alex jordan test contract)

## Phase 4 — Webhooks & archive ✅
- [x] Event names fixed to `DOCUMENT_*` (were `ENVELOPE_*` — statuses never updated before 2026-11-26)
- [x] Secret verified; rejected when missing/wrong
- [x] Status only moves forward; duplicates safe; per-contract lock
- [x] On completion (background task): download signed PDF + certificate → Supabase with SHA-256 → `archived` → email signed copy
- [x] Audit events store no personal data
- [x] Back-filled the first real test contract (alex jordan) → archived, files stored

## Phase 5 — End-to-end test 🔶 (in progress)
- [x] First full run: template → send → tenant signed on phone → certificate produced (2026-11-26)
- [ ] Second run with all fixes: re-uploaded template, email from Living High, text placement correct, signed copy received, status `archived`
- [ ] Test on a real Living High tenancy form (not the generated test PDF)

---

## Phase 6 — New frontend (Lovable) + dashboard ✅ (2026-11-26)
- [x] Lovable-built frontend (React 19 + TanStack Start) replaced the old one; same code, wired to our backend
- [x] Real data everywhere via cached API layer (`frontend/src/api/`), auto-refresh every 30s and on focus
- [x] Dashboard: Created / Sent / Viewed / Completed / close rate, date ranges, funnel, 4-week trend, average time to sign
- [x] Contracts list: status tabs, search, sort, pagination
- [x] Contract page: real timeline, resend, **cancel** (Documenso `/envelope/cancel`), duplicate, **download signed PDF + certificate** (short-lived Supabase links)
- [x] Backend: `GET /api/contracts/overview`, `POST /{id}/cancel`, `GET /{id}/files/{kind}`, `GET /api/templates/{id}/pdf`, `GET /api/settings/`, configurable `CORS_ORIGINS`
- [x] Verified in headless Chrome: all pages load real data with no errors; tests 18/18; production build OK
- [x] NUMBER / CHECKBOX / RADIO / DROPDOWN + field settings (required, placeholder, options, pre-selected, layout, font size, align, character limit, min/max) added to the new editor (2026-11-26)
- [x] **Staff-chosen fields** (2026-11-26): Checkbox / Radio / Dropdown / Text / Number under "Filled from contract → Staff choose when sending". Staff answer them on New Contract step 2 ("Agreement options"); stored in `contracts.custom_values`; validated against the template; prefilled into Documenso and locked (read-only) for the tenant. Template save verified live; prefill of checkbox/radio/dropdown/number not yet confirmed live (Documenso 429) — confirm on the next real send
- [x] **Tick box** field (2026-11-26): box-only CHECKBOX (`tickOnly`) placed exactly over a box printed on the PDF (min size reduced to fit 4 mm). Tenant tick box = tenant ticks when signing. Staff tick box = `group` (question) + `optionLabel` (what the box means) + `groupMode` one/any; staff answer each question once on New Contract (`custom_values["group:<question>"]`); only chosen boxes are prefilled (`{type: checkbox, value: [""]}`). Prefill not yet confirmed live (Documenso 429) — confirm on next real send
- [x] New Contract asks only for the details the template prints (tenant name + email always). `weekly_rent`, `bond_amount`, `start_date` nullable; backend requires a detail only when the template uses its data box (2026-11-26)
- [x] New Contract **mirrors the template** (2026-11-27): one list in document order with the template's own labels (e.g. "Occupancy fee", not "Weekly rent"), pre-selected options + placeholders carried over, review step + contract page show the same list, backend drops details the template doesn't print, templates refresh live when saved. Tests: `src/test/contract-form.test.ts`
- [x] Info Sys template fields placed (2026-11-27): 15 fields (page 1 details/staff choices, page 7 tenant). Open: second "Minimum stay" blank meaning; "[Document.CreatedDate]" leftover text; ID upload (needs our own page)
- [x] Tick box "Show text on document" (`showText`) and radio/checkbox button size follows the box (`choice_font_size`) (2026-11-27)
- [x] **PandaDoc-style field panel** (2026-11-27): one set of field types with a **"Filled by: Tenant / Staff (before sending)"** picker (like PandaDoc roles) + Filled-by switch on each placed field; "Contract details" group for auto-filled data
- [x] **Dropdown editor** (2026-11-27): answer choices with reorder, paste-a-list (one per line), ready-made lists (Yes/No, Weeks/Months, 1–12, notice period, deposit weeks, minimum stay), placeholder, pre-selected answer, required
- [x] **Linked staff fields** ("Same answer as…", like PandaDoc Copy-and-link): staff answer once, printed in every linked place; linked fields share choices (`linkTo`)
- [x] **"Tenant can change the answer"** for staff fields (`tenantEditable` → Documenso `readOnly: false`)
- [x] Demo template for testing: `backend/generate_demo_template.py` → `demo_tenancy_agreement.pdf` (no placeholder text, tick boxes, initials boxes) (2026-11-26)
- [x] Removed the "Sample sign-in" notice — real login exists (2026-11-26)
- [ ] Delete leftover `_lovable/` folder (locked by Windows during the swap) and `ront.zip` when convenient

## Phase 7 — PandaDoc parity extras ⬜
- [ ] Automatic reminders from our email (e.g. day 2 and day 5 if unsigned) — scheduled job
- [ ] Expiry (e.g. 14 days) via Documenso `envelopeExpirationPeriod`; show "Expired"; handle `RECIPIENT_EXPIRED`
- [ ] Staff notification email when a tenant signs (or opens) — **(ask)** who receives it
- [x] Cancel / void a sent contract (`POST /envelope/cancel`) (2026-11-26)
- [x] Duplicate a contract (renewal or fix a mistake) (2026-11-26)
- [ ] Multiple signers: co-tenant, Living High rep, signing order — **(ask)** do contracts need this? Changes templates + sending

## Phase 8 — Staff login, roles & team ✅ (2026-11-26)
- [x] Real login: email + password (scrypt hashes), server-side sessions in an HttpOnly cookie, 14-day expiry, logout, login rate limit (10 tries / 15 min)
- [x] Roles same as PandaDoc: **Admin** (everything) · **Manager** (all contracts + templates, invites Members/Managers) · **Member** (own contracts only)
- [x] Account owner = seeded super admin `contracts@livinghigh.com.au` — can't be demoted/deactivated (no lock-out)
- [x] `backend/seed.py` (idempotent): tables, super admin (password from `SEED_ADMIN_PASSWORD` in .env), backfills contract owners
- [x] Team page (same Lovable UI): members, role change, deactivate/reactivate (signs out at once), transfer contracts, pending invites (resend / cancel)
- [x] Invite by email from Living High (Resend), link valid 5 days, accept page sets name + password and signs in
- [x] Change password in Settings (signs out other devices)
- [x] Every API route requires login except health, webhooks, login and invite links; contracts filtered by owner for Members
- [x] Verified: 27/27 permission checks (backend), headless browser check of login, team, settings, invite pages
- [ ] Forgot-password email (self-service reset) — today an Admin can't reset passwords; ask before building
- [ ] Production cookie settings when frontend/backend are on different domains: `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none`, set `FRONTEND_URL` + `CORS_ORIGINS`
- [ ] Change the seeded super admin password after first login (Settings → Change password)

## Phase 9 — Reliability ⬜
- [x] **Live updates over WebSocket** (2026-11-27): `/api/live` (session cookie + origin check); every contract change (webhook, sent, queued, archived…) is pushed to signed-in browsers that may see it; the frontend refreshes instantly. No polling (30s refresh removed)
- [x] **Catch-up with Documenso** (2026-11-27): once at backend start-up (`catch_up_on_start`) + "Check status now" button (`POST /api/contracts/{id}/sync`) — fixes contracts whose webhooks were missed. No periodic polling (user decision)
- [x] Incident 2026-11-27: Ajaz Gyle signed but webhook lost (tunnel down) → catch-up archived it and emailed the signed copy
- [x] Send queue for Documenso's document limit (2 new documents / ~5 min): contracts become **Queued** and are sent automatically when allowed; timeline + notice on the contract page; queued contracts can be cancelled (2026-11-26)
- [x] Documenso upgraded to Teams (2026-11-27); the queued contract was sent automatically. Re-check `x-ratelimit-limit` on `/envelope/use` on the next send
- [x] Replaced by start-up catch-up + manual "Check status now" (no polling, per user)
- [ ] Retry failed signed-copy emails (events `email.completed_copy_failed`)
- [ ] Error alerting (free option, e.g. email to admin on repeated failures) — **(ask)** if it needs a paid service

## Phase 10 — Tests ⬜
- [ ] Webhooks: bad/missing secret, duplicates, out-of-order events, unknown envelope
- [ ] Status transitions and archive idempotency
- [ ] Prefill mapping + AU formatting; template field → Documenso mapping
- [ ] Email building (escaping, attachments) with SMTP mocked
- [ ] PDF normalisation

## Phase 11 — Deploy ⬜ **(ask: hosting choice)**
- [x] Backend on Railway, frontend on Vercel (2026-11-28) — see CLAUDE.md §12b
- [x] All env vars set in hosting; HTTPS; production CORS (2026-11-28)
- [x] Documenso webhook URL → production backend (2026-11-28). Live test: send → opened → Viewed in 0.8 s → cancelled
- [ ] Scheduled jobs running (reconcile, reminders)

## Phase 12 — Docs & handover ⬜
- [ ] Refresh `docs/` (setup, env-vars, runbook, templates are out of date — e.g. runbook still says resend from Documenso)
- [ ] How to add a template (staff guide with screenshots)
- [ ] Runbook: tenant never got the email (Resend dashboard + Resend button), status stuck, PDF missing
- [ ] How to rotate keys (Documenso, Resend, Supabase)
- [ ] Handover doc for the client

## Later / nice to have **(ask before building)**
- [ ] GoHighLevel CRM integration
- [ ] Bulk send (one template → many tenants from CSV) for renewals
- [ ] Tenant uploads (ID, payslips)
- [ ] Import PandaDoc history into the dashboard

---

## Housekeeping
- [x] Real production agreements added in `docs/agreements/` (2026-11-27). `Lodgers Agreement - Fresh Rooms bank details.pdf` is a SIGNED contract with real tenant data — git-ignored, never commit or upload
- [x] 429 debugged (2026-11-26): `/envelope/use` allows 2 new documents per ~5 min (`x-ratelimit-limit: 1000, 2`) — handled by the send queue
- [x] Retry no longer waits more than 10s on 429; staff see "Documenso is busy, try again in a few minutes" (2026-11-26)
- [ ] Remove test template "ZZ Claude field test" (has one of every field type — useful demo until then)
- [x] Work committed and pushed by the user (2026-11-26)
- [ ] Remove test templates "ZZ Claude API test 2" (and its Documenso template) once real templates exist
- [ ] Old broken template `tenancy_standard` (no PDF, no recipient) is still active — deactivate it
- [ ] Backend runs without `--reload` (auto-reload missed changes on Windows) — restart after code changes
- [x] `.env.example` has all variables incl. SMTP (2026-11-26)

## Decisions log
| Date | Decision |
|---|---|
| 2026-11-26 | Field editor modelled on PandaDoc: admin sets up fields once per template; staff only fill a form |
| 2026-11-26 | All tenant emails sent from Living High's domain via Resend SMTP; Documenso sends none |
| 2026-11-26 | Data boxes are read-only TEXT fields in Documenso, prefilled by field ID |
| 2026-11-26 | Template PDFs normalised (explicit page boxes) before upload |
| 2026-11-26 | Tenant-only signer for now; multiple signers pending user answer |
| 2026-11-26 | Staff login = email + password, roles Admin / Manager / Member (PandaDoc names); Members see only their own contracts |
| 2026-11-30 | **Drop Documenso** — our own signing page, PDF sealing, certificate, audit log and verify page (Phase 13). Multiple signers, attachments and live photos added |
| 2026-11-30 | PDFs made with fpdf2 + pypdf (+ pyHanko seal). Never PyMuPDF (AGPL) |

## Open questions for the user
1. Do contracts need a second signer (co-tenant / Living High rep)?
2. Which real inbox should tenant replies go to (`EMAIL_REPLY_TO`)?
3. Who gets staff notifications when a tenant signs?
4. ~~Staff login type~~ — decided: email + password with PandaDoc-style roles (2026-11-26)
5. Hosting preference for deploy (Railway/Fly.io + Vercel/Netlify)?
