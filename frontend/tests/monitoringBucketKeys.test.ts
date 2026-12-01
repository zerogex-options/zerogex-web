import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DAILY, etBucketKeys, generateDailyKeys } from '../core/monitoringBucketKeys.ts';

// The day axis behind Admin → Monitoring's Daily charts and day windows (MRR,
// subscribers, signup flow, growth rates, conveyor outcomes, backend): exactly
// `count` consecutive New York calendar days ending on today's, at any hour,
// across clock changes included.

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

// 2026's clock changes in New York, in UTC: 2:00 EST on Mar 8 is 07:00Z, and
// 2:00 EDT on Nov 1 is 06:00Z.
const SPRING_FORWARD_2026 = Date.parse('2026-03-08T07:00:00Z');
const FALL_BACK_2026 = Date.parse('2026-11-01T06:00:00Z');

// The New York date of a 2026 instant, from the UTC offset rather than Intl,
// so the sweep below does not check etBucketKeys against itself.
function newYorkDate2026(ms: number): string {
  const offsetHours = ms >= SPRING_FORWARD_2026 && ms < FALL_BACK_2026 ? -4 : -5;
  return new Date(ms + offsetHours * HOUR_MS).toISOString().slice(0, 10);
}

function assertDayWindow(keys: string[], count: number, lastDay: string, label: string) {
  assert.equal(keys.length, count, `${label}: length`);
  assert.equal(keys.at(-1), lastDay, `${label}: last day`);
  for (let i = 1; i < keys.length; i++) {
    const gap = Date.parse(`${keys[i]}T00:00:00Z`) - Date.parse(`${keys[i - 1]}T00:00:00Z`);
    assert.equal(gap, DAY_MS, `${label}: ${keys[i - 1]} → ${keys[i]}`);
  }
}

test('a year of days keeps March 8 late in the evening and just after midnight', () => {
  // 23:30 EST on Dec 1 and 00:30 EDT on Jul 1. Stepping back 24 hours at a
  // time from either jumped from March 9 to March 7 and returned 364 days.
  const cases = [
    { now: '2026-12-02T04:30:00Z', today: '2026-12-01', first: '2025-12-02' },
    { now: '2026-07-01T04:30:00Z', today: '2026-07-01', first: '2025-07-02' },
  ];
  for (const c of cases) {
    const keys = generateDailyKeys(new Date(c.now), 365);
    assertDayWindow(keys, 365, c.today, c.now);
    assert.equal(keys[0], c.first);
    assert.ok(keys.includes('2026-03-08'), `${c.now}: March 8`);
  }
  assert.ok(generateDailyKeys(new Date('2026-12-02T04:30:00Z'), 365).includes('2026-11-01'));
});

test('a window across November 1 is not a day short at 23:30 EST', () => {
  // Stepping back 24 hours from 23:30 EST on Nov 4 landed on Nov 1 twice, so
  // this window used to start on Oct 27 with 9 days.
  assert.deepEqual(generateDailyKeys(new Date('2026-11-05T04:30:00Z'), 10), [
    '2026-10-26',
    '2026-10-27',
    '2026-10-28',
    '2026-10-29',
    '2026-10-30',
    '2026-10-31',
    '2026-11-01',
    '2026-11-02',
    '2026-11-03',
    '2026-11-04',
  ]);
});

test('every quarter hour around both 2026 clock changes gives count days ending today', () => {
  const sweeps = [
    ['2026-03-01T00:00:00Z', '2026-03-16T00:00:00Z'],
    ['2026-10-25T00:00:00Z', '2026-11-09T00:00:00Z'],
  ];
  for (const [from, to] of sweeps) {
    for (let ms = Date.parse(from); ms < Date.parse(to); ms += 15 * 60_000) {
      const now = new Date(ms);
      const label = now.toISOString();
      const today = newYorkDate2026(ms);
      assert.equal(etBucketKeys(now).day, today, label);
      for (const count of [1, 2, 7, 14, 30, MAX_DAILY]) {
        assertDayWindow(generateDailyKeys(now, count), count, today, `${label} ×${count}`);
      }
    }
  }
});

test('one day, no days, the default window, New Year and a leap day', () => {
  const noon = new Date('2026-12-01T17:00:00Z');
  assert.deepEqual(generateDailyKeys(noon, 1), ['2026-12-01']);
  assert.deepEqual(generateDailyKeys(noon, 0), []);
  assertDayWindow(generateDailyKeys(noon), MAX_DAILY, '2026-12-01', 'default count');

  // 23:30 EST on Dec 31: UTC is already in 2027, New York is not.
  assert.deepEqual(generateDailyKeys(new Date('2027-01-01T04:30:00Z'), 2), ['2026-12-30', '2026-12-31']);
  assert.deepEqual(generateDailyKeys(new Date('2027-01-01T05:30:00Z'), 3), [
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
  ]);
  assert.deepEqual(generateDailyKeys(new Date('2028-03-01T17:00:00Z'), 2), ['2028-02-29', '2028-03-01']);
});
