# CLAUDE.md — Civicscope Module

> Root context: Cowork\CLAUDE.md

> ⛔ **THE RYC MODULE IS GONE FROM THIS REPO** — cut over 2026-09-05, files DELETED 2026-09-12 (Phase 7, Keith's approval), public history PURGED 2026-09-14 and the two dead JWTs REDACTED 2026-09-15 (baseline head `72e70bd9ff6c`; every earlier commit id in these records no longer resolves). **Never re-add an RYC path here** — the application is `RYC/app/`, deployed with `bash RYC/app/deploy.sh`. What remains on purpose: the `vercel.json` 308 redirects to `command.ryoderconstruction.com` (asserted by `scripts/verify-routing.js`), the frozen `ryc_*` Supabase tables, the applied-migration ledger. Before any future rewrite of this public history, scan the mirror for secret shapes and `--replace-text` them in the same pass. Full record — commits, mirrors, the displaced commits, the GitGuardian re-report: [`history/ryc-module-removal-2026-09-12.md`](history/ryc-module-removal-2026-09-12.md).

> **📂 WHERE THE DETAIL WENT (2026-09-15).** *(The public `civicscope` repo still carries the pre-split copy of this file by Keith's decision, 2026-09-15 — the split, `topics/` and `history/` are deliberately not published there; deferred, no action. Work from this local file and its topic files. Record: `infra/cleanup-civicscope-post-migration-2026-09-15.md` § 7.)* This file was 243,773 bytes ≈ 99,000 tokens — four times the 25,000-token single-read cap — so every session start truncated it and never reached the queue, the rules or the lessons. Product records, the deploy exit-code contract, the routing table and the lessons moved **verbatim** to `topics/` (current detail) and `history/` (dated records), indexed in [`HISTORY.md`](HISTORY.md). **Load the topic file before the task, not at session start:**
>
> | If the task touches… | Read first, in full |
> |---|---|
> | **Any deploy** — `push_civicscope.ps1`, exit codes, `-Resume`, the gates, the harness | [`topics/deploy-exit-code-contract.md`](topics/deploy-exit-code-contract.md) — **canonical; exit 0 is the only success code** |
> | `vercel.json`, redirects, rewrites, routing probes | [`topics/routing.md`](topics/routing.md) |
> | *Retired 2026-12-13:* Ask / Municipal Documents — `/centreville`, `/bristol`, `muni_*` tables, ingest, chunker, the village-website source, the second writer, tenant #2 | [`topics/muni-documents-ask.md`](topics/muni-documents-ask.md) |
> | Well Testing / Water — `/water`, `water_*` tables, `derive()`, the MOR, `build-mor.py`, the 2026-09-11 adversarial review rounds, "no plant access code" | [`topics/water-plant-daily-log.md`](topics/water-plant-daily-log.md) |
> | The town admin page — `/water/admin`, `api/water-town.js`, `app_users.town_admin`, `water_admin_log`, who may sign in to a town's office pages | [`topics/well-testing-town-admin.md`](topics/well-testing-town-admin.md) |
> | Setting up a second Well Testing town — `scripts/new-town.mjs` (dry run, `--apply`, `--check`), the town spec, the town's one literal `vercel.json` page line (the one step that needs a release), the crew tablet's `?wssn=` address, what is not supported yet | [`topics/well-testing-new-town-runbook.md`](topics/well-testing-new-town-runbook.md) |
> | Google sign-in, per-village client ids, the MOR reminder | [`topics/google-signin-and-mor-reminder.md`](topics/google-signin-and-mor-reminder.md) |
> | *Retired 2026-12-13:* The usage report, Bristol's corpus and chips, the retro chunk pass, the admin's Ask/Usage/Water tabs, the flaky deploy harness | [`topics/muni-usage-bristol-corpus-2026-08-25-26.md`](topics/muni-usage-bristol-corpus-2026-08-25-26.md) |
> | *Retired 2026-12-13:* R-1 setbacks, the question bank, WHO-asked attribution (migration 059) | [`topics/r1-setbacks-question-bank-attribution-2026-08-26.md`](topics/r1-setbacks-question-bank-attribution-2026-08-26.md) |
> | *Retired 2026-12-13 (also holds the live hub and sales page):* Marketing landings (`/for-schools`, `/for-government`, `/for-infrastructure`) | [`topics/segment-hub-pages.md`](topics/segment-hub-pages.md) |
> | **The operating rules** — before any deploy, verification gate, corpus ingest, admin, env-var, Pool or Centreville product work (the former `### Operating rules that govern work here`, moved 2026-09-15) | [`topics/operating-rules.md`](topics/operating-rules.md) |
> | The lessons behind the rules (the former `## Key Learnings`) | [`topics/key-learnings.md`](topics/key-learnings.md) |
> | The 2026-08-26 Codex review of Ask + Water and what it settled · the three rounds closed 2026-09-02 | [`history/codex-review-ask-water-2026-08-26.md`](history/codex-review-ask-water-2026-08-26.md) · [`history/closed-2026-09-02.md`](history/closed-2026-09-02.md) |
> | **The 2026-12-13 retirement** — Keith's words, Release 1 (live 2026-12-13), Release 2 (live 2026-12-14), what was kept | [`history/cost-tools-and-ask-retirement-2026-12-13.md`](history/cost-tools-and-ask-retirement-2026-12-13.md) |
> | Is Well Testing ready for a second town? — the 2026-12-13 audit | [`history/well-testing-second-town-audit-2026-12-13.md`](history/well-testing-second-town-audit-2026-12-13.md) |
> | The nightly data backup (`cs-db-backup`) | [`../monitoring/cs-db-backup/README.md`](../monitoring/cs-db-backup/README.md) |
> | Text moved out of this file on 2026-12-13 and 2026-12-14, hashed | [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md) · [`history/closed-2026-12-14.md`](history/closed-2026-12-14.md) |
> | The crew tablet's storage rebuild and the second-town release (2026-12-14) — the saved-record layout, the offline worker, **why the tablet is never rolled back below `v1.7.0`**, the known limits | [`history/well-testing-tablet-storage-rebuild-2026-12-14.md`](history/well-testing-tablet-storage-rebuild-2026-12-14.md) |
> | **The 2026-12-17 full-tool review and its fix batch** — the month-end rule (only a report made after the month ends counts), what shipped, what is left | [`history/well-testing-review-fixes-release-2026-12-17.md`](history/well-testing-review-fixes-release-2026-12-17.md) |


---

> **📚 History & deep reference → [`HISTORY.md`](HISTORY.md)** — version history, dated change logs,
> retired/paused subsystems. Deliberately NOT loaded at session start; open on demand.
>
> This file is the **operating contract**: what it is, what's live now, how to work here, and
> what's open. Deep history goes to `HISTORY.md` **for findability, not for size** — nothing is
> deleted, condensed or summarised to hit a token number. There is no token budget here; the only
> legitimate size problem is genuine **read truncation**, fixed once by splitting into topic files
> behind a concise index, verbatim. Root `CLAUDE.md` § Execution Discipline → 7 and
> `auto-memory/feedback_preserve_context_verbatim.md`.
> *(Corrected 2026-08-05 — this line previously imposed a "~8K tokens" cap, contradicting the
> preserve-context rule Keith set 2026-08-01.)*

## What It Is
**Well Testing for small water systems.** The crew enter readings on a tablet at the well; the operator in charge reviews the month and produces the State report. Sold to the local water operator (Michigan only; Centreville is town one). Also here: the pool runtime (`/pool/*`) and the board records export page (`/board-export`, for FundView). The cost tools, Ask and Ask Bristol were **retired 2026-12-13** (redirects to `/`, nothing deleted); Ask Centreville was retired 2026-12-14 (Release 2, `4d670b9a6c25`): [`history/cost-tools-and-ask-retirement-2026-12-13.md`](history/cost-tools-and-ask-retirement-2026-12-13.md). No JBK branding anywhere. *(Old description: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

**Repo:** anchoradvisorsnorth/civicscope

> **Groundwork newsletter — PAUSED (as of 2026-06-11).** Weekly CivicScope-branded civic-development newsletter for greater Michiana. v1 was fully built and deployed at [groundwork.civicscope.io](https://groundwork.civicscope.io) (collectors → extractor → assembler → web archive; Edition #1 in `civic_issues`), but the project is **on hold** — its remaining work (Resend send wiring, VM cron, PDF fallback, Cost Lens) is NOT active. See **Groundwork architecture** section below. **NOTE:** Groundwork and the **Municipal Agenda Notifier** (the live Clark tool, below) are **separate products** — Groundwork grew out of the Elkhart/Clark agenda exercise but must not be merged with it.
**Hosting:** Vercel (auto-deploy from GitHub)
**DB:** Supabase — raw fetch only, NEVER @supabase/supabase-js
**Email:** Resend from info@civicscope.io — **Free tier since 2026-07-19** (was Pro May 21–Jul 19; campaigns dormant, ~50 sends/mo, free caps 3,000/mo·100/day·1 domain are fine). **Account login = keith@anchoradvisorsnorth.com** (NOT info@civicscope.io — resets/billing land in the AAN Gmail) *(2026-12-13: lead and digest mail retired; the Well Testing reminder, the sales-page form and the pool still send.)*
**AI:** none since 2026-12-14 (Release 2 retired Ask Centreville; `POST /api/muni-ask` answers 410 and was the last model call). `api/claude.js` is retired behind a 301 (2026-12-13); its record: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).
**Deploy:** PUSH_CIVICSCOPE.bat → GitHub Trees API → Vercel (~60s)

---

---

## Product Suite & Current Versions

| Product | URL | Audience | Version |
|---------|-----|----------|---------|
| **Well Testing — crew tablet** | **app.civicscope.io/water** | **Water plant operators (no logins, by design)** | **v1.7.1-water** (2026-12-17, `c77c8b6`: a redraw keeps the chosen sample site; a save counts only on a clear yes from the server), service worker `water-v2` (v1.7.0, 2026-12-14, `5a042b50a82e`: each unsent reading saved by itself and stamped with its town, one sender per town, `?wssn=` picks the town; ⛔ never roll the tablet back below `v1.7.0`, fix forward — record: [`history/well-testing-tablet-storage-rebuild-2026-12-14.md`](history/well-testing-tablet-storage-rebuild-2026-12-14.md)); v1.6.0 (2026-11-17) — PIN at the well when the town has it on (off here); typed numbers checked at the well; dates shown month/day/year (2026-10-07); plant-timezone date, offline boot on the saved profile (today's status only), one flush at a time (2026-09-11) |
| **Well Testing — OIC review** | **civicscope.io/water/review** | **The OIC who signs the MOR** | **v1.14.6-oic** (2026-12-17: "absent" is clean, routine and repeat samples counted apart, draft and final reports worded apart; server `1.16.1-waterops`, migration `108`; 2026-12-14: draws before the sign-in lookup answers, "Enter readings" names the town; 2026-11-18: banner wording, Town settings link; 2026-11-17: Mark as filed removed, months close by themselves; server `1.16.0-waterops`) — daily review + **Monthly report** workspace; well samples in the form's Other block; generated workbooks listed with Remove (migration `081`); `build-mor.py` writes Excel's operand classes (no `#VALUE!`) and Michelle's print setup (2026-10-08) (`?view=report`); two Codex adversarial rounds 2026-10-08 fixed and deployed; server `1.12.0-waterops`; migrations `079` (dismissals) and `080` (`data_version`). Full version record, verbatim: [`topics/water-plant-daily-log.md` → *OIC review — version record*](topics/water-plant-daily-log.md#oic-review--version-record-moved-2026-10-08) |
| **Well Testing — town admin (NEW 2026-11-18)** | **www.civicscope.io/water/admin** | A town's own admin (Centreville: Michelle; Keith as CivicScope) | **v1.1.1-townadmin** (2026-12-14: addresses name the town), server `1.0.0-watertown`, migration `106` — report details, PIN at the well, operators, office sign-ins; every change recorded. Record: [`topics/well-testing-town-admin.md`](topics/well-testing-town-admin.md) |
| **Village page (the sign-in entry)** | **www.civicscope.io/centreville** (a literal line per town) | A town's office staff (Google sign-in) | `civicscope-village v2.5.1` live (2026-12-14: the Ask card removed; the crew notice names `civicscope.io/water?wssn=01310`). Record: [`topics/google-signin-and-mor-reminder.md`](topics/google-signin-and-mor-reminder.md) |
| **Well Testing sales page** | **www.civicscope.io/well-testing** | The local water operator, incl. contract operators | `well-testing-landing v1.0.1` (2026-12-13) — **no pricing published**; form → `contact_inquiry`. Record: [`topics/segment-hub-pages.md`](topics/segment-hub-pages.md) |
| **Hub (front door)** | **www.civicscope.io/** | Everyone | `hub v1.3.0` (2026-12-13, `fe6902bc4141`) — presents Well Testing only |
| **Board records export (NEW 2026-09-18)** | **www.civicscope.io/board-export** (link carries `?org=&t=`) | **A school district's own staff, signed in to their BoardDocs** — a bookmarklet copies minutes/packets/attachments from *their* tab to the private `board-exports` bucket. Built for FundView's Loogootee; no CivicScope branding | **v1.0.0-boardexport** — `api/board-export.js` `?ver=1`; tokens in `BOARD_EXPORT_TOKENS` via `scripts/setup-board-export.mjs`; pull with `scripts/pull-board-export.mjs`. Record: `FundView/topics/district-policy-corpus.md` |
| Admin | app.civicscope.io/admin | Keith only | v1.0.1-admin (2026-12-17: a Water save can only go to the selected town) — trimmed 2026-12-14 (cost-tool buttons removed, history kept) |
| The Pool (not a CivicScope product) | www.civicscope.io/pool | Keith's friends | Runtime here; records in [`Pools/CLAUDE.md`](../Pools/CLAUDE.md) |
| Retired 2026-12-13 and earlier | Municipal, Schools, Infrastructure, `/qa`, `/try`, the Ask sales page, Ask Bristol, Pro, GC, RYC Scheduler | — | Redirect to `/` (RYC: to Command). Old table: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md) |

Nothing is pending release (2026-12-14). Local only, never released: the new-town setup tool and the welcome email.

**Version rule:** Bump the page's version comment on every change, and the admin page's product card too if it lists the page. *(The rule as it stood and "The 3-vertical free model (June 6, 2026)" moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

### Segment Hub Pages (marketing landings)

Moved verbatim to [`topics/segment-hub-pages.md`](topics/segment-hub-pages.md) on 2026-09-15 — read it before editing `for-schools/`, `for-government/` or `for-infrastructure/`.
*(2026-12-13: the three landings are retired and redirect to `/`. What is live is the hub and the Well Testing sales page.)*

## Prompt Standards — retired 2026-12-13
The cost-tool prompt rules moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).

---

---

## API & Infrastructure
- All api/*.js use raw fetch to Supabase REST
- `api/claude.js` (the cost tools' model passthrough), the cost-tool email routing and the daily estimator digest are retired since 2026-12-13 — the three bullets moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md)
- Vercel env vars: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_KEY, RESEND_API_KEY
- No JBK references anywhere — removed March 2026

---

## Supabase Tables
The tables that matter now are Well Testing's: the `water_*` tables (readings, supplies, wells, feeds, report generations and filings — [`topics/water-plant-daily-log.md`](topics/water-plant-daily-log.md)), `app_users` (who may sign in — [`topics/google-signin-and-mor-reminder.md`](topics/google-signin-and-mor-reminder.md)) and `muni_tenants` (one row per town; `active` stays `true` for a town that uses Well Testing — [`topics/well-testing-town-admin.md`](topics/well-testing-town-admin.md)). The retired products' tables (`tool_runs`, `leads`, `tenants`, `muni_docs`, `muni_chunks`, the campaign tables) still exist and nothing was deleted; `muni_*` also holds FundView's `sd-*` corpora. The `tool_runs` and `tenants` schemas moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).

---

---

## Routing (vercel.json)

The full route/redirect/rewrite table moved verbatim to [`topics/routing.md`](topics/routing.md) on 2026-09-15. **Read it before touching `vercel.json` or `middleware.js`.** Standing rule: `scripts/verify-routing.js` asserts every redirect's exact destination and status on each static deploy — a new route is not shipped until that table and the gate agree.

## Schema Changes (Supabase)
**Data goes through the service-role REST API. SCHEMA goes through versioned migrations** —
`Civicscope\migrations\NNN_name.sql` plus a required `NNN_name.verify.sql`, applied by
`node scripts/db-migrate.js apply`. Dry run is the default; the migration, its verification
assertion and the ledger row commit as ONE transaction, so a failed verify rolls the change back
instead of leaving a half-true schema live. Full contract:
[`migrations/README.md`](migrations/README.md).

**Do not ask Keith to paste SQL into the Supabase SQL editor.** The wrapper authenticates itself
from protected storage and refuses to run unless the API confirms it is pointed at the CivicScope
production project — by reference, name and health — before doing anything. (The reference itself
is not written here: this repo is PUBLIC, and infrastructure identifiers belong in
`infra/env-var-inventory.md`, not in a public git history.) Root `CLAUDE.md` § Execution
Discipline → 10 is canonical.

⚠ **The legacy `schema_*.sql` files in this folder are NOT in git** *(15 on 2026-08-12; **3 as of
2026-09-15** — `schema_civic.sql`, `schema_cs_clicks.sql`, `schema_pool_identity.sql` — after the 12
`schema_ryc_*.sql` files moved, tracked, to `archive/ryc-module-civicscope-2026-09-12/` on 2026-09-12)*
— `Cowork/.gitignore`
ignores `Civicscope/**` with narrow re-includes, so the DDL defining production has no history,
no diff and no undo. New work goes in `migrations/`; whether to re-include
`Civicscope/migrations/**` and `Civicscope/scripts/db-migrate.js` (both secret-free by inspection)
is a one-line decision for Keith.

## Deploy Workflow
1. Edit files locally in Cowork\Civicscope\
2. Run PUSH_CIVICSCOPE.bat `<comma,separated,paths>` `["message"]` — scope is REQUIRED
   - ⚠ `push_civicscope.ps1` must stay **UTF-8 WITH BOM** — the .bat runs Windows PowerShell 5.1, which reads no-BOM as ANSI and shatters on the script's em-dashes (bit 2026-07-08: deploy died at a parse error + "Press any key"). If a tool re-saves it without BOM, re-add before deploying.
   - Set `CS_DEPLOY_NONINTERACTIVE=1` for any agent/unattended run — it skips the `pause`/`set /p` prompts that otherwise block on a console.
3. ~~Run PUSH_RYC_SCHEDULE.bat separately for RYC scheduler only~~ — **RETIRED.** No RYC code deploys from here since 2026-09-12; the crew schedule and every other RYC surface are the RYC application (`RYC/app/`, `bash RYC/app/deploy.sh`). The script no longer exists in this folder.
4. CLAUDE.md pushed separately via GitHub Contents API PUT
5. Validate with the release script's own checks: exit 0 is the validation (the contract below). For a Well Testing change, also run a read-only before/after comparison of the Well Testing pages and services, as Release 1 did (44 requests; [`history/cost-tools-and-ask-retirement-2026-12-13.md`](history/cost-tools-and-ask-retirement-2026-12-13.md)). *(2026-12-13: `/qa` is retired; the old step moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

### Deploy exit-code contract — CANONICAL, moved verbatim to [`topics/deploy-exit-code-contract.md`](topics/deploy-exit-code-contract.md) on 2026-09-15

⛔ **Read that file in full before any deploy.** The contract in one breath, so no session ships on the summary alone: **exit 0 = deployed AND verified, the only success code** · 10 refused, nothing shipped · 20 commit landed with wrong/partial contents · 30 build failed or origin not serving it · 40 a verification gate failed · 50 deployed but NOT verified — re-run with `-Resume`, never report as done · 60 internal error. Verification is selected from the declared paths (profile × capability); the `water` derivation gate is never optional; content proof compares against the commit, not the working tree; `-Resume` is commit-centric and never writes; the harness certification is the `HARNESS-COMPLETE` line and nothing else (last certified 2026-12-14, local: 333/333 checks, 55/55 scenarios; before that 2026-09-12: 193/193, 45/45).

## Key Points
- Sandbox (START_SANDBOX.bat → localhost:8888) — retain for risky changes only
- No RYC code lives or deploys here (since 2026-09-12) — the 308 redirects in `vercel.json` are the only RYC-related content, asserted by `scripts/verify-routing.js`
- Acme = demo tenant only, never modify
- **The `ryc` tenant row (id `ca502d19`, created 2026-07-21) still exists in Supabase and nothing reads it.** The `/gc/ryc` + `/gc/ryc-internal` white-label pages, `api/gc-config.js`, `api/gc-log.js`, both rewrites and the whole `/admin` GC surface were removed 2026-08-26 and now 301 to `/`; Command Center is deliberately NOT tenant-wired until cutover auth or GC customer #2. The full historical note moved to [`history/ryc-module-removal-2026-09-12.md`](history/ryc-module-removal-2026-09-12.md) on 2026-09-15.

---

---

## Municipal Documents (`/centreville`) — NEW 2026-08-18

RETIRED 2026-12-13 — kept as the record of the retired product. The product record moved verbatim to [`topics/muni-documents-ask.md`](topics/muni-documents-ask.md) on 2026-09-15: what it is, the tables, the ingest and chunker, the village's own website as a third source, tenant #2 (Bristol) and what a second village cost, the zoning setback table answer and its four causes, county zoning in Indiana, the four latent bugs of 2026-08-25, the coincidental-exact-match suppression (migration 036), and the second writer on `muni_docs`/`muni_chunks`. Live production as of 2026-08-27: Centreville 616 documents / 3,843 passages; Bristol live as tenant #2. (Bristol's record inactive since 2026-12-13.) *(The paragraph as it stood: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

## Water Plant Daily Log (`/water`) — NEW 2026-08-18

The product record moved verbatim to [`topics/water-plant-daily-log.md`](topics/water-plant-daily-log.md) on 2026-09-15: the tablet and review surfaces, the unreachable safeguard (2026-09-02), `water_mor_filings`, Michelle generating the MOR herself (`api/build-mor.py`), the five-round adversarial review of the whole Centreville application (2026-09-11, FIX-FIRST each round, closed by Keith's decision), and **there is no plant access code (Keith, 2026-08-21)**. **Read it before any Water, MOR or `derive()` work.** Standing decisions from that record, so they are not rediscovered: no device binding on `/water` writes and no acknowledgement gate on warnings (Keith, 2026-09-02 — see `### Needs Keith` below).

## Google sign-in (`api/auth-google.js`) and the MOR reminder (`api/water-reminder.js`) — NEW 2026-08-25

Both records moved verbatim to [`topics/google-signin-and-mor-reminder.md`](topics/google-signin-and-mor-reminder.md) on 2026-09-15: the hub as the gate, each village bringing its own sign-in (the client id is DATA, migration 033), and "the MOR is due on the 10th" (the 7th, for the 10th). **Read it before touching sign-in, `app_users` or the reminder.**

## The usage report, Bristol's corpus and chips, the admin tabs — 2026-08-25/26

RETIRED 2026-12-13 — kept as the record of the retired product. Moved verbatim to [`topics/muni-usage-bristol-corpus-2026-08-25-26.md`](topics/muni-usage-bristol-corpus-2026-08-25-26.md) on 2026-09-15: `scripts/muni-usage.mjs` and the `referred` outcome, "Village Website" as data (migration 047), the invisible-byte split, the per-tenant "Try:" chips (048), the Bristol R-1 setbacks answer, the retro chunk pass and its thresholds, the partial-ingest guard, `--rechunk` never preserving tables, the usage report counting its own robot (049), town-hall hours not being a bug, the admin's Ask/Usage/Water tabs and the table-registry proxy, "August is still on paper" as a number, and the flaky deploy harness. *(The paragraph as it stood: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

## R-1 setbacks, the question bank, WHO-asked attribution — 2026-08-26

RETIRED 2026-12-13 — kept as the record of the retired product. Moved verbatim to [`topics/r1-setbacks-question-bank-attribution-2026-08-26.md`](topics/r1-setbacks-question-bank-attribution-2026-08-26.md) on 2026-09-15: the context ceiling binding on every R-1 question and the district a question names carrying no weight; `scripts/question-bank.mjs` and its first Bristol run (10 of 15, one cause); the UTC-printed-as-local clock; migration 059's three attribution signals; the end-to-end production verification. *(The paragraph as it stood: [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).)*

## Codex review of Ask + Water — 2026-08-26 → `history/`

The review, the six fixed the same day, the four that needed Keith, "Michelle owns the month" (the edit path, the day-after-an-edit defect, the anonymous-write hole on a filed month, the count-based filed-vs-held check, bacti corrections via migration 051, partial months answered by role) and the closing five moved verbatim to [`history/codex-review-ask-water-2026-08-26.md`](history/codex-review-ask-water-2026-08-26.md) on 2026-09-15.


## Open Action Items

Forward-looking action queue, and the **source of truth for the CRM dashboard's "Across All
Businesses → CivicScope" card**. Curated at `/wrap`.

> **What belongs here.** Live product work with a concrete next action, in priority order. The
> first five reach the AIOS Brief and the dashboard, so **the top five must be the five that
> matter.** Completed and superseded records live in [`HISTORY.md`](HISTORY.md); the *lessons* they
> paid for live under `### Operating rules` below and in `## Key Learnings`.
>
> `extractCivicScope()` (`Cowork/scripts/push_business_status.js`) reads **top-level bullets only**
> and filters lines carrying ✅ ❌ ⏸ `PARKED` `STANDING RULE` or `LIVE-PROOF`. A disposition can
> therefore stay written here without occupying a queue slot.

### Live work — in priority order

*Items 21–25 were added 2026-12-13 and lead the queue. The older numbers are kept because other records cite them.*

26. ✅ **RELEASED 2026-12-17 — the full-tool Codex review's fix batch** (Keith: "ship it once all three wells are in"; `c77c8b6`, exit 0; migration 108 applied; new backup program on the VM). ⛔ Only a report generated after the month ends stops the reminder or closes the month (Keith). First real reminder under the new rule: January 7, 2027. Record and what is left: [`history/well-testing-review-fixes-release-2026-12-17.md`](history/well-testing-review-fixes-release-2026-12-17.md).

21. ✅ **RELEASED 2026-12-14 — Release 2 and the second-town release** (Keith: "we dont need another codex
    review - lets get this all shipped"). Release 2 (`4d670b9a6c25`, exit 0): Ask Centreville retired, the trimmed
    owner's admin page, the approved privacy page. Second-town release (`5a042b50a82e`, exit 0, after the
    morning round and two independent checks): the rebuilt crew tablet `v1.7.0` with service worker `water-v2`,
    review page `v1.14.5`, town settings `v1.1.1`, village page `v2.5.1`. Migration 107 applied the same day on
    Keith's word. ⛔ Never roll the tablet back below `v1.7.0`: fix forward. Open from it: the tablet's known limits (no server duplicate key, so a
    tab closed mid-send can show a false "could not be sent"; the crew's own tablet has worked since 2026-12-15
    with signal, but holding readings with no signal is not yet shown on it; not tried in Safari). Records:
    [`history/cost-tools-and-ask-retirement-2026-12-13.md`](history/cost-tools-and-ask-retirement-2026-12-13.md) ·
    [`history/well-testing-tablet-storage-rebuild-2026-12-14.md`](history/well-testing-tablet-storage-rebuild-2026-12-14.md).
22. **KEITH DECISION — the commercial terms for Well Testing** — which company signs (today only the privacy
    page names one: Anchor Advisors North LLC), the customer agreement (there is none; `/terms` does not
    exist), the price (an idea is on record, not published) and how it is billed (nothing bills today).
    Asked 2026-11-17, still open. Keith, 2026-12-13: Centreville "will be paying for that service soon".
    Detail: the audit record → *What "commercial" still lacks*.
23. **KEITH DECISION — who town number two is** — if it is another water system that Michelle operates, one
    office person must be able to sign in for several towns, and that is not built (today a person has one
    town, or full CivicScope admin). Asked 2026-12-13, not answered. Setup for an ordinary second town:
    [`topics/well-testing-new-town-runbook.md`](topics/well-testing-new-town-runbook.md).
24. ⏸ **PARKED — left for now by Keith, 2026-12-13 — a paid Supabase plan, and
    the Google Drive copy of the nightly backup.** **Reactivation trigger: Keith raises either.** The CivicScope project is on the free plan and keeps no backups of its own; the Drive
    copy uploads village data, so it needs his approval. The nightly backup itself (`cs-db-backup`, on the VM
    since 2026-12-13) is proven: the first scheduled run was clean at 07:40 UTC 2026-12-14 (16 tables, 3,577
    rows, 25 files) and the automation registry shows it ok. The copy stays on the VM only.
    Record: [`../monitoring/cs-db-backup/README.md`](../monitoring/cs-db-backup/README.md).
25. **CLAUDE ACTION — open Well Testing items from the 2026-12-13 audit and the 2026-11-17 review** — no
    checks while the tablet is offline; the rejected-readings list is a dead end; notes, initials and site
    names have no length cap; anyone can read a town's supply row and download its reports; tank levels are
    assumed to be in pounds; `water_supplies.active` is enforced nowhere; no support contact on the tablet
    and review pages; the `egle-state` report has never been opened in Excel by a person; one person cannot
    serve several towns. From the 2026-12-14 tablet release: no server duplicate key (a tab closed mid-send can
    show a false "could not be sent"); not yet shown on the crew's own tablet with no signal (with signal it has worked
    since 2026-12-15), nor in Safari. Added by the 2026-12-17 review: no record of which office user made a correction; the report comparison leaves out
    fluoride, pH, wells 5 to 8 and site names; the tablet cannot record untracked tanks or tap fluoride, so
    `new-town.mjs` refuses such a town ([record](history/well-testing-review-fixes-release-2026-12-17.md)). Each goes
    through an independent check and releases on Keith's word. Detail:
    [`history/well-testing-second-town-audit-2026-12-13.md`](history/well-testing-second-town-audit-2026-12-13.md).
0. ✅ **The frozen RYC tables and views are gone from this project (migration 083, applied by Keith 2026-10-19).** Record moved verbatim to [`history/closed-2026-11-18.md`](history/closed-2026-11-18.md).
1. ✅ **The September 2026 MOR is FILED — recorded 2026-10-14** (Michelle sent it to EGLE). Record moved verbatim to [`history/closed-2026-10-18.md`](history/closed-2026-10-18.md).
2. ⏸ **PARKED — two release-suite resume scenarios share state** (`partial-then-resume-no-duplicate`,
   `foreign-journal-ignored`). Intermittent in August 2026; they passed in all six full runs of 2026-12-13/14 and
   were not changed. The cost tools' estimating gate named with them is removed and the exit-125 misread is fixed.
   ⛔ The lesson stands: before recording anything as flaky, run it twice and say which scenario moved.
   **Reactivation trigger: either scenario fails again.** Record, verbatim: [`history/closed-2026-12-14.md`](history/closed-2026-12-14.md).
3. ✅ **CLOSED 2026-12-14 — `/api/muni-ask` had no rate limit in front of a paid model call** (Codex finding 9). Release 2 retired Ask Centreville: the POST answers 410 before any model call. Record moved verbatim to [`history/closed-2026-12-14.md`](history/closed-2026-12-14.md).
3z. ✅ **WELL TESTING NEW-TOWN BUILD RELEASED 2026-11-17** (water `9450a36`, admin `50765ae`, both
   exit 0; migrations 101–103 applied). Months close by themselves (Mark as filed dropped), PIN at
   the well per town (off for Centreville), template kinds + town cover details. Record, contract
   and what is left: [`history/well-testing-new-town-build-2026-11-17.md`](history/well-testing-new-town-build-2026-11-17.md).
   Shared blank `egle-state` LIVE (`689f6e3`, `6fa893c`, mig 105). ✅ **2026-11-18:** the plain PIN is
   hashed and mig 104 applied; the **town-admin page is LIVE** (`84dc41a`, `2571378`, mig 106 —
   Michelle is Centreville's town admin). Its open items, with dispositions, are in
   [`topics/well-testing-town-admin.md`](topics/well-testing-town-admin.md) (first real signed-in
   use is LIVE-PROOF; wire its test into the release checks). Still open from
   [`history/well-testing-claude-review-2026-11-17.md`](history/well-testing-claude-review-2026-11-17.md):
   no checks offline (A4), rejected-queue dead end (A5), plausibility (A7), unbounded text (A8).
3.5. **Town-admin page follow-ups (CLAUDE ACTION, 2026-11-18).** The page's permission test
   (`scripts/verify-water-town.mjs`) is a required release check and is in git (done 2026-12-13/14). Left: point `api/water-ops.js` at `lib/office-user.js` at that file's next release.
   Detail and the parked items: [`topics/well-testing-town-admin.md`](topics/well-testing-town-admin.md).
3a. ✅ **DECIDED 2026-09-11 — Well 3, 2026-04-13 stays as recorded** (Keith). Record moved verbatim to [`history/closed-2026-11-18.md`](history/closed-2026-11-18.md).
3b. **Five review items left open by decision after five rounds (2026-09-11) — PARKED, each with
   its trigger:** the ≥3-strict-rows retrieval sufficiency rule can exclude an answer-bearing
   table that abbreviates a term (needs a distractor fixture before changing a threshold that
   took four migrations to settle); `verify-google-signin.mjs`'s forged-session check uses a
   nonexistent enrolment, so a broken HMAC would still read as "signed out" (needs a seeded
   fixture user); a Drive corpus replacement is visible to readers as a partial chunk set while
   it runs (needs a staged/versioned publish — trigger: the next multi-document re-ingest); the
   reminder cannot reconcile a delivery the provider accepted but the run never recorded past
   Resend's idempotency window (trigger: a second supply on the reminder); and the Well 3
   2026-04-13 row, which Keith decided to leave as recorded (item 3a). Detail: *THE ADVERSARIAL
   REVIEW* section above.
4. ✅ **"Mark as filed" was built 2026-09-11 and REMOVED 2026-11-17** — months close by themselves (item 3z). The 2026-09-11 record moved verbatim to [`history/closed-2026-11-18.md`](history/closed-2026-11-18.md).
5. ✅ **SUPERSEDED 2026-12-13 — items 5, 6, 7, 9, 10, 12, 14, 15, 16 and 17 were about the retired cost tools
   and Ask** (Bristol zoning gaps, minutes cited as adopted law, `cited_collections`, the school-BOT plan,
   infrastructure run variance, the digest cron, Centreville's empty permits folder, Centreville's logo,
   Bristol's counter hours, the June 6 loose ends). Records moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).
8. **Audit the pool's remaining best-effort SMS sends — `notifyLock` and both reminders.** They
   still swallow individual send failures — anything that does not report a per-channel count can
   fail exactly the way the "all picks are in" notice did on 2026-08-09: sent nothing, left no
   trace, and latched its own already-notified flag before calling. Fixed for that path
   (`3.8.0-allinreceipt`). 🚨 **And it happened to `notifyWinner` on 2026-09-14 exactly as this
   item predicted:** Week 2 auto-finalized during the Supabase gateway outage, the roster read
   returned `[]`, the pre-send latch recorded `announced:true` beside `texted:0 emailed:0`, and six
   players learned the result from each other. Fixed `3.18.0-notice-receipt` (`4c3efdc`): read
   retry, roster read throws, latch derived from the receipt, hourly sweep, alert to Keith on a
   zero-reach notice; gate 146 → 158. **`notifyLock` and the two reminders remain unaudited** — the
   same shape, and the lock notice carries every player's PIN. Detail in `Pools/CLAUDE.md`.
11. **Deploy-process findings still unresolved**
    (`REVIEW_civicscope-deploy-process_2026-08-01.md`): readiness polling instead of the 75s sleep,
    `pause` in the .bat, production-write tests. Finding #1 (blast radius) was fixed 2026-08-02 —
    `push_civicscope.ps1` now requires `-Paths`.
13. ✅ **CLOSED 2026-12-14 — a model-retirement calendar.** No CivicScope page calls a model since Release 2. Record moved verbatim to [`history/closed-2026-12-14.md`](history/closed-2026-12-14.md).
18. ⏸ **Groundwork (newsletter) — PARKED since 2026-06-11.** Entire backlog frozen: Resend send
    wiring, VM cron, PDF fallback for Mishawaka packets, Cost Lens integration, project-tracker
    dedup. Architecture preserved in **Groundwork — Architecture**. ⛔ Separate product from the
    Municipal Agenda Notifier — **do not merge**. **Reactivation trigger: Keith restarts the
    newsletter.**
19. ⏸ **The `tenants` table and its `acme`/`ryc` rows are still in Supabase and nothing reads them
    — PARKED deliberately.** Its DDL is one of the 15 legacy `schema_*.sql` files that were never
    version controlled (`migrations/LEGACY_INVENTORY.md`), so a `DROP` has no undo. Historical
    `tool_runs` rows with `product = 'gc-acme'` / `'gc-int-acme'` stay too — they are the record of
    what ran, and `/admin`'s Activity feed still badges them correctly. **Reactivation trigger:
    Keith asks for the drop; it is one migration.**
20. ⏸ **6 segments across the corpora match no chunk exactly — PARKED.**
    `reconcile-table-flags.mjs` reports them. Left alone rather than guessed at. **Reactivation
    trigger: a table goes missing from an answer.**

### ✅ Closed 2026-09-02 — three closed rounds moved verbatim to [`history/closed-2026-09-02.md`](history/closed-2026-09-02.md) on 2026-09-15

Round 3 (the write path is one transaction, migration 064) · round 2 (the Codex adversarial review of Ask + Water) · the well-testing pass before the Centreville meeting. Nothing in them is open; the rules they paid for are under `### Operating rules` below.


### Needs Keith — authority, a credential, or a judgement only he can make

> **STANDING RULE — Codex findings 3 and 4 were put to Keith on 2026-09-02 and he answered NO to
> both. They are DECIDED, not deferred. Do not re-open them, do not re-surface them in a backlog,
> and do not implement either as a side effect of adjacent work.** Both were High in the review, so
> a later session will find them again from the report and should read this before acting.
>
> - **NO device binding on `/water` writes.** `submit_reading` / `submit_dist` / `submit_bacti`
>   stay open. Keith's original shape holds — *"this is the wellhouse app, it needs to be super
>   simple"*, *"each inspector should just need to add their initials"*: no login, no access code,
>   and now no signed device token either. The accepted consequence, stated plainly so nobody
>   rediscovers it as a surprise: `operator_id` is optional, its PIN is checked only when the caller
>   also supplies one, a bare `operator_initials` string is stored as given, and the filed-month and
>   correction guards do not cover today's open date — so an unauthenticated POST can create a
>   plausible current-month row in someone's initials. **What makes the record trustworthy is
>   Michelle's review and signature under 1976 PA 399, not the tablet.** That was always the design;
>   it is now the design on the record.
> - **NO acknowledgement gate on warnings.** A flag is displayed and stored, and nothing more. `ok`
>   depends only on hard errors, so Submit stays live however loud the warning — including a
>   mistyped tank level giving a dose nine times the plant median. Rejected because turning an
>   advisory into a hard stop in a concrete room is how an operator learns to defeat the app, and
>   genuine operating exceptions have to stay possible. ⚠ The source comment that falsely claimed
>   flags were "acknowledged" was corrected 2026-09-02; **the comment was the defect, the behaviour
>   is intended.**

- **External dead-man's-switch for `cs-health`.** `cs-health` is one VM cron; if it dies (VM, cron
  or script) there are no checks *and* no alert, and only the weekly AAN email would surface it —
  far too slow. Needs an independent heartbeat (healthchecks.io free tier or UptimeRobot). **Only
  Keith can do the signup**: 2-min account → create one check → set the alert target (email/SMS) →
  paste the ping URL. Claude then adds ~5 lines on the VM to curl it at the end of each successful
  run. Closes the last "I can't be the last to know" gap.
  *(2026-12-13: the check itself now watches Well Testing — nine checks. The outside switch is still missing.)*
- ✅ **SUPERSEDED 2026-12-13 — four Keith items retired with the cost tools and Ask:** the OpenAI fallback in
  `api/claude.js`, working the 19 captured leads, the JBK-mention decision, and a CivicScope Meta Pixel.
  Records moved verbatim to [`history/closed-2026-12-13.md`](history/closed-2026-12-13.md).
- **Rotate `CRON_SECRET` on CivicScope's Vercel — it is far too short for what it guards.** Observed
  2026-08-11; the value and its length are in `infra/env-var-inventory.md`, deliberately not in this
  public repo. It protects an endpoint that sends mail and, since the `?dry=1` addition, answers
  with activity counts. Rotating is a one-liner and cannot break the schedule (Vercel injects the
  same variable into its own cron call). **Not done unilaterally — it is a live credential change.**
- ✅ **SUPERSEDED 2026-09-12/14 — RYC line codes and sub pricing in a public repo.** Nothing left to decide; record moved verbatim to [`history/closed-2026-11-18.md`](history/closed-2026-11-18.md).
- **Bring the 15 legacy `schema_*.sql` files under version control — or decide not to.** New schema
  work goes through `migrations/` and IS versioned (`Civicscope/migrations/*.sql` +
  `scripts/db-migrate.js`, narrowly re-included in Cowork's `.gitignore`, verified absent from
  `push_civicscope.ps1`'s manifest so they cannot reach the public repo). **The 15 legacy files are
  still untracked** — the DDL defining production has no history, no diff and no undo. Inventory
  (recorded, not applied): `migrations/LEGACY_INVENTORY.md`. It is a decision because they are
  large and some carry RYC control failures and dollar figures in their comments.
  ⚠ `schema_ryc_slice2e.sql` is still headed `STATUS: STAGED — NOT APPLIED`.
  *(Corrected 2026-09-15: that file WAS applied — as migration `072_ryc_number_identity_hardening.sql`
  on 2026-09-04, ledger row confirmed — and on 2026-09-12 it moved with the other 11 `schema_ryc_*.sql`
  files to `archive/ryc-module-civicscope-2026-09-12/`, where they ARE tracked. The decision is
  narrower than it was: **3 files remain untracked on this disk** — `schema_civic.sql`,
  `schema_cs_clicks.sql`, `schema_pool_identity.sql`.)*
- **Anthropic auto-reload** — a console toggle in Keith's Anthropic account. One Anthropic key with
  an org spend limit runs the entire stack; a zero balance takes every tool down. The
  `anthropic-key-health` VM watchdog alarms on a block every 15 minutes, but it cannot refill.
  Memory [[reference_anthropic_shared_key_spof]].

### Awaiting live proof — built, verified, not yet exercised by a human

- **LIVE-PROOF — Michelle has not used the new edit path.** The review page offers Edit on every
  line and Add on every gap; the server paths are verified but no human has driven the UI.
- ✅ **October 2026 closed by itself.** Generated by Michelle 2026-11-10; closed 2026-11-11 under the 2026-11-17 rule (read back from the live service 2026-11-18: closed, reason `generated`, no differences). The "closes when a filing row appears" note it replaces moved verbatim to [`history/closed-2026-11-18.md`](history/closed-2026-11-18.md).

### Operating rules that govern work here → [`topics/operating-rules.md`](topics/operating-rules.md)

Moved verbatim on 2026-09-15 (the file had crept back over the startup-load gate's 50KB warning
line). Invariants, not backlog — each was paid for; the incident is in [`HISTORY.md`](HISTORY.md)
or `topics/key-learnings.md`. **Read that file in full before any deploy, gate, corpus, admin,
env-var, Pool or Centreville product work.** The headlines, so a session knows what is there:
run `question-bank.mjs` after a corpus change, not on deploy · re-run `verify-sample-questions.mjs
--all` after any ingest · tag the Ask links you hand out (`?via=`) · a new file must be in
`push_civicscope.ps1`'s manifest (and the script keeps its UTF-8 BOM) · multi-file scope = call
`push_civicscope.ps1` directly · `-AllowUndeclared` is the normal case · never diagnose a gate
failure by re-running it · gate expectations are updated deliberately, never relaxed · a gate that
SKIPS must be named, not counted · a `catch` that logs and continues hides a broken field · a
best-effort catch that counts nothing is a silent-failure generator · the ordinary path proves
nothing about the amendment path · an empty Windows env var is a deleted one (and
`CIVICSCOPE_ADMIN_SECRET` cannot be recovered from Vercel) · ESM gate scripts are `.mjs` ·
`Civicscope/scripts/` is gitignored except narrow re-includes · the retired `ryc-invoices/` rule ·
`/admin` never edits `sample_questions` or `water_feeds` and nothing has a delete · Centreville
product changes go in `Civicscope\`, never `Centreville\`, and the code stays multi-tenant ·
CivicScope Free is the free model across all three verticals — only the GC white-label died. *(REVERSED 2026-12-13 by Keith: CivicScope is Well Testing; the cost tools and Ask are retired — see the file.)*

---

---

## Key Learnings → [`topics/key-learnings.md`](topics/key-learnings.md)

Moved verbatim on 2026-09-15. The headlines, so a session knows what is there: a comparison that cries wolf is worse than no comparison (`diffFiling`) · a missing storage bucket is not an HTTP 404 · a Windows console can decide whether a job finishes · never write a completion claim into the durable record before verifying it · a bulk job on the shared Anthropic key must police its own spend · retry transient network failures · a credential minted once at startup is a time bomb in a job that outlives it · measure before estimating a cost · gate the expensive step before it runs · a corpus that looks digital can be photographs · default effort is wrong for mechanical work · a weighted heading field is a liability · a report can count correctly and still lie (the digest's date) · two projects, one variable name · the `api/claude.js` image-payload cap · `api/claude.js` is a prompt passthrough with transport resilience only. **Open the file when a task touches any of those systems.**
