import { describe, expect, it } from "vitest";
import { parseCsv, parseCsvObjects } from "@/lib/csv";
import { loadContent } from "@/lib/content/load";
import { parseModuleName, parseSheetDate, rowsToResources, type SheetRow } from "@/lib/content/sync";
import { buildFacultyContent } from "@/lib/content/model";
import { ContributedModule } from "@/lib/content/schemas";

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

  it("creates a valid module from a name with no Latin letters", () => {
    const proposal = { module_id: "", module_name: "الخوارزميات المتقدمة", track: "ing-soft", year: "ing3", semester: "s5" };
    const { resources, rejected, modules } = rowsToResources([row(proposal)], faculty, "2026-11-28");
    expect(rejected).toEqual([]);
    expect(modules).toHaveLength(1);
    const id = modules[0]?.id ?? "";
    expect(ContributedModule.safeParse(modules[0]).success).toBe(true);
    expect(resources[0]?.target).toEqual({ kind: "module", moduleId: id });
    // The id is permanent: the same name gives the same id on every sync.
    expect(rowsToResources([row(proposal)], faculty, "2026-11-29").modules[0]?.id).toBe(id);
  });

  it("reuses a module with no Latin letters on the next sync, once it is saved", () => {
    const f = loadContent().byFaculty.get("informatique");
    if (!f) throw new Error("no faculty");
    const raw = [{ id: "ing-ia", program: "ingenieur" as const, code: "IA", name: { fr: "IA" }, status: "active" as const, mode: "presential" as const, inherits: [], years: [] }];
    const faculty2 = { ...f.faculty, programs: [{ id: "ingenieur" as const, name: { fr: "Ing" }, trackOrder: ["ing-ia"] }] };
    // The name's first 12 characters end on a space, so the derived code is not what the modules file keeps.
    const proposal = { module_id: "", module_name: "الخوارزميات المتقدمة", track: "ing-ia", year: "ing5", semester: "s9" };
    const first = rowsToResources([row(proposal)], buildFacultyContent(faculty2, raw, []).content, "2026-11-28");
    const saved = first.modules.map((m) => ContributedModule.parse(JSON.parse(JSON.stringify(m))));
    expect(saved).toHaveLength(1);
    // The script writes the new module to the modules file; the next sync loads it with the faculty.
    const { content, issues } = buildFacultyContent(faculty2, raw, [], saved);
    expect(issues).toEqual([]);
    const second = rowsToResources([row(proposal)], content, "2026-11-29");
    expect(second.rejected).toEqual([]);
    expect(second.modules).toEqual([]);
    expect(second.resources[0]?.target).toEqual({ kind: "module", moduleId: saved[0]?.id });
  });

  it("keeps modules whose derived codes collide apart on every sync", () => {
    const f = loadContent().byFaculty.get("informatique");
    if (!f) throw new Error("no faculty");
    const raw = [{ id: "ing-ia", program: "ingenieur" as const, code: "IA", name: { fr: "IA" }, status: "active" as const, mode: "presential" as const, inherits: [], years: [] }];
    const faculty2 = { ...f.faculty, programs: [{ id: "ingenieur" as const, name: { fr: "Ing" }, trackOrder: ["ing-ia"] }] };
    const folder = (c: string) => `https://drive.google.com/drive/folders/1${c.repeat(31)}`;
    // Same derived code: "الخوارزميات" (first 12 characters) and "ML" (initials).
    const names = ["الخوارزميات المتقدمة", "الخوارزميات الأساسية", "Machine Learning", "Mobile Learning"];
    const rows = names.map((module_name, i) => row({ module_id: "", module_name, track: "ing-ia", year: "ing5", semester: "s9", url: folder("ABCD"[i] ?? "Z") }));
    const first = rowsToResources(rows, buildFacultyContent(faculty2, raw, []).content, "2026-11-28");
    expect(first.rejected).toEqual([]);
    expect(new Set(first.modules.map((m) => m.id)).size).toBe(4);
    const saved = first.modules.map((m) => ContributedModule.parse(JSON.parse(JSON.stringify(m))));
    const second = rowsToResources(rows, buildFacultyContent(faculty2, raw, [], saved).content, "2026-11-29");
    expect(second.rejected).toEqual([]);
    expect(second.modules).toEqual([]);
    const targets = (r: typeof first) => r.resources.map((x) => [x.id, x.target]);
    expect(targets(second)).toEqual(targets(first));
  });

  it("reuses a saved module by an explicit code", () => {
    const f = loadContent().byFaculty.get("informatique");
    if (!f) throw new Error("no faculty");
    const raw = [{ id: "ing-ia", program: "ingenieur" as const, code: "IA", name: { fr: "IA" }, status: "active" as const, mode: "presential" as const, inherits: [], years: [] }];
    const faculty2 = { ...f.faculty, programs: [{ id: "ingenieur" as const, name: { fr: "Ing" }, trackOrder: ["ing-ia"] }] };
    const proposal = { module_id: "", track: "ing-ia", year: "ing5", semester: "s9" };
    const first = rowsToResources([row({ ...proposal, module_name: "ML · Machine Learning" })], buildFacultyContent(faculty2, raw, []).content, "2026-11-28");
    const saved = first.modules.map((m) => ContributedModule.parse(JSON.parse(JSON.stringify(m))));
    const second = rowsToResources([row({ ...proposal, module_name: "ML · Apprentissage automatique" })], buildFacultyContent(faculty2, raw, [], saved).content, "2026-11-29");
    expect(second.modules).toEqual([]);
    expect(second.resources[0]?.target).toEqual({ kind: "module", moduleId: saved[0]?.id });
  });

  it("does not create a module when its row is rejected", () => {
    const { resources, rejected, modules } = rowsToResources(
      [row({ module_id: "", module_name: "VT · Veille technologique", track: "ing-soft", year: "ing3", semester: "s5", title: "TD" })],
      faculty,
      "2026-11-28",
    );
    expect(rejected).toHaveLength(1);
    expect(resources).toEqual([]);
    expect(modules).toEqual([]);
  });

  it("does not let a rejected row take the id of a module created in another semester", () => {
    const proposal = { module_id: "", module_name: "Réseaux mobiles", track: "ing-soft", year: "ing3" };
    const { rejected, modules, resources } = rowsToResources(
      [row({ ...proposal, semester: "s5", title: "TD" }), row({ ...proposal, semester: "s6" })],
      faculty,
      "2026-11-28",
    );
    expect(rejected).toHaveLength(1);
    expect(modules.map((m) => [m.id, m.semester])).toEqual([["soft-reseaux-mobiles", "s6"]]);
    expect(resources[0]?.target).toEqual({ kind: "module", moduleId: "soft-reseaux-mobiles" });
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
    expect(parseModuleName("TAQ · Test et assurance qualité")).toEqual({ code: "TAQ", name: "Test et assurance qualité", explicitCode: true });
    expect(parseModuleName("Machine Learning and Deep Learning")).toEqual({ code: "MLDL", name: "Machine Learning and Deep Learning", explicitCode: false });
    // No Latin letters: the first 12 characters, trimmed as the modules file saves them.
    expect(parseModuleName("الخوارزميات المتقدمة")?.code).toBe("الخوارزميات");
    // Cut by character, never inside an emoji: a lone surrogate would end up in the modules file.
    expect(parseModuleName("😀 😀😀😀😀😀😀😀😀😀😀😀😀")?.code).toBe("😀 😀😀😀😀😀😀😀😀😀😀");
    expect(parseModuleName("😀😀😀😀😀😀😀😀😀😀😀😀😀 · Emoji")?.code).toBe("😀".repeat(13));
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
