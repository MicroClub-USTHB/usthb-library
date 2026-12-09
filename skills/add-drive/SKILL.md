---
name: add-drive
description: Turn public Google Drive links of USTHB study material into USTHB Library contributions. Reads each Drive, works out the program, year, semester, module and content type (lectures, TD, TP, exams, Beskri series…), proposes modules missing from the catalog, shows the entries for approval, then submits them to library.microclub.info. Use when someone shares USTHB Drive links: the input is free text containing the links, with or without context around them.
argument-hint: any text with Google Drive links (context optional)
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/list-drive.mjs" *) Bash(node "${CLAUDE_SKILL_DIR}/scripts/catalog.mjs" *) Read
license: MIT
compatibility: Needs Node.js 18+ and internet access. No browser, account or API key.
---

# Add Drive links to USTHB Library

[USTHB Library](https://library.microclub.info) is a free catalog of Google Drive study resources for USTHB Computer Science students. Each catalog entry is one Drive link placed on one **module** (for example THL in L2 ACAD S4) or one **whole year or track** (a "collection"). Moderators approve every submission before it goes live.

Input: $ARGUMENTS

## Reading the input

The input has **no fixed structure**: it is whatever the user pasted or typed. It contains one or more Google Drive or Google Docs links, and possibly some text around them. The text is optional.

- **Links**: collect every `https://drive.google.com/…` and `https://docs.google.com/…` link anywhere in the text, in any order, in any format (bare, in Markdown, in a sentence, on its own line, with `?usp=sharing` or trailing punctuation). Remove duplicates. Ignore any other link.
- **Context**: everything else is context, in any language (French, English, Arabic, Darija, mixed) and any shape: a promo ("my promo started in 2022-2023"), a program or specialty ("M2 MIV", "ING3 sécu"), an academic year, a module, a note about one link ("the second one is only exams"). Context can apply to all links or to one link; work out which from the wording and the order. When context and folder names disagree, trust the folder names and say so in the report.
- **No context**: work from the Drive folder and file names alone.
- **No link at all**: ask the user for the Drive links, and stop.

## Golden rule: only certain entries

The goal is **correct** entries, not many entries. Place each Drive at the most precise level the folder and file names make obvious, and no further:

1. **Module**: the program, year, semester and the course are all clear.
2. **Semester**: the program, year and semester are clear but the course is not (a mixed folder, a vague name, two modules could fit). Send it as a collection for that track, year and semester. Moderators review every entry, so a semester-level entry is a safe, useful fallback.
3. **Year or whole track**: only the year (or only the track) is clear.
4. **Skip**: not even the track is clear. List it under "Skipped" with the reason.

Never guess from a vague name like "Cours", "Drive", "Divers" or "New folder": move up a level instead.

## The catalog adapts to the Drives

The catalog started from the faculty's official programme pages, and reality differs: courses get renamed, added or moved between semesters. **The Drives are the truth.** When a folder is clearly a course of a known track, year and semester but `catalog.mjs` has no matching module, do not skip it: propose the module (see "New modules" below). The moderator's approval creates it on the site. A year that the catalog does not list yet for a track (for example ING5 of a track that stops at ING4) is fine too: the new module creates it.

When you notice the catalog itself is wrong (a module name or semester that the Drive's files clearly contradict, a module that no longer exists), say so in your report: the user can tell the maintainers at <https://library.microclub.info/en/report/> ("Report wrong or missing information").

Only a whole **specialty** that does not exist in the catalog cannot be created from here. List those under "Needs a new specialty" with the program, years and module names you saw, so the user can ask the maintainers ([open an issue](https://github.com/MicroClub-USTHB/usthb-library/issues/new)).

Never submit:

- links you could not open (private, deleted, sign-in required);
- duplicates of material already on the site or already in the batch (see "Duplicates");
- personal data: student lists, groups, teams, mailing lists, grades, phone numbers, attendance sheets (often Google Sheets named "groups", "binômes", "teams", "responses", "liste");
- links that are not Google Drive or Google Docs;
- non-study content (club events, administrative forms, PFE company contacts).

## Scripts

They live in `scripts/` next to this file. Run them exactly as written below: Claude Code replaces `${CLAUDE_SKILL_DIR}` with this skill's folder, and in that form `list-drive.mjs` and `catalog.mjs` run without a permission prompt. In another agent, replace `${CLAUDE_SKILL_DIR}` with the path of the folder holding this file.

| Script | Does |
|---|---|
| `node "${CLAUDE_SKILL_DIR}/scripts/list-drive.mjs" <link> [depth=3]` | Lists a public folder as a tree (names, sub-folder links). For a single file or Doc link, prints its title. No browser needed. |
| `node "${CLAUDE_SKILL_DIR}/scripts/catalog.mjs" [filter…]` | Prints the live catalog: tracks, years, semesters, module IDs and names. Filter by words, e.g. `master iv`, `ing-sec ing4`, `licence-acad`. |
| `node "${CLAUDE_SKILL_DIR}/scripts/submit.mjs" <entries.json> --dry-run` | Validates entries against the live catalog (module exists, semester matches, link accessible) and finds duplicates (see "Duplicates"). Sends nothing. |
| `node "${CLAUDE_SKILL_DIR}/scripts/submit.mjs" <entries.json>` | Sends the valid entries to the contribution form. Only after the user approves. |

## Workflow

1. **Read every link.** Run `list-drive.mjs` on each one (depth 3 is usually enough; go deeper on a sub-folder only when its name is not clear yet). Mark inaccessible links as skipped.
2. **Load the catalog** for the programs involved: `catalog.mjs <filter>` (or no filter if the program is unknown). Use only module IDs and track IDs printed by this script.
3. **Map folders to entries**, following "Mapping rules" below. Prefer one entry per module folder. Add a whole-year collection for a top folder only when it clearly covers one year of one track and has no personal data inside.
4. **Write the entries** to a JSON file in a temporary location (see "Entry format") and run `submit.mjs entries.json --dry-run`. Fix or drop every invalid entry. Entries marked as duplicates are dropped, never resent. Read the ⚠ warnings and drop an entry when the warning shows it adds nothing new.
5. **Show the user** a summary and wait for an explicit yes. Use the "Report" format below.
6. **On approval**, run `submit.mjs entries.json` (no `--dry-run`). Report how many were sent, and that they go live after a moderator approves them. Do not resubmit on a partial failure without asking: list what failed.

## Mapping rules

### Programs, years and semesters

USTHB Computer Science has three programs. Semesters are numbered per program:

| Program | Years | Semesters |
|---|---|---|
| Licence (LMD) | `l1`, `l2`, `l3` | L1 = s1 s2, L2 = s3 s4, L3 = s5 s6 |
| Ingénieur (ING, 5 years) | `ing1` … `ing5` | ING1 = s1 s2, ING2 = s3 s4, ING3 = s5 s6, ING4 = s7 s8, ING5 = s9 s10 |
| Master | `m1`, `m2` | M1 = s1 s2, M2 = s3 s4 |

- A folder named "S1" inside an ING5 drive means the first semester of that year, so `s9`. Convert relative semester names (S1/S2, "1st semester", "2ème semestre") to the program's numbering.
- "3rd year" is `l3` in Licence but `ing3` in the engineering program: the program must be clear from names or hints.
- Common hint words: MIV or IV = `master-iv`, SII = `master-sii`, SSI = `master-ssi`, RSD = `master-rsd`, IL = `master-il`, HPC = `master-hpc`, BIOINFO = `master-bioinfo`, BIGDATA = `master-bigdata`, ACAD = `licence-acad`, ISIL = `licence-isil`, SIGL = `licence-sigl`, Cyber/Security/SEC = `ing-sec`, Software/GL/SOFT = `ing-soft`, IA/AI = `ing-ia`, tronc commun/TC (ING1-ING2) = `ing-tc`. Confirm with `catalog.mjs`.
- When `catalog.mjs` says a year is "shared with track X", use track X's modules for that year.
- Some modules are marked "[older curriculum]". They are valid targets like any other: match a Drive to the module its content belongs to, whatever its academic year. Never accept, reject or move a Drive because of the academic year alone.

### Modules

Match a folder to a module when its name is the module's code, name or an obvious variant in French or English: "BDD" = bases de données, "Compile" = compilation, "RO" = recherche opérationnelle / operational research, "GL" = génie logiciel / software engineering, "SE" can be système d'exploitation or software engineering (decide from the track's module list), "Anum" = analyse numérique, "DM" = data mining when the semester has that module. The module must be in the **same track, year and semester** as the folder's location. If two modules could fit, place the folder at semester level (collection). If none fits but the folder is clearly a course, propose a new module.

### Subject Drives (one course, several tracks)

Some Drives belong to a **course**, not to a year or specialty: "Compilation" or "Théorie des graphes" collected over the years, useful to every track that teaches that course (for example L3 ACAD, L3 ISIL and ING3 SOFT). Put such a Drive on **all** the matching modules in one entry: `module_id` as a list, `["soft-compil", "acad-compil", "isil-compil"]`. Pick the modules with `catalog.mjs` (same course name, same content level); the first one is the main placement. List only modules whose course really matches the material: "Compilation" and "Compilation 2" are different courses. The site shows the Drive on each module's page.

### New modules

For a course missing from the catalog, send `scope: "module"` with **no** `module_id`, and:

- `module_name`: `"CODE · Full name"`, for example `"TAQ · Test et assurance qualité"`. Use the full course name from the folder or the files (expand abbreviations you are sure about, like "Anum" → "Analyse numérique"). Keep the official code when the files show one; otherwise give a short uppercase code. Use the language of the material.
- `track`, `year`, `semester`: where the folder sits, all three required. The year must belong to the track's program and must not be one the track shares with another track (`catalog.mjs` prints "shared with track X": then use track X).

`submit.mjs --dry-run` links the entry to an existing module instead when the same name or code already exists in that semester. Do not propose a new module for a folder that is just a part of a known course (a chapter, a TD series): attach it to the known module.

### Content types

Set `types` from what is inside the folder (sub-folder and file names). Use only these values:

| Value | Name hints |
|---|---|
| `cours` | cours, cour, lectures, chapitres, slides, support |
| `td` | TD, série, exercices, tutorial |
| `tp` | TP, lab, labo, practical |
| `examens` | examen, exam, EMD, interro, contrôle, test, partiel, rattrapage |
| `corriges` | corrigé, correction, solution, sol |
| `beskri` | "Beskri", "série(s) Beskri", "Bescri": the well-known USTHB compilations of exercises and past exams for a module. Add `corriges` too when solutions are included |
| `resumes` | résumé, summary, fiche, cheat sheet |
| `projets` | projet, mini-projet, project |
| `livres` | livre, book, ouvrage |
| `autre` | videos, records, playlists, articles, anything else |

A folder that only holds exams of several modules of one semester becomes a **collection** for that semester with `types` `examens` (plus `corriges` when solutions are there).

### Academic year

Fill `academic_year` only when names or hints give it ("2024-2025", "2025", a promo year from which the year can be computed). A student promo that started year 1 in 2022-2023 was in year 3 in 2024-2025. Otherwise leave it empty. Use `several` for drives that mix many years.

### Language

`fr` by default. `en` when the course and file names are in English (common in ING SEC, ING IA and some masters). Both (`fr,en`) when clearly mixed.

### Titles

3 to 120 characters, in the language of the material, in the form "Module name: what it contains", for example `Bases de données: cours, TD, TP et solutions` or `ING3 SOFT S6: examens et corrigés`. No emojis, no personal names unless they are part of a meaningful label.

## Duplicates

Different people share the same course material: the same folder through two drives, a copy of someone else's folder, a re-upload. A duplicate wastes a moderator's time and clutters the module page, so the dry run checks every entry against the resources already published on the **same module** (or the same track/year/semester for a collection) and against earlier entries of the batch:

- **Same link** (same Drive ID) already published or already in the batch: duplicate.
- **Inside another one**: the folder is a sub-folder of a published folder on the same module: duplicate.
- **Same files**: 80% or more of its files (by file ID, or by file name ignoring accents, "(1)", "Copie de", "Copy of") are already in another resource of the same module: duplicate, unless both have different academic years (then a ⚠ warning: likely a newer year with the same file names, check it).
- **Contains another one**: it holds a published folder of the same module plus more: ⚠ warning, keep it only if the extra material is substantial.
- **Partial overlap** (50 to 80% of its files): ⚠ warning, decide from the listing.

Within your own batch, when two links hold the same material, keep the most complete one (more files, solutions included) and put it first in the JSON: the checker keeps the first and flags the later ones. A whole-year drive is never a duplicate of the module folders inside it (different level): both can be submitted.

Not covered: submissions that are still waiting for moderation are not public yet, so the checker cannot see them. The moderator catches those, and the site never shows the same link twice on one module.

## Entry format

`entries.json` is an array. Every entry has these fields:

| Field | Required | Value |
|---|---|---|
| `url` | yes | Google Drive folder/file or Google Docs link |
| `title` | yes | 3 to 120 characters |
| `types` | yes | array or comma list from the content types table |
| `scope` | yes | `module` or `collection` |
| `module_id` | for `module` | module ID from `catalog.mjs`, or a list of IDs for a subject Drive (see "Subject Drives"). Leave it out for a new module |
| `module_name` | for a new module | `"CODE · Full name"` of a course missing from the catalog (see "New modules") |
| `track` | for `collection` | track ID from `catalog.mjs` (optional for `module`: helps when a module is shared by several tracks) |
| `year` | no | year ID (`l2`, `ing4`, `m1`…). Empty on a collection means the whole track |
| `semester` | no | semester ID (`s1` … `s10`). Empty on a collection means the whole year |
| `academic_year` | no | `2024-2025`, `several` or empty |
| `languages` | no | `fr`, `en` or both (default `fr`) |
| `contributor` | no | a name or club to credit, only if the user gives one (max 60 characters, no email or phone) |
| `notes` | no | short note for moderators, never published |

Example:

```json
[
  { "url": "https://drive.google.com/drive/folders/1AbC…", "title": "Théorie des langages: examens et corrigés", "types": ["examens", "corriges"], "scope": "module", "module_id": "acad-thl", "academic_year": "2024-2025", "languages": ["fr"] },
  { "url": "https://drive.google.com/drive/folders/1XyZ…", "title": "M2 IV S3: examens", "types": ["examens"], "scope": "collection", "track": "master-iv", "year": "m2", "semester": "s3" },
  { "url": "https://drive.google.com/drive/folders/1QwE…", "title": "Test et assurance qualité: cours et séries Beskri", "types": ["cours", "beskri"], "scope": "module", "module_name": "TAQ · Test et assurance qualité", "track": "ing-soft", "year": "ing4", "semester": "s8" }
]
```

These fields map one to one to the website's contribution form (<https://library.microclub.info/en/contribute/>), which `submit.mjs` posts to. The form has no other fields.

## Report

Before submitting, show:

1. **Ready to submit (N)**: a table with title, placement (module code and name, or "track year semester"), types, academic year. Mark proposed modules as **new module**.
2. **Needs a new specialty**, if any: the specialty, years and module names seen, and the issue link.
3. **Skipped (M)**: each link or folder with a short reason (track unclear, private, personal data, not study material). Entries placed at semester or year level instead of module level say why in the table.
4. One question: submit the N entries?

After submitting: "Sent N entries. They appear on library.microclub.info after a moderator approves them." List any failures.
