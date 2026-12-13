// Display labels shared by catalog pages.
import type { ResolvedTrack } from "@/lib/content/model";
import type { SemesterId, YearId } from "@/lib/content/schemas";

export const yearLabel = (year: YearId) => year.toUpperCase();
export const semesterNumber = (semester: SemesterId) => semester.slice(1);

/** S1, S3, S5… → true. Read from the ID, not the position: lists may have empty semesters filtered out. */
export const isOddSemester = (id: string) => Number(id.slice(1)) % 2 === 1;

/** Semester matching the given period by ID, falling back to the first available one. */
export function currentSemester<T extends { id: string }>(semesters: readonly T[], odd: boolean): T | undefined {
  return semesters.find((s) => isOddSemester(s.id) === odd) ?? semesters[0];
}

/** "L2 ACAD", "ING3 SOFT", "M1 SII". */
export const trackYearLabel = (track: Pick<ResolvedTrack, "code">, year: YearId) => `${yearLabel(year)} ${track.code}`;

/** "L2–L3 ACAD", "M1–M2 SII", "L1 INFO". */
export function trackLabel(track: ResolvedTrack): string {
  const own = track.years.filter((y) => !y.inheritedFrom).map((y) => yearLabel(y.id));
  const span = own.length > 1 ? `${own[0]}–${own[own.length - 1]}` : (own[0] ?? "");
  return span ? `${span} ${track.code}` : track.code;
}

/** "Taught 2023-2024 to 2024-2025", "Taught since 2025-2026", "Last taught in 2024-2025", or null. */
export function taughtLabel(t: { taughtSince: string; taughtUntil: string; taughtBetween: string }, years: { from?: string; until?: string }): string | null {
  const fill = (msg: string) => msg.replace("{from}", years.from ?? "").replace("{until}", years.until ?? "");
  if (years.from && years.until) return fill(t.taughtBetween);
  if (years.from) return fill(t.taughtSince);
  if (years.until) return fill(t.taughtUntil);
  return null;
}
