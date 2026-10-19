/**
 * How the caveats print on the client's copy.
 *
 * Caveats are typed one per line, often starting with a dash. The dash is
 * typing, not content: printed as text it makes a wrapped line hang under the
 * dash. These take it off so the document can draw its own marker.
 */

/** The statement every quote carries, printed in bold above the caveats. */
export const ESTIMATES_STATEMENT = "All estimates are subject to change";

/** A caveat without the dash or bullet it was typed with. */
export function caveatText(raw: string): string {
  return raw.replace(/^\s*[-–—•*]+\s*/, "").trim();
}

/** Comparable form: no marker, no case, no final full stop, single spaces. */
function plain(raw: string): string {
  return caveatText(raw)
    .toLowerCase()
    .replace(/[.!\s]+$/, "")
    .replace(/\s+/g, " ");
}

/**
 * The caveats to list under the standing statement. Anything that already
 * says the statement is left out, so a quote that had it pasted in does not
 * print it twice.
 */
export function listedCaveats(caveats: readonly string[]): string[] {
  const statement = plain(ESTIMATES_STATEMENT);
  return caveats.map(caveatText).filter((c) => c !== "" && plain(c) !== statement);
}
