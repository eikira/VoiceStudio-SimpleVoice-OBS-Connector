'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../extension/lib/shared.js');

const NOW = 1795782389;
const iso = (s) => new Date(s * 1000).toISOString();
const live = (msgs) => ({ now: NOW, livestreams: [{ id: 'a', chat: { recent_messages: msgs } }] });

test('rumbleNewMessages: first call only learns, later calls give each new message once (newest first in, oldest first out)', () => {
  const st = { seen: {}, primed: false };
  const m1 = { username: 'a', badges: [], text: 'one', created_on: iso(NOW - 3) };
  assert.deepStrictEqual(S.rumbleNewMessages(st, live([m1])), []);
  const m2 = { username: 'b', badges: ['admin'], text: ':nein:', created_on: iso(NOW - 1) };
  const m3 = { username: 'c', badges: [], text: 'x', created_on: iso(NOW) };
  const got = S.rumbleNewMessages(st, live([m3, m2, m1]));
  assert.deepStrictEqual(got.map((m) => m.user), ['b', 'c']);
  assert.deepStrictEqual(got[0].badges, ['admin']);
  assert.deepStrictEqual(S.rumbleNewMessages(st, live([m3, m2, m1])), []);
});

test('rumbleNewMessages: identical messages in one second are counted, old and empty ones are skipped', () => {
  const st = { seen: {}, primed: true };
  const d = { username: 'a', badges: [], text: ':nein:', created_on: iso(NOW) };
  assert.strictEqual(S.rumbleNewMessages(st, live([d])).length, 1);
  assert.strictEqual(S.rumbleNewMessages(st, live([d, d])).length, 1, 'the second identical message is new');
  assert.strictEqual(S.rumbleNewMessages(st, live([d, d])).length, 0);
  const old = { username: 'z', badges: [], text: 'old', created_on: iso(NOW - 600) };
  const empty = { username: 'z', badges: [], text: '  ', created_on: iso(NOW) };
  assert.strictEqual(S.rumbleNewMessages(st, live([empty, old, d, d])).length, 0);
  assert.deepStrictEqual(S.rumbleNewMessages({ seen: {}, primed: true }, {}), []);
  assert.deepStrictEqual(S.rumbleNewMessages({ seen: {}, primed: true }, { livestreams: [{ id: 'q' }] }), []);
});

test('emote helpers and badges', () => {
  assert.deepStrictEqual(S.emoteTokens('hi :Nein: and :bbc: :x:', ['nein', 'bbc']), [':Nein:', ':bbc:']);
  assert.deepStrictEqual(S.unknownEmotes('hi :Nein: :zzz:', ['nein']), [':zzz:']);
  assert.strictEqual(S.dropEmotes('hi :nein:  there :bbc:', ['nein']), 'hi there :bbc:');
  assert.strictEqual(S.badgeLevel(['verified', 'admin', 'whale-blue']), 6);
  assert.strictEqual(S.badgeLevel([]), 0);
  assert.strictEqual(S.badgeLevel(['whale-blue']), 4);
});
