// The America/New_York hour and day keys the admin monitoring charts bucket
// on. No `server-only` or "@/" imports, so tests/monitoringBucketKeys.test.ts
// loads it under plain node; app code imports it through
// core/monitoringBuckets.ts, which keeps the `server-only` guard.

// Default windowing for the admin monitoring charts. The hourly/daily series
// pad to these sizes so the chart x-axes span a consistent range regardless of
// how much data has been collected. Both are defaults, not hard caps: callers
// may pass a custom count to either generator — the backend metrics feed uses a
// smaller hourly window, and the retained MRR/subscriber series pass a larger
// daily count to show all accumulated history beyond MAX_DAILY.
export const MAX_HOURLY = 720;
export const MAX_DAILY = 90;

const ET_PARTS_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hour12: false,
});

export function etBucketKeys(date: Date): { hour: string; day: string } {
  const parts = ET_PARTS_FORMATTER.formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '0000';
  const m = parts.find((p) => p.type === 'month')?.value ?? '00';
  const d = parts.find((p) => p.type === 'day')?.value ?? '00';
  const rawHour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  // Intl can render hour "24" at midnight; normalize to "00".
  const h = (rawHour === '24' ? '00' : rawHour).padStart(2, '0');
  const day = `${y}-${m}-${d}`;
  return { day, hour: `${day}T${h}` };
}

export function generateHourlyKeys(now: Date, count: number = MAX_HOURLY): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 3600_000);
    const { hour } = etBucketKeys(d);
    if (!seen.has(hour)) {
      seen.add(hour);
      keys.push(hour);
    }
  }
  return keys;
}

// `count` consecutive ET calendar days, oldest first, starting `offset` days
// from now's ET date (negative is earlier). Plain arithmetic on today's date,
// so no clock change can stretch or shrink the run.
function etCalendarDays(now: Date, offset: number, count: number): string[] {
  const [year, month, day] = etBucketKeys(now).day.split('-').map(Number);
  // Date.UTC carries an out-of-range day into the neighboring month or year.
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(year, month - 1, day + offset + i)).toISOString().slice(0, 10),
  );
}

// The `count` consecutive ET calendar days ending on now's ET date, oldest
// first. Walks the calendar back from today's date instead of stepping back 24
// hours at a time from now: across the March clock change a 24-hour step moves
// the New York wall clock back 25 hours, so for one hour a night it landed two
// days back and skipped March 8; across the November change it moves 23 hours,
// lands on the same day twice, and the window came up a day short.
export function generateDailyKeys(now: Date, count: number = MAX_DAILY): string[] {
  return etCalendarDays(now, 1 - count, count);
}

// The `count` consecutive ET calendar days after now's ET date, soonest first:
// tomorrow through `count` days out. The forward twin of generateDailyKeys, for
// the same reason: counting ahead from now in fixed 24-hour days ran a day long
// for an hour a night in the run-up to the March clock change, and a day short
// in the run-up to the November one.
export function generateDailyKeysAfter(now: Date, count: number): string[] {
  return etCalendarDays(now, 1, count);
}
