// Maps published Sheet rows to validated resources. Pure; used by scripts/sync-resources.ts.
// Column contract and rules: docs/05-contribution-pipeline.md §4–5.
import { CONTACT } from "../contact.ts";
import { normalizeDriveUrl } from "../drive.ts";
import { dedupeResources, resourceId, sortResources } from "./ids.ts";
import { contributionSlotError, type FacultyContent, type ResolvedTrack } from "./model.ts";
import { Resource, ResourceType, SemesterId, YearId, type ContributedModule, type ResourceTarget } from "./schemas.ts";

// Published tab headers = Form A question titles (values are IDs sent by the site) plus moderator columns
// (*_final, status, approved_at) that win when filled.
export const SHEET_COLUMNS = [
  "status", "url", "title", "title_final", "types", "types_final", "academic_year", "languages",
  "scope", "module_id", "module_id_final", "module_name", "track", "year", "semester", "contributor", "approved_at",
] as const;
export type SheetRow = Partial<Record<(typeof SHEET_COLUMNS)[number], string>>;
export type Rejected = { row: number; reason: string };

/** Without one of these, every row is skipped or rejected: a renamed header would empty the catalog. */
export const REQUIRED_COLUMNS = ["status", "url", "title", "types"] as const satisfies readonly (typeof SHEET_COLUMNS)[number][];
/** Catalogs this size or smaller skip the removal checks: a small catalog changes by a large share in normal moderation. */
export const GUARDED_MIN_COUNT = 20;
/** Share of published resources one sync may remove before it needs a manual, forced run. */
export const MAX_REMOVED_SHARE = 0.3;
/** Share of published resources above which a sync that still goes through gets a warning in its summary. */
export const WARN_REMOVED_SHARE = 0.1;

/**
 * Why this sync must not be written, or null when it is safe. `force` allows a large removal, never a missing column,
 * and never a large removal made mostly of rejected rows: that is a broken sheet (say a renamed column), not a trim.
 */
export function syncGuard(input: { columns: readonly string[]; previousCount: number; removed: number; rejected: number; force: boolean }): string | null {
  const missing = REQUIRED_COLUMNS.filter((c) => !input.columns.includes(c));
  if (missing.length) return `the sheet has no ${missing.map((c) => `\`${c}\``).join(", ")} column (renamed or removed?)`;
  const { previousCount, removed, rejected } = input;
  if (previousCount <= GUARDED_MIN_COUNT || removed <= previousCount * MAX_REMOVED_SHARE) return null;
  const share = `this sync would remove ${removed} of ${previousCount} published resources (more than ${MAX_REMOVED_SHARE * 100}%)`;
  if (rejected * 2 > removed) {
    return `${share}, and ${rejected} rows are rejected: the sheet looks broken (a renamed or emptied column?), so "force" does not apply. Fix the sheet or the rejected rows first`;
  }
  return input.force ? null : `${share}. If that is intended, run the workflow by hand with "force"`;
}

/** A warning for a removal large enough to check but below the stop, or null. */
export function removalWarning({ previousCount, removed }: { previousCount: number; removed: number }): string | null {
  if (previousCount <= GUARDED_MIN_COUNT || removed <= previousCount * WARN_REMOVED_SHARE || removed > previousCount * MAX_REMOVED_SHARE) return null;
  return `this sync removes ${removed} of ${previousCount} published resources (more than ${WARN_REMOVED_SHARE * 100}%). Check that the sheet still has every approved row`;
}

const clean = (s: string | undefined, max: number) =>
  (s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);


/** Sheets dates come as "2026-11-02", "02/11/2026" or "2/11/2026 14:03:00". */
export function parseSheetDate(value: string | undefined, fallback: string): string {
  const v = (value ?? "").trim();
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]?.padStart(2, "0")}-${dmy[1]?.padStart(2, "0")}`;
  return fallback;
}

const ids = (value: string | undefined) => (value ?? "").split(/[,;]/).map((v) => v.trim().toLowerCase()).filter(Boolean);

function parseTypes(row: SheetRow): ResourceType[] {
  const valid = (list: string[]) => [...new Set(list.filter((t): t is ResourceType => ResourceType.safeParse(t).success))];
  const final = valid(ids(row.types_final));
  return final.length ? final : valid(ids(row.types));
}

function parseLanguages(row: SheetRow): ("fr" | "en")[] {
  const langs = ids(row.languages).filter((l): l is "fr" | "en" => l === "fr" || l === "en");
  return langs.length ? [...new Set(langs)] : ["fr"];
}

const STOPWORDS = new Set(["de", "des", "du", "la", "le", "les", "et", "en", "à", "a", "au", "aux", "d", "l", "of", "and", "the", "to", "for", "in", "on"]);
const ascii = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const slug = (s: string) => ascii(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const words = (s: string) => ascii(s).split(/[^A-Za-z0-9]+/).filter((w) => w && !STOPWORDS.has(w.toLowerCase()));

/** "FIA · Fondements de l'IA" → code FIA; without a code, initials of the significant words. */
export function parseModuleName(raw: string): { code: string; name: string } | null {
  const text = clean(raw, 120);
  const [first, ...rest] = text.split(/\s+·\s+/);
  const name = (rest.length ? rest.join(" · ") : first ?? "").trim();
  if (name.length < 2) return null;
  const code = rest.length && first ? first.trim().toUpperCase().slice(0, 24) : words(name).map((w) => w[0]?.toUpperCase()).join("").slice(0, 12) || name.slice(0, 12).toUpperCase();
  return { code, name };
}

/** Module id prefix used by a track ("soft" for ing-soft), from its existing modules. */
function modulePrefix(track: ResolvedTrack, faculty: FacultyContent): string {
  const counts = new Map<string, number>();
  for (const y of track.years) {
    if (y.inheritedFrom) continue;
    for (const s of y.semesters) for (const id of s.moduleIds) {
      const p = id.split("-")[0] ?? "";
      if (faculty.modules.get(id)?.slots[0]?.trackId === track.id) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? track.id;
}

export function rowsToResources(rows: SheetRow[], faculty: FacultyContent, today: string): { resources: Resource[]; rejected: Rejected[]; modules: ContributedModule[] } {
  const rejected: Rejected[] = [];
  const accepted: Resource[] = [];
  const created = new Map<string, ContributedModule>();

  /** Existing or new module for a module_name proposal in a track/year/semester; a string is a rejection reason. */
  function contributedModule(row: SheetRow): ContributedModule | string {
    const parsed = parseModuleName(row.module_name ?? "");
    if (!parsed) return "no module: fill module_id_final";
    const trackId = (row.track ?? "").trim().toLowerCase();
    const track = faculty.tracks.get(trackId);
    const year = YearId.safeParse((row.year ?? "").trim().toLowerCase());
    const semester = SemesterId.safeParse((row.semester ?? "").trim().toLowerCase());
    if (!track || !year.success || !semester.success) return `new module "${parsed.name}" needs a valid track, year and semester`;
    const inherits = track.years.flatMap((y) => (y.inheritedFrom ? [{ year: y.id, from: y.inheritedFrom }] : []));
    const slotError = contributionSlotError({ program: track.program, inherits }, year.data, semester.data);
    if (slotError) return `new module "${parsed.name}": ${slotError}`;
    // Same name or code already in that semester: reuse it.
    const here = track.years.find((y) => y.id === year.data)?.semesters.find((s) => s.id === semester.data)?.moduleIds ?? [];
    const key = slug(parsed.name);
    for (const id of here) {
      const m = faculty.modules.get(id);
      if (m && (slug(m.name.fr) === key || (m.name.en && slug(m.name.en) === key) || m.code.toUpperCase() === parsed.code)) return { id, code: m.code, name: m.name, track: track.id, year: year.data, semester: semester.data, addedAt: today };
    }
    let id = `${modulePrefix(track, faculty)}-${key}`;
    const taken = (candidate: string) => faculty.modules.has(candidate) || [...created.values()].some((c) => c.id === candidate && !(c.track === track.id && c.year === year.data && c.semester === semester.data));
    for (let n = 2; taken(id); n++) id = `${modulePrefix(track, faculty)}-${key}-${n}`;
    // A Drive's academic year says nothing about when a course started: no `from` here, maintainers set history.
    const mod = created.get(id) ?? { id, code: parsed.code, name: { fr: parsed.name }, track: track.id, year: year.data, semester: semester.data, addedAt: parseSheetDate(row.approved_at, today) };
    created.set(id, mod);
    return mod;
  }

  rows.forEach((row, i) => {
    const n = i + 2; // spreadsheet row number (header is row 1)
    const reject = (reason: string) => rejected.push({ row: n, reason });
    const status = (row.status ?? "").toLowerCase();
    if (status !== "approved" && status !== "reported") return; // pending/rejected/archived never publish

    const link = normalizeDriveUrl(row.url ?? "");
    if (!link) return reject("not a Google Drive/Docs link");

    let targets: ResourceTarget[];
    // Moderator override first, then the contributor's answers. Several module IDs (comma-separated) put one
    // subject Drive on every module that teaches it, e.g. the same Compilation course in L3 ACAD and ING3 SOFT.
    const moduleIds = [...new Set((row.module_id_final || row.module_id || "").toLowerCase().split(/[,;\s]+/).filter(Boolean))];
    const unknown = moduleIds.filter((id) => !faculty.modules.has(id));
    const trackId = (row.scope ?? "").trim() === "collection" ? (row.track ?? "").trim().toLowerCase() : "";
    if (moduleIds.length && !unknown.length) {
      targets = moduleIds.map((moduleId) => ({ kind: "module", moduleId }));
    } else if ((row.scope ?? "").trim() === "module" && !row.module_id_final && unknown.length === moduleIds.length && (row.module_name ?? "").trim()) {
      // A course missing from the catalog: the moderator's approval creates it.
      const mod = contributedModule(row);
      if (typeof mod === "string") return reject(mod);
      targets = [{ kind: "module", moduleId: mod.id }];
    } else if (unknown.length) {
      return reject(`unknown module_id ${unknown.map((id) => `"${id}"`).join(", ")}`);
    } else if (trackId) {
      const track = faculty.tracks.get(trackId);
      if (!track) return reject(`unknown track "${trackId}"`);
      const year = YearId.safeParse((row.year ?? "").trim().toLowerCase());
      const semester = SemesterId.safeParse((row.semester ?? "").trim().toLowerCase());
      if (year.success && !track.years.some((y) => y.id === year.data)) return reject(`track "${trackId}" has no year ${year.data}`);
      targets = [{ kind: "collection", trackId, ...(year.success ? { year: year.data } : {}), ...(semester.success ? { semester: semester.data } : {}) }];
    } else return reject("no module: fill module_id_final");

    const contributor = clean(row.contributor, 60);
    const academicYear = clean(row.academic_year, 9);
    for (const target of targets) {
      const candidate = {
        id: resourceId(faculty.faculty.id, link.driveId, target),
        faculty: faculty.faculty.id,
        target,
        title: clean(row.title_final || row.title, 120),
        url: link.url,
        driveId: link.driveId,
        driveType: link.driveType,
        ...(/^20\d{2}-20\d{2}$/.test(academicYear) ? { academicYear } : {}),
        types: parseTypes(row),
        languages: parseLanguages(row),
        ...(contributor && !CONTACT.test(contributor) ? { contributor } : {}),
        addedAt: parseSheetDate(row.approved_at, today),
        status: status === "reported" ? "reported" : "active",
      };
      const parsed = Resource.safeParse(candidate);
      if (!parsed.success) return reject(parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "));
      accepted.push(parsed.data);
    }
  });

  const modules = [...created.values()].filter((m) => !faculty.modules.has(m.id));
  return { resources: sortResources(dedupeResources(accepted)), rejected, modules };
}
