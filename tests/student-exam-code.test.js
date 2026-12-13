import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFromLink, codeToSubmit, formatCode, looksLikeLink, nextCodeValue } from '../src/student/pages/examCodeInput.js';

const ID = '3f2b8c1a-9d4e-4b7a-8c2d-1e5f6a7b8c9d';

test('formatCode adds the dash, uppercases and stops at 7 characters', () => {
  assert.deepEqual(formatCode('ph'), { value: 'PH', chars: 'PH' });
  assert.deepEqual(formatCode('phy'), { value: 'PHY-', chars: 'PHY' });
  assert.deepEqual(formatCode('phy7k2q'), { value: 'PHY-7K2Q', chars: 'PHY7K2Q' });
  assert.deepEqual(formatCode('PHY-7K2Q-EXTRA'), { value: 'PHY-7K2Q', chars: 'PHY7K2Q' });
  assert.deepEqual(formatCode(' p h y 7 k '), { value: 'PHY-7K', chars: 'PHY7K' });
});

test('formatCode keeps the first 3 characters letters only', () => {
  assert.deepEqual(formatCode('1p2h3y4567'), { value: 'PHY-4567', chars: 'PHY4567' });
  assert.deepEqual(formatCode('123'), { value: '', chars: '' });
});

test('looksLikeLink spots links and full exam ids, not codes', () => {
  assert.equal(looksLikeLink('https://app.example.com/exam/' + ID), true);
  assert.equal(looksLikeLink('www.example.com/x'), true);
  assert.equal(looksLikeLink(ID), true);
  assert.equal(looksLikeLink('PHY-7K2Q'), false);
  assert.equal(looksLikeLink(''), false);
});

test('codeFromLink finds the exam id or a short code', () => {
  assert.equal(codeFromLink(`https://x.app/exam/${ID.toUpperCase()}/attempt`), ID);
  assert.equal(codeFromLink('https://x.app/diagnostics/phy-7k2q'), 'PHY-7K2Q');
  assert.equal(codeFromLink('https://x.app/examcode?code=PHY7K2Q'), 'PHY-7K2Q');
  assert.equal(codeFromLink('https://x.app/examcode'), null);
});

test('codeToSubmit explains what is wrong', () => {
  assert.match(codeToSubmit({ value: '' }).error, /Enter the exam code/);
  assert.match(codeToSubmit({ value: 'PHY-7K' }).error, /too short/);
  assert.deepEqual(codeToSubmit({ value: 'PHY-7K2Q' }), { code: 'PHY-7K2Q' });
  assert.deepEqual(codeToSubmit({ link: `https://x.app/exam/${ID}` }), { code: ID });
  assert.match(codeToSubmit({ link: 'https://x.app/' }).error, /couldn't find an exam code/);
});

test('Backspace after the dash deletes the letter before it', () => {
  assert.equal(nextCodeValue('PHY-', 'PHY').value, 'PH');
  assert.equal(nextCodeValue('PHY-7', 'PHY-').value, 'PHY-');
  assert.equal(nextCodeValue('PH', 'P').value, 'P');
  assert.equal(nextCodeValue('PH', 'PHY').value, 'PHY-');
  assert.equal(nextCodeValue('PHY-7K', 'PHY7K').value, formatCode('PH7K').value);
});
