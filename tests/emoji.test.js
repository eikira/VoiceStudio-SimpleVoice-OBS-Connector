'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../extension/lib/emoji.js');

test('emoji settings: cleaned, limits held, unknown things dropped', () => {
  const s = E.sanitizeStyle({ move: 'teleport', sizeMin: 9999, maxScreen: -4, who: 'x', groups: [{ emotes: 'a', move: 'rain', speed: '900', sizeMin: '' }], own: [{ name: 'me!', data: 'data:image/png;base64,AAAA' }, { name: 'bad', data: 'javascript:1' }], masks: [{ shapes: [{ x: -5, w: 500, m: 'allow' }] }] });
  assert.strictEqual(s.move, 'float'); assert.strictEqual(s.sizeMin, 320); assert.strictEqual(s.maxScreen, 5); assert.strictEqual(s.who, 'all');
  assert.deepStrictEqual(s.groups[0], { name: 'Group 1', emotes: 'a', move: 'rain', speed: 400 });
  assert.deepStrictEqual(s.own, [{ name: 'me', data: 'data:image/png;base64,AAAA' }]);
  assert.deepStrictEqual(s.masks[0], { name: 'Mask 1', shapes: [{ t: 'rect', m: 'allow', x: 0, y: 0, w: 100, h: 20 }] });
  Object.keys(E.PRESETS).forEach((k) => assert.ok(E.sanitizeStyle(E.PRESETS[k].s).move, k));
});

test('emojis are found in text, with skin tones, flags and joined ones', () => {
  assert.deepStrictEqual(E.emojisIn('hi 🔥🔥 ok 👍🏽 🇨🇭 👩‍💻 © 123'), ['🔥', '🔥', '👍🏽', '🇨🇭', '👩‍💻']);
});

test('who may, allow and block lists, per message, groups in their order', () => {
  const s = E.sanitizeStyle({ perMessage: 3, block: '💩 :spam:', groups: [{ name: 'Hype', emotes: '🔥 rocket', move: 'fountain' }, { name: 'Also', emotes: '🔥', move: 'rain' }, { name: 'Mods', emotes: '⭐', who: 'mods' }] });
  const picked = E.pickEmotes(s, { roles: [] }, [{ c: '💩' }, { n: 'spam', u: 'https://x/y.gif' }, { c: '⭐' }, { c: '🔥' }, { n: 'r+rocket', u: 'https://x/r.gif' }, { c: '❤' }, { c: '❤' }]);
  assert.deepStrictEqual(picked.map((p) => [p.emote.c || p.emote.n, p.look.move]), [['🔥', 'fountain'], ['r+rocket', 'fountain'], ['❤', 'float']]);
  assert.strictEqual(E.pickEmotes(s, { roles: ['moderator'] }, [{ c: '⭐' }]).length, 1);
  assert.strictEqual(E.whoMay('subs', { roles: ['vip'] }), true);
  assert.strictEqual(E.whoMay('rants', { roles: ['moderator'] }), false);
  assert.strictEqual(E.pickEmotes(E.sanitizeStyle({ allow: '❤' }), { roles: [] }, [{ c: '🔥' }, { c: '❤' }]).length, 1);
  assert.strictEqual(E.pickEmotes(E.sanitizeStyle({ unicode: false }), { roles: [] }, [{ c: '🔥' }]).length, 0);
});

test('areas: halves, keep-out shapes, and only inside the allowed ones when there are some', () => {
  const block = [{ t: 'rect', m: 'block', x: 40, y: 40, w: 20, h: 20 }];
  assert.strictEqual(E.allowedAt('all', block, 50, 50), false);
  assert.strictEqual(E.allowedAt('all', block, 10, 10), true);
  assert.strictEqual(E.allowedAt('left', [], 70, 10), false);
  const allow = [{ t: 'ellipse', m: 'allow', x: 0, y: 0, w: 50, h: 50 }];
  assert.strictEqual(E.allowedAt('all', allow, 25, 25), true);
  assert.strictEqual(E.allowedAt('all', allow, 1, 1), false);
  assert.strictEqual(E.allowedAt('all', allow, 80, 80), false);
});
