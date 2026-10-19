/**
 * A subscribable calendar (.ics) of every production's shoot days.
 *
 * Google Calendar can subscribe to a web address that serves one of these
 * ("Other calendars > From URL"), which needs no credentials and no admin
 * set-up, and keeps itself up to date: Google re-reads the address every few
 * hours.
 */

export type FeedDay = {
  /** Stable per shoot day, so a subscriber sees an edit rather than a duplicate. */
  id: string;
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM", London time. Both or neither: without them it is an all-day entry. */
  callTime?: string;
  wrapTime?: string;
  projectName: string;
  jobNumber?: string;
  dayLabel?: string;
  confirmed: boolean;
  location?: string;
};

/** Text values escape backslash, semicolon, comma and newlines. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Lines over 75 octets are folded: break and continue after one space. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    // The continuation lines carry a leading space, so they hold one less.
    const limit = parts.length === 0 ? 75 : 74;
    if (size + width > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += width;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const compactDate = (iso: string) => iso.replaceAll("-", "");
const compactTime = (hhmm: string) => `${hhmm.replace(":", "")}00`;

function nextDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

const validTime = (value: string | undefined): value is string =>
  value !== undefined && /^\d{2}:\d{2}$/.test(value);

/** One VEVENT. Timed when the day has a call and a later wrap, all-day otherwise. */
export function eventLines(day: FeedDay, stamp: string): string[] {
  const timed = validTime(day.callTime) && validTime(day.wrapTime) && day.wrapTime > day.callTime;
  const summary = `${day.confirmed ? "" : "Pencilled: "}${day.projectName}`;
  const description = [
    day.projectName,
    day.jobNumber ? `Job ${day.jobNumber}` : "",
    day.dayLabel ?? "",
    day.confirmed ? "Confirmed" : "Pencilled",
  ].filter((line) => line.length > 0);

  const lines = [
    "BEGIN:VEVENT",
    `UID:${day.id}@unitdeck.app`,
    `DTSTAMP:${stamp}`,
  ];
  if (timed) {
    lines.push(`DTSTART;TZID=Europe/London:${compactDate(day.date)}T${compactTime(day.callTime!)}`);
    lines.push(`DTEND;TZID=Europe/London:${compactDate(day.date)}T${compactTime(day.wrapTime!)}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${compactDate(day.date)}`);
    lines.push(`DTEND;VALUE=DATE:${compactDate(nextDay(day.date))}`);
  }
  lines.push(`SUMMARY:${escapeText(summary)}`);
  lines.push(`DESCRIPTION:${escapeText(description.join("\n"))}`);
  if (day.location) lines.push(`LOCATION:${escapeText(day.location)}`);
  lines.push(`STATUS:${day.confirmed ? "CONFIRMED" : "TENTATIVE"}`);
  lines.push("TRANSP:TRANSPARENT");
  lines.push("END:VEVENT");
  return lines;
}

/** The whole calendar, CRLF separated as the format requires. */
export function buildCalendar(name: string, days: FeedDay[], now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//UnitDeck//Shoot days//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    "X-WR-TIMEZONE:Europe/London",
    // The UK zone, so a calendar that does not know it by name still puts
    // call and wrap times in British time, summer and winter.
    "BEGIN:VTIMEZONE",
    "TZID:Europe/London",
    "BEGIN:DAYLIGHT",
    "TZOFFSETFROM:+0000",
    "TZOFFSETTO:+0100",
    "TZNAME:BST",
    "DTSTART:19700329T010000",
    "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
    "END:DAYLIGHT",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0100",
    "TZOFFSETTO:+0000",
    "TZNAME:GMT",
    "DTSTART:19701025T020000",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
    "END:STANDARD",
    "END:VTIMEZONE",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...days.flatMap((day) => eventLines(day, stamp)),
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
