// pnpm sync:resources — pull approved rows from the published Google Sheet CSV into content/resources/<faculty>.json.
// Env: RESOURCES_CSV_URL, SYNC_FORCE=true to allow a large removal. Writes a Markdown summary to $GITHUB_STEP_SUMMARY when present.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsvTable } from "../src/lib/csv.ts";
import { loadContent } from "../src/lib/content/load.ts";
import { GUARDED_MIN_COUNT, removalWarning, rowsToResources, syncGuard } from "../src/lib/content/sync.ts";
import { ContributedFile, ResourceFile } from "../src/lib/content/schemas.ts";

const FACULTY = "informatique";
const url = process.env.RESOURCES_CSV_URL;
const summary = (md: string) => (process.env.GITHUB_STEP_SUMMARY ? appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`) : console.log(md));

if (!url) {
  summary("⏭️ `RESOURCES_CSV_URL` is not set yet (track B2): nothing to sync.");
  process.exit(0);
}

async function fetchCsv(target: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(30_000), redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("csv") && !type.includes("text/plain")) throw new Error(`unexpected content-type "${type}" (is the tab published as CSV?)`);
      return await res.text();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastError;
}

const file = join(process.cwd(), "content", "resources", `${FACULTY}.json`);
const previous = ResourceFile.parse(JSON.parse(readFileSync(file, "utf8")));
const faculty = loadContent().byFaculty.get(FACULTY);
if (!faculty) throw new Error(`faculty ${FACULTY} not found`);

const { columns, rows } = parseCsvTable(await fetchCsv(url));
// Guard: a broken/unpublished sheet must never wipe the catalog.
if (rows.length === 0 && previous.count > GUARDED_MIN_COUNT) {
  summary(`🛑 The sheet returned 0 rows while ${previous.count} resources are published. Aborting without changes.`);
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const { resources, rejected, modules } = rowsToResources(rows, faculty, today);

const before = new Set(previous.resources.map((r) => r.id));
const after = new Set(resources.map((r) => r.id));
const added = resources.filter((r) => !before.has(r.id)).length;
const removed = previous.resources.filter((r) => !after.has(r.id)).length;
const changed = JSON.stringify(previous.resources) !== JSON.stringify(resources);

const counts = `| Rows read | ${rows.length} |\n| Published | ${resources.length} |\n| Added | ${added} |\n| Removed | ${removed} |\n| Rejected | ${rejected.length} |`;
const listRejected = () => {
  if (rejected.length) summary(`\n### Rejected rows (fix them in the Sheet)\n\n${rejected.map((r) => `- Row ${r.row}: ${r.reason}`).join("\n")}`);
};

// Guard: a renamed column or a broken QUERY must not empty the catalog either.
const blocked = syncGuard({ columns, previousCount: previous.count, removed, rejected: rejected.length, force: process.env.SYNC_FORCE === "true" });
if (blocked) {
  summary(`🛑 Aborting without changes: ${blocked}.\n\n| | |\n|---|---|\n${counts}`);
  listRejected();
  process.exit(1);
}

if (changed) {
  const next: ResourceFile = { generated: true, faculty: FACULTY, syncedAt: new Date().toISOString(), count: resources.length, resources };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

// New modules from approved contributions. Append-only: module ids are permanent.
const modulesFile = join(process.cwd(), "content", "resources", `${FACULTY}.modules.json`);
const known: ContributedFile = existsSync(modulesFile) ? ContributedFile.parse(JSON.parse(readFileSync(modulesFile, "utf8"))) : { generated: true, faculty: FACULTY, modules: [] };
const fresh = modules.filter((m) => !known.modules.some((k) => k.id === m.id));
if (fresh.length) {
  const next: ContributedFile = { ...known, modules: [...known.modules, ...fresh].sort((a, b) => a.id.localeCompare(b.id)) };
  writeFileSync(modulesFile, `${JSON.stringify(next, null, 2)}\n`);
}

summary(`## Resource sync — ${FACULTY}\n\n| | |\n|---|---|\n${counts}\n| New modules | ${fresh.length} |\n| File changed | ${changed || fresh.length ? "yes" : "no"} |`);
const warning = removalWarning({ previousCount: previous.count, removed });
if (warning) summary(`\n⚠️ Published, but ${warning}.`);
if (fresh.length) summary(`\n### New modules from contributions\n\n${fresh.map((m) => `- \`${m.id}\` ${m.code} · ${m.name.fr} (${m.track} ${m.year} ${m.semester})`).join("\n")}`);
listRejected();
