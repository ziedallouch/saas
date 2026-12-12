---
name: demo-video
description: Use when asked for an explanatory or demo video of the ERP project, a screen recording or walkthrough of the portals (staff portal :4200, tenant portal :4201), a video on tenants (shared/dedicated), users and roles, workflows or the HR module, "vidéo explicative", "vidéo de démonstration", "enregistrer la navigation", or when a recorded video must be updated after a page, label or menu changes.
---

# Demo videos of the portals

`tools/video/` is a Playwright script that drives Microsoft Edge through the portals, burns French captions
and title cards into the page, and writes one `.webm` per video to `tools/video/out/` (gitignored).

| File | Role |
|---|---|
| `tools/video/scenario.mjs` | `accounts` and `videos`: every step and caption — edit this to change a video |
| `tools/video/record.mjs` | the engine: sign-in, overlays, highlight, typing, PrimeNG selects, API-error log |

| Video | Account | Writes to the dev DB? |
|---|---|---|
| `01-plateforme`, `02-client` | superadmin / acme-admin | no — overview tours |
| `03-tenants-abonnements` | superadmin | yes: a shared + a dedicated tenant, a staff user |
| `04-utilisateurs-roles` | acme-admin | yes: a tenant user (+ role assignment), a custom role |
| `05-workflows` | acme-admin | yes: a 2-level workflow (published, **not** assigned), a leave request |
| `06-module-rh` | acme-admin | yes: a department, an employee + contract, a mission order |

Demo data is named `Démo … {stamp}` and never edits existing records (no assignment, pack or existing row changes).
Writing demo data was agreed with the owner; ask again before adding a step that edits or deletes existing data.

## Before recording

1. The stack is up (`docs/CURRENT_STATE.md` → "Run locally"). Check:
   `Get-NetTCPConnection -State Listen -LocalPort 3000,8081,4200,4201,58080`.
2. Once: `cd tools/video; npm install; npx playwright install ffmpeg` (Playwright's recorder; the browser is
   the installed Edge).
3. **Passwords are typed by the user, never by the agent** (they are not in the repo). Run the script with
   no password set: a visible Edge window opens on the Keycloak form with the username filled in — tell the
   user to sign in there (the script waits 5 min). Or the user sets `$env:DEMO_STAFF_PASSWORD` /
   `$env:DEMO_TENANT_PASSWORD` in their own shell. The sign-in is cached in `out/.auth-<account>.json` and
   reused while the Keycloak session lives; delete it to force a new sign-in.

## Recording

```powershell
cd tools/video
node record.mjs              # every video
node record.mjs --only=05    # videos whose file name contains "05"
node record.mjs --headed     # watch it run
```

Run it in the background and wait: 03–06 take 2–5 min each. The run ends with "All steps played." or the list
of skipped steps. Then **look at frames** before delivering (seek the `.webm` in Edge and screenshot): a
skipped step usually leaves a dialog or panel open that blocks everything after it.

## Step kinds (`scenario.mjs`)

Every step takes `say` (caption shown before acting) and `hold` (ms after). Values may use `{stamp}` (unique per
run), `{password}` (random temporary password, never stored) and `{day+N}` (a future Monday that moves each run,
plus N days — leave and missions refuse overlapping periods, so fixed dates fail on the second run).

| Step | Does |
|---|---|
| `{ title, sub }` | full-screen title card |
| `{ menu: 'Label' }` | sidebar entry (labels: `projects/*/src/main.ts`, `module-menu.ts`, module `manifest.json`) |
| `{ click: 'text' }` | text or button name, substring; `exact: true` makes **both** exact; `last: true`; CSS (`#id`, `label[for=…]`) |
| `{ button: 'Name' }` | a button by accessible name |
| `{ fill: '#id' \| label \| placeholder, value }` | types it; date inputs take `YYYY-MM-DD` |
| `{ select: '#inputId' \| aria-label, option }` | PrimeNG select: option text, index, or array (multiselect) |
| `{ close: true }` | closes the open dialog (×, else Cancel/Close) — Escape is unreliable |
| `{ waitFor: 'text' }` · `{ goto }` · `{ press }` | wait for a toast/text, navigate, key |

Exact UI labels per page: read the page's template, or ask an Explore agent for a UI map of the pages.

## Common failures

| Symptom | Cause |
|---|---|
| `API 409 … only approver` | the filer would approve their own request: file it for an employee whose manager is someone else |
| `API 409 … overlaps` | fixed dates reused across runs — use `{day+N}` |
| everything after one step skipped | a modal/panel stayed open; check the frame. `click: 'Settings'` hit the topbar "Layout settings" until made `exact` |
| `API 404 GET /hr/me` | normal: acme-admin has no employee record |
| timeout waiting for `.layout-menu` | the portal's `ng serve` or gateway :8081 is down, or the user signed in with the wrong account |
| no "Create admin user" on a dedicated tenant | it stays "Database pending" until `npm run tenant:provision-dbs` (which provisions **every** pending dedicated tenant — don't run it without asking) |

Demo data cleanup: `npm run tenant:hard-delete` for the demo tenants; the rest is deleted from the portals.
An `.mp4` or a merged file needs the full ffmpeg (not installed — ask first).
