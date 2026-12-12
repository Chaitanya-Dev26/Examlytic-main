import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cx, toneOf, nextTrapIndex } from '../src/student/ui/cx.js';
import { initials, displayName } from '../src/student/ui/format.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function palette(css) {
  const out = {};
  for (const m of css.matchAll(/(--color-[a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out[m[1]] = m[2].toUpperCase();
  return out;
}

function filesUnder(dir) {
  const abs = new URL(`../${dir}`, import.meta.url).pathname;
  return readdirSync(abs).flatMap((name) => {
    const full = join(abs, name);
    return statSync(full).isDirectory() ? filesUnder(`${dir}/${name}`) : [`${dir}/${name}`];
  });
}

describe('Student theme', () => {
  it('uses exactly the admin palette (same 12 colors, same values)', () => {
    const admin = palette(read('src/admin-v2/theme/tokens.css'));
    const student = palette(read('src/student/theme/tokens.css'));
    assert.ok(Object.keys(admin).length > 0, 'admin palette parsed');
    assert.deepEqual(student, admin);
  });

  it('has no hex colors outside tokens.css', () => {
    const offenders = filesUnder('src/student')
      .filter((f) => /\.(css|jsx?|js)$/.test(f) && !f.endsWith('theme/tokens.css'))
      .filter((f) => /#[0-9a-fA-F]{3,8}\b/.test(read(f).replace(/\/\*[\s\S]*?\*\//g, '')));
    assert.deepEqual(offenders, []);
  });
});

describe('Student UI helpers', () => {
  it('cx joins truthy class names', () => {
    assert.equal(cx('a', false, '', null, 'b', undefined), 'a b');
    assert.equal(cx(), '');
  });

  it('toneOf falls back to neutral', () => {
    assert.equal(toneOf('danger'), 'danger');
    assert.equal(toneOf('purple'), 'neutral');
    assert.equal(toneOf(undefined), 'neutral');
  });

  it('nextTrapIndex wraps Tab and Shift+Tab inside the dialog', () => {
    assert.equal(nextTrapIndex(2, 3, false), 0); // Tab on the last -> first
    assert.equal(nextTrapIndex(0, 3, true), 2); // Shift+Tab on the first -> last
    assert.equal(nextTrapIndex(-1, 3, false), 0); // focus outside -> first
    assert.equal(nextTrapIndex(1, 3, false), null); // middle: browser handles it
    assert.equal(nextTrapIndex(1, 3, true), null);
    assert.equal(nextTrapIndex(0, 0, false), null); // nothing focusable
  });

  it('initials from names and emails', () => {
    assert.equal(initials('Riya Sharma'), 'RS');
    assert.equal(initials('  riya  '), 'R');
    assert.equal(initials('anna.maria.lopez'), 'AL');
    assert.equal(initials(''), '?');
    assert.equal(initials(null), '?');
  });

  it('displayName prefers the profile, then Google, then the email', () => {
    assert.equal(displayName({ user_name: 'Riya S' }, { email: 'x@y.z' }), 'Riya S');
    assert.equal(displayName({}, { user_metadata: { full_name: 'Riya Sharma' } }), 'Riya Sharma');
    assert.equal(displayName(null, { email: 'riya.s@college.edu' }), 'riya.s');
    assert.equal(displayName(null, null), 'Student');
    assert.equal(displayName({ user_name: '   ' }, { user_metadata: { name: 'R' } }), 'R');
  });
});
