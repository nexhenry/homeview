// The privacy gate (scripts/privacy-check.mjs): a release's notes are really read — wherever they are —
// and a notes file that can't be read fails the check instead of passing unread. Made-up words only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'privacy-check.mjs');
const dir = mkdtempSync(join(tmpdir(), 'homeview-privacy-'));   // outside the repository
const note = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const run = (args, env = {}) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('notes outside the repository are read: a private address in them fails the check', () => {
  const addr = [10, 20, 30, 40].join('.');   // built here, or this file would fail the gate itself
  const r = run(['--notes', note('planted.md', `- fixed a thing\n- reach it at ${addr}\n`), 'README.md']);
  assert.equal(r.code, 1);
  assert.match(r.out, /planted\.md:2: a private network address/);
});

test('the private deny-list applies to the notes, and the word itself is never printed', () => {
  const r = run(['--notes', note('word.md', '- thanks, Zebrafish family\n'), 'README.md'], { HOMEVIEW_DENYLIST: 'Zebrafish' });
  assert.equal(r.code, 1);
  assert.match(r.out, /word\.md:1: private deny-list entry #1/);
  assert.doesNotMatch(r.out, /Zebrafish/);
});

test('a missing or unreadable notes file fails (exit 2) instead of passing unread', () => {
  const missing = run(['--notes', join(dir, 'nope.md'), 'README.md']);
  assert.equal(missing.code, 2);
  assert.match(missing.out, /can't read the notes file .*nope\.md/);
  assert.doesNotMatch(missing.out, /clean/);
  const folder = run(['--notes', dir, 'README.md']);   // a folder isn't a notes file either
  assert.equal(folder.code, 2);
  const none = run(['README.md', '--notes']);
  assert.equal(none.code, 2);
  assert.match(none.out, /--notes needs a file/);
});

test('clean notes pass', () => {
  const r = run(['--notes', note('clean.md', '- the weather line, in every tile\n'), 'README.md']);
  assert.equal(r.code, 0);
  assert.match(r.out, /privacy-check: clean \(2 files/);
});
