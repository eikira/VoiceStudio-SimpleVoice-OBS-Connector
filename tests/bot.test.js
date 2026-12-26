'use strict';
// The rules of the chat bot (lib/bot.js): settings, placeholders, splitting, spam guard, own lines, timer.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const B = require(path.join(__dirname, '..', 'extension', 'lib', 'bot.js'));
const S = require(path.join(__dirname, '..', 'extension', 'lib', 'shared.js'));

const all = { rumble: true, youtube: true, twitch: true, kick: true };
const voices = (n) => Array.from({ length: n }, (_, i) => '!v' + String(i).padStart(5, '0')); // 7 characters each

test('a text of up to 190 characters is one chat; a long voice list is split without cutting a command', () => {
  assert.deepStrictEqual(B.compose('Voices: {voices}', { voices: ['!paul', '!dwarf', '!mother'] }).parts, ['Voices: !paul, !dwarf, !mother']);
  const r = B.compose('Active voices: {voices}', { voices: voices(60) });
  assert.ok(r.parts.length > 2);
  r.parts.forEach((p) => {
    assert.ok(p.length <= 190, p.length + ' characters');
    assert.ok(!/,$/.test(p), 'no comma left at the end of a chat');
  });
  const names = r.parts.join(' ').match(/!v\d{5}/g);
  assert.deepStrictEqual(names, voices(60), 'every command is there once, whole');
  assert.strictEqual(B.compose('x '.repeat(95), {}).parts.length, 1, '189 characters');
  assert.strictEqual(B.compose('ab '.repeat(70), {}).parts.length, 2);
});

test('one word longer than a chat is cut, never inside an emoji', () => {
  const parts = B.split('a'.repeat(189) + '\uD83D\uDE00' + 'b', 190);
  assert.strictEqual(parts.join(''), 'a'.repeat(189) + '\uD83D\uDE00' + 'b');
  assert.ok(parts[1].startsWith('\uD83D\uDE00'));
});

test('placeholders: {user} is the name as a mention, {voices} without voice commands is refused', () => {
  assert.deepStrictEqual(B.compose('Hi {user}!', { user: 'Anna' }).parts, ['Hi @Anna!']);
  assert.match(B.compose('{voices}', { voices: [] }).error, /no voice commands/);
  assert.deepStrictEqual(B.compose('Hi {user}', { user: '{voices}', voices: ['!x'] }).parts, ['Hi @{voices}'], 'a name is never read as a placeholder');
});

test('nothing the bot writes can be a command of the chat site', () => {
  assert.deepStrictEqual(B.compose('{user} welcome', { user: '/ban someone' }).parts, ['@ban someone welcome']);
  assert.deepStrictEqual(B.compose('{user} welcome', { user: '.timeout x' }).parts, ['@timeout x welcome']);
  assert.deepStrictEqual(B.compose('{user}', { user: '!paul' }).parts, ['@paul']);
  B.compose('word '.repeat(37) + 'abcd /ban victim', {}).parts.forEach((p) => assert.ok(!/^[\/.]/.test(p), p));
  assert.match(B.problem({ replies: [{ words: ['x'], text: '/ban a' }] }, []), /starts with \/ or \./);
  assert.match(B.problem({ timed: { items: [{ text: '.ban a' }] } }, []), /starts with \/ or \./);
});

test('saving: what is refused and why', () => {
  const p = (replies, taken) => B.problem({ replies }, taken || []);
  assert.strictEqual(p([{ words: ['voices', 'stimmen'], text: 'Voices: {voices}' }], ['paul']), '');
  assert.match(p([{ words: [], text: 'hello' }]), /no command/);
  assert.match(p([{ words: ['a'], text: '  ' }]), /no reply text/);
  assert.match(p([{ words: ['a'], text: 'x'.repeat(191) }]), /191 characters/);
  assert.strictEqual(p([{ words: ['a'], text: 'x'.repeat(190) }]), '');
  assert.strictEqual(p([{ words: ['a'], text: 'x'.repeat(185) + ' {voices}' }]), '', '{voices} is not counted');
  assert.match(p([{ words: ['paul'], text: 'x' }], ['paul']), /already a voice command/);
  assert.match(p([{ words: ['a'], text: 'x' }, { words: ['a'], text: 'y' }]), /used twice/);
  assert.strictEqual(p([{ words: ['a'.repeat(30)], text: 'x' }]), '', '30 characters');
  assert.match(p([{ words: ['a'.repeat(31)], text: 'x' }]), /too long/);
  assert.strictEqual(p([{ words: ['good morning'], text: 'x' }]), '', 'spaces are fine');
  assert.match(p([{ words: ['a/b'], text: 'x' }]), /may only contain/);
  assert.match(p([{ words: ['paul hello'], text: 'x' }], ['paul']), /already a voice command/, 'it would also speak');
  assert.strictEqual(p([{ bang: false, words: ['paul'], text: 'x' }], ['paul']), '', 'without the ! it is no voice command');
  assert.strictEqual(p([{ words: ['hello'], text: 'x' }, { bang: false, words: ['hello'], text: 'y' }]), '', '!hello and hello are two commands');
  assert.match(p([{ words: ['list'], text: '!list shows it' }]), /answer itself/);
  assert.match(p([{ bang: false, words: ['hello'], text: 'Hello!' }]), /answer itself/);
  assert.strictEqual(p([{ bang: false, words: ['hello'], text: 'Hello {user}!' }]), '');
  assert.match(B.problem({ replies: [{ bang: false, words: ['hi'], text: 'x' }], timed: { items: [{ text: 'Hi' }] } }, []), /answer itself/);
  assert.match(B.problem({ timed: { items: [{ text: 'hi {user}' }] } }, []), /only works in command replies/);
});

test('settings are cleaned: at most 3 words, sane numbers, older files without a bot get the defaults', () => {
  const b = B.sanitizeBot({ replies: [{ words: ['!A', 'b', 'c', 'd'], text: 'hi', plats: { kick: false } }], timed: { every: 1, start: 999, items: [{ text: 't', every: 2 }] }, spam: { perMinute: 500 } }, S.normalizeLevel);
  assert.deepStrictEqual(b.replies[0].words, ['a', 'b', 'c']);
  assert.strictEqual(b.replies[0].access, 'everyone');
  assert.deepStrictEqual(b.replies[0].plats, { rumble: true, youtube: true, twitch: true, kick: false });
  assert.strictEqual(b.timed.every, 5);
  assert.strictEqual(b.timed.start, 60);
  assert.strictEqual(b.timed.items[0].every, 5);
  assert.strictEqual(b.spam.perMinute, 30);
  const old = S.sanitizeConfig({ engine: 'simplevoice' }, 'abc').config;
  assert.deepStrictEqual(old.bot.replies, []);
  assert.strictEqual(old.bot.timed.on, false);
  assert.strictEqual(old.botVoice, '');
});

test('the bot settings survive export and import; the spoken voice is kept per program', () => {
  const cfg = S.sanitizeConfig({
    engine: 'simplevoice', overlayId: 'abcdefgh', botVoice: 'sv-voice',
    profiles: { voicestudio: { botVoice: 'vs-voice' } },
    bot: { replies: [{ words: ['discord'], text: 'discord.gg/x', hide: true }], timed: { on: true, every: 20, items: [{ text: 'Follow!', speak: true }] } }
  }, 'abcdefgh').config;
  const back = S.parseImport(JSON.stringify(S.buildExport(cfg, '0.5.4')), 'abcdefgh');
  assert.ok(back.ok);
  assert.deepStrictEqual(back.config.bot, cfg.bot);
  assert.strictEqual(back.config.botVoice, 'sv-voice');
  assert.strictEqual(back.config.profiles.voicestudio.botVoice, 'vs-voice');
});

test('which reply a line asks for', () => {
  const bot = B.sanitizeBot({ replies: [{ words: ['voices', 'list'], text: 'x', plats: { kick: false } }, { on: false, words: ['off'], text: 'y' }] });
  assert.strictEqual(B.matchReply(bot, 'rumble', '!VOICES please').word, 'voices');
  assert.strictEqual(B.matchReply(bot, 'rumble', ' !list').index, 0);
  assert.strictEqual(B.matchReply(bot, 'kick', '!voices'), null, 'platform switched off');
  assert.strictEqual(B.matchReply(bot, 'rumble', '!off'), null, 'reply switched off');
  assert.strictEqual(B.matchReply(bot, 'rumble', 'see !voices'), null);
  assert.strictEqual(B.matchReply(bot, 'rumble', '!voicesx'), null);
});

test('a command without "!": only when it is the whole message', () => {
  const bot = B.sanitizeBot({ replies: [{ bang: false, words: ['hi', 'hello', 'good morning'], text: 'x' }] });
  const m = (t) => { const h = B.matchReply(bot, 'rumble', t); return h && h.name; };
  assert.strictEqual(m('hello'), 'hello');
  assert.strictEqual(m(' Hello! '), 'hello');
  assert.strictEqual(m('HI...'), 'hi');
  assert.strictEqual(m('Good   Morning'), 'good morning');
  ['hello Mike', 'hello @Mike', '@Mike hello', 'oh hi', 'hi hi', 'hey', '!hello', 'good', 'good morning all', 'hello :wave:', '', '!'].forEach((t) => assert.strictEqual(m(t), null, t));
});

test('a command with "!" and spaces; the longest one counts; older settings keep the "!"', () => {
  const bot = B.sanitizeBot({ replies: [{ words: ['good'], text: 'x' }, { words: ['! Good  Morning'], text: 'y' }, { on: false, words: ['good morning all'], text: 'z' }] });
  assert.deepStrictEqual(bot.replies.map((r) => r.bang), [true, true, true]);
  assert.deepStrictEqual(bot.replies[1].words, ['good morning']);
  const m = (t) => { const h = B.matchReply(bot, 'rumble', t); return h && h.name + ' ' + h.index; };
  assert.strictEqual(m('!good morning'), '!good morning 1');
  assert.strictEqual(m('!Good morning all'), '!good morning 1', 'the switched-off one is passed over');
  assert.strictEqual(m('!good'), '!good 0');
  assert.strictEqual(m('!good mornings'), '!good 0');
  assert.strictEqual(m('good morning'), null);
});

test('{voices} leaves out the voices that are kept off the list', () => {
  const list = [{ command: 'paul', voice: 'a' }, { command: 'secret', voice: 'b', unlisted: true }, { command: 'dwarf', voice: 'c', unlisted: false }];
  assert.deepStrictEqual(B.voiceList(list), ['!paul', '!dwarf']);
  assert.match(B.compose('{voices}', { voices: B.voiceList([list[1]]) }).error, /no voice commands/);
  const cfg = S.sanitizeConfig({ engine: 'simplevoice', overlayId: 'abcdefgh', mappings: list }, 'abcdefgh').config;
  assert.deepStrictEqual(cfg.mappings.map((x) => x.unlisted), [false, true, false], 'not ticked to begin with');
  assert.strictEqual(S.parse('!secret hello', cfg.mappings, {}).match, true, 'the voice still works');
  assert.deepStrictEqual(S.parseImport(JSON.stringify(S.buildExport(cfg, '0.5.4')), 'abcdefgh').config.mappings, cfg.mappings);
});

test('{voices} with or without commas, always one space; the spoken copy without "!" and, unless asked, without "@"', () => {
  assert.deepStrictEqual(B.compose('Voices: {voices}', { voices: ['!paul', '!dwarf'], comma: false }).parts, ['Voices: !paul !dwarf']);
  assert.deepStrictEqual(B.compose('Voices: {voices}', { voices: ['!paul', '!dwarf'] }).parts, ['Voices: !paul, !dwarf'], 'commas to begin with');
  const r = B.compose('{voices}', { voices: voices(60), comma: false });
  assert.ok(r.parts.length > 2);
  assert.deepStrictEqual(r.parts.join(' ').split(' '), voices(60), 'split without cutting a command');
  assert.strictEqual(B.spoken('@Anna try !paul, mail me@x.com'), 'Anna try paul, mail me@x.com');
  assert.strictEqual(B.spoken('@Anna try !paul', true), '@Anna try paul');
  const b = B.sanitizeBot({ replies: [{ words: ['a'], text: 'x' }], timed: { items: [{ text: 't' }] } });
  assert.strictEqual(b.replies[0].comma, true);
  assert.strictEqual(b.replies[0].sayAt, false, 'the "@" is not said to begin with');
  assert.deepStrictEqual(b.replies[0].voice, { voicestudio: '', simplevoice: '' });
  assert.strictEqual(b.timed.items[0].comma, true);
  assert.deepStrictEqual(B.sanitizeBot({ replies: [{ words: ['a'], text: 'x', voice: { simplevoice: 'anna', evil: 'x', voicestudio: 5 } }] }).replies[0].voice, { voicestudio: '', simplevoice: 'anna' });
});

test('spam guard: the owner and listed names skip the cooldowns and the repeat pause, never the limit per minute', () => {
  assert.ok(B.nameListed('Alt_Account\n @ModMike, friend', 'altaccount') === false);
  assert.ok(B.nameListed('Alt_Account\n @ModMike, friend', 'alt_account'));
  assert.ok(B.nameListed('Alt_Account\n @ModMike, friend', '@modmike'));
  assert.ok(B.nameListed('Dear Sarge', 'dear sarge'), 'a name with a space (one per line)');
  assert.ok(!B.nameListed('', 'x') && !B.nameListed('x', ''));
  const spam = { viewer: 30, command: 15, perMinute: 3, repeatMax: 1, repeatMin: 5 };
  const st = {}, t = 1000000;
  assert.ok(B.guard(spam, st, 'r:me', 'a', t).ok);
  assert.strictEqual(B.guard(spam, st, 'r:me', 'b', t + 1).kind, 'viewer');
  assert.ok(B.guard(spam, st, 'r:me', 'b', t + 1, true).ok);
  assert.ok(B.guard(spam, st, 'r:me', 'b', t + 2, true).ok, 'same command, repeat pause too');
  const g = B.guard(spam, st, 'r:me', 'c', t + 3, true);
  assert.strictEqual(g.kind, 'minute');
  assert.strictEqual(B.guard(spam, st, 'r:other', 'd', t + 4).kind, 'minute', 'the free replies counted for the limit');
});

test('{user} is always one mention: Rumble names get the "@", YouTube names keep theirs, "@{user}" never doubles it', () => {
  const c = (t, ctx) => B.compose(t, ctx).parts[0];
  assert.strictEqual(c('Hi {user}', { user: 'Anna' }), 'Hi @Anna');
  assert.strictEqual(c('Hi @{user}', { user: 'Anna' }), 'Hi @Anna');
  assert.strictEqual(c('Hi {user}', { user: '@HandleTV' }), 'Hi @HandleTV');
  assert.strictEqual(c('Hi @{user} and {USER}', { user: '@HandleTV' }), 'Hi @HandleTV and @HandleTV');
  assert.strictEqual(c('Welcome {user}!', { users: ['anna', '@ben', ' carl '] }), 'Welcome @anna, @ben, @carl!');
  assert.strictEqual(c('Hi {user}', {}), 'Hi you', 'no name (Send now without one)');
  assert.strictEqual(c('{user} gifted {count} subs', { user: 'x', count: 5 }), '@x gifted 5 subs');
  const many = B.compose('Welcome {user}!', { users: Array.from({ length: 40 }, (_, i) => 'viewer_number_' + i) }).parts;
  assert.ok(many.length > 1 && many.every((p) => p.length <= 190 && !/,$/.test(p)), 'a long list is split');
});

test('shout-outs: off to begin with, cleaned, and refused when they cannot work', () => {
  const b = B.sanitizeBot({});
  assert.deepStrictEqual(B.SHOUTS.map((k) => [b.shout[k].on, b.shout[k].collect, b.shout[k].collectSec]), [[false, false, 30], [false, false, 30], [false, false, 30]]);
  assert.match(b.shout.gift.text, /\{count\}/);
  const w = [];
  const c = B.sanitizeBot({ shout: { sub: { on: true, text: '/ban x', collect: true, collectSec: 9999 } } }, null, w);
  assert.strictEqual(c.shout.sub.text, b.shout.sub.text, 'set back');
  assert.strictEqual(c.shout.sub.collectSec, 600);
  assert.strictEqual(w.length, 1);
  assert.strictEqual(B.problem({ shout: b.shout }, []), '');
  assert.match(B.problem({ shout: { follow: { on: true, text: ' ' } } }, []), /no text/);
  assert.match(B.problem({ shout: { sub: { text: 'x {count}' } } }, []), /only works for gifted/);
  assert.match(B.problem({ replies: [{ words: ['welcome'], text: 'x' }], shout: { follow: { text: '!welcome {user}' } } }, []), /answer itself/);
});

test('the limit per minute is shared: a place now, or when the next one is free', () => {
  const st = {}, spam = { perMinute: 2 };
  assert.ok(B.minuteSlot(spam, st, 1000).ok);
  assert.ok(B.minuteSlot(spam, st, 2000).ok);
  assert.deepStrictEqual(B.minuteSlot(spam, st, 3000), { ok: false, at: 61000 });
  assert.ok(B.minuteSlot(spam, st, 61001).ok);
});

test('links read in full: every sign as a word, "https://" only when asked, mail addresses too; off by default', () => {
  const s = (t, o) => B.spoken(t, false, o);
  assert.strictEqual(s('Visit https://www.example.org/shop?id=5&x=a_b-c#top now.', {}), 'Visit double u double u double u dot example dot org slash shop question mark id equals 5 and x equals a underscore b dash c hash top now.');
  assert.strictEqual(s('https://example.org', { scheme: true }), 'h t t p s colon slash slash example dot org');
  assert.strictEqual(s('Join discord.gg/abc-123!', {}), 'Join discord dot gg slash abc dash 123!', 'punctuation after the address stays');
  assert.strictEqual(s('Mail me@example.com', {}), 'Mail me at example dot com');
  assert.strictEqual(s('see www.test.ch.', null), 'see www.test.ch.', 'off: as written (the voice says "link" for www and http addresses)');
  assert.strictEqual(s('!paul and @Anna', {}), 'paul and Anna');
  const b = B.sanitizeBot({ replies: [{ words: ['a'], text: 'x' }], timed: { items: [{ text: 't', links: true, scheme: true }] } });
  assert.deepStrictEqual([b.replies[0].links, b.replies[0].scheme, b.shout.sub.links, b.timed.items[0].links, b.timed.items[0].scheme], [false, false, false, true, true]);
});

test('spam guard: per viewer, per command, per minute and the repeat pause', () => {
  const spam = { viewer: 30, command: 15, perMinute: 4, repeatMax: 2, repeatMin: 5 };
  const st = {};
  const t = 1000000;
  assert.ok(B.guard(spam, st, 'r:anna', 'voices', t).ok);
  assert.match(B.guard(spam, st, 'r:anna', 'discord', t + 1000).why, /per viewer/);
  assert.match(B.guard(spam, st, 'r:bob', 'voices', t + 1000).why, /per command/);
  assert.ok(B.guard(spam, st, 'r:anna', 'voices', t + 31000).ok, 'second time for anna');
  assert.match(B.guard(spam, st, 'r:anna', 'voices', t + 62000).why, /repeat pause/);
  assert.ok(B.guard(spam, st, 'r:anna', 'voices', t + 302000).ok, 'five minutes later');
  const fast = { viewer: 0, command: 0, perMinute: 3, repeatMax: 0, repeatMin: 5 };
  const s2 = {};
  for (let i = 0; i < 3; i++) assert.ok(B.guard(fast, s2, 'r:' + i, 'x', t + i).ok);
  assert.match(B.guard(fast, s2, 'r:9', 'x', t + 10).why, /per minute/);
  assert.ok(B.guard(fast, s2, 'r:9', 'x', t + 61000).ok);
});

test('the bot knows its own lines again, also when emotes turned into pictures', () => {
  assert.ok(B.sameLine('Active voices: !paul, !dwarf', 'Active voices: !paul, !dwarf'));
  assert.ok(B.sameLine('Thanks for watching Kappa see you', 'Thanks for watching  see you'));
  assert.ok(B.sameLine('Good night :r+wave: all', 'Good night all'));
  assert.ok(B.sameLine('Hello \uD83D\uDC4B everyone', 'Hello everyone'));
  assert.ok(!B.sameLine('Active voices: !paul, !dwarf', '!paul hello'));
  assert.ok(!B.sameLine('Join our Discord for news and fun', 'Join'));
  assert.ok(!B.sameLine('yes', 'no'));
  const sent = [{ platform: 'rumble', text: 'hello there', at: 1000, hide: true, by: '' }];
  assert.strictEqual(B.findOwn(sent, 'twitch', 'twitch:me', 'hello there', 2000), null, 'another platform');
  assert.ok(B.findOwn(sent, 'rumble', 'rumble:me', 'hello there', 2000));
  assert.ok(B.findOwn(sent, 'rumble', 'rumble:me', 'hello there', 3000), 'the same line seen on a second open page');
  assert.strictEqual(B.findOwn(sent, 'rumble', 'rumble:copycat', 'hello there', 4000), null, 'a viewer repeating it afterwards');
  assert.strictEqual(B.findOwn(sent, 'rumble', 'rumble:me', 'hello there', 200000), null, 'long ago');
});

const timedCfg = (patch) => B.sanitizeBot({ timed: Object.assign({ on: true, every: 10, quiet: 10, lines: 2, start: 5, perHour: 3, items: [{ text: 'one' }, { text: 'two' }] }, patch || {}) }).timed;
const MIN = 60000;

test('timer: start delay, new chat lines, quiet time, then the messages take turns', () => {
  const t = timedCfg(), st = B.newTimer(0);
  assert.deepStrictEqual(B.timedNext(t, st, 'rumble', 1 * MIN), { wait: 'time', at: 5 * MIN });
  assert.strictEqual(B.timedNext(t, st, 'rumble', 5 * MIN).wait, 'lines');
  B.noteLine(st, false, 4 * MIN);
  B.noteLine(st, false, 5 * MIN);
  assert.strictEqual(B.timedNext(t, st, 'rumble', 5 * MIN + 1000).wait, 'quiet');
  let next = B.timedNext(t, st, 'rumble', 5 * MIN + 10000);
  assert.strictEqual(next.item.text, 'one');
  B.timedSent(t, st, next, 5 * MIN + 10000);
  B.noteLine(st, true, 5 * MIN + 11000); // the bot's own line does not count as chat
  assert.strictEqual(st.lines, 0);
  assert.strictEqual(B.timedNext(t, st, 'rumble', 10 * MIN).wait, 'time');
  B.noteLine(st, false, 12 * MIN);
  B.noteLine(st, false, 13 * MIN);
  next = B.timedNext(t, st, 'rumble', 16 * MIN);
  assert.strictEqual(next.item.text, 'two');
  B.timedSent(t, st, next, 16 * MIN);
  B.noteLine(st, false, 17 * MIN);
  B.noteLine(st, false, 17 * MIN);
  assert.strictEqual(B.timedNext(t, st, 'rumble', 27 * MIN).item.text, 'one', 'and round again');
});

test('timer: waits while its own line is the last one, and keeps the limit per hour', () => {
  const t = timedCfg({ quiet: 0, lines: 0, start: 0 }), st = B.newTimer(0);
  let next = B.timedNext(t, st, 'rumble', 0);
  B.timedSent(t, st, next, 0);
  B.noteLine(st, true, 500);
  assert.strictEqual(B.timedNext(t, st, 'rumble', 11 * MIN).wait, 'own');
  B.noteLine(st, false, 11 * MIN);
  next = B.timedNext(t, st, 'rumble', 11 * MIN);
  assert.ok(next.item);
  B.timedSent(t, st, next, 11 * MIN);
  next = B.timedNext(t, st, 'rumble', 22 * MIN);
  B.timedSent(t, st, next, 22 * MIN);
  assert.strictEqual(B.timedNext(t, st, 'rumble', 40 * MIN).wait, 'hour');
  assert.ok(B.timedNext(t, st, 'rumble', 61 * MIN).item);
});

test('timer: own intervals, platforms, random order, off', () => {
  const t = timedCfg({ quiet: 0, lines: 0, start: 0, perHour: 30, items: [{ text: 'shared' }, { text: 'slow', every: 30 }, { text: 'kick only', plats: { rumble: false, youtube: false, twitch: false } }] });
  const st = B.newTimer(0);
  let next = B.timedNext(t, st, 'rumble', 0);
  assert.strictEqual(next.item.text, 'shared');
  B.timedSent(t, st, next, 0);
  next = B.timedNext(t, st, 'rumble', 30 * MIN);
  assert.ok(next.item);
  const seen = [];
  for (let m = 30; m < 36; m++) {
    const n = B.timedNext(t, st, 'rumble', m * MIN);
    if (n.item) { seen.push(n.item.text); B.timedSent(t, st, n, m * MIN); }
  }
  assert.deepStrictEqual(seen.sort(), ['shared', 'slow'], 'one after the other, a minute apart');
  assert.strictEqual(B.timedNext(timedCfg({ items: [{ text: 'x', plats: { rumble: false } }] }), B.newTimer(0), 'rumble', 0).wait, 'none');
  assert.strictEqual(B.timedNext(timedCfg({ on: false }), B.newTimer(0), 'rumble', 0).wait, 'off');
  const r = timedCfg({ quiet: 0, lines: 0, start: 0, order: 'random', items: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] });
  const s2 = B.newTimer(0);
  let last = '';
  for (let i = 0; i < 8; i++) {
    const n = B.timedNext(r, s2, 'rumble', i * 11 * MIN);
    if (!n.item) continue;
    assert.notStrictEqual(n.item.text, last, 'never the same message twice in a row');
    last = n.item.text;
    B.timedSent(r, s2, n, i * 11 * MIN);
  }
});

test('chat page: only the newest copy writes, and only while it still shows the chat the line is meant for', async () => {
  const vm = require('vm'), fs = require('fs');
  const listeners = [], written = [];
  let room = 'me';
  const root = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; } };
  const ctx = vm.createContext({
    window: { VSSend: { send: (compose, text) => { written.push(text); return Promise.resolve({ ok: true }); } } },
    document: { documentElement: root, querySelector: () => null, addEventListener() {}, removeEventListener() {} }, MutationObserver: class { observe() {} disconnect() {} },
    setInterval: () => 1, clearInterval() {}, setTimeout, Math, Object, String, Array, WeakMap, WeakSet, Date,
    chrome: { runtime: { sendMessage() {}, lastError: null, onMessage: { addListener: (f) => listeners.push(f) } },
      storage: { local: { get() {} }, onChanged: { addListener() {} } } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'content', 'common.js'), 'utf8'), ctx);
  const opts = { platform: 'twitch', containerSelector: '#x', messageSelector: 'li', extract: () => null, room: () => room, compose: () => ({}) };
  const ask = (i, msg) => new Promise((done) => { if (listeners[i](msg, {}, done) === false) done(null); });
  ctx.window.VSCapture.start(opts);
  assert.strictEqual((await ask(0, { type: 'botsend', text: 'a', room: 'me' })).ok, true);
  assert.match((await ask(0, { type: 'botsend', text: 'b', room: 'someone' })).why, /another chat/);
  room = 'someone'; // a single-page site moved to another channel
  assert.match((await ask(0, { type: 'botsend', text: 'c', room: 'me' })).why, /another chat/);
  assert.match((await ask(0, { type: 'botsend', text: 'd' })).why, /another chat/, 'no chat named: nothing is written');
  room = 'me';
  ctx.window.VSCapture.start(opts); // injected a second time
  assert.strictEqual(await ask(0, { type: 'botsend', text: 'e', room: 'me' }), null, 'the old copy stays quiet');
  assert.strictEqual((await ask(1, { type: 'botsend', text: 'f', room: 'me' })).ok, true);
  assert.deepStrictEqual(written, ['a', 'f']);
});

// content/send.js with a chat box of the kind Rumble has: `opensAfter` ms after typing the send button unlocks.
async function sendWith(opensAfter, takesEnter) {
  const vm = require('vm'), fs = require('fs');
  const log = [];
  let typedAt = 0;
  const box = { value: '', isConnected: true, disabled: false, getAttribute: () => null, blur() {},
    dispatchEvent(e) { if (e.type === 'input') typedAt = Date.now(); if (e.type === 'keydown' && e.key === 'Enter') { log.push('enter'); if (takesEnter) box.value = ''; } } };
  const button = { get disabled() { return opensAfter === null || Date.now() - typedAt < opensAfter; }, getAttribute: () => null,
    click() { log.push('click'); box.value = ''; } };
  class Ev { constructor(type, init) { Object.assign(this, init, { type }); } }
  const ctx = vm.createContext({ window: {}, document: { visibilityState: 'visible', activeElement: null, body: {} }, Event: Ev, InputEvent: Ev, KeyboardEvent: Ev, setTimeout, clearTimeout, Promise, String, Math, Array });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'content', 'send.js'), 'utf8'), ctx);
  const started = Date.now();
  const res = await ctx.window.VSSend.send(() => ({ input: box, button, kind: 'field' }), 'hello');
  return { res, log, ms: Date.now() - started, left: box.value };
}

test('chat page: a send button that unlocks a moment late is waited for, then clicked', async () => {
  const r = await sendWith(400);
  assert.strictEqual(r.res.ok, true);
  assert.deepStrictEqual(r.log, ['click']);
  assert.ok(r.ms >= 400 && r.ms < 1500, String(r.ms));
});

test('chat page: with an open send button the line is sent at once', async () => {
  const r = await sendWith(0);
  assert.strictEqual(r.res.ok, true);
  assert.ok(r.ms < 500, String(r.ms));
});

test('chat page: a button that stays locked gets Enter; if that does nothing the box is emptied and the line can be tried again', async () => {
  const taken = await sendWith(null, true);
  assert.strictEqual(taken.res.ok, true);
  assert.deepStrictEqual(taken.log, ['enter']);
  const locked = await sendWith(null, false);
  assert.strictEqual(locked.res.ok, false);
  assert.strictEqual(locked.res.locked, true);
  assert.match(locked.res.why, /send button is locked/);
  assert.strictEqual(locked.left, '');
});

// content/awake.js in a page that cannot be seen.
test('chat page: a marked page is told it is in front and gets its frames; an unmarked one is left alone', () => {
  const vm = require('vm'), fs = require('fs');
  const attrs = {}, listeners = {}, events = [], natives = new Map();
  let next = 0;
  class Document {}
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => true });
  const document = new Document();
  document.documentElement = { getAttribute: (k) => attrs[k] };
  document.addEventListener = (t, f) => { listeners[t] = f; };
  document.dispatchEvent = (e) => events.push(e.type);
  const window = { requestAnimationFrame: (f) => { natives.set(++next, f); return next; }, cancelAnimationFrame: (id) => natives.delete(id),
    addEventListener: (t, f) => { listeners['window ' + t] = f; } };
  const ctx = vm.createContext({ window, document, Document, Object, Map, Array, Date, performance, setTimeout, Event: class { constructor(type) { this.type = type; } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'content', 'awake.js'), 'utf8'), ctx);
  assert.strictEqual(document.visibilityState, 'hidden');
  assert.strictEqual(document.hidden, true);
  let ran = 0;
  window.requestAnimationFrame(() => ran++);
  assert.deepStrictEqual(events, [], 'no frames are asked for while unmarked');
  attrs['data-vs-awake'] = '1';
  assert.strictEqual(document.visibilityState, 'visible');
  assert.strictEqual(document.hidden, false);
  const id = window.requestAnimationFrame(() => ran++);
  window.requestAnimationFrame(() => ran++);
  window.cancelAnimationFrame(id);
  assert.deepStrictEqual(events, ['vs-frame-wanted']);
  listeners['vs-frame']();
  assert.strictEqual(ran, 2);
  let stopped = 0;
  listeners['window visibilitychange']({ stopImmediatePropagation: () => stopped++ });
  assert.strictEqual(stopped, 1, 'the page is not told that it went away');
});
