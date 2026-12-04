'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../extension/lib/shared.js');

const mappings = [
  { command: 'hazed', voice: 'hazed', speed: '1.1' },
  { command: '!Mao', voice: 'mao-voice', speed: '', model: 'tts-1' },
  { command: 'broken', voice: '' }
];
const opts = { removeCommand: true, maxChars: 300 };

test('matches a command and strips it', () => {
  const r = S.parse('!hazed hello there', mappings, opts);
  assert.strictEqual(r.match, true);
  assert.strictEqual(r.spoken, 'hello there');
  assert.strictEqual(r.mapping.voice, 'hazed');
});

test('command matching is case-insensitive and mapping may be stored with "!"', () => {
  const r = S.parse('!MAO Welcome', mappings, opts);
  assert.strictEqual(r.match, true);
  assert.strictEqual(r.mapping.voice, 'mao-voice');
});

test('ignores normal chat, unknown commands, empty text and unmapped voices', () => {
  assert.strictEqual(S.parse('hello !hazed', mappings, opts).match, false);
  assert.strictEqual(S.parse('!nope hi', mappings, opts).reason, 'unknown-command');
  assert.strictEqual(S.parse('!hazed', mappings, opts).reason, 'empty');
  assert.strictEqual(S.parse('!hazed    ', mappings, opts).reason, 'empty');
  assert.strictEqual(S.parse('!broken hi', mappings, opts).reason, 'unknown-command');
  assert.strictEqual(S.parse('', mappings, opts).match, false);
});

test('does not treat a longer word as the command', () => {
  assert.strictEqual(S.parse('!hazedx hi', mappings, opts).match, false);
});

test('keeps the command when removeCommand is off', () => {
  assert.strictEqual(S.parse('!hazed hi', mappings, { removeCommand: false, maxChars: 300 }).spoken, '!hazed hi');
});

test('collapses whitespace, strips zero-width characters, truncates by characters', () => {
  assert.strictEqual(S.parse('!hazed  a ​  b\n c', mappings, opts).spoken, 'a b c');
  const long = S.parse('!hazed ' + 'x'.repeat(500), mappings, { removeCommand: true, maxChars: 20 });
  assert.strictEqual(Array.from(long.spoken).length, 20);
  const emoji = S.parse('!hazed ' + '\u{1F600}'.repeat(50), mappings, { removeCommand: true, maxChars: 10 });
  assert.strictEqual(Array.from(emoji.spoken).length, 10);
});

test('speed is gone: nothing about speed or format is kept, sent or offered', () => {
  ['parseSpeed', 'speedChoices', 'speechEndpoint', 'SPEED_MIN', 'SPEED_MAX', 'probeEngines', 'chooseEngine', 'probe'].forEach((k) => assert.strictEqual(S[k], undefined, k));
  ['speed', 'format', 'voiceStudioUrl'].forEach((k) => { assert.ok(!(k in S.DEFAULTS), k); assert.ok(S.PROFILE_KEYS.indexOf(k) === -1, k); });
});

test('commands: 8 characters after the "!" are fine, 9 are refused with an explanation', () => {
  assert.strictEqual(S.MAX_COMMAND_CHARS, 8);
  assert.strictEqual(S.commandProblem('abcdefgh'), '');
  assert.strictEqual(S.commandProblem('!abcdefgh'), '');            // a typed "!" is ignored, not counted twice
  const msg = S.commandProblem('abcdefghi');
  assert.match(msg, /too long\. Maximum is 8 characters\./);
  assert.strictEqual(S.commandProblem('äöüabcde'), ''); // 8 letters incl. umlauts
  assert.match(S.commandProblem('a b'), /may only contain/);
  assert.match(S.commandProblem(''), /empty/);
});

test('default message limit is 190 characters', () => {
  assert.strictEqual(S.DEFAULTS.maxChars, 190);
  const r = S.parse('!hazed ' + 'x'.repeat(400), mappings, { removeCommand: true });
  assert.strictEqual(Array.from(r.spoken).length, 190);
});

test('payload uses the per-voice model, falling back to the default; no speed, format or address is sent', () => {
  const cfg = Object.assign({}, S.DEFAULTS, { model: 'tts-1-hd' });
  const hazed = S.buildPayload(cfg, S.parse('!hazed hi', mappings, opts), { user: 'Jess', platform: 'twitch' });
  assert.deepStrictEqual(hazed, { model: 'tts-1-hd', voice: 'hazed', text: 'hi', user: 'Jess', platform: 'twitch', command: 'hazed' });
  const mao = S.buildPayload(cfg, S.parse('!mao hi', mappings, opts), {});
  assert.strictEqual(mao.model, 'tts-1');   // per-voice model override
  assert.ok(!('speed' in mao) && !('format' in mao) && !('endpoint' in mao));
});

test('speechBody: the text, the voice and the model; always WAV on the relay, so no format is sent', () => {
  const cfg = Object.assign({}, S.DEFAULTS);
  assert.deepStrictEqual(S.speechBody(cfg, { voice: 'hazed', speed: '1.1' }, 'hi'), { model: 'tts-1-hd', input: 'hi', voice: 'hazed' });
});

test('overlay URL and permission patterns', () => {
  assert.strictEqual(S.overlayUrl({ relayUrl: 'http://127.0.0.1:8787/', overlayId: 'abc' }), 'http://127.0.0.1:8787/overlay.html?id=abc');
  assert.strictEqual(S.permissionPattern('http://127.0.0.1:3900'), null);
  assert.strictEqual(S.permissionPattern('http://localhost:3900'), null);
  assert.strictEqual(S.permissionPattern('http://192.168.1.20:3900'), 'http://192.168.1.20/*');
  assert.strictEqual(S.permissionPattern('nonsense'), null);
});

test('random ids are long, unique and URL-safe', () => {
  const a = S.randomId();
  const b = S.randomId();
  assert.match(a, /^[A-Za-z0-9]{20}$/);
  assert.notStrictEqual(a, b);
});

test('update check: version comparison', () => {
  const S = require('../extension/lib/shared.js');
  assert.strictEqual(S.newerThan('v0.0.10', '0.0.9'), true);
  assert.strictEqual(S.newerThan('0.1.0', '0.0.9'), true);
  assert.strictEqual(S.newerThan('0.0.9', '0.0.9'), false);
  assert.strictEqual(S.newerThan('0.0.8', '0.0.9'), false);
  assert.strictEqual(S.newerThan('1.0', '1.0.0'), false);
  assert.strictEqual(S.newerThan('1.0-beta', '0.0.9'), false);
  assert.strictEqual(S.newerThan('', '0.0.9'), false);
  assert.strictEqual(S.newerThan('latest', '0.0.9'), false);
  assert.strictEqual(S.DEFAULTS.updateCheck, true);
});

test('settings backup: export then import gives the same settings', () => {
  const cfg = { enabled: true, relayUrl: 'http://127.0.0.1:8787/', overlayId: 'abcdefgh1234', model: 'omnivoice',
    mappings: [{ command: '!Hazed', voice: 'hazed', voiceName: 'Hazed', model: '' }, { command: 'mao', voice: 'mao-voice', model: 'tts-1' }],
    removeCommand: false, maxChars: 250, cooldownSec: 7, updateCheck: false, stats: 'not exported' };
  const doc = S.buildExport(cfg, '0.1.0');
  assert.strictEqual(doc.app, 'VoiceStudio+SimpleVoice OBS Connector');
  assert.strictEqual(doc.format, 2);
  assert.strictEqual(doc.settings.stats, undefined);
  const r = S.parseImport(JSON.stringify(doc), 'zzzzzzzzzz');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.config.overlayId, 'abcdefgh1234');
  assert.strictEqual(r.config.relayUrl, 'http://127.0.0.1:8787');
  assert.deepStrictEqual(r.config.mappings, [
    { command: 'hazed', voice: 'hazed', voiceName: 'Hazed', model: '', access: 'everyone' },
    { command: 'mao', voice: 'mao-voice', voiceName: '', model: 'tts-1', access: 'everyone' }]);
  assert.strictEqual(r.config.updateCheck, false);
  assert.strictEqual(r.config.removeCommand, false);
  // a second round gives the same thing
  assert.deepStrictEqual(S.parseImport(JSON.stringify(S.buildExport(r.config, '0.1.0')), 'x').config, r.config);
});

test('settings backup: refuses files that are not ours, accepts old files with missing keys', () => {
  assert.strictEqual(S.parseImport('nope').ok, false);
  assert.strictEqual(S.parseImport('{"a":1}').ok, false);
  assert.strictEqual(S.parseImport('[]').ok, false);
  assert.strictEqual(S.parseImport(JSON.stringify({ app: 'VoiceStudio OBS Connector', kind: 'settings', format: 99, settings: {} })).ok, false);
  assert.strictEqual(S.parseImport('x'.repeat(S.MAX_IMPORT_BYTES + 1)).ok, false);
  const r = S.parseImport(JSON.stringify({ app: 'VoiceStudio OBS Connector', kind: 'settings', format: 1, settings: { mappings: [{ command: 'a', voice: 'v' }] } }), 'keepkeepkeep');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.config.overlayId, 'keepkeepkeep');
  assert.strictEqual(r.config.maxChars, 190);
});

test('settings backup: tampered values are cleaned, not trusted', () => {
  const r = S.sanitizeConfig({ relayUrl: 'javascript:alert(1)', overlayId: '../x', model: 5, format: 'exe', speed: 99, maxChars: 1e9, cooldownSec: -3,
    mappings: [{ command: 'toolongcmd9', voice: 'v' }, { command: 'ok', voice: 'v', speed: '0.01' }, { command: 'OK', voice: 'w' }, { command: 'x', voice: '' }, 7, null, { command: 'bad cmd!', voice: 'v' }], evil: true }, 'mine12345');
  assert.strictEqual(r.config.relayUrl, 'http://127.0.0.1:8787');
  assert.strictEqual(r.config.overlayId, 'mine12345');
  assert.ok(!('format' in r.config) && !('speed' in r.config) && !('voiceStudioUrl' in r.config), 'old speed, format and VoiceStudio address are ignored');
  assert.strictEqual(r.config.maxChars, 2000);
  assert.strictEqual(r.config.cooldownSec, 0);
  assert.deepStrictEqual(r.config.mappings.map((m) => m.command), ['ok']);
  assert.ok(r.config.mappings.every((m) => !('speed' in m)));
  assert.strictEqual(r.config.evil, undefined);
  assert.ok(r.warnings.length >= 5);
  const many = S.sanitizeConfig({ mappings: Array.from({ length: 300 }, (_, i) => ({ command: 'c' + i, voice: 'v' })) });
  assert.strictEqual(many.config.mappings.length, 200);
});

// ---- 0.1.1: read all chat ----------------------------------------------------------------
const base = () => Object.assign({}, S.DEFAULTS, { readAll: true, allVoice: 'v1', allVoices: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], maxChars: 100 });

test('allLine: filters', () => {
  const c = base();
  assert.strictEqual(S.allLine(c, 'hello there').text, 'hello there');
  assert.strictEqual(S.allLine(c, '!sr foo').reason, 'bang');
  assert.strictEqual(S.allLine(c, 'look https://x.com/a').reason, 'link');
  assert.strictEqual(S.allLine(c, 'visit example.com now').reason, 'link');
  assert.strictEqual(S.allLine(c, '😂😂').reason, 'nothing-to-read');
  assert.strictEqual(S.allLine(c, 'Kappa 😂 nice').text, 'Kappa nice');
  assert.strictEqual(S.allLine(c, '   ').reason, 'empty');
  c.blockedWords = 'ass';
  assert.strictEqual(S.allLine(c, 'you ass').reason, 'blocked-word');
  assert.strictEqual(S.allLine(c, 'nice bass').ok, true);
  assert.strictEqual(S.allLine(Object.assign(c, { allIgnoreLinks: false }), 'a.com hi').ok, true);
  assert.ok(S.allLine(base(), 'x'.repeat(500)).text.length <= 100);
});

test('ignored names', () => {
  const c = base();
  assert.ok(S.isIgnoredName(c, 'Nightbot'));
  assert.ok(S.isIgnoredName(c, '@streamelements'));
  assert.ok(!S.isIgnoredName(c, 'paul'));
  assert.ok(!S.isIgnoredName(c, ''));
});

test('pickAllVoice: modes', () => {
  const c = base();
  assert.strictEqual(S.pickAllVoice(c, 'k', {}).voice, 'v1');
  c.allVoiceMode = 'random';
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(S.pickAllVoice(c, 'k', {}).voice);
  assert.deepStrictEqual([...seen].sort(), ['a', 'b', 'c']);
  c.allVoiceMode = 'perChatter';
  assert.deepStrictEqual(S.pickAllVoice(c, 'k', { k: 'b' }), { voice: 'b' });
  const as = {};
  ['t:1', 't:2', 't:3'].forEach((k) => { const p = S.pickAllVoice(c, k, as); as[k] = p.assign; });
  assert.deepStrictEqual(Object.values(as).sort(), ['a', 'b', 'c']); // spread over the pool
  assert.ok(S.pickAllVoice(c, 'k', { k: 'gone' }).assign); // voice left the pool: new pick
  c.allVoices = [];
  assert.strictEqual(S.pickAllVoice(c, 'k', {}).voice, 'v1');
});

test('names and payloads', () => {
  const c = base();
  assert.strictEqual(S.spokenName('xX_paul_1234'), 'xX paul');
  assert.strictEqual(S.spokenName('@Anna'), 'Anna');
  c.allSayName = true;
  assert.ok(S.needsName(c, 'k', null, 1000));
  assert.ok(!S.needsName(c, 'k', { key: 'k', at: 900 }, 1000));
  assert.ok(S.needsName(c, 'k', { key: 'z', at: 900 }, 1000));
  assert.ok(S.needsName(c, 'k', { key: 'k', at: 0 }, 200000));
  const plain = S.buildChatPayload(c, 'hi', 'a', { user: 'Paul', platform: 'twitch' }, false);
  assert.strictEqual(plain.kind, 'chat'); assert.strictEqual(plain.text, 'hi'); assert.ok(!plain.intro); assert.strictEqual(plain.maxQueue, 5);
  const same = S.buildChatPayload(c, 'hi', 'a', { user: 'Paul' }, true);
  assert.strictEqual(same.text, 'Paul says: hi'); assert.ok(!same.intro);
  c.allNameVoice = 'narrator';
  const two = S.buildChatPayload(c, 'hi', 'a', { user: 'Paul' }, true);
  assert.strictEqual(two.text, 'hi'); assert.deepStrictEqual([two.intro.text, two.intro.voice], ['Paul says', 'narrator']);
});

test('relay gate: protocol 4, the program it serves, and the minimum version of that program', () => {
  const vs = { kind: 'voicestudio', name: 'VoiceStudio OBS Connector Relay', version: '0.1.5', protocol: 4 };
  const sv = { kind: 'simplevoice', name: 'SimpleVoice OBS Relay', version: '1.1.0', protocol: 4 };
  assert.deepStrictEqual(S.checkRelayInfo(vs, 'voicestudio'), { ok: true, reason: '', version: '0.1.5', kind: 'voicestudio' });
  assert.strictEqual(S.checkRelayInfo(sv, 'simplevoice').ok, true);
  assert.strictEqual(S.RELAY_MIN_PROTOCOL, 4);
  assert.deepStrictEqual(S.RELAY_MIN_VERSIONS, { voicestudio: '0.1.5', simplevoice: '1.1.0' });
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, vs, { protocol: 3 }), 'voicestudio').reason, 'old', 'protocol 3 sent the secret in clear: refused');
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, vs, { version: '0.1.4' }), 'voicestudio').reason, 'old');
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, vs, { version: '0.2.0' }), 'voicestudio').ok, true);
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, sv, { version: '1.0.13' }), 'simplevoice').reason, 'old');
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, vs, { protocol: 2 }), 'voicestudio').reason, 'old');
  assert.strictEqual(S.checkRelayInfo({ version: '0.1.5', protocol: 4 }, 'voicestudio').reason, 'old', 'no kind: an older relay');
  assert.strictEqual(S.checkRelayInfo({ kind: 'other', version: '9.9.9', protocol: 4 }, 'voicestudio').reason, 'old');
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, vs, { version: 'beta' }), 'voicestudio').reason, 'old');
  assert.strictEqual(S.checkRelayInfo(null, 'voicestudio').reason, 'old');
  // the relay decides: the other program is its own answer, and the version of that program is checked first
  const other = S.checkRelayInfo(sv, 'voicestudio');
  assert.deepStrictEqual([other.ok, other.reason, other.kind], [false, 'other', 'simplevoice']);
  assert.strictEqual(S.checkRelayInfo(Object.assign({}, sv, { version: '1.0.0' }), 'voicestudio').reason, 'old');
  assert.strictEqual(S.relayGateMessage({ ok: true }), '');
});

test('pairing: states, messages and the Authorization header', () => {
  const ok = { ok: true, reason: '', kind: 'voicestudio' };
  assert.strictEqual(S.pairingState(ok, false, 0), 'nosecret');
  assert.strictEqual(S.pairingState(ok, true, 200), 'ready');
  assert.strictEqual(S.pairingState(ok, true, 401), 'badsecret');
  assert.strictEqual(S.pairingState(ok, true, 500), 'down');
  assert.strictEqual(S.pairingState({ ok: false, reason: 'down' }, true, 200), 'down');
  assert.strictEqual(S.pairingState({ ok: false, reason: 'old' }, true, 200), 'old');
  assert.strictEqual(S.pairingState({ ok: false, reason: 'other' }, true, 200), 'other');
  assert.match(S.relayGateMessage({ ok: false, reason: 'nosecret', engine: 'voicestudio' }), /not paired.*Pairing with Speechrelay.*Connect/);
  assert.match(S.relayGateMessage({ ok: false, reason: 'badsecret', engine: 'voicestudio', url: 'http://10.0.0.5:8787' }), /did not accept the pairing secret/);
  assert.match(S.relayGateMessage({ ok: false, reason: 'other', engine: 'voicestudio', kind: 'simplevoice' }), /serves SimpleVoice OBS, not VoiceStudio/);
  assert.match(S.relayGateShort({ ok: false, reason: 'nosecret' }), /Not paired/);
  assert.match(S.relayGateShort({ ok: false, reason: 'badsecret' }), /secret is wrong/);
});

test('sanitizeConfig keeps and bounds the read-all keys', () => {
  const r = S.sanitizeConfig({ readAll: true, allVoiceMode: 'bogus', maxQueue: 9999, allVoices: [{ id: 'a', name: 'A' }, { id: 'a' }, {}] }).config;
  assert.strictEqual(r.readAll, true); assert.strictEqual(r.allVoiceMode, 'fixed');
  assert.ok(r.maxQueue <= 100); assert.strictEqual(r.allVoices.length, 1);
});

test('same-voice name line never exceeds the relay limit of 2000 characters', () => {
  const c = Object.assign(base(), { allSayName: true, maxChars: 2000 });
  const p = S.buildChatPayload(c, 'x'.repeat(2000), 'a', { user: 'Paul' }, true);
  assert.ok(p.text.length <= 2000);
});

// ---- speech engine: VoiceStudio or SimpleVoice OBS (0.2.0) -------------------------------------
const svCfg = { engine: 'simplevoice', relayUrl: 'http://127.0.0.1:8787/', model: 'tts-1-hd' };
const vsCfg = Object.assign({}, svCfg, { engine: 'voicestudio' });

test('engine: default is VoiceStudio, so an old saved setup behaves exactly as before', () => {
  assert.strictEqual(S.DEFAULTS.engine, 'voicestudio');
  assert.strictEqual(S.sanitizeConfig({}).config.engine, 'voicestudio');
  assert.strictEqual(S.sanitizeConfig({ engine: 'simplevoice' }).config.engine, 'simplevoice');
  assert.strictEqual(S.sanitizeConfig({ engine: 'nonsense' }).config.engine, 'voicestudio');
  assert.strictEqual(S.sanitizeConfig({ engine: 5 }).config.engine, 'voicestudio');
  assert.strictEqual(S.engineName(vsCfg), 'VoiceStudio');
  assert.strictEqual(S.engineName(svCfg), 'SimpleVoice OBS');
  assert.strictEqual(S.engineName({}), 'VoiceStudio');
});

test('engine: VoiceStudio is reached through the relay (/vs); its model is the saved one or the command\'s own', () => {
  assert.strictEqual(S.speechBase(vsCfg), 'http://127.0.0.1:8787/vs');
  const b = S.speechBody(vsCfg, { voice: 'hazed', model: 'tts-1', speed: '1.2' }, 'hi');
  assert.deepStrictEqual(b, { model: 'tts-1', input: 'hi', voice: 'hazed' });
  assert.strictEqual(S.speechBody(vsCfg, { voice: 'hazed' }, 'hi').model, 'tts-1-hd');
});

test('engine: SimpleVoice OBS uses the relay address and its one model, whatever was saved for VoiceStudio', () => {
  assert.strictEqual(S.speechBase(svCfg), 'http://127.0.0.1:8787');
  const b = S.speechBody(svCfg, { voice: 'Heart', model: 'tts-1', speed: '0.6' }, 'hi');
  assert.deepStrictEqual(b, { model: 'omnivoice', input: 'hi', voice: 'Heart' });
  const p = S.buildPayload(svCfg, { mapping: { voice: 'Heart' }, spoken: 'hi', command: 'heart' }, {});
  assert.deepStrictEqual(Object.keys(p).sort(), ['command', 'model', 'platform', 'text', 'user', 'voice']);
  assert.strictEqual(p.model, 'omnivoice');
  // chat lines and the "Paul says" part use the same engine
  const chat = S.buildChatPayload(Object.assign({}, svCfg, { allNameVoice: 'Bella', allSayName: true }), 'hello', 'Heart', { user: 'Paul' }, true);
  assert.strictEqual(chat.model, 'omnivoice');
  assert.strictEqual(chat.intro.model, 'omnivoice');
  assert.ok(!('endpoint' in chat) && !('speed' in chat.intro));
});

test('engine: the choice survives export and import; old files without it mean VoiceStudio', () => {
  const doc = S.buildExport(Object.assign({}, S.DEFAULTS, { engine: 'simplevoice', overlayId: 'abcdefgh1234' }), '0.2.0');
  assert.strictEqual(S.parseImport(JSON.stringify(doc), 'x').config.engine, 'simplevoice');
  const old = S.parseImport(JSON.stringify({ app: 'VoiceStudio OBS Connector', kind: 'settings', format: 1, settings: { mappings: [] } }), 'keepkeepkeep');
  assert.strictEqual(old.ok, true);
  assert.strictEqual(old.config.engine, 'voicestudio');
  assert.strictEqual(S.parseImport(JSON.stringify({ app: 'Something else', kind: 'settings', format: 1, settings: {} })).ok, false);
});

test('engine: gate messages name the right program and download page', () => {
  assert.match(S.relayGateMessage({ ok: false, reason: 'down', error: 'connection refused', engine: 'simplevoice' }), /SimpleVoice OBS is not running/);
  assert.match(S.relayGateMessage({ ok: false, reason: 'old', engine: 'simplevoice', version: '1.0.13' }), /1\.1\.0 or newer/);
  assert.match(S.relayGateMessage({ ok: false, reason: 'old', engine: 'voicestudio', version: '0.1.4' }), /relay 0\.1\.5 or newer/);
  assert.match(S.relayGateMessage({ ok: false, reason: 'down', error: 'x', engine: 'voicestudio' }), /The relay is not running/);
  assert.doesNotMatch(S.relayGateMessage({ ok: false, reason: 'down', error: 'x', engine: 'voicestudio' }), /SimpleVoice OBS instead/);
  assert.strictEqual(S.relayPage('simplevoice'), 'https://github.com/eikira/SimpleVoice-OBS/releases/latest');
  assert.strictEqual(S.relayPage('voicestudio'), S.RELAY_RELEASES_PAGE);
  assert.strictEqual(S.relayGateMessage({ ok: true }), '');
});

// ---- each program keeps its own setup (sections 2, 3 and 4) ----
const mk = (c, v) => ({ command: c, voice: v, voiceName: '', model: '', access: 'everyone' });

test('profiles: a config made before two setups existed becomes the setup of the selected program', () => {
  const a = S.completeProfiles({ engine: 'voicestudio', mappings: [mk('a', 'v1')], model: 'tts-1' });
  assert.deepStrictEqual(a.profiles.voicestudio.mappings, [mk('a', 'v1')]);
  assert.strictEqual(a.profiles.voicestudio.model, 'tts-1');
  assert.deepStrictEqual(a.profiles.simplevoice.mappings, []);
  const b = S.completeProfiles({ engine: 'simplevoice', mappings: [mk('b', 'v2')] });
  assert.deepStrictEqual(b.profiles.simplevoice.mappings, [mk('b', 'v2')]);
  assert.deepStrictEqual(b.profiles.voicestudio.mappings, []);
  // no engine at all (0.1.1) = VoiceStudio
  assert.deepStrictEqual(S.completeProfiles({ mappings: [mk('c', 'v3')] }).profiles.voicestudio.mappings, [mk('c', 'v3')]);
});

test('profiles: the program in use always comes from the flat fields, the other one is kept as it was', () => {
  const stored = { engine: 'simplevoice', mappings: [mk('new', 'x')], profiles: { simplevoice: { mappings: [mk('stale', 's')] }, voicestudio: { mappings: [mk('vs', 'y')], readAll: true } } };
  const c = S.completeProfiles(stored);
  assert.deepStrictEqual(c.profiles.simplevoice.mappings, [mk('new', 'x')]);
  assert.deepStrictEqual(c.profiles.voicestudio.mappings, [mk('vs', 'y')]);
  assert.strictEqual(c.profiles.voicestudio.readAll, true);
  assert.strictEqual(c.profiles.voicestudio.maxQueue, S.DEFAULTS.maxQueue); // missing keys get defaults
  // the input is not changed
  assert.deepStrictEqual(stored.profiles.simplevoice.mappings, [mk('stale', 's')]);
});

test('profiles: export and import keep both setups apart', () => {
  const cfg = S.completeProfiles(Object.assign({}, S.DEFAULTS, { engine: 'simplevoice', overlayId: 'abcdefgh1234', mappings: [mk('sv', 'sarge')], allVoice: 'sarge' }));
  cfg.profiles.voicestudio.mappings = [mk('vs', 'alloy')];
  cfg.profiles.voicestudio.model = 'tts-1';
  const r = S.parseImport(JSON.stringify(S.buildExport(cfg, '0.2.0')), 'x');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.config.engine, 'simplevoice');
  assert.deepStrictEqual(r.config.mappings, [mk('sv', 'sarge')]);
  assert.deepStrictEqual(r.config.profiles.simplevoice.mappings, [mk('sv', 'sarge')]);
  assert.deepStrictEqual(r.config.profiles.voicestudio.mappings, [mk('vs', 'alloy')]);
  assert.strictEqual(r.config.profiles.voicestudio.model, 'tts-1');
  assert.strictEqual(r.config.profiles.simplevoice.allVoice, 'sarge');
  assert.strictEqual(r.config.profiles.voicestudio.allVoice, '');
});

test('profiles: an old export file (flat, format 1, old app name) fills the selected program only', () => {
  const doc = { app: 'VoiceStudio OBS Connector', kind: 'settings', format: 1, settings: { mappings: [mk('old', 'v')], model: 'tts-1' } };
  const r = S.parseImport(JSON.stringify(doc), 'abcdefgh1234');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.config.profiles.voicestudio.mappings, [mk('old', 'v')]);
  assert.deepStrictEqual(r.config.profiles.simplevoice.mappings, []);
});

test('profiles: broken data in the other setup is cleaned, not trusted', () => {
  const r = S.sanitizeConfig({ engine: 'voicestudio', profiles: { simplevoice: { mappings: [{ command: 'toolongcommand', voice: 'v' }, mk('ok', 'v')], speed: 99, allVoiceMode: 'x' } } }, 'abcdefgh1234');
  assert.deepStrictEqual(r.config.profiles.simplevoice.mappings, [mk('ok', 'v')]);
  assert.ok(!('speed' in r.config.profiles.simplevoice), 'an old speed is dropped');
  assert.strictEqual(r.config.profiles.simplevoice.allVoiceMode, 'fixed');
  assert.ok(r.warnings.some((w) => /SimpleVoice OBS/.test(w)));
});

test('voices: only voices that exist in VoiceStudio are offered (the 13 fixed names are not voices)', () => {
  const list = [
    { voice_id: 'alloy', id: 'alloy', name: 'Alloy', type: 'openai_alias' },
    { voice_id: 'nova', id: 'nova', name: 'Nova', type: 'openai_alias' },
    { voice_id: 'demo0001', id: 'demo0001', name: 'tits', type: 'profile' },
    { voice_id: 'p2', id: 'p2', name: 'Mao', type: 'profile' }];
  assert.deepStrictEqual(S.realVoices(list).map((v) => v.id), ['demo0001', 'p2']);
  // SimpleVoice OBS (no type), plain strings and an older VoiceStudio without types are kept
  assert.strictEqual(S.realVoices([{ id: 'Heart', name: 'Heart' }, 'x', { id: 'y' }]).length, 3);
  assert.deepStrictEqual(S.realVoices(null), []);
});

// ---- 0.3.0: voices for subscribers only (Rumble) ----------------------------------------------
const rumbleData = (over) => Object.assign({
  now: '2026-11-15T12:00:10Z', username: 'TheChannel',
  subscribers: { num_subscribers: 2, recent_subscribers: [{ username: 'SubOne' }, { username: 'subtwo' }] },
  livestreams: [{ chat: { recent_messages: [
    { text: '!hazed hello', username: 'SubOne', created_on: '2026-11-15T12:00:08Z' },
    { text: '!mao hi', username: 'Random', created_on: '2026-11-15T12:00:09Z' }] } }]
}, over || {});

test('subscribers: a mapping keeps its access, anything else becomes everyone', () => {
  const r = S.sanitizeConfig({ mappings: [{ command: 'a', voice: 'v', access: 'subs' }, { command: 'b', voice: 'v', access: 'weird' }, { command: 'c', voice: 'v' }] }, 'abcdefgh1234');
  assert.deepStrictEqual(r.config.mappings.map((m) => m.access), ['subs', 'everyone', 'everyone']);
});

test('subscribers: the key is cleaned, never exported, and an import keeps the browser\'s own key', () => {
  assert.strictEqual(S.cleanRumbleKey('https://rumble.com/-livestream-api/get-data?key=abcdEFGH1234'), 'abcdEFGH1234');
  assert.strictEqual(S.cleanRumbleKey('  abcdEFGH1234 '), 'abcdEFGH1234');
  assert.strictEqual(S.cleanRumbleKey('short'), '');
  assert.strictEqual(S.cleanRumbleKey('has space inside'), '');
  const doc = S.buildExport(Object.assign({}, S.DEFAULTS, { overlayId: 'abcdefgh1234', rumbleKey: 'abcdEFGH1234' }), '0.3.0');
  assert.strictEqual(JSON.stringify(doc).includes('abcdEFGH1234'), false);
  assert.strictEqual(S.parseImport(JSON.stringify(doc), 'x', 'ownKey12345').config.rumbleKey, 'ownKey12345');
  assert.strictEqual(S.parseImport(JSON.stringify(doc), 'x').config.rumbleKey, '');
  // a key inside a file is ignored too
  const sneaky = JSON.parse(JSON.stringify(doc)); sneaky.settings.rumbleKey = 'fileKey12345';
  assert.strictEqual(S.parseImport(JSON.stringify(sneaky), 'x', 'ownKey12345').config.rumbleKey, 'ownKey12345');
});

test('subscribers: groups: admin, subscriber, nobody', () => {
  const p = S.parseRumbleAnswer(rumbleData());
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.admin, 'thechannel');
  assert.strictEqual(S.rumbleGroup(p, 'TheChannel'), 'admin');
  assert.strictEqual(S.rumbleGroup(p, '@SubOne'), 'subscriber');
  assert.strictEqual(S.rumbleGroup(p, 'Random'), '');
  assert.strictEqual(S.rumbleGroup(p, ''), '');
  assert.strictEqual(S.rumbleGroup({ ok: false }, 'SubOne'), '');
  assert.strictEqual(S.parseRumbleAnswer({}).ok, false);
  assert.strictEqual(S.parseRumbleAnswer({ subscribers: { num_subscribers: 5 } }).ok, false);
  // only names are kept: nothing else of the answer (like the stream key) is in the result
  assert.deepStrictEqual(Object.keys(S.parseRumbleAnswer(Object.assign(rumbleData(), { stream_key: 'SECRET' }))).sort(), ['admin', 'error', 'listed', 'names', 'ok', 'total']);
});

// ---- 0.3.0: finding the relay -------------------------------------------------------------------
test('detect: the listening text', () => {
  assert.strictEqual(S.listeningText({ listening: '127.0.0.1' }), 'this PC only (127.0.0.1)');
  assert.strictEqual(S.listeningText({ listening: '192.168.1.5', adapter: 'Wi-Fi' }), '192.168.1.5 (Wi-Fi)');
  assert.strictEqual(S.listeningText({}), '');
});

test('relay gate: each relay serves one program; messages name the address and the program', () => {
  const vsRelay = { ok: true, name: 'VoiceStudio OBS Connector Relay', kind: 'voicestudio', version: '0.1.5', protocol: 4, voicestudio: 'http://127.0.0.1:3900' };
  const g = S.checkRelayInfo(vsRelay, 'simplevoice');
  assert.strictEqual(g.ok, false);
  assert.strictEqual(g.reason, 'other');
  assert.match(S.relayGateMessage(Object.assign({ engine: 'simplevoice', url: 'http://10.10.10.16:8787' }, g)), /at http:\/\/10\.10\.10\.16:8787 serves VoiceStudio, not SimpleVoice OBS/);
  assert.strictEqual(S.checkRelayInfo(vsRelay, 'voicestudio').ok, true);
  assert.strictEqual(S.checkRelayInfo({ ok: true, name: 'SimpleVoice OBS Relay', kind: 'simplevoice', version: '1.1.0', protocol: 4 }, 'simplevoice').ok, true);
  const sv = S.relayGateMessage({ ok: false, reason: 'down', error: 'no answer', engine: 'simplevoice', url: 'http://127.0.0.1:8787' });
  assert.match(sv, /did not answer at http:\/\/127\.0\.0\.1:8787/);
  assert.match(sv, /pairing code/);
  const vs = S.relayGateMessage({ ok: false, reason: 'down', error: 'no answer', engine: 'voicestudio', url: 'http://10.10.10.16:8787' });
  assert.match(vs, /did not answer at http:\/\/10\.10\.10\.16:8787/);
});

test('soundbites: a message of only known emotes is a soundbite message', () => {
  const names = ['choppa', 'Boom'];
  assert.strictEqual(S.soundbiteOnly(':choppa:', names), true);
  assert.strictEqual(S.soundbiteOnly('  :CHOPPA:   :boom: ', names), true);
  assert.strictEqual(S.soundbiteOnly(':choppa: hello', names), false);
  assert.strictEqual(S.soundbiteOnly(':unknown:', names), false);
  assert.strictEqual(S.soundbiteOnly(':choppa: :unknown:', names), false);
  assert.strictEqual(S.soundbiteOnly('', names), false);
  assert.strictEqual(S.soundbiteOnly(':choppa:', []), false);
  assert.strictEqual(S.soundbiteOnly('12:30:45', names), false);
});

// ---- emote list of a Rumble chat page ----------------------------------------------------------
const emotePage = [
  '<html><script>var other={items:[{id:1,title:"nothing"}]};</script><script>RumbleChat(',
  '"https://web7.rumble.com/chat/api", 451655570, 0,',
  '{items:[{id:849307604,title:"Testchannel Emotes",channel_id:null,max_emotes:50,channel_picture:"https://x/y.jpeg",emotes:[',
  '{name:"hello",is_subs_only:false,position:0,file:"https://x/a.png"},',
  '{name:"VIP",is_subs_only:true,position:1,file:"https://x/b.gif"},',
  '{name:"with space",is_subs_only:false,position:2,file:"https://x/c.png"}]},',
  '{id:1881816,title:"Rumble Emotes",channel_id:null,max_emotes:50,emotes:[{name:"r+rumbleheart",is_subs_only:false,position:0,file:"https://x/d.gif"}]}]},',
  '0, 0);</script></html>'
].join('\n');

test('parseEmoteGroups: reads the emote groups from a chat page, channel first, sitewide last', () => {
  const r = S.parseEmoteGroups(emotePage);
  assert.deepStrictEqual(r.groups.map((g) => [g.channel, g.sitewide, g.emotes.length]), [['Testchannel', false, 3], ['Rumble', true, 1]]);
  assert.deepStrictEqual(r.groups[0].emotes[1], { name: 'VIP', subsOnly: true, file: 'https://x/b.gif' });
  assert.strictEqual(r.groups[1].emotes[0].name, 'r+rumbleheart');
});

test('parseEmoteGroups: a page without a list, or with a broken one, gives an error and no groups', () => {
  assert.ok(S.parseEmoteGroups('<html>Just a moment...</html>').error);
  assert.ok(S.parseEmoteGroups('').error);
  assert.ok(S.parseEmoteGroups('RumbleChat({items:[{id:5,title:"x",emotes:[{name:"a",}').error);
});

test('parseEmoteGroups: quotes and braces inside strings do not confuse it', () => {
  const page = 'RumbleChat({items:[{id:1,title:"A } \\"b\\" Emotes",emotes:[{name:"x",is_subs_only:false,position:0,file:"u"}]}]})';
  const r = S.parseEmoteGroups(page);
  assert.strictEqual(r.groups[0].title, 'A } "b" Emotes');
});

test('emoteSource: which site an address is from, and the page to read', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource(' https://rumble.com/chat/popup/451655570 '))), { platform: 'rumble', url: 'https://rumble.com/chat/popup/451655570' });
  assert.strictEqual(S.emoteSource('https://www.rumble.com/v5abc-title.html').platform, 'rumble');
  const yt = 'https://www.youtube.com/live_chat?is_popout=1&v=dQw4w9WgXcQ';
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5', 'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/live_chat?v=dQw4w9WgXcQ&is_popout=1']) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource(u))), { platform: 'youtube', url: yt }, u);
  }
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource('https://www.youtube.com/@somechannel'))), { platform: 'youtube', url: '' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource('https://www.twitch.tv/somebody'))), { platform: 'twitch', url: '' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource('https://kick.com/somebody'))), { platform: 'kick', url: '' });
  for (const bad of ['', 'rumble.com/chat/popup/1', 'http://rumble.com/x', 'https://evil.com/rumble.com', 'https://rumble.com.evil.com/x', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)']) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(S.emoteSource(bad))), { platform: '', url: '' }, bad);
  }
});

test('parseYouTubeEmoji: custom emoji from the start data of a live chat page', () => {
  const data = { contents: { liveChatRenderer: { emojis: [
    { emojiId: 'UCabc/xyz1', shortcuts: [':wave:', ':hi:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'https://yt3.ggpht.com/a=s24', width: 24 }, { url: 'https://yt3.ggpht.com/a=s48', width: 48 }], accessibility: { accessibilityData: { label: 'wave' } } } },
    { emojiId: 'UCabc/xyz2', isCustomEmoji: true, image: { thumbnails: [{ url: 'https://yt3.ggpht.com/b' }], accessibility: { accessibilityData: { label: ':Cheer:' } } } },
    { emojiId: 'UCother/q', shortcuts: [':other:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'https://yt3.ggpht.com/c' }] } },
    { emojiId: 'UCabc/dup', shortcuts: [':WAVE:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'https://yt3.ggpht.com/d' }] } },
    { emojiId: '\u{1F642}', shortcuts: [':slightly_smiling_face:'], image: { thumbnails: [{ url: 'https://www.gstatic.com/x.svg' }] } },
    { emojiId: 'UCabc/bad', shortcuts: [':nourl:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'javascript:1' }] } }
  ] } } };
  const page = 'var a = 1; window["ytInitialData"] = ' + JSON.stringify(data) + ';</script>';
  const r = S.parseYouTubeEmoji(page);
  assert.ok(!r.error, r.error);
  const plain = JSON.parse(JSON.stringify(r.groups));
  assert.strictEqual(plain.length, 2);
  assert.strictEqual(plain[0].channel, 'YouTube channel UCabc');
  assert.deepStrictEqual(plain[0].emotes.map((e) => e.name), ['wave', 'Cheer']);
  assert.strictEqual(plain[0].emotes[0].file, 'https://yt3.ggpht.com/a=s48');
  assert.strictEqual(plain[1].channel, 'YouTube channel UCother');
  assert.ok(S.parseYouTubeEmoji('nothing here').error);
  assert.ok(S.parseYouTubeEmoji('ytInitialData = {"a":1};').error);
  assert.ok(S.parseYouTubeEmoji('ytInitialData = {broken').error);
});

test('soundbiteNameOk: letters, digits, - and _, and the r+ of Rumble emotes, like the relay', () => {
  for (const ok of ['hello', 'r+rumbleheart', 'A-b_9']) assert.ok(S.soundbiteNameOk(ok), ok);
  for (const bad of ['', 'with space', 'a+b', 'r+', 'x'.repeat(41)]) assert.ok(!S.soundbiteNameOk(bad), bad);
});

test('levels: the ladder, the names of the badges and the soundbite levels', () => {
  assert.deepStrictEqual(S.LEVELS.map((l) => l.id), ['everyone', 'subs', 'supporter', 'supporter-plus', 'supporter-plus-plus', 'moderator', 'admin', 'owner']);
  assert.strictEqual(S.normalizeLevel('subs'), 'subs');
  assert.strictEqual(S.normalizeLevel('nonsense'), 'everyone');
  assert.strictEqual(S.normalizeLevel(undefined), 'everyone');
  assert.strictEqual(S.badgeLevel(['whale-gray']), 2);
  assert.strictEqual(S.badgeLevel(['whale-yellow', 'verified']), 3);
  assert.strictEqual(S.badgeLevel(['Supporter++']), 4);
  assert.strictEqual(S.badgeLevel(['Supporter+']), 3);
  assert.strictEqual(S.badgeLevel(['moderator', 'whale-blue']), 5, 'the highest wins');
  assert.strictEqual(S.badgeLevel(['verified']), 0);
  assert.strictEqual(S.chatterRank([], 'admin'), 7);
  assert.strictEqual(S.chatterRank(['admin'], 'subscriber'), 6);
  assert.ok(S.levelAllows('subs', 5) && !S.levelAllows('moderator', 4) && S.levelAllows('everyone', 0));
  assert.deepStrictEqual(S.soundbiteLevels(['A', 'b'], { B: 'moderator', c: 'everyone', A: 'weird' }), { b: 'moderator' });
  assert.deepStrictEqual(S.soundbiteLevels(undefined, undefined), {});
});

test('levels: a voice keeps any known level and everything else becomes everyone', () => {
  const r = S.sanitizeConfig({ mappings: [{ command: 'a', voice: 'v', access: 'moderator' }, { command: 'b', voice: 'v', access: 'supporter-plus-plus' }, { command: 'c', voice: 'v', access: 'x' }] }, 'abcdefgh1234');
  assert.deepStrictEqual(r.config.mappings.map((m) => m.access), ['moderator', 'supporter-plus-plus', 'everyone']);
});

// Chrome refuses to load a content script that is not clean UTF-8 (a raw U+FFFF in a regular expression is
// enough: "It isn't UTF-8 encoded"). So the files the manifest lists as content scripts hold only plain ASCII.
test('content scripts: every file the manifest injects is plain ASCII', () => {
  const fs = require('fs'), path = require('path');
  const root = path.join(__dirname, '..', 'extension');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const files = new Set();
  manifest.content_scripts.forEach((cs) => cs.js.forEach((f) => files.add(f)));
  assert.ok(files.has('lib/shared.js'));
  for (const f of files) {
    const bad = fs.readFileSync(path.join(root, f)).findIndex((b) => b > 127);
    assert.strictEqual(bad, -1, f + ' has a non-ASCII character at byte ' + bad + ': write it as \\uXXXX');
  }
});

test('chat reader: the pre-filter for emote names accepts the r+ names of Rumble', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'extension', 'content', 'common.js'), 'utf8');
  const m = /var re = (\/.*\/g), m;/.exec(src);
  assert.ok(m, 'pre-filter regular expression not found');
  const re = eval(m[1]);
  assert.strictEqual(re.exec('hi :r+rumbleheart: there')[1], 'r+rumbleheart');
  re.lastIndex = 0;
  assert.strictEqual(re.exec('hello :choppa:')[1], 'choppa');
});

test('moveSoundbiteLevel moves, drops and never changes the original', () => {
  const lv = { choppa: 'subs', other: 'moderator' };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.moveSoundbiteLevel(lv, 'Choppa', 'Boom'))), { boom: 'subs', other: 'moderator' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.moveSoundbiteLevel(lv, 'choppa', ''))), { other: 'moderator' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.moveSoundbiteLevel(lv, 'nope', 'x'))), lv);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.moveSoundbiteLevel(undefined, 'a', 'b'))), {});
  assert.deepStrictEqual(lv, { choppa: 'subs', other: 'moderator' });
  assert.strictEqual(S.MAX_UPLOAD_BYTES, 50 * 1024 * 1024);
});

test('pairing code from the SimpleVoice panel is read, a damaged one is refused', () => {
  const S = require('../extension/lib/shared.js');
  // Same string as TestPairingCodeFormat in the relay tests.
  const code = 'SVOBS1-eyJhIjoiaHR0cDovLzE5Mi4xNjguMS41MDo4Nzg3IiwicyI6IjAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2NyJ9-CRT3';
  assert.deepStrictEqual(S.parsePairCode(code), { address: 'http://192.168.1.50:8787', secret: '0123456789abcdef01234567' });
  assert.strictEqual(S.parsePairCode(code.slice(0, -1) + '4'), null);
  assert.strictEqual(S.parsePairCode('0123456789abcdef01234567'), null);
});

test('recurring_subscription counts as Sub', () => {
  const S = require('../extension/lib/shared.js');
  assert.strictEqual(S.badgeLevel(['recurring_subscription']), 1);
  assert.strictEqual(S.badgeLevel(['moderator', 'recurring_subscription', 'whale-blue']), 5);
});

test('spam limits: same clip 20 s for everybody, a different clip 10 s after any clip, 0 turns off', () => {
  const S = require('../extension/lib/shared.js');
  const names = ['choppa', 'wow'], lim = S.soundbiteLimits(null);
  assert.deepStrictEqual(lim, { clip: 20, gap: 10 });
  let r = S.applyClipLimits('hi :choppa:', names, lim, null, 1000);
  assert.strictEqual(r.text, 'hi :choppa:');
  r = S.applyClipLimits(':choppa:', names, lim, r.state, 15000);            // same clip, 14 s later
  assert.strictEqual(r.text, ''); assert.deepStrictEqual(r.dropped, ['choppa']);
  r = S.applyClipLimits(':wow:', names, lim, r.state, 8000);                  // different clip, 7 s later
  assert.strictEqual(r.text, '');
  r = S.applyClipLimits('go :wow:', names, lim, r.state, 12000);              // different clip, 11 s later
  assert.strictEqual(r.text, 'go :wow:');
  r = S.applyClipLimits(':wow: :choppa:', names, lim, r.state, 40000);        // two in one message: only the first
  assert.strictEqual(r.text, ':wow:');
  const off = S.soundbiteLimits({ clip: 0, gap: '0' });
  r = S.applyClipLimits(':wow: :wow: :choppa:', names, off, null, 5);
  assert.strictEqual(r.text, ':wow: :wow: :choppa:');
  assert.deepStrictEqual(S.soundbiteLimits({ clip: 'x', gap: -5 }), { clip: 20, gap: 0 });
});

test('debug timing: merge puts the relay and OBS steps next to the extension steps; the text names the longest wait', () => {
  const local = [{ n: 5, src: 'rumble API', text: ':choppa:', why: 'sent', t: { sw: 1000, ba: 2000, bh: 2010, bs: 2020, bd: 2030, be: 2035, hv: 1 } }];
  const remote = [{ n: 5, t: { bs: 2020, rs: 2022, rb: 2023, oe: 2025, oq: 2025, oa: 2026, oh: 2040, od: 5100, op: 5101, os: 5120, oz: 6000 } }];
  const m = S.debugMerge(local, remote);
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].t.os, 5120);
  assert.strictEqual(m[0].t.bd, 2030);
  const text = S.formatDebugLog({ Extension: 'x' }, m);
  assert.match(text, /^Extension: x/);
  assert.match(text, /chat to sound started: 3120 ms/);
  assert.match(text, /longest wait: 3060 ms before "audio downloaded"/);
  assert.match(text, /in the background/);
  assert.match(text, /SOUND STARTED/);
  const noObs = S.formatDebugLog({}, S.debugMerge(local, []));
  assert.match(noObs, /no sound time from OBS/);
  assert.strictEqual(S.debugMerge(null, null).length, 0);
});

test('debug timing: relay steps are moved by the relay clock difference', () => {
  const local = [{ n: 1, src: 'x', text: 't', why: 'sent', t: { bs: 1000, bd: 1005 } }];
  const remote = [{ n: 1, t: { bs: 1000, rs: 1680, sr: 1700, sp: 2600, sd: 2700, oe: 1010 } }];
  const m = S.debugMerge(local, remote, 677);
  assert.strictEqual(m[0].t.rs, 1003);
  assert.strictEqual(m[0].t.sp, 1923);
  assert.strictEqual(m[0].t.oe, 1010, 'OBS page times are not moved');
  assert.match(S.formatDebugLog({}, m), /voice engine finished the speech/);
});

// ---- 0.3.5: Locals supporter = Sub; Rumble reader helpers ---------------------------------------------
test('levels: a Locals supporter counts as a Sub, before the supporter words are looked at', () => {
  assert.strictEqual(S.badgeLevel(['locals_supporter']), 1);
  assert.strictEqual(S.badgeLevel(['Locals Supporter']), 1);
  assert.strictEqual(S.badgeLevel(['locals']), 1);
  assert.strictEqual(S.badgeLevel(['supporter']), 2, 'a plain supporter is still the gray whale level');
  assert.strictEqual(S.badgeLevel(['locals_supporter', 'whale-blue']), 4, 'the highest still wins');
  assert.strictEqual(S.badgeLevel(['moderator', 'locals_supporter']), 5);
  assert.strictEqual(S.levelAllows('subs', S.chatterRank(['locals_supporter'], '')), true);
  assert.strictEqual(S.levelAllows('supporter', S.chatterRank(['locals_supporter'], '')), false, 'a Sub is not a whale');
});

function loadRumbleReader(pictures) {
  // pictures: what document.querySelectorAll('[data-js-emote]') finds; a function so that it can change between calls
  const vm = require('vm'), fs = require('fs'), path = require('path');
  const el = (attrs) => ({ tagName: 'IMG', getAttribute: (k) => (k in attrs ? attrs[k] : null) });
  const ctx = vm.createContext({
    document: { querySelectorAll: (sel) => (sel === '[data-js-emote]' ? pictures() : []) },
    chrome: { storage: { local: { get() {}, set() {} } }, runtime: { sendMessage() {} } },
    VSCapture: { start() {} }, self: {}, setInterval: () => 0, clearInterval() {}, Date, Object, String, Array
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'content', 'rumble.js'), 'utf8'), ctx);
  return { ctx, img: el };
}

test('rumble reader: a Locals supporter badge is read as subscriber, before the supporter words', () => {
  const { ctx } = loadRumbleReader(() => []);
  const row = (imgs, cls) => ({ classList: { contains: (c) => cls.indexOf(c) !== -1 }, querySelectorAll: () => imgs.map((a) => ({ getAttribute: (k) => a[k] || null })) });
  const badges = (imgs, cls) => Array.from(ctx.rowBadges(row(imgs, cls || [])));
  assert.deepStrictEqual(badges([{ title: 'Locals supporter', src: 'https://rumble.com/i/badges/locals_48.png' }]), ['subscriber']);
  assert.deepStrictEqual(badges([{ title: 'Locals Supporter', src: 'x/supporter_locals.png' }]), ['subscriber'], 'the word supporter must not make it a whale');
  assert.deepStrictEqual(badges([{ title: 'Supporter', src: 'x/whale_gray_48.png' }]), ['whale-gray']);
  assert.deepStrictEqual(badges([{ src: 'x/moderator_48.png' }, { src: 'x/locals_48.png' }]), ['moderator', 'subscriber']);
  assert.deepStrictEqual(badges([], ['chat-history--subscribed']), ['subscriber']);
});

test('rumble reader: a picture that is not known yet is looked up in the page again at once (at most every 2 seconds)', () => {
  let page = [];
  const { ctx, img } = loadRumbleReader(() => page);
  const pic = (file) => ({ tagName: 'IMG', getAttribute: (k) => (k === 'src' ? 'https://ugc.rumble.com/emotes/' + file : null), childNodes: [] });
  const node = (file) => ({ childNodes: [{ nodeType: 1, tagName: 'IMG', getAttribute: (k) => (k === 'src' ? 'https://ugc.rumble.com/emotes/' + file + '?v=1' : null) }] });
  const isEmote = (n) => n === 'bbc';
  assert.strictEqual(ctx.messageText(node('iw9Cc.baa.png'), isEmote), '', 'not known and not in the page: nothing is added');
  // the page now has the emote button; within 2 seconds the page is not read again
  const button = { tagName: 'BUTTON', getAttribute: (k) => (k === 'data-js-emote' ? ':bbc:' : null), querySelector: () => pic('iw9Cc.baa.png') };
  page = [button];
  assert.strictEqual(ctx.messageText(node('iw9Cc.baa.png'), isEmote), '', 'throttled: the page was read just now');
  ctx.lastRelearn = 0;   // 2 seconds later
  assert.strictEqual(ctx.messageText(node('iw9Cc.baa.png'), isEmote).trim(), ':bbc:', 'now the name is learned and the picture is turned back into :bbc:');
  void img;
});

// ---- signed calls (protocol 4): the same vectors the relays test in Go -----------------------------
const VEC_SECRET = '0123456789abcdef01234567';
const VEC_NONCE = '0123456789abcdef0123456789abcdef';

test('signedHeader gives the values both relays expect (shared test vectors)', async () => {
  assert.strictEqual(await S.signedHeader(VEC_SECRET, 'POST', 'http://127.0.0.1:8787/send?id=abc_DEF-12', new TextEncoder().encode('{"text":"hi"}'), 1733300000000, VEC_NONCE),
    'SV4 t=1733300000000 n=' + VEC_NONCE + ' s=f1ba5c1fa01bf49674db1a6e3b318ba7fe7378d8f1d3090568249f298dd940b8');
  assert.strictEqual(await S.signedHeader(VEC_SECRET, 'GET', 'http://192.168.1.5:8787/status?id=x', null, 1733300000000, VEC_NONCE),
    'SV4 t=1733300000000 n=' + VEC_NONCE + ' s=03dab118ded1d6e7ff193b7bface0257f4dbe8f65a2e8b3fe1df8ade73a0c94e', 'the host is not signed, the path and query are');
  assert.notStrictEqual(await S.signedHeader(VEC_SECRET, 'post', 'http://x/send?id=abc_DEF-12', new TextEncoder().encode('{"text":"hi"}'), 1733300000000, VEC_NONCE), undefined);
});

test('relayFetch signs, sends the signed bytes and never sends the secret itself', async () => {
  const seen = [];
  const fake = async (url, o) => { seen.push({ url, o }); return { ok: true, status: 200 }; };
  await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/send?id=a', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' }, fake);
  const h = seen[0].o.headers;
  assert.match(h.Authorization, /^SV4 t=\d+ n=[0-9a-f]{32} s=[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(seen[0]).includes(VEC_SECRET), 'the secret does not travel');
  assert.strictEqual(h['Content-Type'], 'application/json');
  assert.strictEqual(seen[0].o.body, '{"a":1}');
  // two calls never share a nonce
  await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/send?id=a', { method: 'POST', body: '{"a":1}' }, fake);
  assert.notStrictEqual(seen[1].o.headers.Authorization.split(' n=')[1].split(' ')[0], h.Authorization.split(' n=')[1].split(' ')[0]);
  // no secret: nothing is added
  await S.relayFetch('', 'http://127.0.0.1:8787/status?id=a', {}, fake);
  assert.strictEqual(seen[2].o.headers, undefined);
});

test('relayFetch signs a FormData upload over exactly the bytes it sends', async () => {
  const crypto = require('crypto');
  let sent;
  const fake = async (url, o) => { sent = o; return { ok: true, status: 200 }; };
  const fd = new FormData();
  fd.append('name', 'hello');
  fd.append('audio', new Blob([Buffer.from([1, 2, 3, 4, 5])]), 'a.wav');
  await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/v1/soundbites/add', { method: 'POST', body: fd }, fake);
  assert.ok(sent.body instanceof Uint8Array, 'the bytes that were hashed are the bytes that are sent');
  assert.match(sent.headers['Content-Type'], /^multipart\/form-data; boundary=/);
  const m = /t=(\d+) n=([0-9a-f]+) s=([0-9a-f]+)/.exec(sent.headers.Authorization);
  const text = ['SV4', 'POST', '/v1/soundbites/add', m[1], m[2], crypto.createHash('sha256').update(sent.body).digest('hex')].join('\n');
  assert.strictEqual(m[3], crypto.createHmac('sha256', VEC_SECRET).update(text).digest('hex'));
});

test('relayFetch corrects its clock once when the relay says the time is wrong, and not forever', async () => {
  S.resetClock();
  const relayNow = Date.now() + 5 * 60 * 1000;   // the relay is five minutes ahead
  let calls = 0;
  const fake = async (url, o) => {
    calls++;
    const t = Number(/t=(\d+)/.exec(o.headers.Authorization)[1]);
    if (Math.abs(t - relayNow) > 60000) return { ok: false, status: 401, json: async () => ({ ok: false, clock: true, time: relayNow }), clone() { return this; } };
    return { ok: true, status: 200 };
  };
  const res = await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/status?id=a', {}, fake);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(calls, 2, 'one refusal, one retry');
  calls = 0;
  await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/status?id=a', {}, fake);
  assert.strictEqual(calls, 1, 'the offset is remembered');
  // a relay that keeps saying "clock" is asked only twice
  S.resetClock();
  let n = 0;
  const stubborn = async () => { n++; return { ok: false, status: 401, json: async () => ({ clock: true, time: 1 }), clone() { return this; } }; };
  const r2 = await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/status?id=a', {}, stubborn);
  assert.strictEqual(r2.status, 401);
  assert.strictEqual(n, 2);
  // a plain wrong-secret 401 is not retried
  S.resetClock();
  n = 0;
  const wrong = async () => { n++; return { ok: false, status: 401, json: async () => ({ ok: false }), clone() { return this; } }; };
  await S.relayFetch(VEC_SECRET, 'http://127.0.0.1:8787/status?id=a', {}, wrong);
  assert.strictEqual(n, 1);
  S.resetClock();
});

test('relay not reachable: a refused connection says "not running", no answer says "did not answer" and names the address and the firewall', () => {
  const refused = S.relayGateMessage({ ok: false, reason: 'down', error: 'connection refused', engine: 'simplevoice', url: 'http://127.0.0.1:8787' });
  assert.match(refused, /SimpleVoice OBS is not running at http:\/\/127\.0\.0\.1:8787 \(connection refused\)/);
  assert.doesNotMatch(refused, /firewall/);
  const silent = S.relayGateMessage({ ok: false, reason: 'down', error: 'no answer', engine: 'voicestudio', url: 'http://192.168.1.20:8787' });
  assert.match(silent, /The relay did not answer at http:\/\/192\.168\.1\.20:8787/);
  assert.match(silent, /firewall/);
  assert.match(silent, /Listening address/);
});
