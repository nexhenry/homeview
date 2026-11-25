// Time zones, as Home Assistant's frontend: the user's profile (hass.locale.time_zone) 'server' = Home
// Assistant's zone (hass.config.time_zone), else the browser's. Each case runs in its own Node process
// with that browser zone (TZ) at one fixed moment, 2026-11-25 23:30 UTC — Wednesday evening in Los Angeles
// and UTC, already Thursday in Berlin, Tokyo and Auckland. Plus 12 / 24 h, another language, °C, DST.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'homeview-tz-'));
const probe = join(dir, 'probe.mjs');
writeFileSync(probe, `
const FIXED = Date.parse('2026-11-25T23:30:00Z');
const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [FIXED])); } static now() { return FIXED; } };
const { loadHomeView, makeHass, El } = await import(${JSON.stringify(pathToFileURL(join(here, 'harness.mjs')).href)});
const { readFileSync, writeFileSync, mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
await loadHomeView();
const NAMES = ['zParts', 'dayKey', 'dayDiff', 'zDayStart', 'dayLabel', 'timeFmt', 'zDate', 'weatherGlance', 'fcDay', 'R', 'cache', 'isNight', 'eventWhen',
  'parseTimeValue', 'fmtTimeValue'];
const d = mkdtempSync(join(tmpdir(), 'hv-'));
writeFileSync(join(d, 'hv.mjs'), readFileSync(${JSON.stringify(join(here, '..', 'dist', 'homeview.js'))}, 'utf8') + '\\nexport { ' + NAMES.join(', ') + ' };\\n');
const info = console.info; console.info = () => {};
const hv = await import(join(d, 'hv.mjs'));
console.info = info;
const out = {};
for (const [name, tz, zone] of [['local', 'local', 'Europe/Berlin'], ['berlin', 'server', 'Europe/Berlin'], ['auckland', 'server', 'Pacific/Auckland'],
  ['la', 'server', 'America/Los_Angeles']]) {
  const h = makeHass({ extra: { 'weather.home': { state: 'sunny', attributes: { temperature: 30, temperature_unit: '°C', apparent_temperature: 26 } } } });
  h.config.time_zone = zone; h.locale = { language: 'en', time_zone: tz, time_format: '24' };
  const now = new Date();
  const fc = [{ datetime: '2026-11-26', temperature: 28, templow: 20, condition: 'sunny' }, { datetime: '2026-11-27T00:00:00+00:00', temperature: 25, templow: 18, condition: 'cloudy' }];
  hv.cache.set('fc:weather.home', { value: fc, ts: Date.now(), pending: null, listeners: new Set(), used: Date.now() });
  const html = hv.R.forecast.html(h, { kind: 'forecast', entity: 'weather.home' }, { refresher() {}, shadowRoot: new El() });
  const g = hv.weatherGlance(h, h.states['weather.home'], fc, now);
  out[name] = {
    today: hv.dayKey(now, h), hm: [hv.zParts(now, h).H, hv.zParts(now, h).M], wd: hv.zParts(now, h).wd,
    time24: hv.timeFmt(now, h), time12: hv.timeFmt(now, { ...h, locale: { ...h.locale, time_format: '12' } }),
    de: hv.zDate(now, { ...h, locale: { ...h.locale, language: 'de' } }, { weekday: 'long', day: 'numeric', month: 'long' }),
    dayStart: hv.zDayStart(h).toISOString(), tomorrow: hv.zDayStart(h, now, 1).toISOString(),
    rows: [...html.matchAll(/class="fcd">([^<]*)</g)].map((m) => m[1]), hi: g.hi, feels: g.feels,
    night: hv.isNight(h, { night: { from: '00:00', to: '01:00' } }),
    event: hv.eventWhen(h, { startD: new Date('2026-11-26T18:00:00Z'), allDay: false }).day,
    // an input_datetime's naive values are Home Assistant's: shown as written, the day counted in its zone
    tod: hv.fmtTimeValue(h, hv.parseTimeValue('07:30', h), 'time'),
    naive: hv.fmtTimeValue(h, hv.parseTimeValue('2026-11-27 18:05:00', h), 'time'),
    date: hv.fmtTimeValue(h, hv.parseTimeValue('2026-11-27', h), 'date'),
  };
}
const la = makeHass(); la.config.time_zone = 'America/Los_Angeles'; la.locale = { language: 'en', time_zone: 'server' };
out.dst = [hv.zDayStart(la, '2026-03-08').toISOString(), hv.zDayStart(la, '2026-03-09').toISOString(), hv.dayDiff('2026-03-07', '2026-03-09')];
const bad = makeHass(); bad.config.time_zone = 'Not/AZone'; bad.locale = { language: 'en', time_zone: 'server' };
out.bad = hv.dayKey(new Date(), bad) === hv.dayKey(new Date(), makeHass());   // an unknown zone: the browser's
console.log(JSON.stringify(out));
`);
const run = (tz) => {
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8', env: { ...process.env, TZ: tz } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
// the browser's zone → its date and time at 23:30 UTC
const LOCAL = { 'America/Los_Angeles': ['2026-11-25', [15, 30], '2026-11-25T08:00:00.000Z'], 'Europe/Berlin': ['2026-11-26', [0, 30], '2026-11-25T23:00:00.000Z'],
  'Asia/Tokyo': ['2026-11-26', [8, 30], '2026-11-25T15:00:00.000Z'], 'Pacific/Auckland': ['2026-11-26', [12, 30], '2026-11-25T11:00:00.000Z'],
  UTC: ['2026-11-25', [23, 30], '2026-11-25T00:00:00.000Z'] };

for (const [tz, [day, hm, start]] of Object.entries(LOCAL)) {
  test(`browser in ${tz}: 'local' follows the browser, 'server' follows Home Assistant's zone`, () => {
    const o = run(tz);
    // local: the browser's day, time, midnight
    assert.equal(o.local.today, day);
    assert.deepEqual(o.local.hm, hm);
    assert.equal(o.local.dayStart, start);
    // server (Berlin): Thursday 00:30 there, wherever the browser is
    assert.equal(o.berlin.today, '2026-11-26');
    assert.deepEqual(o.berlin.hm, [0, 30]);
    assert.equal(o.berlin.wd, 4);
    assert.equal(o.berlin.time24, '00:30');
    assert.equal(o.berlin.time12, '12:30 AM');
    assert.equal(o.berlin.de, 'Donnerstag, 26. November');
    assert.equal(o.berlin.dayStart, '2026-11-25T23:00:00.000Z');
    assert.equal(o.berlin.tomorrow, '2026-11-26T23:00:00.000Z');
    assert.equal(o.berlin.night, true);   // the night face's 00:00–01:00 is Berlin's
    assert.equal(o.berlin.event, 'Today');   // 19:00 Thursday in Berlin
    assert.equal(o.auckland.today, '2026-11-26');
    assert.deepEqual(o.auckland.hm, [12, 30]);
    assert.equal(o.la.today, '2026-11-25');
    assert.equal(o.la.event, 'Tomorrow');   // 10:00 Thursday in Los Angeles
    assert.equal(o.la.night, false);
    // the forecast: the first entry (Thursday) is Today where it's Thursday; Open-Meteo's midnight-UTC Friday
    // is Friday everywhere; today's high counts the current 30 °C only when the entry is today's
    assert.deepEqual(o.berlin.rows, ['Today', 'Fri']);
    assert.deepEqual(o.la.rows, ['Thu', 'Fri']);
    assert.deepEqual([o.berlin.hi, o.la.hi], [30, 28]);
    assert.deepEqual(o.local.rows, day === '2026-11-26' ? ['Today', 'Fri'] : ['Thu', 'Fri']);
    assert.equal(o.berlin.feels, 26);   // °C: 4 ° off
    for (const k of ['local', 'berlin', 'auckland', 'la']) {
      assert.equal(o[k].tod, '07:30', k);
      assert.match(o[k].naive, /18:05/, k);
      assert.equal(o[k].date, 'Fri, Nov 27', k);
    }
    // a DST morning: Los Angeles' 8 March starts at 08:00 UTC, the 9th at 07:00 UTC; 2 calendar days
    assert.deepEqual(o.dst, ['2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z', 2]);
    assert.equal(o.bad, true);
  });
}
