// The screensaver's pages: one page after the idle time (page:) and pages in turn (cycle:, #1) — when it
// starts, steps, holds, stops and skips, at night, on which screens. Made-up home and pages only; time,
// the address and the window's listeners are this file's own (the browser stubs come from the harness).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadHomeView, makeHass, win } from './harness.mjs';

await loadHomeView();
const NAMES = ['hvScreensaver', 'screensaverPages', 'screensaverMissing', 'pagesOfConf', 'HomeViewPage'];
const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'homeview-ss-'));
writeFileSync(join(dir, 'hv.mjs'), `${readFileSync(join(here, '..', 'dist', 'homeview.js'), 'utf8')}\nexport { ${NAMES.join(', ')} };\n`);
const info = console.info; console.info = () => {};
const hv = await import(pathToFileURL(join(dir, 'hv.mjs')).href);
console.info = info;
const ss = hv.hvScreensaver;

// ---- this file's browser: a clock, an address that follows history, the window's listeners -------------
let T = Date.UTC(2026, 10, 29, 20, 0, 0);
const realNow = Date.now;
Date.now = () => T;
const later = (s) => { T += s * 1000; ss._tick(); };
const heard = {};   // the screensaver's own listeners (window: input; document: visibilitychange)
globalThis.addEventListener = (t, f) => { (heard[t] = heard[t] || []).push(f); };
document.addEventListener = (t, f) => { (heard[`doc:${t}`] = heard[`doc:${t}`] || []).push(f); };
const fire = (t) => (heard[t] || []).forEach((f) => f({ type: t }));
const go = (url) => { location.pathname = url; };
history.replaceState = function (_, __, url) { this.pushed.push(['replace', url]); go(url); };
history.pushState = function (_, __, url) { this.pushed.push(['push', url]); go(url); };
const steps = () => history.pushed.map(([kind, url]) => `${kind} ${url.split('/').pop()}`);

const NAV = ['widgets', 'home', 'living', 'member-alex', 'cameras'];
const h = makeHass({ extra: { 'input_boolean.night': { state: 'off' }, 'input_boolean.guests': { state: 'off' } } });
/** a HomeView page on screen: its card config as the strategy makes it (order, page bar, pop-ups); sv: the
 *  screensaver option, extra.options: more of the dashboard's options */
function mk(path, sv, extra = {}) {
  const popup = path === 'energy';
  const { options, config, hass, ...rest } = extra;
  return { isConnected: true, _hass: hass || h, _interacting: () => false, _editing: false, ...rest,
    _config: { page: path, path, order: popup ? [] : NAV, nav: NAV.map((p) => ({ path: p })), popups: ['energy'],
      options: { screensaver: sv, ...(options || {}) }, ...(config || {}) } };
}
// what HA does on a step: the next page's element connects (and the old one goes)
const show = (sv, extra) => { const p = mk(location.pathname.split('/')[2] || 'widgets', sv, extra); ss.update(p); return p; };
function fresh(at = 'home') {
  ss.update(null); fire('pointerdown');   // nothing running, the wait from now
  history.pushed.length = 0; go(`/test-dash/${at}`);
  win.maxTouchPoints = 5;                 // a touch tablet (the harness's screen is 1280 × 800)
}
// the screensaver's 2 s check is a real setInterval: it must never keep this file's process alive (a failed
// assertion skips a test's own last line), and every test leaves the screen as it found it
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (f, ms) => { const t = realSetInterval(f, ms); t.unref?.(); return t; };
test.afterEach(() => { ss.update(null); fire('pointerdown'); document.visibilityState = 'visible'; delete document.fullscreenElement; });
test.after(() => { Date.now = realNow; globalThis.setInterval = realSetInterval; });

const CYCLE = { cycle: ['widgets', 'cameras', 'energy'], idle: 20, every: 15 };

test('cycle: starts after the idle time on its first page, then every N seconds the next, in order, and from the first again', () => {
  fresh('home');
  let opts = CYCLE;
  show(opts);
  later(19);
  assert.deepEqual(steps(), [], 'not before the idle time');
  later(2);
  assert.deepEqual(steps(), ['replace widgets'], 'the first page (address replaced: no history entries)');
  show(opts);
  later(10); assert.deepEqual(steps().length, 1, 'stays its time');
  later(6); show(opts);
  later(16); show(opts);
  later(16); show(opts);
  later(16); show(opts);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace energy', 'replace widgets', 'replace cameras']);
  assert.ok(steps().every((s) => s.startsWith('replace')));
  // already on its first page: it stays there (no page change) and the cycle goes on from it
  fresh('widgets'); opts = { ...CYCLE };
  show(opts);
  later(21);
  assert.deepEqual(steps(), []);
  assert.equal(ss._run().page, 'widgets');
  later(16);
  assert.deepEqual(steps(), ['replace cameras']);
  ss.update(null);
});

test('cycle: any touch, key, wheel or pointer stops it where it is; the idle wait starts again (from the first page)', () => {
  for (const input of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'pointermove']) {
    fresh('home');
    show(CYCLE); later(21); show(CYCLE); later(16); show(CYCLE);
    assert.deepEqual(steps(), ['replace widgets', 'replace cameras'], input);
    fire(input);
    assert.equal(ss._run(), null, `${input} stops it`);
    later(16); later(3);
    assert.deepEqual(steps().length, 2, `${input}: stays on Cameras`);
    later(2);   // idle again (20 s since the input)
    assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace widgets'], `${input}: from the first page again`);
  }
  ss.update(null);
});

test('cycle: something else changing the page (a link, an automation) stops it there', () => {
  fresh('home');
  show(CYCLE); later(21); show(CYCLE);
  go('/test-dash/living');   // not the cycle's page change
  show(CYCLE);
  later(16);
  assert.equal(ss._run(), null);
  assert.deepEqual(steps(), ['replace widgets']);
  later(16);
  assert.deepEqual(steps(), ['replace widgets'], 'the wait started again');
  ss.update(null);
});

test('cycle: holds while a sheet, Home Assistant\'s dialog or something full screen is open; that page gets its full time after', () => {
  fresh('home');
  let open = false;
  const p = show(CYCLE, { _interacting: () => open });
  later(21);
  ss.update({ ...p, _config: { ...p._config, path: 'widgets', page: 'widgets' } });
  open = true;
  later(16); later(30);
  assert.deepEqual(steps(), ['replace widgets'], 'not under the sheet');
  assert.ok(ss._run(), 'held, not stopped');
  open = false;
  later(2);
  later(12);
  assert.deepEqual(steps(), ['replace widgets'], 'its full 15 s again after the sheet closed');
  later(2);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras']);
  // HA's dialog (HA 2026.11 names some ha-dialog-*) and a full-screen video
  const dlg = { localName: 'ha-dialog-camera', open: true };
  const qs = document.querySelector;
  document.querySelector = (s) => (s === 'home-assistant' ? { shadowRoot: { children: [dlg] } } : null);
  try {
    show(CYCLE);
    later(16); later(16);
    assert.deepEqual(steps().length, 2, 'not under HA\'s dialog');
    dlg.open = false;
    document.fullscreenElement = { localName: 'video' };
    later(16);
    assert.deepEqual(steps().length, 2, 'not while a video is full screen');
    document.fullscreenElement = null;
    later(16);
    assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace energy']);
  } finally { document.querySelector = qs; delete document.fullscreenElement; }
  ss.update(null);
});

test('the idle time ending under an open sheet (or dialog) doesn\'t start it; the wait starts again', () => {
  fresh('home');
  let open = true;
  show(CYCLE, { _interacting: () => open });
  later(25);
  assert.deepEqual(steps(), []);
  assert.equal(ss._run(), null);
  open = false;
  later(15);
  assert.deepEqual(steps(), [], 'a new wait from when it found the sheet');
  later(6);
  assert.deepEqual(steps(), ['replace widgets']);
});

test('cycle: holds while the screen is hidden and goes on when it\'s back (no restart); without a cycle, the wait starts again', () => {
  fresh('home');
  show(CYCLE); later(21); show(CYCLE);
  document.visibilityState = 'hidden'; fire('doc:visibilitychange');
  later(60); later(60);
  assert.deepEqual(steps(), ['replace widgets'], 'nothing while hidden');
  T += 5000;
  document.visibilityState = 'visible'; fire('doc:visibilitychange');
  assert.ok(ss._run(), 'still running');
  later(14);
  assert.deepEqual(steps(), ['replace widgets'], 'the page gets its full time first');
  later(2);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras']);
  // not running: shown again = the idle wait starts over
  fresh('home'); show(CYCLE);
  later(15);
  fire('doc:visibilitychange');
  later(15);
  assert.deepEqual(steps(), []);
  later(6);
  assert.deepEqual(steps(), ['replace widgets']);
  ss.update(null);
});

test('cycle: skips pages this screen doesn\'t have (a typo, another login\'s, hidden for guests); none left: nothing', () => {
  fresh('home');
  const o = { cycle: ['widgets', 'nope', 'member-zoe', 'cameras', 'energy'], idle: 20, every: 15 };
  show(o); later(21); show(o); later(16); show(o); later(16); show(o); later(16);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace energy', 'replace widgets']);
  // the guest view hides Cameras (and person pages)
  fresh('home');
  const hg = { ...h, user: { ...h.user, is_admin: false }, states: { ...h.states, 'input_boolean.guests': { ...h.states['input_boolean.guests'], state: 'on' } } };
  const gx = { hass: hg, options: { guest: { entity: 'input_boolean.guests' } } };
  show(o, gx); later(21); show(o, gx); later(16); show(o, gx); later(16);
  assert.deepEqual(steps(), ['replace widgets', 'replace energy', 'replace widgets']);
  // none of its pages here: no page change, nothing running, it just waits again
  fresh('home');
  const none = { cycle: ['nope', 'member-zoe'], idle: 20, every: 15 };
  show(none); later(21); later(16); later(30);
  assert.deepEqual(steps(), []);
  assert.equal(ss._run(), null);
  ss.update(null);
});

test('cycle vs page: cycle wins; page alone is one page (no cycling); a list is the short form; old names work', () => {
  assert.deepEqual(hv.screensaverPages({ page: 'home', cycle: ['widgets', 'cameras'] }), ['widgets', 'cameras']);
  assert.deepEqual(hv.screensaverPages({ page: 'home' }), ['home']);
  assert.deepEqual(hv.screensaverPages('widgets'), ['widgets']);
  assert.deepEqual(hv.screensaverPages(['widgets', 'family']), ['widgets', 'living']);
  assert.deepEqual(hv.screensaverPages({ page: 'home', cycle: [] }), ['home'], 'an empty cycle: the page');
  for (const clock of ['auto', true, false, undefined, null, { idle: 60 }, { cycle: [1, null, ''] }]) assert.deepEqual(hv.screensaverPages(clock), [], String(clock));
  // page: opens its page once and stays; no stepping after `every`
  fresh('home');
  const one = { page: 'widgets', idle: 20, every: 10 };
  show(one); later(21); show(one); later(11); later(11); later(60);
  assert.deepEqual(steps(), ['replace widgets']);
  // the list short form cycles, with every's default (30 s)
  fresh('home');
  const list = ['widgets', 'cameras'];
  show(list); later(121);
  assert.deepEqual(steps(), ['replace widgets'], 'idle default 120 s');
  show(list); later(28);
  assert.deepEqual(steps().length, 1);
  later(2);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras'], 'every default 30 s');
  ss.update(null);
});

test('cycle at night: opens the first page and stays there; when night ends, it goes on', () => {
  fresh('home');
  const nightH = { ...h, states: { ...h.states, 'input_boolean.night': { ...h.states['input_boolean.night'], state: 'on' } } };
  const dark = { hass: nightH, options: { night: 'input_boolean.night' } }, day = { hass: h, options: { night: 'input_boolean.night' } };
  show(CYCLE, dark); later(21); show(CYCLE, dark);
  later(16); later(16); later(16);
  assert.deepEqual(steps(), ['replace widgets'], 'only the first page at night');
  show(CYCLE, day);   // morning
  later(16);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras']);
  // night begins while it's on another page: back to the first page, then it stays
  show(CYCLE, dark); later(16); show(CYCLE, dark); later(16);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace widgets']);
  ss.update(null);
});

test('cycle: every and idle are at least 10 seconds', () => {
  fresh('home');
  const o = { cycle: ['widgets', 'cameras'], idle: 1, every: 2 };
  show(o); later(9);
  assert.deepEqual(steps(), [], 'idle 1 → 10 s');
  later(2); show(o);
  later(8);
  assert.deepEqual(steps(), ['replace widgets'], 'every 2 → 10 s');
  later(3);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras']);
  ss.update(null);
});

test('screens: on touch tablets by default; screens: names logins, on any kind of screen', () => {
  // a computer (no touch): not without screens
  fresh('home'); win.maxTouchPoints = 0;
  show(CYCLE); later(60);
  assert.deepEqual(steps(), []);
  // named: this login (person.alex is u-alex's), on any screen
  const named = { ...CYCLE, screens: ['person.alex'] };
  show(named); later(21);
  assert.deepEqual(steps(), ['replace widgets']);
  // by login name too
  fresh('home'); win.maxTouchPoints = 0;
  show({ ...CYCLE, screens: ['Alex'] }); later(21);
  assert.deepEqual(steps(), ['replace widgets']);
  // a touch tablet whose login isn't named: not there
  fresh('home');
  show({ ...CYCLE, screens: ['person.zoe'] }); later(60);
  assert.deepEqual(steps(), []);
  // the clock: true is every screen, as before
  fresh('home'); win.maxTouchPoints = 0;
  const appended = []; const ap = document.body.appendChild; document.body.appendChild = (e) => { appended.push(e); return e; };
  try {
    show(true); later(121);
    assert.equal(appended.length, 1);
    fire('pointerdown');
  } finally { document.body.appendChild = ap; }
  ss.update(null);
});

test('where it starts: pages: (default every page but Cameras — unless Cameras is one of its pages); a cycle goes on through any page', () => {
  fresh('cameras');
  show({ page: 'widgets', idle: 20 }); later(60);
  assert.deepEqual(steps(), [], 'not from Cameras by default');
  fresh('cameras');
  show(CYCLE); later(21);
  assert.deepEqual(steps(), ['replace widgets'], 'Cameras is one of its pages: it may start there');
  fresh('home');
  const only = { ...CYCLE, pages: ['living'] };
  show(only); later(60);
  assert.deepEqual(steps(), [], 'Home isn\'t in pages:');
  go('/test-dash/living'); show(only); later(21); show(only); later(16); show(only); later(16); show(only);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras', 'replace energy'], 'and on through pages outside pages:');
  ss.update(null);
});

test('it opens pop-up pages, and goes on from a pop-up or a room\'s page; edit mode ends it; a page swap keeps it', () => {
  // page: from a pop-up page (its order is empty: it used to do nothing there)
  fresh('energy');
  show({ page: 'widgets', idle: 20 }); later(21);
  assert.deepEqual(steps(), ['replace widgets']);
  // from a room's page (no page list of its own: the last page's)
  fresh('home'); show({ page: 'widgets', idle: 20 });
  go('/test-dash/room-kitchen');
  ss.update(mk('room', { page: 'widgets', idle: 20 }, { config: { path: undefined, order: [], nav: undefined, popups: undefined } }));
  later(21);
  assert.deepEqual(steps(), ['replace widgets']);
  // HA swapping pages: no page on screen for a moment keeps the cycle
  fresh('home'); show(CYCLE); later(21);
  ss.update(null);
  show(CYCLE);
  assert.ok(ss._run(), 'kept');
  later(16);
  assert.deepEqual(steps(), ['replace widgets', 'replace cameras']);
  // edit mode: off, and the cycle ends
  show(CYCLE, { _editing: true });
  assert.equal(ss._run(), null);
  later(16); later(60);
  assert.deepEqual(steps().length, 2);
  ss.update(null);
});

test('an admin\'s note names screensaver pages the dashboard doesn\'t have (not on a room\'s page; not for others)', () => {
  const conf = { order: NAV, nav: NAV.map((p) => ({ path: p })), popups: ['energy'] };
  assert.deepEqual(hv.screensaverMissing({ screensaver: { cycle: ['widgets', 'camera', 'energy', 'shared', 'camera'] } }, conf), ['camera']);
  assert.deepEqual(hv.screensaverMissing({ screensaver: 'widgts' }, conf), ['widgts']);
  assert.deepEqual(hv.screensaverMissing({ screensaver: { page: 'energy' } }, conf), []);
  assert.deepEqual(hv.screensaverMissing({ screensaver: { cycle: ['nope'] } }, { order: [] }), [], 'a room\'s page doesn\'t know');
  assert.deepEqual(hv.screensaverMissing({}, conf), []);
  const notes = (admin) => {
    const p = new hv.HomeViewPage();
    p.setConfig({ page: 'home', path: 'home', ...conf, options: { screensaver: { cycle: ['widgets', 'camera'] } } });
    p.hass = makeHass({ admin });
    return p._root.children[0].children.filter((c) => c.className === 'note').map((c) => c.textContent).join('\n');
  };
  assert.match(notes(true), /screensaver — “camera” isn't a page of this dashboard here/);
  assert.doesNotMatch(notes(false), /screensaver/);
});
