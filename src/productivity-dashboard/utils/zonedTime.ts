/**
 * Clocks and days in another time zone (an office's), for pages that show a
 * time where it happened rather than on the reader's clock (owner 2026-10-26:
 * the Interview Calendar's Office time). With no zone, the reader's clock.
 */

/** "9:30 AM" in the viewer's time zone, or in `zone` (an office's) when given. */
export const clock = (d: Date, zone?: string) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) });

/** The zone's name in one style; undefined where this browser lacks the style or the zone. */
function zoneName(zone: string, at: Date, style: 'shortGeneric' | 'short'): string | undefined {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: style }).formatToParts(at).find(p => p.type === 'timeZoneName')?.value;
  } catch {
    return undefined;
  }
}

/** "PT": the zone's short name, said after an office-time clock; "GMT+2" where no short name exists. */
export function zoneAbbrev(zone: string, at: Date): string {
  // US zones say PT / ET, which fit a card; elsewhere the generic name is long ("Germany Time").
  const generic = zoneName(zone, at, 'shortGeneric');
  return generic && generic.length <= 3 ? generic : zoneName(zone, at, 'short') ?? zone;
}

/** A clock with its zone named, when it is an office's: "9:30 AM PT". */
export const zonedClock = (d: Date, zone?: string) => (zone ? `${clock(d, zone)} ${zoneAbbrev(zone, d)}` : clock(d));

export const clockRange = (start: Date, end: Date | null, zone?: string) => (end ? `${clock(start, zone)} – ${zonedClock(end, zone)}` : zonedClock(start, zone));

const PART_FORMATS = new Map<string, Intl.DateTimeFormat>();
function partsIn(d: Date, zone: string): { year: number; month: number; day: number; hour: number; minute: number } | null {
  try {
    let f = PART_FORMATS.get(zone);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
      PART_FORMATS.set(zone, f);
    }
    const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
    return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute };
  } catch {
    return null;
  }
}

/**
 * The calendar day `d` falls on: the viewer's, or the office's in `zone`, as
 * the viewer's local midnight of that date, so every day comparison and
 * label on the page works on it unchanged.
 */
export function zonedDay(d: Date, zone?: string): Date {
  const p = zone ? partsIn(d, zone) : null;
  return p ? new Date(p.year, p.month - 1, p.day) : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** The hour of the day `d` falls at (9.5 = 9:30), on the viewer's clock or the office's. */
export function zonedHour(d: Date, zone?: string): number {
  const p = zone ? partsIn(d, zone) : null;
  return p ? p.hour + p.minute / 60 : d.getHours() + d.getMinutes() / 60;
}
