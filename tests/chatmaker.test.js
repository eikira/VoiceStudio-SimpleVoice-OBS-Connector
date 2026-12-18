'use strict';
// The chat overlay logic (lib/chatmaker.js): settings, rows, addresses, how a line travels, presets.
const test = require('node:test');
const assert = require('node:assert');
const V = require('../extension/lib/chatmaker.js');
const S = require('../extension/lib/shared.js');

test('defaults: every field has a default, a type and a tab; presets use only known keys', () => {
  const d = V.defaults();
  V.FIELDS.forEach((f) => { assert.ok(f.k in d, f.k); assert.ok(['sel', 'range', 'text', 'color', 'rows', 'tog', 'data', 'num'].includes(f.t), f.k); assert.ok(['look', 'lines', 'motion', 'filters', 'donations'].includes(f.tab), f.k); });
  V.PRESETS.forEach((p) => Object.keys(V.presetStyle(p.id)).forEach((k) => assert.ok(k in d, p.id + ' uses unknown ' + k)));
  assert.ok(V.PRESETS.length >= 25);
});

test('sanitize: wrong values fall back, numbers are clamped, unknown keys are dropped', () => {
  const s = V.sanitizeStyle({ fs: 9999, theme: 'nope', animIn: 'pop', avSize: -4, bogus: 1, rows: 'name,name/zzz', av: 'free' });
  assert.strictEqual(s.fs, 90); assert.strictEqual(s.theme, 'clean'); assert.strictEqual(s.animIn, 'pop'); assert.strictEqual(s.avSize, 16);
  assert.ok(!('bogus' in s)); assert.strictEqual(s.rows, 'amount/name/text');
  const c = V.sanitizeChat({ on: 'yes', id: 'x' });
  assert.strictEqual(c.on, false, 'only a real true switches it on'); assert.strictEqual(c.id, '', 'a bad id is dropped');
});

test('rows: each piece once, the text always there, the avatar only in the lines when chosen so', () => {
  assert.strictEqual(V.cleanRows('name/time', 'row'), 'avatar/amount/name/time/text');
  assert.strictEqual(V.cleanRows('avatar,name', 'left'), 'amount/name/text');
  assert.strictEqual(V.cleanRows('name,amount/text', 'off'), 'name,amount/text', 'the amount stays where it was put');
});

test('rows: every line has a left, a center and a right section', () => {
  const r = V.parseRows('amount||time/badges,name/|text|');
  assert.deepStrictEqual(r[0], { auto: false, l: ['amount'], c: [], r: ['time'] });
  assert.deepStrictEqual(r[1], { auto: true, l: ['badges', 'name'], c: [], r: [] }, 'no | = not arranged: follows the chat alignment');
  assert.deepStrictEqual(r[2], { auto: false, l: [], c: ['text'], r: [] });
  assert.strictEqual(V.rowsToString(r), 'amount||time/badges,name/|text|');
  assert.strictEqual(V.cleanRows('name|badges,time|name/text', 'off'), 'amount/name|badges,time|/text', 'once each, in any section');
  assert.strictEqual(V.rowsToString(V.parseRows('avatar,badges@c/name,time/text@r')), '|avatar,badges|/name,time/||text', 'the older form is read');
  assert.strictEqual(V.sanitizeStyle({ rows: 'amount||time/name/text' }).rows, 'amount||time/name/text');
});

test('address: the relay shows the chat page; one room for all platforms, one per platform', () => {
  const chat = V.sanitizeChat({ id: V.randomChatId(), global: true, plats: { kick: false } });
  assert.strictEqual(V.chatUrl(chat, 'http://127.0.0.1:8787/'), 'http://127.0.0.1:8787/chat/chat.html?id=' + chat.id);
  assert.strictEqual(V.chatUrl(chat, 'http://127.0.0.1:8787', 'twitch'), 'http://127.0.0.1:8787/chat/chat.html?id=' + chat.id + '-twitch');
  assert.ok(V.validChatId(chat.id)); assert.ok(chat.id.length + 8 <= 64, 'a platform room is a valid relay ID');
  assert.strictEqual(chat.global, true); assert.deepStrictEqual(chat.plats, { twitch: true, youtube: true, rumble: true, kick: false });
  assert.deepStrictEqual(V.sanitizeChat({ plats: 5 }).plats, { twitch: true, youtube: true, rumble: true, kick: true });
  assert.strictEqual(V.sanitizeChat({ global: 'yes' }).global, false);
});

test('look: only what differs from the defaults is kept, and it decodes back', () => {
  const s = { theme: 'neon', av: 'left', rows: 'badges,name,time/text' };
  assert.deepStrictEqual(V.styleDiff(s), { theme: 'neon', rows: 'amount/badges,name,time/text', av: 'left' });
  const back = V.decodeStyle(V.encodeStyle(s));
  assert.strictEqual(back.theme, 'neon'); assert.strictEqual(back.av, 'left'); assert.strictEqual(back.fs, 28);
});

test('a line: packed inside the relay text, limited in size, unpacked with emote pictures', () => {
  const raw = { user: 'Anna', platform: 'twitch', text: 'hi', id: 'm1', rich: { c: '#ff69b4', a: 'https://cdn.example/a.png', b: [{ l: 'Moderator', u: 'https://cdn.example/b.png' }, { l: 'Subscriber', u: '' }], p: ['hi ', { u: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0', a: 'Kappa' }] } };
  const packed = V.packLine(raw);
  assert.ok(packed.length < V.MAX_TEXT);
  const line = V.unpackLine({ text: packed, user: 'Anna', platform: 'twitch', ts: 5 });
  assert.strictEqual(line.color, '#ff69b4'); assert.strictEqual(line.avatar, 'https://cdn.example/a.png');
  assert.deepStrictEqual(line.badges.map((b) => b.type), ['moderator', 'subscriber']);
  assert.strictEqual(line.parts[1].u, 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0');
  const huge = { user: 'x', text: 'y', rich: { a: 'https://a.example/' + 'q'.repeat(200), b: Array(20).fill({ l: 'vip', u: 'https://b.example/' + 'z'.repeat(150) }), p: Array(200).fill('word ' + 'w'.repeat(40)) } };
  assert.ok(V.packLine(huge).length <= V.MAX_TEXT, 'a huge line is shortened, never refused');
});

test('a line: anything that is not a chat line, or has a bad picture address, is not drawn', () => {
  assert.strictEqual(V.unpackLine({ text: 'hello', user: 'a' }), null);
  assert.strictEqual(V.unpackLine({ text: '{"v":2}' }), null);
  assert.strictEqual(V.unpackLine(null), null);
  const l = V.unpackLine({ text: JSON.stringify({ v: 1, a: 'javascript:alert(1)', b: [['moderator', 'http://insecure.example/x.png']], p: ['ok'] }), user: 'u' });
  assert.strictEqual(l.avatar, ''); assert.strictEqual(l.badges[0].url, '', 'only https pictures');
});

test('badge words: names from the sites become the right kind', () => {
  assert.strictEqual(V.badgeType('Moderator', ''), 'moderator'); assert.strictEqual(V.badgeType('Broadcaster', ''), 'broadcaster');
  assert.strictEqual(V.badgeType('Channel owner', ''), 'broadcaster'); assert.strictEqual(V.badgeType('Member (2 months)', ''), 'subscriber');
  assert.strictEqual(V.badgeType('something odd', ''), 'other');
});

test('config: the chat settings are part of the saved config and old files without them still load', () => {
  assert.ok(S.DEFAULTS.chat && S.DEFAULTS.chat.s);
  const a = S.sanitizeConfig({ relayUrl: 'http://127.0.0.1:8787' }).config;
  assert.strictEqual(a.chat.on, false);
  const b = S.sanitizeConfig({ relayUrl: 'http://127.0.0.1:8787', chat: { on: true, id: 'chat' + 'a'.repeat(20), preset: 'neon', s: { theme: 'neon' } } }).config;
  assert.strictEqual(b.chat.on, true); assert.strictEqual(b.chat.s.theme, 'neon');
  const doc = S.buildExport(b, '0.4.3');
  const back = S.parseImport(JSON.stringify(doc), 'abcdefgh12345678');
  assert.ok(back.ok, back.error);
  assert.strictEqual(back.config.chat.s.theme, 'neon');
});

test('sound: off by default, volume is limited, only a small WAV is kept as an own sound', () => {
  const d = V.sanitizeStyle({});
  assert.strictEqual(d.snd, 'off'); assert.strictEqual(d.sndVol, 60); assert.strictEqual(d.sndLoud, false); assert.strictEqual(d.sndData, '');
  assert.strictEqual(V.sanitizeStyle({ snd: 'beep', sndVol: 500 }).sndVol, 100);
  assert.strictEqual(V.sanitizeStyle({ snd: 'loud' }).snd, 'off');
  const wav = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IA==';
  assert.strictEqual(V.sanitizeStyle({ sndData: wav }).sndData, wav);
  assert.strictEqual(V.sanitizeStyle({ sndData: 'data:text/html;base64,AAAA' }).sndData, '');
  assert.strictEqual(V.sanitizeStyle({ sndData: 'data:audio/wav;base64,' + 'A'.repeat(9000) }).sndData, '');
});

test('own presets: saved under a name, the same name replaces; sound stays unless it was saved with the preset', () => {
  const chat = V.sanitizeChat({});
  const look = V.sanitizeStyle({ theme: 'neon', fs: 40, snd: 'beep', sndVol: 80 });
  const a = V.saveMine(chat, ' Night ', look, false);
  assert.ok(a.ok && !a.replaced);
  assert.strictEqual(chat.mine[0].name, 'Night');
  assert.strictEqual(chat.mine[0].s.snd, undefined, 'saved without sound');
  const current = V.sanitizeStyle({ snd: 'soft', sndVol: 30, ignore: 'somebody' });
  const got = V.applyPresetTo(current, chat, a.id);
  assert.strictEqual(got.theme, 'neon'); assert.strictEqual(got.snd, 'soft'); assert.strictEqual(got.sndVol, 30); assert.strictEqual(got.ignore, 'somebody');
  assert.strictEqual(V.applyPresetTo(current, chat, 'terminal').snd, 'soft', 'a built-in preset leaves the sound alone');
  const b = V.saveMine(chat, 'night', look, true);
  assert.ok(b.replaced); assert.strictEqual(chat.mine.length, 1);
  assert.strictEqual(V.applyPresetTo(current, chat, b.id).snd, 'beep', 'saved with its sound');
  assert.strictEqual(V.sanitizeChat(JSON.parse(JSON.stringify(chat))).mine.length, 1, 'survives saving and export');
  assert.strictEqual(V.saveMine(chat, '   ', look, false).ok, false);
  for (let i = 0; i < V.MAX_MINE + 3; i++) V.saveMine(chat, 'p' + i, look, false);
  assert.strictEqual(chat.mine.length, V.MAX_MINE);
});

test('donations: amounts, ranges, travel through the relay, and the orders to remove lines', () => {
  assert.strictEqual(V.amountOf('$20'), 20); assert.strictEqual(V.amountOf('5,50 €'), 5.5); assert.strictEqual(V.amountOf('CA$1,000.00'), 1000); assert.strictEqual(V.amountOf(''), 0);
  const s = V.sanitizeStyle({});
  assert.strictEqual(V.tierOf(s, { amount: 2, count: 0 }).n, 1);
  assert.strictEqual(V.tierOf(s, { amount: 20, count: 0 }).n, 4);
  assert.strictEqual(V.tierOf(s, { amount: 0, count: 5 }).n, 4, 'five gifts at the default value 5');
  const packed = V.packLine({ text: '!hi there', lid: 'ab-1', don: { kind: 'rant', amount: 5, text: '$5' } });
  const line = V.unpackLine({ text: packed, user: 'u', platform: 'rumble' });
  assert.deepStrictEqual(line.don, { kind: 'rant', amount: 5, text: '$5', count: 0 }); assert.strictEqual(line.id, 'ab-1');
  assert.deepStrictEqual(V.unpackLine({ text: '{"v":1,"x":["ab-1"]}' }), { ctl: 'delete', ids: ['ab-1'] });
  assert.deepStrictEqual(V.unpackLine({ text: '{"v":1,"xa":1}' }), { ctl: 'clear' });
  assert.strictEqual(V.donLabel({ kind: 'gifted', count: 5 }), 'gifted 5 subscriptions');
  assert.strictEqual(V.donLabel({ kind: 'gifted', count: 5 }, 'youtube'), 'gifted 5 memberships');
  assert.strictEqual(V.donLabel({ kind: 'sub' }, 'youtube'), 'new member');
  assert.strictEqual(V.donLabel({ kind: 'sub', text: 'Member for 6 months' }, 'youtube'), 'Member for 6 months');
  assert.strictEqual(V.donLabel({ kind: 'sub' }, 'rumble'), 'subscribed');
  assert.strictEqual(V.donTitle({ kind: 'rant', text: '$5' }, 'rumble', false), 'for $5');
  assert.strictEqual(V.donTitle({ kind: 'rant', text: '$5' }, 'rumble', true), 'Rant for $5');
  assert.strictEqual(V.donTitle({ kind: 'superchat', text: '$5' }, 'youtube', false), 'for $5');
  assert.strictEqual(V.sanitizeStyle({}).donType, false);
});

test('manual styling writes CSS only for what was changed, and random test lines vary', () => {
  assert.strictEqual(V.partCss(V.sanitizeStyle({})), '');
  assert.ok(V.partCss(V.sanitizeStyle({ p_nameColor: '#ff0000', p_textSize: 1.5 })).includes('.e-name{color:#ff0000 !important'));
  assert.ok(!V.partCss(V.sanitizeStyle({ p_nameFont: 'x;}body{display:none' })).includes('}body'), 'a font name cannot add rules');
  const lines = Array.from({ length: 200 }, () => V.randomLine());
  assert.ok(new Set(lines.map((l) => l.user)).size > 100);
  assert.strictEqual(new Set(lines.map((l) => l.platform)).size, 4);
  assert.ok(lines.some((l) => l.don) && lines.some((l) => !l.don));
  assert.ok(V.randomLine({ donation: true }).don);
});

test('looks live under Look, outlines instead of boxes', () => {
  const tab = (k) => V.FIELDS.find((f) => f.k === k).tab;
  for (const k of ['avSize', 'avShape', 'avBorder', 'avLine', 'bstyle', 'bsize', 'ts', 'nameColor', 'p_textSize', 'p_nameLine']) assert.equal(tab(k), 'look', k);
  for (const k of ['av', 'align', 'v_avatar', 'v_amount', 'v_badges', 'v_name', 'v_platform', 'v_time', 'v_text', 'bmax', 'bshow', 'mdir']) assert.equal(tab(k), 'lines', k);
  assert.ok(!V.FIELDS.some((f) => /^p_.*(Bg|Border|BorderColor|Pad|Gap)$/.test(f.k) || f.k === 'valign'), 'only Motion says where chat comes from');
  const css = V.partCss(V.sanitizeStyle({ p_nameLine: 2, p_nameLineColor: '#ff0000', p_badgesLine: 1 }));
  assert.match(css, /\.e-name\{text-shadow:2px 0px 0 #ff0000,/);
  assert.match(css, /\.e-badges\{filter:drop-shadow\(1px 0px 0 #000000\)/);
  assert.doesNotMatch(css, /border|padding|background/);
});

test('random donations are mostly money and never Kick unless asked', () => {
  let money = 0;
  for (let i = 0; i < 2000; i++) {
    const l = V.randomLine({ donation: true });
    assert.notEqual(l.platform, 'kick');
    if (['rant', 'superchat', 'bits'].includes(l.don.kind)) money++;
  }
  assert.ok(money > 1650, String(money));
});

test('nothing is shown longer than the limit, emotes count with their name', () => {
  assert.deepStrictEqual(V.cutParts(['hello'], 190), ['hello']);
  assert.deepStrictEqual(V.cutParts(['abcdefghijklmnop'], 10), ['abcdefghi…']);
  assert.deepStrictEqual(V.cutParts(['hi ', { u: 'x', a: ':kappa:' }, ' more words'], 12), ['hi ', { u: 'x', a: ':kappa:' }, '…']);
  assert.deepStrictEqual(V.cutParts([{ t: 't', v: 'abcdefghij klm' }], 12), [{ t: 't', v: 'abcdefghij…' }]);
  const length = V.cutParts(['x'.repeat(500)], 190)[0].length;
  assert.strictEqual(length, 190);
});

test('the donation voice says amounts in words', () => {
  assert.strictEqual(V.moneyWords('$19.99'), 'nineteen dollars and ninety nine cents');
  assert.strictEqual(V.moneyWords('$1'), 'one dollar');
  assert.strictEqual(V.moneyWords('$0.50'), 'fifty cents');
  assert.strictEqual(V.moneyWords('CHF 5.00'), 'five francs');
  assert.strictEqual(V.moneyWords('5,50 €'), 'five euros and fifty cents');
  assert.strictEqual(V.moneyWords('CA$1,234.01'), 'one thousand two hundred thirty four Canadian dollars and one cent');
  assert.strictEqual(V.donSpoken({ kind: 'rant', text: '$8.50' }, 'rumble'), 'donated eight dollars and fifty cents');
  assert.strictEqual(V.donSpoken({ kind: 'gifted', count: 5 }, 'youtube'), 'gifted five memberships');
  assert.strictEqual(V.donSpoken({ kind: 'bits', text: '500 bits' }, 'twitch'), 'cheered five hundred bits');
  assert.strictEqual(V.donLabel({ kind: 'rant', text: '$8.50' }), 'donated $8.50', 'the overlay keeps the figures');
});

test('links: hidden unless the sender may post them', () => {
  const s = V.defaults();
  assert.strictEqual(V.hideLinks('see https://a.example/x and http://b.example, or WWW.c.example'), 'see [Link] and [Link] or [Link]');
  assert.strictEqual(V.hideLinks('example.com stays'), 'example.com stays');
  const plain = { badges: [] }, mod = { badges: ['moderator'] }, owner = { badges: [{ type: 'broadcaster' }] };
  assert.strictEqual(V.linksAllowed(s, plain), false);
  assert.strictEqual(V.linksAllowed(s, mod), true);
  assert.strictEqual(V.linksAllowed(s, owner), true);
  const paid = { badges: [], don: { kind: 'rant', amount: 50, text: '$50' } };
  assert.strictEqual(V.linksAllowed(s, paid), false);
  s.t4Link = true;
  assert.strictEqual(V.linksAllowed(s, paid), true);
  s.linkNone = true;
  assert.strictEqual(V.linksAllowed(s, mod), false);
  assert.strictEqual(V.linksAllowed(s, paid), false);
  s.linkNone = false; s.linkAll = true;
  assert.strictEqual(V.linksAllowed(s, plain), true);
});

test('links: no preset changes who may post them; the control page orders are understood', () => {
  const chat = V.sanitizeChat({ s: { linkNone: true, t2Link: true } });
  const after = V.applyPresetTo(chat.s, chat, V.PRESETS[1].id);
  assert.strictEqual(after.linkNone, true);
  assert.strictEqual(after.t2Link, true);
  assert.deepStrictEqual(V.unpackLine({ text: '{"v":1,"pin":"abc-1"}' }), { ctl: 'pin', id: 'abc-1' });
  assert.deepStrictEqual(V.unpackLine({ text: '{"v":1,"unpin":"abc-1"}' }), { ctl: 'unpin', id: 'abc-1' });
});

test('control key: made, kept, and part of the Chat controls address', () => {
  const k = V.randomControlKey();
  assert.ok(V.validControlKey(k) && k.length === 22);
  assert.notStrictEqual(k, V.randomControlKey());
  assert.strictEqual(V.sanitizeChat({ ck: 'bad key!' }).ck, '');
  const chat = V.sanitizeChat({ id: 'chatabcdefgh1234', ck: k });
  assert.strictEqual(chat.ck, k);
  assert.strictEqual(V.controlUrl(chat, 'http://192.168.1.5:8787/'), 'http://192.168.1.5:8787/chat/control.html?id=chatabcdefgh1234&k=' + k);
});

test('presets: 48, in six groups, each preset in exactly one group, all valid', () => {
  assert.strictEqual(V.PRESETS.length, 48);
  assert.strictEqual(V.PRESET_GROUPS.length, 6);
  const inGroups = [].concat(...V.PRESET_GROUPS.map((g) => g[2]));
  assert.strictEqual(inGroups.length, 48);
  assert.strictEqual(new Set(inGroups).size, 48);
  assert.deepStrictEqual(V.PRESETS.map((p) => p.id), inGroups);
  const names = V.PRESETS.map((p) => p.name);
  assert.strictEqual(new Set(names).size, 48);
  V.PRESETS.forEach((p) => {
    assert.ok(p.desc && p.desc.length > 10, p.id + ' has no description');
    const s = V.presetStyle(p.id);
    assert.ok(s && s.theme, p.id);
    assert.deepStrictEqual(V.sanitizeStyle(s), s, p.id + ' is not stable under sanitizeStyle');
  });
});

test('credits: settings are cleaned; rants and gifts biggest first, names to leave out, each group once', () => {
  const chat = V.sanitizeChat({ cr: { on: true, id: 'creditsabcdefgh123', hours: 99, s: { size: 999, color: 'red', hRants: 'Heroes' } } });
  assert.strictEqual(chat.cr.hours, 6);
  assert.strictEqual(chat.cr.s.size, 120);
  assert.strictEqual(chat.cr.s.color, '#ffffff');
  assert.strictEqual(V.creditsUrl(chat, 'http://127.0.0.1:8787/'), 'http://127.0.0.1:8787/credits/credits.html?id=creditsabcdefgh123');
  const people = [{ name: 'A', rant: 2, chat: true }, { name: 'B', rant: 20, gifts: 1 }, { name: 'nightbot', chat: true }, { name: 'C', gifts: 5, sub: true }, { name: 'D', follow: true, chat: true }];
  const g = V.creditGroups(chat.cr.s, people);
  assert.deepStrictEqual(g.map((x) => x.key), ['rants', 'gifts', 'subs', 'follows', 'chat']);
  assert.strictEqual(g[0].head, 'Heroes');
  assert.deepStrictEqual(g[0].list.map((p) => p.name + p.note), ['B$20', 'A$2']);
  assert.deepStrictEqual(g[1].list.map((p) => p.name), ['C', 'B']);
  assert.deepStrictEqual(g[4].list.map((p) => p.name), ['A', 'D']);
  assert.deepStrictEqual(V.creditGroups(Object.assign({}, chat.cr.s, { showRants: false, showAmounts: false }), people)[0].list[0], { name: 'C', note: '' });
});

test('credits: 3 rounds by default, a total time in hh:mm:ss, own colors and fonts, at most 4 columns', () => {
  const s = V.sanitizeCredits({ columns: 9, time: '00:03:00', titleFont: 'Impact', headFont: 'x;{}', titleColor: '#ff0000' });
  assert.strictEqual(s.loops, 3);
  assert.strictEqual(s.columns, 4);
  assert.strictEqual(s.titleFont, 'Impact');
  assert.strictEqual(s.headFont, '');
  assert.strictEqual(s.titleColor, '#ff0000');
  assert.strictEqual(V.timeSeconds(s.time), 180);
  assert.strictEqual(V.timeSeconds('01:02:03'), 3723);
  assert.strictEqual(V.timeSeconds('90'), 90);
  assert.strictEqual(V.timeSeconds(''), 0);
  assert.strictEqual(V.timeSeconds('1:2:3:4'), 0);
  assert.strictEqual(V.sanitizeCredits({ time: '<b>' }).time, '');
});
