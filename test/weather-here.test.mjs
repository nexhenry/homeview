// weather_location: phone — away from home, a phone's Home shows the weather where its user is (their
// person's GPS tracker, else a browser that already shares its location), from Open-Meteo; near home, off,
// or on any failure: Home Assistant's weather entity. Made-up home, people and places; no network (fetch
// is a stub here).
process.env.TZ = 'America/Los_Angeles';   // the browser and Home Assistant in Los Angeles
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadHomeView, makeHass, El } from './harness.mjs';

await loadHomeView();   // the browser stubs
const NAMES = ['R', 'cache', 'HomeViewPage', 'HomeViewTile', 'hereFix', 'hereWeather', 'herePlace', 'wmoCondition', 'openMeteoWeather', 'fetchOpenMeteo',
  'forecastSource', 'seedHere', 'keepHere', 'kmBetween', 'myPerson', 'WX_HERE_TTL', 'WX_HERE_SS', 'KNOWN_OPTIONS', 'EDITOR_DEFAULTS'];
const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'homeview-here-'));
writeFileSync(join(dir, 'hv.mjs'), `${readFileSync(join(here, '..', 'dist', 'homeview.js'), 'utf8')}\nexport { ${NAMES.join(', ')} };\n`);
const info = console.info; console.info = () => {};
const hv = await import(pathToFileURL(join(dir, 'hv.mjs')).href);
console.info = info;

// a made-up home in the hills (not anyone's address), and two places away from it
const HOME = [45.0, -120.0];
const TAHOE = [39.0968, -120.0324], TOKYO = [35.6812, 139.7671];
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
/** Alex's phone: a Companion app tracker (and its geocoded-location sensor) on one device */
function home({ fix = TAHOE, state = 'not_home', acc = 12, age = 2, geo = { Locality: 'South Lake Tahoe', Location: TAHOE }, unit = '°F', person = {} } = {}) {
  const h = makeHass({ extra: {
    'weather.home': { state: 'sunny', attributes: { temperature: 64, temperature_unit: unit, humidity: 40 } },
    'device_tracker.alex_phone': { state, attributes: { source_type: 'gps', latitude: fix[0], longitude: fix[1], gps_accuracy: acc }, device: 'phone_alex' },
    ...(geo ? { 'sensor.alex_phone_geocoded_location': { state: 'Somewhere', attributes: geo, device: 'phone_alex' } } : {}),
  } });
  Object.assign(h.states['person.alex'].attributes, { source: 'device_tracker.alex_phone' }, person);
  h.states['device_tracker.alex_phone'].last_updated = ago(age);
  Object.assign(h.config, { latitude: HOME[0], longitude: HOME[1], time_zone: 'America/Los_Angeles', unit_system: { temperature: unit } });
  h.locale = { language: 'en', time_zone: 'local' };
  // home's own forecast is in the cache already (its fetch would race the tile's Open-Meteo one in these tests)
  hv.cache.set('fc:weather.home', { value: [], ts: Date.now(), pending: null, listeners: new Set(), used: Date.now() });
  return h;
}
const spec = (o = {}) => ({ kind: 'forecast', entity: 'weather.home', days: 5, phoneSpan: [2, 'auto'], here: true, person: 'person.alex', ...o });
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const rowsOf = (html) => [...html.matchAll(/<div class="fcr">([\s\S]*?)<\/span><\/div>/g)].map((m) => text(m[0]));
const upOf = (html) => text(html.match(/<div class="up">([\s\S]*?)<\/div>/)[1]);
const footOf = (html) => text(html.match(/<div class="wxf[^"]*"[^>]*>([\s\S]*?)<\/div>/)[1]);
/** a tile stub: on screen unless said otherwise; redraw = a promise of the next background update */
function tileStub(visible = true) {
  const t = { visible, shadowRoot: new El(), events: [], dispatchEvent(e) { t.events.push(e); return true; } };
  t.next = () => new Promise((r) => { t.refresher = () => r(); });
  t.refresher = () => {};
  return t;
}
const draw = (h, s, tile = tileStub()) => { hv.R.forecast.key(h, s); return hv.R.forecast.html(h, s, tile); };

// Open-Meteo's answer (its real shape, made-up numbers), the days from a given date
function omAnswer(tz, first, o = {}) {
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${first}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
  return { latitude: 39.1, longitude: -120.04, generationtime_ms: 0.1, utc_offset_seconds: -28800, timezone: tz, timezone_abbreviation: 'GMT-8', elevation: 1900,
    current_units: { time: 'iso8601', temperature_2m: '°F' }, current: { time: `${first}T08:30`, interval: 900, temperature_2m: 41.3, apparent_temperature: 35.6,
      relative_humidity_2m: 63, weather_code: 3, is_day: 1, ...o.current },
    daily_units: { time: 'iso8601' }, daily: { time: days, weather_code: [3, 71, 0, 2, 61, 1, 95], temperature_2m_max: [44.6, 38.1, 47.2, 49, 45.5, 50.1, 52],
      temperature_2m_min: [27.5, 25.3, 24.1, 30.2, 33, 31.4, 35], precipitation_probability_max: [10, 85, 0, 5, 60, 0, 40] } };
}
// fetch: a stub that answers like Open-Meteo (or fails as told), and keeps every request
let calls = [];
function stubFetch(answer) {
  calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    const a = typeof answer === 'function' ? await answer(url, opts) : answer;
    if (a instanceof Error) throw a;
    return { ok: (a?.status ?? 200) < 300, status: a?.status ?? 200, json: async () => { if (a?.bad) throw new SyntaxError('Unexpected token <'); return a?.body ?? a; } };
  };
}
const tick = () => new Promise((r) => setTimeout(r, 20));   // cached() starts a fetch a microtask later: wait before counting
const quiet = async (f) => { const w = console.warn; console.warn = () => {}; try { return await f(); } finally { console.warn = w; } };
afterEach(() => {
  for (const k of [...hv.cache.keys()]) if (k.startsWith('om:') || k.startsWith('geo:') || k.startsWith('fc:')) hv.cache.delete(k);
  sessionStorage.removeItem(hv.WX_HERE_SS);
  delete globalThis.fetch;
});
const seedOm = (fix, w, unit = 'F') => hv.cache.set(`om:${unit}:${fix[0].toFixed(2)},${fix[1].toFixed(2)}`, { value: w, ts: w.at, pending: null, listeners: new Set(), used: Date.now() });

test('the option: off by default (no request at all); on, only Home\'s weather on a phone follows the phone', async () => {
  assert.ok(hv.KNOWN_OPTIONS.includes('weather_location'));
  assert.equal(hv.EDITOR_DEFAULTS.weather_location, 'home');
  const h = home();
  hv.cache.set('fc:weather.home', { value: [], ts: Date.now(), pending: null, listeners: new Set(), used: Date.now() });
  const phoneHome = (cfg) => {
    const p = new hv.HomeViewPage();
    p._config = { page: 'home' };
    const page = { sections: [{ main: true, tiles: [{ kind: 'weather', entity: 'weather.home', size: [2, 2], place: true }, { kind: 'forecast', entity: 'weather.home' }] }] };
    p._phonePage(h, cfg, page);
    return page.sections.flatMap((s) => s.tiles);
  };
  const off = phoneHome({});
  assert.deepEqual(off.map((t) => [t.kind, !!t.here]), [['forecast', false], ['forecast', false]]);
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
  const html = draw(h, off.find((t) => t.days === 5));
  await tick();
  assert.equal(calls.length, 0);   // weather_location unset: nothing leaves the network
  assert.equal(upOf(html), 'Home');
  assert.deepEqual(phoneHome({ weather_location: 'home' }).map((t) => !!t.here), [false, false]);
  const on = phoneHome({ weather_location: 'phone' });
  // Home's weather (now a 5-day forecast) follows the phone; a forecast tile of your own doesn't
  assert.deepEqual(on.map((t) => [t.kind, t.days ?? null, !!t.here, t.person ?? null]), [['forecast', null, false, null], ['forecast', 5, true, 'person.alex']]);
  assert.equal(hv.myPerson(h), 'person.alex');
  assert.equal(hv.myPerson({ ...h, user: { id: 'u-nobody' } }), null);
});

test('where the phone is: a fresh, accurate GPS fix away from home; else home\'s weather', () => {
  const at = (o) => hv.hereFix(home(o), 'person.alex', tileStub());
  assert.equal(at({}).here, true);
  assert.deepEqual([at({}).lat, at({}).lon, at({}).id], [TAHOE[0], TAHOE[1], 'device_tracker.alex_phone']);
  assert.equal(at({ age: 29 }).here, true);
  assert.equal(at({ age: 31 }).here, false);   // older than 30 minutes: not where the phone is now
  assert.equal(at({ acc: 1900 }).here, true);
  assert.equal(at({ acc: 2500 }).here, false);   // rougher than 2 km (a cell tower's)
  assert.equal(at({ state: 'home' }).here, false);   // the tracker says home
  // within 10 km of home: home's weather entity (it knows home better); further: the phone's
  const off = (km) => [HOME[0] + km / 111.2, HOME[1]];
  assert.ok(Math.abs(hv.kmBetween(...HOME, ...off(9)) - 9) < 0.05);
  assert.equal(at({ fix: off(9) }).here, false);
  assert.equal(at({ fix: off(12) }).here, true);
  const bigZone = home({ fix: off(12) });
  bigZone.states['zone.home'] = { entity_id: 'zone.home', state: '1', attributes: { latitude: HOME[0], longitude: HOME[1], radius: 15000 } };
  assert.equal(hv.hereFix(bigZone, 'person.alex', tileStub()).here, false);   // a home zone larger than 10 km
  // no person for this login (and no browser location): home's
  assert.equal(hv.hereFix(home(), null, tileStub()).here, false);
  // no home location in Home Assistant: nothing to compare with — home's
  const nowhere = home(); delete nowhere.config.latitude; delete nowhere.config.longitude;
  assert.equal(hv.hereFix(nowhere, 'person.alex', tileStub()).here, false);
  // nonsense coordinates
  assert.equal(at({ fix: ['abc', -120] }).here, false);
  assert.equal(at({ fix: [95, 10] }).here, false);
});

test('where the phone is: the freshest of the person\'s trackers; the person\'s own location without one', () => {
  const h = home({ fix: TAHOE, age: 20 });
  h.states['device_tracker.alex_tablet'] = { entity_id: 'device_tracker.alex_tablet', state: 'not_home', last_updated: ago(1),
    attributes: { latitude: TOKYO[0], longitude: TOKYO[1], gps_accuracy: 30 } };
  h.states['person.alex'].attributes.device_trackers = ['device_tracker.alex_phone', 'device_tracker.alex_tablet', 'device_tracker.alex_router'];
  h.states['device_tracker.alex_router'] = { entity_id: 'device_tracker.alex_router', state: 'home', last_updated: ago(0), attributes: { source_type: 'router' } };
  assert.equal(hv.hereFix(h, 'person.alex', tileStub()).id, 'device_tracker.alex_tablet');   // 1 min old beats 20; the router has no location
  // a person with only the person's own location (e.g. trackers HomeView can't read)
  const p = home({ fix: ['x', 'y'] });
  Object.assign(p.states['person.alex'], { state: 'not_home', last_updated: ago(3) });
  Object.assign(p.states['person.alex'].attributes, { latitude: TOKYO[0], longitude: TOKYO[1], gps_accuracy: 40 });
  const f = hv.hereFix(p, 'person.alex', tileStub());
  assert.deepEqual([f.here, f.lat, f.id], [true, TOKYO[0], 'device_tracker.alex_phone']);   // its source names the geocoded sensor's device
});

test('a browser\'s location only when it already shares it: HomeView never asks', async () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const asked = [];
  const nav = (state) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 0, vibrate() {},
    permissions: { query: async (q) => { asked.push(['query', q.name]); return { state }; } },
    geolocation: { getCurrentPosition: (ok, _err, o) => { asked.push(['position', o.timeout, o.enableHighAccuracy]); ok({ coords: { latitude: TOKYO[0], longitude: TOKYO[1], accuracy: 50 }, timestamp: Date.now() }); } } } });
  try {
    const h = home({ age: 90 });   // the tracker is old: the browser is asked next
    nav('prompt');
    let t = tileStub();
    let next = t.next();
    assert.equal(hv.hereFix(h, 'person.alex', t).here, false);
    await next;
    assert.equal(hv.hereFix(h, 'person.alex', t).here, false);
    assert.deepEqual(asked, [['query', 'geolocation']]);   // "prompt": no position asked for (that would show the browser's question)
    hv.cache.delete('geo:here'); asked.length = 0;
    nav('granted');
    t = tileStub(); next = t.next();
    hv.hereFix(h, 'person.alex', t);
    await next;
    const f = hv.hereFix(h, 'person.alex', t);
    assert.deepEqual([f.here, f.lat, f.browser], [true, TOKYO[0], true]);
    assert.deepEqual(asked, [['query', 'geolocation'], ['position', 3000, false]]);
    assert.equal(hv.herePlace(h, f), 'Current location');   // no name for a browser's location (no one else is asked)
    // off screen: nothing is asked
    hv.cache.delete('geo:here'); asked.length = 0;
    assert.equal(hv.hereFix(h, 'person.alex', tileStub(false)).here, false);
    await tick();
    assert.deepEqual(asked, []);
  } finally { Object.defineProperty(globalThis, 'navigator', real); }
});

test('the place\'s name: the geocoded sensor\'s town (iOS or Android), else the zone, else "Current location"', () => {
  const name = (o) => { const h = home(o); return hv.herePlace(h, hv.hereFix(h, 'person.alex', tileStub())); };
  assert.equal(name({}), 'South Lake Tahoe');   // iOS: Locality, Location
  assert.equal(name({ geo: { locality: 'Truckee', location: [TAHOE[0] + 0.02, TAHOE[1]] } }), 'Truckee');   // Android
  assert.equal(name({ geo: { 'Sub Administrative Area': 'El Dorado', Locality: 'N/A', Location: TAHOE } }), 'El Dorado');
  assert.equal(name({ geo: { Locality: 'Reno', Location: [39.53, -119.81] } }), 'Current location');   // the sensor is about another place
  assert.equal(name({ state: 'Ski Cabin', geo: null }), 'Ski Cabin');   // the zone the tracker is in
  assert.equal(name({ state: 'Ski Cabin', geo: { Locality: 'Reno', Location: [39.53, -119.81] } }), 'Ski Cabin');
  assert.equal(name({ geo: null }), 'Current location');
  // no location on the sensor: it counts when it was updated with the tracker
  assert.equal(name({ geo: { Locality: 'Kings Beach' } }), 'Kings Beach');
});

test('WMO weather codes as Home Assistant\'s conditions (its Open-Meteo integration\'s map), clear nights', () => {
  const m = { 0: 'sunny', 1: 'sunny', 2: 'partlycloudy', 3: 'cloudy', 45: 'fog', 48: 'fog', 51: 'rainy', 55: 'rainy', 57: 'rainy', 61: 'rainy',
    65: 'pouring', 67: 'pouring', 71: 'snowy', 77: 'snowy', 80: 'rainy', 82: 'pouring', 86: 'snowy', 95: 'lightning', 99: 'lightning' };
  for (const [code, cond] of Object.entries(m)) assert.equal(hv.wmoCondition(Number(code)), cond, `code ${code}`);
  assert.equal(hv.wmoCondition(0, false), 'clear-night');
  assert.equal(hv.wmoCondition(1, false), 'clear-night');
  assert.equal(hv.wmoCondition(3, false), 'cloudy');
  for (const x of [4, 100, null, undefined, 'abc']) assert.equal(hv.wmoCondition(x), null);
  const w = hv.openMeteoWeather(omAnswer('America/Los_Angeles', '2026-11-25', { current: { weather_code: 0, is_day: 0 } }), true);
  assert.equal(w.st.state, 'clear-night');
  assert.deepEqual(w.fc.map((d) => d.condition), ['cloudy', 'snowy', 'sunny', 'partlycloudy', 'rainy', 'sunny', 'lightning']);
});

test('the request: rounded coordinates, the home\'s units, no key, no cookies, no referrer; the answer as a weather entity', async () => {
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
  const w = await hv.fetchOpenMeteo(39.096812, -120.032436, true);
  assert.equal(calls.length, 1);
  const u = new URL(calls[0].url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://api.open-meteo.com/v1/forecast');
  assert.equal(u.searchParams.get('latitude'), '39.10');   // 2 decimals: about 1 km
  assert.equal(u.searchParams.get('longitude'), '-120.03');
  assert.equal(u.searchParams.get('temperature_unit'), 'fahrenheit');
  assert.equal(u.searchParams.get('timezone'), 'auto');   // the place's days
  assert.deepEqual(u.searchParams.get('current').split(','), ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'weather_code', 'is_day']);
  assert.deepEqual(u.searchParams.get('daily').split(','), ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max']);
  assert.doesNotMatch(calls[0].url, /key|token|user/i);
  assert.deepEqual([calls[0].opts.credentials, calls[0].opts.referrerPolicy, calls[0].opts.cache], ['omit', 'no-referrer', 'no-store']);
  assert.ok(calls[0].opts.signal);   // the 3 s timeout aborts it
  assert.equal(w.zone, 'America/Los_Angeles');
  assert.deepEqual(w.st.attributes, { temperature: 41.3, apparent_temperature: 35.6, humidity: 63, temperature_unit: '°F', attribution: 'Weather data by Open-Meteo.com' });
  assert.equal(w.st.state, 'cloudy');
  assert.deepEqual(w.fc[1], { datetime: '2026-11-26', temperature: 38.1, templow: 25.3, precipitation_probability: 85, condition: 'snowy' });
  // °C homes: Open-Meteo's default unit, nothing added
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
  const c = await hv.fetchOpenMeteo(39.1, -120.03, false);
  assert.equal(new URL(calls[0].url).searchParams.get('temperature_unit'), null);
  assert.equal(c.st.attributes.temperature_unit, '°C');
  // a °C home asks for °C, a °F home for °F (Home Assistant's unit system)
  for (const [unit, want] of [['°C', null], ['°F', 'fahrenheit']]) {
    const h = home({ unit });
    stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
    const t = tileStub(), next = t.next();
    hv.hereWeather(h, hv.hereFix(h, 'person.alex', t), t);
    await next;
    assert.equal(new URL(calls[0].url).searchParams.get('temperature_unit'), want, unit);
    for (const k of [...hv.cache.keys()]) if (k.startsWith('om:')) hv.cache.delete(k);
  }
});

test('the tile away from home: the place with an arrow, its weather in the same line and rows, Open-Meteo credited', async () => {
  const h = home();
  stubFetch(omAnswer('America/Los_Angeles', new Date().toLocaleDateString('en-CA')));
  const t = tileStub(), next = t.next();
  const before = draw(h, spec(), t);
  assert.equal(upOf(before), 'Home');   // while it loads: home's weather
  await next;
  const html = draw(h, spec(), t);
  assert.match(html, /class="t fc auto here"/);
  assert.match(html, /<div class="up"><span class="ic"><i data-i="mdi:near-me"><\/i><\/span><span class="fc-pl">South Lake Tahoe<\/span><\/div>/);
  assert.match(text(html), /^South Lake Tahoe 41° Cloudy /);
  assert.equal(footOf(html), 'H:45° L:28° Feels 36° 63%');   // today's high / low widened by now: 41.3 is within
  assert.equal(rowsOf(html)[0].split(' ')[0], 'Today');
  assert.equal(rowsOf(html).length, 5);
  assert.match(rowsOf(html)[1], /^\w{3} 85% 25° 38°$/);
  assert.match(html, /<a class="fc-src" data-src href="https:\/\/open-meteo.com\/" target="_blank" rel="noopener noreferrer">Weather data by Open-Meteo.com<\/a>/);
  // the same numbers from Home Assistant's entity draw the same line and rows (one renderer, one input shape)
  const w = hv.cache.get([...hv.cache.keys()].find((k) => k.startsWith('om:'))).value;
  const ha = makeHass({ extra: { 'weather.twin': w.st } });
  ha.states['weather.twin'] = { ...w.st, entity_id: 'weather.twin' };
  hv.cache.set('fc:weather.twin', { value: w.fc, ts: Date.now(), pending: null, listeners: new Set(), used: Date.now() });
  const twin = draw(ha, { kind: 'forecast', entity: 'weather.twin', days: 5, phoneSpan: [2, 'auto'] });
  assert.equal(footOf(twin), footOf(html));
  assert.deepEqual(rowsOf(twin), rowsOf(html));
  assert.doesNotMatch(twin, /fc-src|near-me/);
  // tap: home's weather dialog; on the credit: the link opens Open-Meteo, no dialog
  const tt = tileStub();
  hv.R.forecast.action(h, spec(), tt, 'tap', { target: { closest: () => null } });
  assert.deepEqual(tt.events.map((e) => [e.type, e.detail.entityId]), [['hass-more-info', 'weather.home']]);
  const tl = tileStub();
  hv.R.forecast.action(h, spec(), tl, 'tap', { target: { closest: (sel) => (sel === '[data-src]' ? {} : null) } });
  assert.equal(tl.events.length, 0);
});

test('a phone in Tokyo while Home Assistant is in Los Angeles: Today and the weekdays are Tokyo\'s', () => {
  // 2026-11-25 23:30 UTC: Wednesday 3:30 pm in Los Angeles, already Thursday 8:30 am in Tokyo
  const FIXED = Date.parse('2026-11-25T23:30:00Z');
  const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [FIXED])); } static now() { return FIXED; } };
  try {
    for (const tz of ['local', 'server']) {   // the profile's zone (browser = HA's here) doesn't matter: the place's counts
      const h = home({ fix: TOKYO, geo: { Locality: 'Chiyoda', Location: TOKYO } });
      h.locale.time_zone = tz;
      const w = hv.openMeteoWeather(omAnswer('Asia/Tokyo', '2026-11-26', { current: { temperature_2m: 46 } }), true, FIXED);
      seedOm(TOKYO, w);
      const html = draw(h, spec());
      assert.match(html, /fc-pl">Chiyoda</);
      assert.deepEqual(rowsOf(html).map((r) => r.split(' ')[0]), ['Today', 'Fri', 'Sat', 'Sun', 'Mon'], tz);
      assert.match(footOf(html), /^H:46° L:28° /);   // Tokyo's today: the temperature now widens its high (44.6 → 46)
      // without the place's zone, Los Angeles' Wednesday would make Tokyo's Thursday "Thu" and no Today
      const ha = makeHass(); ha.states['weather.t'] = { ...w.st, entity_id: 'weather.t' };
      Object.assign(ha.config, { time_zone: 'America/Los_Angeles' }); ha.locale = { language: 'en', time_zone: tz };
      hv.cache.set('fc:weather.t', { value: w.fc, ts: FIXED, pending: null, listeners: new Set(), used: FIXED });
      assert.equal(rowsOf(draw(ha, { kind: 'forecast', entity: 'weather.t', days: 5 }))[0].split(' ')[0], 'Thu');
      for (const k of [...hv.cache.keys()]) if (k.startsWith('om:')) hv.cache.delete(k);
    }
    // and a place west of Home Assistant (Honolulu) still on Wednesday: Today = Wednesday there
    const hnl = home({ fix: [21.3069, -157.8583], geo: null });
    seedOm([21.3069, -157.8583], hv.openMeteoWeather(omAnswer('Pacific/Honolulu', '2026-11-25'), true, FIXED));
    assert.deepEqual(rowsOf(draw(hnl, spec())).map((r) => r.split(' ')[0]), ['Today', 'Thu', 'Fri', 'Sat', 'Sun']);
  } finally { globalThis.Date = RealDate; }
});

test('the cache: one request per place per 15 minutes, a forecast 5 km away serves, this tab keeps it over a reload', async () => {
  const h = home();
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
  const t = tileStub();
  let next = t.next();
  draw(h, spec(), t);
  await next;
  draw(h, spec(), t); draw(h, spec(), t);
  await tick();
  assert.equal(calls.length, 1);
  // moved 3 km: the same forecast, no request
  const moved = (km) => { const x = home({ fix: [TAHOE[0] + km / 111.2, TAHOE[1]] }); return draw(x, spec(), t); };
  assert.match(moved(3), /fc-src/);
  await tick();
  assert.equal(calls.length, 1);
  // 20 km on: a new place, a new request
  next = t.next(); moved(20); await next;
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url).searchParams.get('latitude'), (TAHOE[0] + 20 / 111.2).toFixed(2));
  // 16 minutes later: asked again (the old answer shows meanwhile)
  for (const [k, c] of hv.cache) if (k.startsWith('om:')) { c.ts -= 16 * 60e3; c.value = { ...c.value, at: c.value.at - 16 * 60e3 }; }
  next = t.next();
  assert.match(draw(h, spec(), t), /fc-src/);
  await next;
  assert.equal(calls.length, 3);
  // this tab's sessionStorage: a reload finds the forecast without asking again
  const kept = JSON.parse(sessionStorage.getItem(hv.WX_HERE_SS));
  assert.deepEqual(Object.keys(kept).sort(), ['om:F:39.10,-120.03', `om:F:${(TAHOE[0] + 20 / 111.2).toFixed(2)},-120.03`].sort());
  for (const k of [...hv.cache.keys()]) if (k.startsWith('om:')) hv.cache.delete(k);
  hv.seedHere(Date.now(), true);
  assert.match(draw(h, spec(), t), /fc-pl">South Lake Tahoe</);
  await tick();
  assert.equal(calls.length, 3);
  // old entries aren't read back
  for (const k of [...hv.cache.keys()]) if (k.startsWith('om:')) hv.cache.delete(k);
  hv.seedHere(Date.now() + 16 * 60e3, true);
  assert.equal([...hv.cache.keys()].filter((k) => k.startsWith('om:')).length, 0);
});

test('off screen, or the page hidden: no request (home\'s weather until it\'s seen)', async () => {
  const h = home();
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25'));
  assert.equal(upOf(draw(h, spec(), tileStub(false))), 'Home');
  const vis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  document.visibilityState = 'hidden';
  try { assert.equal(upOf(draw(h, spec(), tileStub())), 'Home'); await tick(); } finally { if (vis) Object.defineProperty(document, 'visibilityState', vis); else document.visibilityState = 'visible'; }
  assert.equal(calls.length, 0);
  // seen: asked once, then shown
  const t = tileStub(), next = t.next();
  draw(h, spec(), t); await next;
  assert.equal(calls.length, 1);
  assert.match(draw(h, spec(), t), /fc-pl">South Lake Tahoe</);
  // scrolled away later: the answer it has still shows (up to an hour), nothing new is asked
  for (const [k, c] of hv.cache) if (k.startsWith('om:')) { c.ts -= 20 * 60e3; c.value = { ...c.value, at: c.value.at - 20 * 60e3 }; }
  assert.match(draw(h, spec(), tileStub(false)), /fc-pl">South Lake Tahoe</);
  for (const [k, c] of hv.cache) if (k.startsWith('om:')) { c.ts -= 60 * 60e3; c.value = { ...c.value, at: c.value.at - 60 * 60e3 }; }
  assert.equal(upOf(draw(h, spec(), tileStub(false))), 'Home');
  await tick();
  assert.equal(calls.length, 1);
});

test('scrolled into view: a tile with the phone\'s weather draws again (and may ask then); others don\'t', () => {
  const real = globalThis.IntersectionObserver;
  const seen = [];
  globalThis.IntersectionObserver = class { constructor(cb) { this.cb = cb; seen.push(this); } observe() {} disconnect() {} };
  try {
    for (const [sp, want] of [[spec(), 1], [{ kind: 'forecast', entity: 'weather.home' }, 0]]) {
      const t = new hv.HomeViewTile();
      t._spec = sp;
      let n = 0; t.refresh = () => { n++; };
      t.connectedCallback();
      const io = seen.at(-1);
      io.cb([{ isIntersecting: false }]);
      assert.equal(t.visible, false);
      io.cb([{ isIntersecting: true }]);
      io.cb([{ isIntersecting: true }]);   // still in view: once
      assert.equal(t.visible, true);
      assert.equal(n, want);
      t.disconnectedCallback();
    }
  } finally { if (real) globalThis.IntersectionObserver = real; else delete globalThis.IntersectionObserver; }
});

test('failures fall back to home\'s weather quietly: an error answer, not JSON, no forecast, no network, 3 s timeout', async () => {
  const cases = [['HTTP 429', { status: 429, body: { error: true, reason: 'Too many requests' } }], ['not JSON', { bad: true }],
    ['no forecast', { body: { error: true, reason: 'Latitude must be in range' } }], ['offline', new TypeError('Failed to fetch')]];
  await quiet(async () => {
    for (const [what, answer] of cases) {
      stubFetch(answer);
      const h = home(), t = tileStub(), next = t.next();
      draw(h, spec(), t); await next;
      const html = draw(h, spec(), t);
      assert.equal(upOf(html), 'Home', what);
      assert.doesNotMatch(html, /fc-src|near-me|class="t fc auto here"/, what);
      assert.equal(calls.length, 1, what);
      draw(h, spec(), t);
      await tick();
      assert.equal(calls.length, 1, `${what}: not asked again at once`);
      for (const k of [...hv.cache.keys()]) if (k.startsWith('om:')) hv.cache.delete(k);
    }
    // no answer: aborted after 3 s
    stubFetch((url, opts) => new Promise((_, no) => opts.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')))));
    const h = home(), t = tileStub(), next = t.next();
    const t0 = Date.now();
    draw(h, spec(), t); await next;
    assert.ok(Date.now() - t0 >= 2900 && Date.now() - t0 < 4500, `${Date.now() - t0} ms`);
    assert.equal(upOf(draw(h, spec(), t)), 'Home');
  });
});

test('a hostile place name or answer can\'t break out of the markup', async () => {
  const h = home({ state: '<img src=x onerror=alert(1)>', geo: null });
  stubFetch(omAnswer('America/Los_Angeles', '2026-11-25', { current: { weather_code: '"><script>', temperature_2m: '41"><b>' } }));
  const t = tileStub(), next = t.next();
  draw(h, spec(), t); await next;
  const html = draw(h, spec(), t);
  assert.doesNotMatch(html, /<img|<script|"><b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(text(html), /41° /);
});
