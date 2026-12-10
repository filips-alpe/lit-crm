/**
 * itcrm date text -> UTC instant. itcrm stores local Europe/Riga wall-clock times as
 * `YYYY-MM-DD[ HH:MM[:SS]]`; the sentinels `0000-00-00...` and `2000-00-00...` (and an empty
 * value) mean "no date". Anything else that does not name a real calendar time is `bad`.
 */
export type ItcrmDate = { ok: true; value: Date | null } | { ok: false };

const RIGA = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Riga',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Riga's UTC offset (ms) at the given instant. */
function rigaOffset(utcMs: number): number {
  const p: Record<string, number> = {};
  for (const part of RIGA.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** A Europe/Riga wall-clock time as a UTC instant. */
export function rigaToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  const local = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = local - rigaOffset(local);
  return new Date(local - rigaOffset(first));
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

export function parseItcrmDate(raw: string | number | null): ItcrmDate {
  const text = raw === null ? '' : String(raw).trim();
  if (text === '') return { ok: true, value: null };
  const m = DATE_RE.exec(text);
  if (!m) return { ok: false };
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => (v === undefined ? 0 : Number(v)));
  if ((y === 0 || y === 2000) && mo === 0 && d === 0) return { ok: true, value: null };
  if (y < 1000 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return { ok: false };
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return { ok: false };
  return { ok: true, value: rigaToUtc(y, mo, d, h, mi, s) };
}
