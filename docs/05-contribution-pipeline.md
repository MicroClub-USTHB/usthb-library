# 05 — Contribution pipeline (Form → Sheet → Action)

The goal: students add resources **without an account**, moderators approve them **without code**, and the site publishes them **without a server**.

```
┌──────────┐  POST formResponse ┌─────────────┐  auto  ┌──────────────────────────────┐
│ Website  │ ─────────────────▶ │ Google Form │ ─────▶ │ Google Sheet                 │
│ own form │  (entry.N = IDs)   │ (storage    │        │  Responses  (+ moderation    │
│ (no-cors)│                    │  only)      │        │              columns)        │
└──────────┘                                           │  Modules    = IMPORTDATA(csv)│
     ▲                                                 │  Published  = QUERY(approved)│
     │                                                 └──────────────┬───────────────┘
     │                                                    Publish to web (CSV, 1 tab)
     │                                                                ▼
     │      ┌──────────── GitHub Action: sync-resources (cron 6 h + manual) ────────────┐
     │      │ fetch CSV → parse → validate (Zod) → normalize Drive URL → dedupe         │
     │      │ → write content/resources/informatique.json → commit if changed           │
     │      │ → call deploy workflow                                                   │
     │      └──────────────────────────────────────────────────────────────────────────┘
     │                                         │
     └──────────── GitHub Pages ◀── deploy ────┘
```

## 1. Google accounts and ownership

- Create one Google account for the project (for example `usthb.library@gmail.com`). It owns the Form and the Sheet. Moderators are added as **editors** of the Sheet only.
- Never use a personal account. The project must survive maintainer changes.
- Keep the account's 2FA recovery with at least two maintainers.

## 2. The forms are storage, the site is the UI

Students never see Google Forms. The site has its own forms (`/contribute/` and `/report/`) with dropdowns, a module picker and validation. On submit it sends the answers to the form's `formResponse` endpoint:

- `fetch(action, { method: "POST", mode: "no-cors", body: URLSearchParams })` from `src/lib/forms.ts`. Google sends no CORS headers, so the response is opaque: a resolved fetch means Google received it, a rejection means the network failed.
- The CSP allows `connect-src https://docs.google.com` for this request only.
- Answers are **IDs**, not labels (`acad-thl`, `td,examens`, `fr`), so the taxonomy can change without touching the forms.
- A hidden honeypot field drops bot submissions.
- Anyone can still open the Google Form directly, so the sync validates every row again.

The form URLs and `entry.N` IDs live in `src/config/forms.ts`. They are public by nature. Never delete a question in a Google Form: a re-created question gets a new entry ID. Add new questions at the end.

### Form A: Add a resource

Every question is Short answer, not required, without response validation. The title is the machine key and becomes the Sheet header.

| Question | Value sent by the site |
|---|---|
| `url` | normalized Google Drive or Docs link |
| `title` | 3 to 120 characters |
| `types` | comma list of resource type IDs (`examens,corriges`) |
| `academic_year` | `2024-2025`, `several` or empty |
| `languages` | comma list of `fr`, `en` |
| `scope` | `module` or `collection` |
| `module_id` | module ID, empty when the student picked "My module isn't listed". Several IDs, comma-separated, when the Drive fits the same course in other tracks ("Same course in other tracks" in the form): the sync creates one resource per module |
| `track` | track ID |
| `year` | year ID, empty for a whole track |
| `semester` | semester ID, empty for a whole year |
| `module_name` | free text, only when the module isn't listed |
| `contributor` | optional name or club (no contact details) |
| `notes` | optional note for moderators, never published |

Module pages link to `/contribute/?module=<id>` and year pages to `/contribute/?track=<id>&year=<id>`, so the location is already picked.

### Form B: Report a link

| Question | Value sent by the site |
|---|---|
| `resource_id` | `res_…` |
| `url` | the resource link |
| `problem` | `dead`, `private`, `wrong-module`, `inappropriate` or `other` |
| `details` | optional free text |

The ⋯ menu on a resource opens `/report/?id=…&url=…&title=…`.

The same form takes **catalog reports** (a module or specialty missing, misnamed, in the wrong semester, no longer taught, renamed). Module, track and year pages link to `/report/?module=…` or `/report/?track=…&year=…`, and the Contribute page to `/report/` for a missing specialty. Then `resource_id` holds the subject (`module:acad-thl`, `track:master-iv:m2` or `catalog`), `url` the library page, `problem` one of `missing-module`, `wrong-name`, `wrong-semester`, `not-taught`, `outdated`, `missing-track`, `other`, and `details` starts with the academic year concerned, e.g. `[2025-2026] …`. They land in the `Reports` tab: a maintainer checks them against the timetables and updates the track YAML (`from`, `until`, `replacedBy`, `formerNames`, see [04](04-data-model.md)).

Both forms: do not collect emails, no sign-in, response editing off.

## 4. The Sheet

One spreadsheet linked to both forms. Tab `Resources` (Form A, columns A to N: `Timestamp` then the 13 questions) and tab `Reports` (Form B).

Moderator columns added to the right of `Resources`:

| Col | Header | Use |
|---|---|---|
| O | `status` | dropdown `approved`, `rejected`, `reported`, `archived`; empty means to review |
| P | `module_id_final` | dropdown from `Modules!A2:A`; only when `module_id` is empty or wrong |
| Q | `title_final` | optional cleaner title |
| R | `types_final` | optional comma list of type IDs |
| S | `approved_at` | date, format `yyyy-mm-dd` |
| T | `mod_notes` | internal |

Tab `Modules`, A1: `=IMPORTDATA("https://library.microclub.info/data/modules.csv")`.

### Tab `Published` (the only public tab)

```
=QUERY(Resources!A:T, "select O, B, C, Q, D, R, E, F, G, H, P, L, I, J, K, M, S where O = 'approved' or O = 'reported' format S 'yyyy-mm-dd'", 1)
```

Headers come from the question titles. `notes`, `mod_notes` and timestamps never leave the Sheet. Publish this tab as CSV (File, Share, Publish to web) and store the link in the repository variable `RESOURCES_CSV_URL`.

Mapping rules in `src/lib/content/sync.ts`: the module is `module_id_final`, else `module_id`. When neither is a known module and the row has `module_name` with a valid `track`, `year` and `semester`, approving the row **creates the module** (the catalog adapts to real courses): `"CODE · Full name"` gives the code, otherwise the initials are used. The sync reuses a module of that semester with the same name or code, and writes new modules to the generated, append-only `content/resources/<faculty>.modules.json`. Moving one into a track YAML with the same id makes the YAML version win. Years shared with another track are refused. With `scope = collection` and no module, the target is the `track` (plus `year` and `semester` when set). Unknown IDs are rejected with the row number.

## 5. Sync script (`scripts/sync-resources.ts`)

Algorithm:

1. `fetch(RESOURCES_CSV_URL)` with a 30-second timeout and 3 retries with backoff. Abort without changing anything if the response is not CSV or has 0 data rows while the current JSON has more than 20 resources. This guards against a broken or unpublished sheet wiping the catalog. The sync also aborts when the sheet lacks one of the `status`, `url`, `title` or `types` columns (every row would be skipped or rejected), and when it would remove more than 30% of more than 20 published resources. A moderator who really means that removal runs the workflow by hand with **force** ticked. Force does not cover:
   - a missing column;
   - a removal where rejected rows outnumber half the removed resources: the sheet is broken (a renamed column, say), so the rejected rows are fixed first;
   - emptying the catalog: a sheet with 0 data rows is still refused, forced or not ([#13](https://github.com/MicroClub-USTHB/usthb-library/issues/13)).

   The removal check only applies above 20 published resources, on purpose: a small catalog (a new faculty) routinely changes by a large share in one sync, so a percentage would block normal moderation. A renamed column is still caught at any size.
2. Parse with the built-in RFC 4180 parser (`src/lib/csv.ts`), header row → object keys.
3. Map each row to a candidate:
   - `url` → `normalizeDriveUrl()` (see [04-data-model.md](04-data-model.md) §5). Reject on failure.
   - target: `module_id` → `{kind:"module"}`, else `collection_*` → `{kind:"collection"}`, else reject.
   - `title` = `title_final || title`. Trim, collapse whitespace, strip control characters, enforce length.
   - `types` = `types_final` or the checkbox labels mapped to type IDs.
   - `academicYear` from the dropdown ("2024-2025" → keep; "Plusieurs"/"Je ne sais pas" → omit).
   - `contributor`: trim; drop if it contains an email address, a phone number or a URL (regex check).
   - `addedAt` = `approved_at` or today.
4. Validate with the `Resource` schema. Check that `moduleId` and `trackId` exist in the taxonomy (same loader as the build).
5. Compute IDs, deduplicate (§4 of the data model), sort.
6. Write `content/resources/informatique.json` (2-space JSON, trailing newline).
7. Print a job summary: added, removed, changed, and rejected rows with the row number and reason, so moderators can fix them. A sync that removes more than 10% of more than 20 published resources, but stays under the 30% stop, adds a warning line.

Rejected rows never fail the job. A crash (network, schema bug) does fail it, and so does a guard from step 1: the sync then writes nothing, prints the counts and rejected rows, and GitHub emails the maintainers.

## 6. GitHub Actions

### `sync-resources.yml`

```yaml
name: Sync resources
on:
  schedule: [{ cron: "17 */6 * * *" }]   # every 6 hours, off the hour
  workflow_dispatch:                     # "Run workflow" button for moderators
    inputs:
      force: { description: "Publish even if this sync removes more than 30% of the resources", type: boolean, default: false }
permissions:
  contents: write
concurrency: { group: sync-resources, cancel-in-progress: false }
jobs:
  sync:
    runs-on: ubuntu-latest
    outputs:
      changed: ${{ steps.commit.outputs.changed }}
    steps:
      - uses: actions/checkout@v5
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v5
        with: { node-version: 26, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm sync:resources
        env: { RESOURCES_CSV_URL: "${{ vars.RESOURCES_CSV_URL }}", SYNC_FORCE: "${{ inputs.force }}" }
      - run: pnpm validate
      - id: commit
        run: |
          if git diff --quiet; then echo "changed=false" >> "$GITHUB_OUTPUT"; exit 0; fi
          git config user.name "usthb-library-bot"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git commit -am "chore(data): sync resources"
          git push
          echo "changed=true" >> "$GITHUB_OUTPUT"
  deploy:
    needs: sync
    if: needs.sync.outputs.changed == 'true'
    uses: ./.github/workflows/deploy.yml
    permissions: { contents: read, pages: write, id-token: write }
```

Why the explicit `deploy` job: commits pushed with the default `GITHUB_TOKEN` **do not trigger** other workflows (such as `deploy.yml` `on: push`). Calling the reusable deploy workflow fixes this without a personal access token.

Pin action versions to the current major when implementing.

## 7. Moderator guide (to publish on the About page and in the Sheet)

1. Open the Sheet, filter `status` = empty.
2. For each row: open the link in a private window. Check that it opens without sign-in, that the content matches, and that it is not spam or a commercial book.
3. Choose `module_id` (or the collection columns), optionally fix the title and types, set `status` = `approved`, set `approved_at` = today.
4. Wait for the next sync, or press *Run workflow* on the "Sync resources" Action.
5. Check the Action summary for rejected rows.

Target: every submission handled within 48 hours.

## 8. Abuse and privacy

- The form collects no email address. The only optional personal field is the credit name, and the sync filters out contact details.
- Every link is reviewed by a human before it is published. URL validation accepts Google Drive/Docs hosts only.
- Takedown: a copyright holder writes to the project email (About page). A moderator sets `archived`. The link is gone after the next sync (≤ 6 hours, or immediately with *Run workflow*).
- Spam floods: temporarily close the form (*Responses → Accepting responses: off*) and show a banner (`site.ts` flag).
