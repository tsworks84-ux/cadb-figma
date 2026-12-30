/**
 * Which academic year a page should preselect.
 *
 * Every year that isn't archived is "active", and the API lists them newest
 * name first, so taking the first one picked whichever year was added last
 * (e.g. 2027-28 in December 2026). The default is instead the year that
 * contains today: a year named "2026-27" runs from 1 April 2026 to 31 March 2027.
 */

/** Month (1–12) an academic year starts in. */
export const ACADEMIC_YEAR_START_MONTH = 4; // April

type Year = { name: string; isArchived?: boolean };

/** The calendar year the current academic year started in (2026 for Dec 2026 and for Mar 2027). */
export function currentAcademicStartYear(today: Date = new Date()): number {
  return today.getMonth() + 1 >= ACADEMIC_YEAR_START_MONTH ? today.getFullYear() : today.getFullYear() - 1;
}

/** The first 4-digit year in a name: "2026-27" → 2026, "AY 2026–2027" → 2026. */
function startYearOf(name: string): number | null {
  const m = name.match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * The year to preselect: the one containing today; if none has been set up,
 * the latest one that has already started; failing that, the earliest one
 * still to come. Archived years are never picked.
 */
export function pickCurrentAcademicYear<T extends Year>(years: readonly T[] | null | undefined, today: Date = new Date()): T | undefined {
  const usable = (years ?? []).filter((y) => !y.isArchived);
  if (usable.length === 0) return undefined;
  const now = currentAcademicStartYear(today);
  const dated = usable
    .map((y) => ({ y, start: startYearOf(y.name) }))
    .filter((x): x is { y: T; start: number } => x.start !== null);

  const exact = dated.find((x) => x.start === now);
  if (exact) return exact.y;
  const started = dated.filter((x) => x.start < now).sort((a, b) => b.start - a.start)[0];
  if (started) return started.y;
  const upcoming = dated.sort((a, b) => a.start - b.start)[0];
  return upcoming?.y ?? usable[0];
}

/** Name of the year to preselect, or "" when there are none. */
export function currentAcademicYearName(years: readonly Year[] | null | undefined, today?: Date): string {
  return pickCurrentAcademicYear(years, today)?.name ?? "";
}
