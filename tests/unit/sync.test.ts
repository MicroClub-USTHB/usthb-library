import { describe, expect, it } from "vitest";
import { parseCsv, parseCsvObjects, parseCsvTable } from "@/lib/csv";
import { loadContent } from "@/lib/content/load";
import { parseModuleName, parseSheetDate, removalWarning, rowsToResources, syncGuard, SHEET_COLUMNS, type SheetRow } from "@/lib/content/sync";
import { buildFacultyContent } from "@/lib/content/model";

const faculty = loadContent().byFaculty.get("informatique");
if (!faculty) throw new Error("no faculty");
const ID = "1PymXHAloQy_5D8qfVw7EpI4HWFYIDJ76";

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, commas, newlines and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"\nthere']]);
  });
  it("maps rows to objects by header and skips blank lines", () => {
    expect(parseCsvObjects("Status,URL\napproved,u1\n,\n")).toEqual([{ status: "approved", url: "u1" }]);
  });
});

describe("parseSheetDate", () => {
  it.each([["2026-11-02", "2026-11-02"], ["2/11/2026 14:03:00", "2026-11-02"], ["", "2026-01-01"]])("%s → %s", (input, out) => {
    expect(parseSheetDate(input, "2026-01-01")).toBe(out);
  });
});

const row = (over: SheetRow): SheetRow => ({
  status: "approved", url: `https://drive.google.com/drive/folders/${ID}?usp=sharing`, title: "  TD   corrigés ", scope: "module", module_id: "acad-thl",
  types: "td,corriges", academic_year: "2024-2025", languages: "fr", contributor: "Club Algo", approved_at: "2026-11-02", ...over,
});

describe("rowsToResources", () => {
  it("publishes approved rows with normalized URL, types and metadata", () => {
    const { resources, rejected } = rowsToResources([row({})], faculty, "2026-11-28");
    expect(rejected).toEqual([]);
    expect(resources[0]).toMatchObject({
      target: { kind: "module", moduleId: "acad-thl" }, title: "TD corrigés", url: `https://drive.google.com/drive/folders/${ID}`,
      types: ["td", "corriges"], academicYear: "2024-2025", contributor: "Club Algo", addedAt: "2026-11-02", status: "active",
    });
  });

  it("ignores pending, rejected and archived rows silently", () => {
    const { resources, rejected } = rowsToResources([row({ status: "" }), row({ status: "rejected" }), row({ status: "archived" })], faculty, "2026-11-28");
    expect(resources).toEqual([]);
    expect(rejected).toEqual([]);
  });

  it("rejects bad links, unknown modules and missing targets with row numbers", () => {
    const { rejected } = rowsToResources(
      [row({ url: "https://evil.com/x" }), row({ module_id: "ghost" }), row({ module_id: "" })],
      faculty,
      "2026-11-28",
    );
    expect(rejected).toEqual([
      { row: 2, reason: "not a Google Drive/Docs link" },
      { row: 3, reason: 'unknown module_id "ghost"' },
      { row: 4, reason: "no module: fill module_id_final" },
    ]);
  });

  it("supports whole-year collections and moderator overrides", () => {
    const { resources } = rowsToResources([row({ module_id: "", scope: "collection", track: "licence-acad", year: "l2", title_final: "Drive L2 ACAD", types_final: "cours,examens" })], faculty, "2026-11-28");
    expect(resources[0]).toMatchObject({ target: { kind: "collection", trackId: "licence-acad", year: "l2" }, title: "Drive L2 ACAD", types: ["cours", "examens"] });
  });

  it("drops contact details from the public credit", () => {
    const { resources } = rowsToResources([row({ contributor: "me@mail.com" })], faculty, "2026-11-28");
    expect(resources[0]?.contributor).toBeUndefined();
  });

  it("deduplicates the same folder on the same module", () => {
    const { resources } = rowsToResources([row({ contributor: "A" }), row({ url: `https://drive.google.com/drive/u/0/folders/${ID}`, contributor: "B", approved_at: "2026-11-10" })], faculty, "2026-11-28");
    expect(resources).toHaveLength(1);
    expect(resources[0]?.contributor).toBe("A, B");
  });

  it("marks reported rows", () => {
    expect(rowsToResources([row({ status: "Reported" })], faculty, "2026-11-28").resources[0]?.status).toBe("reported");
  });

  it("lets the moderator's module_id_final override the contributor's", () => {
    const { resources } = rowsToResources([row({ module_id: "acad-thl", module_id_final: "ing-thl" })], faculty, "2026-11-28");
    expect(resources[0]?.target).toEqual({ kind: "module", moduleId: "ing-thl" });
  });

  it("maps a whole-year drive from the form answers alone", () => {
    const { resources, rejected } = rowsToResources([row({ module_id: "", scope: "collection", track: "licence-isil", year: "l3", semester: "" })], faculty, "2026-11-28");
    expect(rejected).toEqual([]);
    expect(resources[0]?.target).toEqual({ kind: "collection", trackId: "licence-isil", year: "l3" });
  });

  it("puts one subject Drive on several modules when module_id lists them", () => {
    const { resources, rejected } = rowsToResources([row({ module_id: "acad-compil, soft-compil" })], faculty, "2026-11-28");
    expect(rejected).toEqual([]);
    expect(resources.map((r) => r.target)).toEqual(expect.arrayContaining([{ kind: "module", moduleId: "acad-compil" }, { kind: "module", moduleId: "soft-compil" }]));
    expect(new Set(resources.map((r) => r.id)).size).toBe(2);
  });

  it("rejects a module list with an unknown id", () => {
    const { rejected } = rowsToResources([row({ module_id: "acad-compil,ghost" })], faculty, "2026-11-28");
    expect(rejected).toEqual([{ row: 2, reason: 'unknown module_id "ghost"' }]);
  });

  it("creates a module from module_name when the catalog lacks it", () => {
    const { resources, rejected, modules } = rowsToResources(
      [row({ module_id: "", module_name: "VT · Veille technologique", track: "ing-soft", year: "ing3", semester: "s5" })],
      faculty,
      "2026-11-28",
    );
    expect(rejected).toEqual([]);
    expect(modules).toEqual([{ id: "soft-veille-technologique", code: "VT", name: { fr: "Veille technologique" }, track: "ing-soft", year: "ing3", semester: "s5", addedAt: "2026-11-02" }]);
    expect(resources[0]?.target).toEqual({ kind: "module", moduleId: "soft-veille-technologique" });
  });

  it("reuses an existing module of the same semester instead of duplicating it", () => {
    const { modules, resources } = rowsToResources(
      [row({ module_id: "", module_name: "Génie logiciel", track: "ing-soft", year: "ing3", semester: "s5" }), row({ module_id: "", module_name: "FIA · Fondements de l'IA", track: "ing-soft", year: "ing3", semester: "s5", url: "https://drive.google.com/drive/folders/1BbbbbbbbbbbbbbbbbbbB" })],
      faculty,
      "2026-11-28",
    );
    expect(modules).toEqual([]);
    expect(resources.map((r) => r.target)).toEqual(expect.arrayContaining([{ kind: "module", moduleId: "soft-gl" }, { kind: "module", moduleId: "soft-ia" }]));
  });

  it("rejects a new module in an inherited year or a wrong semester", () => {
    const { rejected } = rowsToResources(
      [row({ module_id: "", module_name: "X module", track: "ing-sec", year: "ing1", semester: "s1" }), row({ module_id: "", module_name: "Y module", track: "ing-soft", year: "ing3", semester: "s1" })],
      faculty,
      "2026-11-28",
    );
    expect(rejected.map((r) => r.reason)).toEqual(['new module "X module": year ing1 is shared with track ing-tc: use that track', 'new module "Y module": semester s1 is not in year ing3']);
  });
});

describe("parseModuleName", () => {
  it("reads an explicit code or derives one from the name", () => {
    expect(parseModuleName("TAQ · Test et assurance qualité")).toEqual({ code: "TAQ", name: "Test et assurance qualité" });
    expect(parseModuleName("Machine Learning and Deep Learning")).toEqual({ code: "MLDL", name: "Machine Learning and Deep Learning" });
  });
});

describe("contributed modules in the content graph", () => {
  it("adds them to their slot, creating a missing year, and lets YAML ids win", () => {
    const yaml = loadContent();
    const f = yaml.byFaculty.get("informatique");
    if (!f) throw new Error("no faculty");
    const raw = [{ id: "ing-ia", program: "ingenieur" as const, code: "IA", name: { fr: "IA" }, status: "active" as const, mode: "presential" as const, inherits: [], years: [] }];
    const faculty2 = { ...f.faculty, programs: [{ id: "ingenieur" as const, name: { fr: "Ing" }, trackOrder: ["ing-ia"] }] };
    const { content, issues } = buildFacultyContent(faculty2, raw, [], [{ id: "ia-nlp", code: "NLP", name: { fr: "NLP" }, track: "ing-ia", year: "ing5", semester: "s9", addedAt: "2026-11-28" }]);
    expect(issues).toEqual([]);
    expect(content.modules.get("ia-nlp")?.slots).toEqual([{ trackId: "ing-ia", yearId: "ing5", semesterId: "s9" }]);
  });
});

describe("syncGuard", () => {
  const safe = { columns: [...SHEET_COLUMNS], previousCount: 1445, removed: 3, rejected: 0, force: false };

  it("lets a normal sync through", () => {
    expect(syncGuard(safe)).toBeNull();
  });
  it("stops when a required column was renamed, even when forced", () => {
    const columns = SHEET_COLUMNS.map((c) => (c === "status" ? "statut" : c));
    expect(syncGuard({ ...safe, columns })).toMatch(/`status`/);
    expect(syncGuard({ ...safe, columns, force: true })).toMatch(/`status`/);
  });
  it("stops a sync that would remove more than 30% of the catalog unless forced", () => {
    expect(syncGuard({ ...safe, removed: 1445 })).toMatch(/remove 1445 of 1445/);
    expect(syncGuard({ ...safe, removed: 434 })).toMatch(/remove 434/);
    expect(syncGuard({ ...safe, removed: 433 })).toBeNull();
    expect(syncGuard({ ...safe, removed: 1445, force: true })).toBeNull();
  });
  it("does not block a small catalog", () => {
    expect(syncGuard({ ...safe, previousCount: 20, removed: 20 })).toBeNull();
  });
  it("catches a renamed header in a real sheet export", () => {
    const { columns } = parseCsvTable(`Statut,URL,Title,Types\napproved,https://drive.google.com/drive/folders/${ID},TD,td\n`);
    expect(syncGuard({ ...safe, columns })).toMatch(/`status`/);
  });
  it("lets a sheet with the right header and no data rows through (catalog forced down to 0, new faculty)", () => {
    const { columns, rows } = parseCsvTable(`${SHEET_COLUMNS.join(",")}\n`);
    expect(rows).toEqual([]);
    expect(syncGuard({ ...safe, columns, previousCount: 0, removed: 0 })).toBeNull();
    expect(syncGuard({ ...safe, columns, previousCount: 1445, removed: 1445, force: true })).toBeNull();
  });

  // The published catalog written back as a sheet, then synced: what the script computes for the guard.
  const catalog = faculty.resources;
  const header = "status,url,title,types,scope,module_id_final,track,year,semester";
  const sheet = (head = header, keep = catalog.length) => {
    const q = (v = "") => `"${v.replace(/"/g, '""')}"`;
    const lines = catalog.slice(0, keep).map((r) => {
      const t = r.target;
      const target = t.kind === "module" ? ["module", t.moduleId, "", "", ""] : ["collection", "", t.trackId, t.year ?? "", t.semester ?? ""];
      return [r.status === "reported" ? "reported" : "approved", r.url, r.title, r.types.join(","), ...target].map(q).join(",");
    });
    const { columns, rows } = parseCsvTable([head, ...lines].join("\n"));
    const { resources, rejected } = rowsToResources(rows, faculty, "2026-12-14");
    const after = new Set(resources.map((r) => r.id));
    return { columns, previousCount: catalog.length, removed: catalog.filter((r) => !after.has(r.id)).length, rejected: rejected.length };
  };

  it("refuses a forced sync whose removals are mostly rejected rows (a renamed module_id_final column)", () => {
    const broken = sheet(header.replace("module_id_final", "Module ID (final)"));
    expect(broken.removed).toBeGreaterThan(catalog.length * 0.3);
    expect(syncGuard({ ...broken, force: false })).toMatch(/looks broken/);
    expect(syncGuard({ ...broken, force: true })).toMatch(/looks broken/);
  });
  it("lets a genuine large removal through only when forced", () => {
    const trimmed = sheet(undefined, Math.floor(catalog.length * 0.6));
    expect(trimmed.rejected).toBe(0);
    expect(syncGuard({ ...trimmed, force: false })).toMatch(/run the workflow by hand with "force"/);
    expect(syncGuard({ ...trimmed, force: true })).toBeNull();
  });
});

describe("removalWarning", () => {
  it("warns between 10% and the 30% stop, on catalogs the guard covers", () => {
    expect(removalWarning({ previousCount: 1445, removed: 145 })).toMatch(/removes 145 of 1445/);
    expect(removalWarning({ previousCount: 1445, removed: 433 })).toMatch(/removes 433/);
    expect(removalWarning({ previousCount: 1445, removed: 144 })).toBeNull();
    expect(removalWarning({ previousCount: 1445, removed: 434 })).toBeNull();
    expect(removalWarning({ previousCount: 20, removed: 5 })).toBeNull();
  });
});
