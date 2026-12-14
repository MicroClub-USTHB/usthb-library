// Maps published Sheet rows to validated resources. Pure; used by scripts/sync-resources.ts.
// Column contract and rules: docs/05-contribution-pipeline.md §4–5.
import type { z } from "zod";
import { CONTACT } from "../contact.ts";
import { normalizeDriveUrl } from "../drive.ts";
import { dedupeResources, resourceId, sortResources } from "./ids.ts";
import { contributionSlotError, type FacultyContent, type ResolvedTrack } from "./model.ts";
import { ContributedModule, Resource, ResourceType, SemesterId, YearId, type ResourceTarget } from "./schemas.ts";

// Published tab headers = Form A question titles (values are IDs sent by the site) plus moderator columns
// (*_final, status, approved_at) that win when filled.
export const SHEET_COLUMNS = [
  "status", "url", "title", "title_final", "types", "types_final", "academic_year", "languages",
  "scope", "module_id", "module_id_final", "module_name", "track", "year", "semester", "contributor", "approved_at",
] as const;
export type SheetRow = Partial<Record<(typeof SHEET_COLUMNS)[number], string>>;
export type Rejected = { row: number; reason: string };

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
/** Short stable hash (FNV-1a, base 36) for names the ASCII slug can't spell, such as Arabic ones. */
const hash = (s: string) => {
  let h = 0x811c9dc5;
  for (const unit of new TextEncoder().encode(s.normalize("NFC"))) h = Math.imul(h ^ unit, 0x01000193) >>> 0;
  return h.toString(36);
};
/** Id key of a module name: its slug, or `m<hash>` for a name with no Latin letters (Arabic), whose slug is empty. */
const moduleKey = (name: string) => slug(name) || `m${hash(name)}`;
/** One rejection reason from a failed schema check. */
const issueText = (error: z.ZodError) => error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ");
const words = (s: string) => ascii(s).split(/[^A-Za-z0-9]+/).filter((w) => w && !STOPWORDS.has(w.toLowerCase()));

/** "FIA · Fondements de l'IA" → code FIA (`explicitCode`); without a code, initials of the significant words. */
export function parseModuleName(raw: string): { code: string; name: string; explicitCode: boolean } | null {
  const text = clean(raw, 120);
  const [first, ...rest] = text.split(/\s+·\s+/);
  const name = (rest.length ? rest.join(" · ") : first ?? "").trim();
  if (name.length < 2) return null;
  // Trimmed after slicing, as ContributedModule saves it: a cut can end on a space, and a reused module is matched by its saved code.
  // Cut by code point: a UTF-16 cut can split an emoji and write a lone surrogate to the modules file.
  const cut = (s: string, max: number) => [...s].slice(0, max).join("");
  const code = (rest.length && first ? cut(first.trim().toUpperCase(), 24) : words(name).map((w) => w[0]?.toUpperCase()).join("").slice(0, 12) || cut(name, 12).toUpperCase()).trim();
  return { code, name, explicitCode: Boolean(rest.length && first) };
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
    // Same name, or same code when the contributor wrote one, already in that semester: reuse it. A derived code
    // (initials, or the first letters of an Arabic name) is shared by different modules, so it never matches.
    const here = track.years.find((y) => y.id === year.data)?.semesters.find((s) => s.id === semester.data)?.moduleIds ?? [];
    const key = moduleKey(parsed.name);
    for (const id of here) {
      const m = faculty.modules.get(id);
      if (m && (moduleKey(m.name.fr) === key || (m.name.en && moduleKey(m.name.en) === key) || (parsed.explicitCode && m.code.toUpperCase() === parsed.code))) return { id, code: m.code, name: m.name, track: track.id, year: year.data, semester: semester.data, addedAt: today };
    }
    let id = `${modulePrefix(track, faculty)}-${key}`;
    const taken = (candidate: string) => faculty.modules.has(candidate) || [...created.values()].some((c) => c.id === candidate && !(c.track === track.id && c.year === year.data && c.semester === semester.data));
    for (let n = 2; taken(id); n++) id = `${modulePrefix(track, faculty)}-${key}-${n}`;
    // A Drive's academic year says nothing about when a course started: no `from` here, maintainers set history.
    const existing = created.get(id);
    if (existing) return existing;
    // Checked here: an invalid module written to the modules file would fail `pnpm validate` and block every sync.
    const mod = ContributedModule.safeParse({ id, code: parsed.code, name: { fr: parsed.name }, track: track.id, year: year.data, semester: semester.data, addedAt: parseSheetDate(row.approved_at, today) });
    if (!mod.success) return `new module "${parsed.name}": ${issueText(mod.error)}`;
    created.set(id, mod.data);
    return mod.data;
  }

  rows.forEach((row, i) => {
    const n = i + 2; // spreadsheet row number (header is row 1)
    const reject = (reason: string) => rejected.push({ row: n, reason });
    const status = (row.status ?? "").toLowerCase();
    if (status !== "approved" && status !== "reported") return; // pending/rejected/archived never publish

    const link = normalizeDriveUrl(row.url ?? "");
    if (!link) return reject("not a Google Drive/Docs link");

    const contributor = clean(row.contributor, 60);
    const academicYear = clean(row.academic_year, 9);
    const toResource = (target: ResourceTarget) =>
      Resource.safeParse({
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
      });

    let targets: ResourceTarget[];
    // Moderator override first, then the contributor's answers. Several module IDs (comma-separated) put one
    // subject Drive on every module that teaches it, e.g. the same Compilation course in L3 ACAD and ING3 SOFT.
    const moduleIds = [...new Set((row.module_id_final || row.module_id || "").toLowerCase().split(/[,;\s]+/).filter(Boolean))];
    const unknown = moduleIds.filter((id) => !faculty.modules.has(id));
    const trackId = (row.scope ?? "").trim() === "collection" ? (row.track ?? "").trim().toLowerCase() : "";
    if (moduleIds.length && !unknown.length) {
      targets = moduleIds.map((moduleId) => ({ kind: "module", moduleId }));
    } else if ((row.scope ?? "").trim() === "module" && !row.module_id_final && unknown.length === moduleIds.length && (row.module_name ?? "").trim()) {
      // A course missing from the catalog: the moderator's approval creates it. The rest of the row is checked first,
      // so a rejected row never takes a module id that a valid row of another semester would get.
      const check = toResource({ kind: "module", moduleId: "pending" });
      if (!check.success) return reject(issueText(check.error));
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

    for (const target of targets) {
      const parsed = toResource(target);
      if (!parsed.success) return reject(issueText(parsed.error));
      accepted.push(parsed.data);
    }
  });

  // The modules file only grows, so keep a new module only when one of its resources was published.
  const used = new Set(accepted.flatMap((r) => (r.target.kind === "module" ? [r.target.moduleId] : [])));
  const modules = [...created.values()].filter((m) => !faculty.modules.has(m.id) && used.has(m.id));
  return { resources: sortResources(dedupeResources(accepted)), rejected, modules };
}
