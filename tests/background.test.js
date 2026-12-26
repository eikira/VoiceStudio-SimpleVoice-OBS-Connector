'use strict';
// Runs background.js in a small fake browser (no Chrome needed): the subscriber check and the soundbites.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require(path.join(__dirname, '..', 'extension', 'lib', 'shared.js'));
const vm = require('vm');

const dir = path.join(__dirname, '..', 'extension');

function make(cfgPatch, opts) {
  opts = opts || {};
  const store = {
    local: { config: Object.assign({ enabled: true, overlayId: 'abc', relayUrl: 'http://127.0.0.1:8787', engine: 'simplevoice', cooldownSec: 0,
      mappings: [{ command: 'sub', voice: 'anna', access: 'subs' }, { command: 'all', voice: 'bob' }] }, cfgPatch || {}) },
    session: {}
  };
  if (opts.dbgOn) store.local.dbgOn = true;
  if (!opts.noSecret) store.local.sbPairSecret = opts.secret || 'secretsecretsecretsecret12';
  store.local.sbLimits = opts.limits || { clip: 0, gap: 0 };   // the other tests send clips quickly; the limits have their own test
  const area = (n) => ({
    get: async (k) => { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (store[n][x] !== undefined) o[x] = store[n][x]; }); return o; },
    set: async (o) => { Object.assign(store[n], o); }
  });
  let listener, installedFn;
  const posts = [];
  const calls = [];   // [{ url, auth }] every call to the relay
  let relaySecret = 'secretsecretsecretsecret12';
  let n2 = 0;
  const typed = []; // what the chat bot asked a chat page to type
  let roleCalls = 0;
  const styleCalls = [];
  const rolePlatforms = [];
  const urlState = { global: 'abc00000000', ids: { rumble: 'r1aaaaaaaa', youtube: 'y1aaaaaaaa', twitch: 't1aaaaaaaa', kick: 'k1aaaaaaaa' }, taken: false };
  const chrome = {
    storage: { local: area('local'), session: area('session'), onChanged: { addListener() {} } },
    runtime: { id: 'x', onMessage: { addListener: (f) => { listener = f; } }, onInstalled: { addListener: (f) => { installedFn = f; } }, onStartup: { addListener() {} }, getManifest: () => ({ version: '0' }) },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} }, scripting: {}, tabs: { onUpdated: { addListener() {} }, query: async () => [],
      sendMessage: async (tab, msg, o) => { typed.push({ tab, msg, frame: o.frameId }); return opts.typeResult ? opts.typeResult(msg) : { ok: true }; } },
    permissions: { contains: async () => true }
  };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  // What the relay does: recompute the signature over the call it got.
  const nodeCrypto = require('crypto');
  function signedWith(auth, o, url, secret) {
    const m = /^SV4 t=(\d+) n=([0-9a-f]{16,64}) s=([0-9a-f]{64})$/.exec(auth || '');
    if (!m) return false;
    const u = new URL(url);
    const body = o.body === undefined ? '' : o.body;
    const text = ['SV4', (o.method || 'GET').toUpperCase(), u.pathname + u.search, m[1], m[2], nodeCrypto.createHash('sha256').update(body).digest('hex')].join('\n');
    return nodeCrypto.createHmac('sha256', secret).update(text).digest('hex') === m[3];
  }
  async function fetch(url, o) {
    const auth = o && o.headers && o.headers.Authorization;
    if (url.startsWith('http://127.0.0.1:8787')) calls.push({ url, auth, body: o && o.body });
    const isSv = (store.local.config.engine || 'voicestudio') === 'simplevoice';
    if (url.endsWith('/info')) return ok(Object.assign({ name: isSv ? 'SimpleVoice OBS Relay' : 'VoiceStudio OBS Connector Relay', kind: isSv ? 'simplevoice' : 'voicestudio', version: isSv ? '1.1.0' : '0.1.5', protocol: 5 }, opts.info || {}));
    if (url.startsWith('http://127.0.0.1:8787') && !url.endsWith('/info') && !signedWith(auth, o, url, relaySecret)) return { ok: false, status: 401, json: async () => ({ ok: false }) };
    if (url.endsWith('/v1/alerts/chatname') || url.includes('/v1/credits/') || url.includes('/v1/emoji/')) return ok({ ok: true });
    if (url.endsWith('/v1/chat/style')) { styleCalls.push(JSON.parse(o.body)); return ok({ ok: true }); }
    if (url.includes('/status')) return ok({ ok: true, listeners: 1 });
    if (url.endsWith('/vs/health')) return opts.voiceDown ? { ok: false, status: 502, json: async () => ({}) } : ok({ status: 'healthy' });
    if (url.endsWith('/v1/soundbites')) { if (opts.clipsDown) throw new Error('down'); return ok({ soundbites: opts.clips || [] }); }
    if (url.endsWith('/v1/roles/check')) {
      roleCalls++;
      rolePlatforms.push(JSON.parse(o.body).platform);
      if (opts.rolesDown) return { ok: false, status: 404, json: async () => ({}) };
      const who = JSON.parse(o.body).user.toLowerCase();
      const roles = opts.roles || { subone: 'sub', subtwo: 'sub', thechannel: 'owner' };
      const r = roles[who];
      return ok({ ok: true, known: opts.rolesKnown !== false, subscriber: r === 'sub', owner: r === 'owner' });
    }
    if (url.includes('/v1/alerts/')) {
      const ent = (id, path) => ({ id, url: 'http://127.0.0.1:8787' + path + '?id=' + id, connected: 0 });
      const reply = () => ok({ ok: true, global: ent(urlState.global, '/overlay.html'), platforms: Object.fromEntries(Object.keys(urlState.ids).map((k) => [k, ent(urlState.ids[k], '/alerts')])) });
      if (url.endsWith('/v1/alerts/adopt')) { const id = JSON.parse(o.body).id; if (!urlState.taken) { urlState.global = id; urlState.taken = true; } return reply(); }
      if (url.endsWith('/v1/alerts/newid')) { const w = JSON.parse(o.body).which, id = 'new' + String(++n2).padStart(8, '0'); if (w === 'global') { urlState.global = id; urlState.taken = true; } else urlState.ids[w] = id; return reply(); }
      return reply();
    }
    if (url.includes('/v1/follows')) return opts.follows ? ok(opts.follows(url)) : { ok: false, status: 404, json: async () => ({}) };
    if (url.includes('/send')) { posts.push(JSON.parse(o.body)); return ok({ ok: true, listeners: 1 }); }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  const ctx = vm.createContext({ chrome, fetch, self: {}, crypto: require('crypto').webcrypto, TextEncoder, Uint8Array, ArrayBuffer, Response, FormData, Blob, console, setTimeout, clearTimeout, AbortController, Promise, Date, Map, Array, Object, JSON, String, Number, Math, URL });
  vm.runInContext(fs.readFileSync(path.join(dir, 'lib', 'emoji.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'lib', 'chatmaker.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'lib', 'bot.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'lib', 'shared.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'background.js'), 'utf8'), ctx);
  let n = 0;
  const chat = (platform, user, text, badges) => new Promise((r) => listener({ type: 'chat', platform, user, text, badges, id: String(++n) }, { id: 'x' }, r));
  const lastError = () => (store.session.stats && store.session.stats.lastError) || '';
  const status = async (platform) => { listener({ type: 'chatstatus', platform, listening: true, seen: 0, last: '' }, { id: 'x', tab: { id: 1 }, frameId: 0 }, () => {}); };
  return { typed, listener: (m, s, r) => listener(m, s, r), chat, status, posts, calls, setRelaySecret: (v) => { relaySecret = v; }, lastError, installed: () => installedFn(), roleCalls: () => roleCalls, rolePlatforms, urlState, store, styleCalls };
}

test('subscribers-only voice: subscriber and admin are read, others are refused with a reason', async () => {
  const h = make();
  await h.chat('rumble', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 1);
  await h.chat('rumble', 'Random', '!sub hello');
  assert.strictEqual(h.posts.length, 1);
  assert.match(h.lastError(), /Random is not allowed/);
  await h.chat('rumble', 'thechannel', '!sub hi there');
  assert.strictEqual(h.posts.length, 2, 'the admin, written in other letters');
  await h.chat('rumble', 'Random', '!all hello');
  assert.strictEqual(h.posts.length, 3, 'a voice for everyone does not check anything');
  assert.strictEqual(h.roleCalls(), 3, 'the relay is asked once per name');
  await h.chat('rumble', 'SubOne', '!sub again');
  assert.strictEqual(h.roleCalls(), 3, 'a name asked within 30 s is not asked again');
});

test('subscribers-only voice: every platform is asked by name; an unknown answer and an old relay say why', async () => {
  let h = make();
  await h.chat('twitch', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 1, 'the relay checks a Twitch subscriber with the Twitch API');
  await h.chat('youtube', 'SubOne', '!sub hello');
  await h.chat('kick', 'Random', '!sub hello');
  assert.strictEqual(h.posts.length, 2);
  assert.match(h.lastError(), /Random is not allowed/);
  assert.deepStrictEqual(h.rolePlatforms, ['twitch', 'youtube', 'kick'], 'the platform goes along, and a name is remembered per platform');
  h = make({}, { rolesKnown: false });
  await h.chat('rumble', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /SubOne is not allowed/);
  h = make({}, { rolesDown: true });
  await h.chat('rumble', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 0, 'an old relay (no role check) means "not verified"');
  h = make({}, { info: { protocol: 4 } });
  await h.chat('rumble', 'SubOne', '!sub hello', ['subscriber']);
  assert.strictEqual(h.posts.length, 1, 'the badge from the chat page still works with a protocol 4 relay');
  assert.strictEqual(h.roleCalls(), 0, 'a protocol 4 relay is never asked');
});

test('soundbites: a message of only known emotes is sent, anything else stays as before', async () => {
  const h = make({}, { clips: [{ name: 'choppa' }] });
  await h.chat('rumble', 'a', '!all first');   // learns the clip names on the first message
  const before = h.posts.length;
  await h.chat('rumble', 'b', ':choppa:');
  assert.strictEqual(h.posts.length, before + 1);
  assert.strictEqual(h.posts[h.posts.length - 1].text, ':choppa:');
  await h.chat('rumble', 'c', 'hello :choppa:');   // text and a clip, read-all is off: the clip plays, the text does not
  assert.strictEqual(h.posts.length, before + 2);
  assert.strictEqual(h.posts[h.posts.length - 1].text, ':choppa:');
  await h.chat('rumble', 'd', ':other:');
  assert.strictEqual(h.posts.length, before + 2);
  await h.chat('rumble', 'e', '!all hello :choppa: friend');
  assert.strictEqual(h.posts[h.posts.length - 1].text, 'hello :choppa: friend');
});

test('soundbites: with the VoiceStudio relay there is no clip list and nothing changes', async () => {
  const h = make({ engine: 'voicestudio' }, { clips: [{ name: 'choppa' }] });
  await h.chat('rumble', 'b', ':choppa:');
  assert.strictEqual(h.posts.length, 0);
});

// ---- 0.3.2 beta: emote with text, who may use a clip, the chat from the Rumble API -------------------------
const clipsNein = [{ name: 'nein' }, { name: 'BobRoss' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('text and a soundbite emote on one line plays the clip, and "Read all chat" off does not read the text', async () => {
  const h = make({}, { clips: clipsNein });
  await h.chat('rumble', 'Someone', 'hello everyone :nein: and bye');
  assert.strictEqual(h.posts.length, 1);
  assert.match(JSON.stringify(h.posts[0]), /:nein:/);
  assert.ok(!/hello everyone/.test(JSON.stringify(h.posts[0])), 'the text is not read');
  await h.chat('rumble', 'Someone', 'just text, no emote');
  assert.strictEqual(h.posts.length, 1);
});

test('a clip name that is not in the list yet is looked up again, and a failed lookup keeps the old list', async () => {
  const clips = [{ name: 'nein' }];
  const h = make({}, { clips });
  await h.chat('rumble', 'A', ':nein:');
  assert.strictEqual(h.posts.length, 1);
  clips.push({ name: 'newone' });
  await sleep(3100);
  await h.chat('rumble', 'B', 'text :newone:');
  assert.strictEqual(h.posts.length, 2, 'the new clip was found at once');
  const g = make({}, { clips: [{ name: 'nein' }], clipsDown: true });
  await g.chat('rumble', 'A', ':nein:');
  assert.strictEqual(g.posts.length, 0, 'no list known yet, nothing to play');
});

test('a soundbite for subscribers only: subscribers and admin play it, others lose only that emote', async () => {
  const h = make({}, { clips: clipsNein });
  h.store.local.sbSubsOnly = ['nein'];
  await h.chat('rumble', 'Random', ':nein:');
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /Random is not allowed/);
  await h.chat('rumble', 'Random', 'hi :nein: :BobRoss:');
  assert.strictEqual(h.posts.length, 1);
  assert.match(JSON.stringify(h.posts[0]), /:BobRoss:/);
  assert.ok(!/:nein:/.test(JSON.stringify(h.posts[0])), 'the restricted clip was dropped');
  await h.chat('rumble', 'SubOne', ':nein:');
  assert.strictEqual(h.posts.length, 2);
  await h.chat('rumble', 'x', ':nein: again', );
  await h.chat('twitch', 'Random', ':nein:');
  assert.match(h.lastError(), /Random is not allowed/);
});

test('Rumble: the page reader triggers clips and commands; the relay role check is the extra check for levels', async () => {
  const h = make({}, { clips: clipsNein });
  const r = await h.chat('rumble', 'Plain', ':BobRoss:');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(h.posts.length, 1);
  await h.chat('rumble', 'SubOne', '!sub hello', []);
  assert.strictEqual(h.posts.length, 2, 'no badge on the page, but the relay knows a subscriber');
  const sent = h.calls.filter((c) => /roles\/check/.test(c.url));
  assert.strictEqual(sent.length, 1);
  assert.ok(/^SV4 /.test(sent[0].auth), 'the role check is signed');
});

test('Rumble: the same user and text twice within 3 seconds is read once', async () => {
  const h = make({}, { clips: clipsNein });
  await h.chat('rumble', 'Plain', '!all same line');
  await h.chat('rumble', 'Plain', '!all same line');
  assert.strictEqual(h.posts.length, 1);
  await h.chat('rumble', 'Plain', '!all another line');
  assert.strictEqual(h.posts.length, 2);
  await h.chat('rumble', 'Other', '!all same line');
  assert.strictEqual(h.posts.length, 3, 'another user is not a duplicate');
});

// ---- permission levels --------------------------------------------------------------------------
test('levels: a voice for moderators is read for moderators, admins and the channel owner, not for subscribers or whales', async () => {
  const h = make({ mappings: [{ command: 'mod', voice: 'anna', access: 'moderator' }] });
  await h.chat('rumble', 'SubOne', '!mod hi', ['subscriber']);
  await h.chat('rumble', 'Whale', '!mod hi', ['whale-blue']);
  await h.chat('rumble', 'Nobody', '!mod hi', []);
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /is for "Moderators and above"/);
  await h.chat('rumble', 'Mo', '!mod one', ['moderator']);
  await h.chat('rumble', 'Ad', '!mod two', ['verified', 'admin']);
  assert.strictEqual(h.posts.length, 2);
});

test('levels: the Rumble lists still count (subscriber list for Sub, the channel owner for every level)', async () => {
  const h = make({ mappings: [{ command: 'sub', voice: 'anna', access: 'subs' }, { command: 'own', voice: 'anna', access: 'owner' }, { command: 'wh', voice: 'anna', access: 'supporter' }] });
  await h.chat('rumble', 'SubOne', '!sub a', []);
  assert.strictEqual(h.posts.length, 1, 'on the list, without a badge');
  await h.chat('rumble', 'SubOne', '!wh a', []);
  assert.strictEqual(h.posts.length, 2, 'a paid subscriber is above the supporters');
  await h.chat('rumble', 'Whale', '!wh a', ['whale-yellow']);
  await h.chat('rumble', 'Whale2', '!wh b', ['whale-blue']);
  assert.strictEqual(h.posts.length, 4, 'every whale reaches the supporter level');
  await h.chat('rumble', 'Mo', '!own a', ['moderator']);
  assert.strictEqual(h.posts.length, 4, 'a moderator is not the channel owner');
  await h.chat('rumble', 'Ad', '!own a', ['admin']);
  assert.strictEqual(h.posts.length, 5, 'the admin badge (crown) is the channel owner');
  await h.chat('rumble', 'theChannel', '!own a', []);
  assert.strictEqual(h.posts.length, 6, 'the relay knows the owner too');
});

test('levels: a whale cannot use a command for "Subscribers and above" (the blue whale case); paid subscribers can', async () => {
  const h = make({ mappings: [{ command: 'adolf', voice: 'anna', access: 'subs' }] });
  await h.chat('rumble', 'BigWhale', '!adolf hi', ['whale-blue']);
  await h.chat('rumble', 'Show', '!adolf hi', ['verified', 'whale-yellow']);
  await h.chat('rumble', 'Gray', '!adolf hi', ['whale-gray']);
  assert.strictEqual(h.posts.length, 0, 'no whale gets through');
  assert.match(h.lastError(), /is for "Subscribers and above/);
  await h.chat('rumble', 'Junk', '!adolf a', ['subscriber', 'whale-gray']);
  await h.chat('rumble', 'Hazed', '!adolf b', ['verified', 'subscriber', 'whale-yellow']);
  await h.chat('rumble', 'Mrs', '!adolf c', ['moderator', 'subscriber', 'whale-blue']);
  await h.chat('rumble', 'Clear', '!adolf d', ['verified', 'admin', 'whale-blue']);
  assert.strictEqual(h.posts.length, 4);
});

test('levels: a whale cannot use a soundbite for "Subscribers and above"; a paid subscriber can', async () => {
  const h = make({}, { clips: clipsNein });
  h.store.local.sbLevels = { nein: 'subs' };
  await h.chat('rumble', 'BigWhale', ':nein:', ['whale-blue']);
  assert.strictEqual(h.posts.length, 0);
  await h.chat('rumble', 'Junk', ':nein:', ['subscriber', 'whale-gray']);
  assert.strictEqual(h.posts.length, 1);
});

test('levels: a soundbite can have its own level, and a level of everyone cancels the old subscriber list', async () => {
  const h = make({}, { clips: clipsNein });
  h.store.local.sbLevels = { nein: 'supporter-plus' }; // an old saved level reads as the supporter level
  await h.chat('rumble', 'a', ':nein:', ['verified']);
  assert.strictEqual(h.posts.length, 0);
  await h.chat('rumble', 'b', ':nein:', ['whale-yellow']);
  assert.strictEqual(h.posts.length, 1);
  h.store.local.sbSubsOnly = ['nein', 'BobRoss'];
  h.store.local.sbLevels = { nein: 'everyone' };
  await h.chat('rumble', 'c', ':nein: hi :BobRoss:', []);
  assert.match(JSON.stringify(h.posts[h.posts.length - 1]), /:nein:/);
  assert.ok(!/:BobRoss:/.test(JSON.stringify(h.posts[h.posts.length - 1])), 'BobRoss is still subscribers only');
});

test('emotelist: a Rumble page opened by Settings hands its emote list over, kept with the tab it came from', async () => {
  const h = make();
  const send = (m, sender) => new Promise((r) => h.listener(m, sender, r));
  const groups = [{ title: 'X Emotes', channel: 'X', sitewide: false, emotes: [{ name: 'hello', subsOnly: true, file: 'https://x/a.png', evil: '<b>' }, { name: '' }] }];
  const ok = await send({ type: 'emotelist', groups }, { id: 'x', tab: { id: 7 } });
  assert.strictEqual(ok.ok, true);
  const got = h.store.local.emoteList;
  assert.strictEqual(got.tab, 7);
  assert.strictEqual(JSON.stringify(got.groups[0].emotes), JSON.stringify([{ name: 'hello', subsOnly: true, file: 'https://x/a.png' }]), 'only plain fields, no empty names');
  assert.strictEqual((await send({ type: 'emotelist', groups }, { id: 'x' })).ok, false, 'without a tab it is refused');
  assert.strictEqual((await send({ type: 'emotelist', groups: [] }, { id: 'x', tab: { id: 8 } })).ok, false);
});

test('soundbite spam limits: the same clip waits for everybody, a different clip waits after any clip', async () => {
  const h = make({}, { clips: [{ name: 'choppa' }, { name: 'wow' }], limits: { clip: 20, gap: 10 } });
  await h.chat('rumble', 'a', '!all first');
  const before = h.posts.length;
  await h.chat('rumble', 'b', ':choppa:');
  assert.strictEqual(h.posts.length, before + 1);
  await h.chat('rumble', 'c', ':choppa:');        // another chatter, same clip, right away
  await h.chat('rumble', 'd', ':wow:');           // different clip, right away
  assert.strictEqual(h.posts.length, before + 1);
});

test('debug timing: off keeps nothing and sends no "dbg"; on logs each emote with steps and sends "dbg" to the relay', async () => {
  const clips = [{ name: 'choppa' }];
  let h = make({}, { clips });
  await h.chat('rumble', 'Random', ':choppa:');
  assert.strictEqual(h.posts.length, 1);
  assert.strictEqual(h.posts[0].dbg, undefined, 'off: nothing added');
  assert.strictEqual(h.store.local.dbgLog, undefined, 'off: nothing kept');

  h = make({}, { clips, dbgOn: true });
  await h.chat('rumble', 'Random', 'hello without emote'); // not an emote or a command: not logged
  await h.chat('rumble', 'Random', ':choppa:');
  await h.chat('rumble', 'Random', ':choppa:'); // same text again: the duplicate check or limit may drop it; either way it is logged
  const log = h.store.local.dbgLog;
  assert.ok(log.length >= 2 && log.length <= 3, 'logged: ' + log.length);
  const first = log.find((r) => r.why === 'sent');
  assert.ok(first, 'one message was sent');
  ['sw', 'ba', 'bh', 'bc', 'bl', 'bq', 'bn', 'br', 'bs', 'bd', 'be'].forEach((k) => assert.ok(first.t[k] > 0, 'step ' + k));
  assert.ok(first.t.bh >= first.t.ba && first.t.bs >= first.t.bh && first.t.be >= first.t.bd);
  const sent = h.posts.find((p) => p.dbg);
  assert.strictEqual(sent.dbg.n, first.n, 'the relay gets the same number');
  assert.ok(sent.dbg.t.bs > 0 && sent.dbg.t.be === undefined);
  assert.ok(!JSON.stringify(log).includes('Random'), 'no chatter names in the log');
  assert.ok(log.every((r) => r.text.length <= 60));
});

test('debug timing: a dropped message says why', async () => {
  const h = make({ cooldownSec: 30 }, { clips: [{ name: 'choppa' }], dbgOn: true });
  await h.chat('twitch', 'A', '!all one');
  await h.chat('twitch', 'A', '!all two');
  const log = h.store.local.dbgLog;
  assert.strictEqual(log.length, 2);
  assert.strictEqual(log[0].why, 'sent');
  assert.match(log[1].why, /cooldown/);
});

// ---- 0.3.5: the pairing secret ---------------------------------------------------------------------------
test('pairing: every call to the relay except /info carries the secret, and /info does not need it', async () => {
  const h = make({}, { clips: clipsNein });
  await h.chat('rumble', 'a', '!all first');
  await h.chat('rumble', 'b', ':nein:');
  assert.ok(h.posts.length >= 1);
  const asked = h.calls.filter((c) => !/\/info$/.test(c.url));
  assert.ok(asked.length >= 3, 'status, soundbites and send were called: ' + JSON.stringify(h.calls));
  asked.forEach((c) => assert.match(c.auth, /^SV4 t=\d+ n=[0-9a-f]{32} s=[0-9a-f]{64}$/, c.url));
  h.calls.filter((c) => /\/info$/.test(c.url)).forEach((c) => assert.strictEqual(c.auth, undefined, '/info is open: no secret goes along'));
});

test('pairing: without a secret nothing is sent and the popup is told why', async () => {
  const h = make({}, { noSecret: true, clips: clipsNein });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0);
  const g = await new Promise((r) => h.listener({ type: 'relaycheck', force: true }, { id: 'x' }, r));
  assert.strictEqual(g.gate.ok, false);
  assert.strictEqual(g.gate.reason, 'nosecret');
  assert.match(h.calls.map((c) => c.url).join(' '), /\/info/);
  assert.ok(!h.calls.some((c) => /\/send|\/v1\/soundbites/.test(c.url)), 'no secret, no call that needs one');
});

test('pairing: a secret the relay does not know blocks speech (reason badsecret)', async () => {
  const h = make({}, { secret: 'a-wrong-secret-a-wrong-secret' });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0);
  const g = await new Promise((r) => h.listener({ type: 'relaycheck', force: true }, { id: 'x' }, r));
  assert.strictEqual(g.gate.reason, 'badsecret');
  assert.match(g.gate.url, /127\.0\.0\.1:8787/);
});

test('pairing: the relay decides the program: the other one blocks speech, an old protocol or version too', async () => {
  let h = make({ engine: 'voicestudio' }, { info: { kind: 'simplevoice', name: 'SimpleVoice OBS Relay', version: '1.1.0' } });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0);
  let g = await new Promise((r) => h.listener({ type: 'relaycheck', force: true }, { id: 'x' }, r));
  assert.strictEqual(g.gate.reason, 'other');
  assert.strictEqual(g.gate.kind, 'simplevoice');
  h = make({}, { info: { protocol: 2 } });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0);
  h = make({}, { info: { version: '1.0.13' } });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0, 'SimpleVoice OBS below 1.1.0');
  h = make({ engine: 'voicestudio' }, { info: { version: '0.1.4' } });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 0, 'relay below 0.1.5');
  h = make({ engine: 'voicestudio' });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 1, 'relay 0.1.5, protocol 4, right program, right secret');
});

test('payload: no speed, no format, no endpoint go to the relay', async () => {
  const h = make({ engine: 'voicestudio', mappings: [{ command: 'all', voice: 'bob', speed: '1.2', model: 'tts-1' }] });
  await h.chat('rumble', 'a', '!all hello');
  assert.strictEqual(h.posts.length, 1);
  const p = h.posts[0];
  ['speed', 'format', 'endpoint'].forEach((k) => assert.ok(!(k in p), k + ' is gone: ' + JSON.stringify(p)));
  assert.strictEqual(p.model, 'tts-1', 'a model set for one command is kept');
  assert.strictEqual(p.voice, 'bob');
});

test('a Locals supporter counts as a Sub in the level check', async () => {
  const h = make({ mappings: [{ command: 'sub', voice: 'anna', access: 'subs' }] }, { roles: {} });
  await h.chat('rumble', 'Loc', '!sub hi', ['locals_supporter']);
  assert.strictEqual(h.posts.length, 1);
});

test('pairing: when the relay\'s secret changes, the first refused message makes the next one check again, and nothing more is sent', async () => {
  const h = make({});
  await h.chat('rumble', 'a', '!all one');
  assert.strictEqual(h.posts.length, 1);
  h.setRelaySecret('a-new-secret-a-new-secret-1');   // reset on the relay
  const sends = () => h.calls.filter((c) => /\/send/.test(c.url)).length;
  await h.chat('rumble', 'a', '!all two');           // the cached check still says ready: the relay refuses (401)
  assert.match(h.lastError(), /401/);
  const after = sends();
  await h.chat('rumble', 'b', '!all three');         // checked again: the secret is wrong, so nothing is sent
  assert.strictEqual(sends(), after, 'no further send with a secret the relay does not know');
  assert.strictEqual(h.posts.length, 1, 'only the first message was delivered');
});

test('OBS addresses: the first connection keeps the extension\'s own ID; New ID follows the relay', async () => {
  const h = make();
  const answer = await new Promise((r) => h.listener({ type: 'obsurls', force: true }, { id: 'x' }, r));
  assert.strictEqual(answer.ok, true);
  assert.strictEqual(answer.urls.global.id, 'abc', 'the relay adopted the ID the extension already used');
  assert.strictEqual(Object.keys(answer.urls.platforms).join(), 'rumble,youtube,twitch,kick');
  assert.ok(h.store.local.obsUrls, 'the last list is kept');
  assert.ok(h.calls.filter((c) => /v1\/alerts/.test(c.url)).every((c) => /^SV4 /.test(c.auth)), 'every address call is signed');
  const nw = await new Promise((r) => h.listener({ type: 'obsnewid', which: 'global' }, { id: 'x' }, r));
  assert.strictEqual(nw.ok, true);
  assert.notStrictEqual(nw.urls.global.id, 'abc');
  assert.strictEqual(h.store.local.config.overlayId, nw.urls.global.id, 'the extension uses the new global ID');
  const keepGlobal = nw.urls.global.id;
  const pl = await new Promise((r) => h.listener({ type: 'obsnewid', which: 'kick' }, { id: 'x' }, r));
  assert.ok(pl.ok);
  assert.strictEqual(pl.urls.global.id, keepGlobal, 'a new platform address leaves the global one');
  assert.notStrictEqual(pl.urls.platforms.kick.id, 'k1aaaaaaaa');
  assert.strictEqual(h.store.local.config.overlayId, keepGlobal);
});

test('OBS addresses: VoiceStudio has one address, an old SimpleVoice OBS gets a clear message', async () => {
  let h = make({ engine: 'voicestudio' });
  let a = await new Promise((r) => h.listener({ type: 'obsurls' }, { id: 'x' }, r));
  assert.strictEqual(a.ok, true);
  assert.match(a.urls.global.url, /overlay\.html\?id=abc$/);
  assert.strictEqual(JSON.stringify(a.urls.platforms), '{}');
  h = make({}, { info: { protocol: 4 } });
  a = await new Promise((r) => h.listener({ type: 'obsurls', force: true }, { id: 'x' }, r));
  assert.strictEqual(a.ok, false);
  assert.match(a.error, /too old/);
});

test('an update from an older version removes the Rumble key that was saved in the browser', async () => {
  const h = make({ rumbleKey: 'oldkey-oldkey-12345' });
  assert.strictEqual(h.store.local.config.rumbleKey, 'oldkey-oldkey-12345');
  await h.installed();
  assert.strictEqual('rumbleKey' in h.store.local.config, false);
});

// ---- chat structure: the loader result and the structure logger ----------------------------------------------
const send = (h, msg, sender) => new Promise((r) => { const back = h.listener(msg, Object.assign({ id: 'x' }, sender || {}), r); if (back !== true) setTimeout(() => r(undefined), 50); });

test('structure loader: a chat page report is kept with its tab, cleaned, and only from a tab', async () => {
  const h = make();
  await send(h, { type: 'structreport', platform: 'rumble', rows: 5, items: [{ part: 'name', detail: 'found' }, { part: 'roles', detail: 'UNKNOWN badge', odd: true }, { part: 'nope', detail: 'x' }] }, { tab: { id: 7 } });
  const c = h.store.local.structCheck;
  assert.strictEqual(c.tab, 7);
  assert.strictEqual(c.platform, 'rumble');
  assert.strictEqual(c.rows, 5);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(c.items)), [{ platform: 'rumble', part: 'name', detail: 'found', odd: false }, { platform: 'rumble', part: 'roles', detail: 'UNKNOWN badge', odd: true }]);
  delete h.store.local.structCheck;
  await send(h, { type: 'structreport', platform: 'rumble', rows: 5, items: [{ part: 'name', detail: 'found' }] });
  assert.strictEqual(h.store.local.structCheck, undefined, 'not from a tab: not kept');
  await send(h, { type: 'structreport', platform: 'mars', rows: 5, items: [{ part: 'name', detail: 'found' }] }, { tab: { id: 7 } });
  assert.strictEqual(h.store.local.structCheck, undefined, 'unknown platform: not kept');
});

test('structure logger: writes only while switched on, and two pages at once both count', async () => {
  const h = make();
  const item = { part: 'roles', detail: 'moderator <- x', n: 2 };
  await send(h, { type: 'structlog', platform: 'rumble', items: [item] }, { tab: { id: 1 } });
  assert.strictEqual(h.store.local.structLog, undefined, 'off: nothing is written');
  h.store.local.structOn = true;
  await Promise.all([
    send(h, { type: 'structlog', platform: 'rumble', items: [item] }, { tab: { id: 1 } }),
    send(h, { type: 'structlog', platform: 'rumble', items: [item] }, { tab: { id: 2 } }),
    send(h, { type: 'structlog', platform: 'kick', items: [{ part: 'name', detail: 'MISSING', odd: true }] }, { tab: { id: 3 } })
  ]);
  const log = h.store.local.structLog;
  assert.strictEqual(log.length, 2);
  assert.strictEqual(log.find((x) => x.platform === 'rumble').count, 4, 'no write lost the other');
  assert.strictEqual(log.find((x) => x.platform === 'kick').odd, true);
});

test('chat overlay: every line goes to the chat rooms of its platform (and the global one if switched on); commands and speech are not touched', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make({ chat: { on: true, id: CHAT, global: true } }, { info: { protocol: 6 } });
  const send = (platform, user, text, rich) => new Promise((r) => h.listener({ type: 'chat', platform, user, text, badges: [], id: user + text, rich }, { id: 'x' }, r));
  await send('twitch', 'Anna', 'just chatting :Kappa:', { c: '#ff69b4', a: 'https://cdn.example/a.png', b: [{ l: 'Moderator', u: '' }], p: ['just chatting ', { u: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0', a: 'Kappa' }] });
  await new Promise((r) => setTimeout(r, 40));
  const sends = h.calls.filter((c) => c.url.includes('/send'));
  assert.strictEqual(sends.length, 1, 'a normal line (no command) is forwarded');
  assert.ok(sends[0].url.endsWith('/send?id=' + CHAT), 'sent to the all-platforms room');
  const post = h.posts[0];
  assert.strictEqual(post.kind, 'chatline'); assert.strictEqual(post.voice, undefined, 'no voice: it is never spoken');
  assert.deepStrictEqual(post.to, [CHAT + '-twitch', 'abc'], 'the platform room and the global overlay');
  const line = require('../extension/lib/chatmaker.js').unpackLine(post);
  assert.strictEqual(line.user, 'Anna'); assert.strictEqual(line.color, '#ff69b4'); assert.strictEqual(line.badges[0].type, 'moderator');
  assert.ok(line.parts.some((p) => p.t === 'e' && /emoticons\/v2\/25\//.test(p.u)), 'the emote picture comes back as a picture');
  assert.strictEqual(h.styleCalls.length, 1, 'the look is sent to the relay once, before the first line');
  assert.deepStrictEqual(h.styleCalls[0].ids, [CHAT, CHAT + '-twitch', CHAT + '-youtube', CHAT + '-rumble', CHAT + '-kick', 'abc']);
  // a command is spoken as before AND shown
  await send('twitch', 'Bob', '!all hello', { p: ['!all hello'] });
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(h.posts.filter((p) => p.command === 'all').length, 1, 'the command is still read aloud');
  assert.strictEqual(h.posts.filter((p) => p.kind === 'chatline').length, 2, 'and the line is shown');
  assert.strictEqual(h.styleCalls.length, 1, 'an unchanged look is not sent again');
  // off: nothing goes out
  const off = make({ chat: { on: false, id: CHAT } }, { info: { protocol: 6 } });
  await new Promise((r) => off.listener({ type: 'chat', platform: 'twitch', user: 'Z', text: 'hi', badges: [], id: '1', rich: { p: ['hi'] } }, { id: 'x' }, r));
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(off.posts.length, 0);
});

test('chat overlay: a platform that is switched off sends nothing; the global switch off clears the global address; an old relay says why', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make({ chat: { on: true, id: CHAT, global: false, plats: { kick: false } } }, { info: { protocol: 6 } });
  const send = (platform) => new Promise((r) => h.listener({ type: 'chat', platform, user: 'U', text: 'hi', badges: [], id: platform + Math.random(), rich: { p: ['hi'] } }, { id: 'x' }, r));
  await send('kick'); await send('rumble');
  await new Promise((r) => setTimeout(r, 40));
  const lines = h.posts.filter((p) => p.kind === 'chatline');
  assert.strictEqual(lines.length, 1, 'Kick is off');
  assert.deepStrictEqual(lines[0].to, [CHAT + '-rumble'], 'not the global address');
  assert.deepStrictEqual(h.styleCalls[1], { ids: ['abc'], style: null }, 'the global address gets no chat');
  const old = make({ chat: { on: true, id: CHAT } }, { info: { protocol: 5 } });
  await new Promise((r) => old.listener({ type: 'chat', platform: 'twitch', user: 'U', text: 'hi', badges: [], id: '9', rich: { p: ['hi'] } }, { id: 'x' }, r));
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(old.posts.length, 0, 'a relay without chat support gets no chat line');
});

test('donation voice: a donation is read on the global address only, with its own voice and volume', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make({ chat: { on: false, id: CHAT, dv: { on: true, voice: 'money', vol: 1.5 } } }, { info: { protocol: 6 } });
  const send = (don, text) => new Promise((r) => h.listener({ type: 'chat', platform: 'rumble', user: 'Rich', text, badges: [], id: text, don }, { id: 'x' }, r));
  await send({ kind: 'rant', text: '$5' }, '!all hello');
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(h.posts.length, 1, 'read once, not also as a command');
  assert.strictEqual(h.posts[0].voice, 'money'); assert.strictEqual(h.posts[0].gain, 1.5); assert.strictEqual(h.posts[0].text, 'Rich donated five dollars: hello'); assert.strictEqual(h.posts[0].to, undefined);
  assert.ok(h.calls.filter((c) => c.url.includes('/send'))[0].url.endsWith('?id=abc'));
  await send({ kind: 'gifted', count: 5 }, '');
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(h.posts[1].text, 'Rich gifted five subscriptions');
});

test('removed messages: an order to remove them goes to every chat room, unless switched off', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make({ chat: { on: true, id: CHAT } }, { info: { protocol: 6 } });
  h.listener({ type: 'chatdel', platform: 'rumble', ids: ['ab-1'] }, { id: 'x', tab: { id: 1 } }, () => {});
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(h.posts.length, 1);
  assert.strictEqual(h.posts[0].text, '{"v":1,"x":["ab-1"]}');
  assert.ok(h.posts[0].to.includes(CHAT + '-rumble'));
  const off = make({ chat: { on: true, id: CHAT, removeDeleted: false } }, { info: { protocol: 6 } });
  off.listener({ type: 'chatdel', platform: 'rumble', ids: ['ab-1'] }, { id: 'x', tab: { id: 1 } }, () => {});
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(off.posts.length, 0);
});

test('SimpleVoice alerts: a Rumble rant or gift tells the relay the name the chat shows', async () => {
  const h = make({}, { info: { protocol: 6 } });
  const send = (platform, don, text) => new Promise((r) => h.listener({ type: 'chat', platform, user: 'The Channel', text, badges: [], id: platform + text + don.kind, don }, { id: 'x' }, r));
  await send('rumble', { kind: 'rant', text: '$2' }, 'Buy razor');
  await send('rumble', { kind: 'gifted', count: 5 }, '');
  await send('rumble', { kind: 'sub' }, 'x');
  await send('twitch', { kind: 'bits', text: '100' }, 'y');
  await sleep(60);
  const notes = h.calls.filter((c) => c.url.endsWith('/v1/alerts/chatname'));
  assert.strictEqual(notes.length, 2, 'rants and gifts of Rumble only');
  const bodies = notes.map((c) => JSON.parse(c.body));
  assert.deepStrictEqual(bodies[0], { kind: 'tip', name: 'The Channel', text: 'Buy razor', amount: 2 });
  assert.deepStrictEqual(bodies[1], { kind: 'gift', name: 'The Channel', text: '', amount: 5 });
});

test('credits: everyone who takes part is sent to the relay in one bunch, with the look; switched off sends nothing', async () => {
  const h = make({ chat: { cr: { on: true, id: 'creditsabcdefgh123', hours: 12 } } }, { info: { protocol: 6 } });
  const send = (user, don, text) => new Promise((r) => h.listener({ type: 'chat', platform: 'rumble', user, text, badges: [], id: user + text, don }, { id: 'x' }, r));
  await send('Anna', undefined, 'hi'); await send('Ben', { kind: 'rant', text: '$5' }, 'yo'); await send('Cleo', { kind: 'gifted', count: 3 }, ''); await send('Raider', { kind: 'raid' }, '');
  await sleep(2400);
  const add = h.calls.filter((c) => c.url.endsWith('/v1/credits/add'));
  assert.strictEqual(add.length, 1);
  assert.deepStrictEqual(JSON.parse(add[0].body).entries.map((e) => [e.name, e.kind, e.amount, e.chatted]), [['Anna', 'chat', 0, true], ['Ben', 'tip', 5, true], ['Cleo', 'gift', 3, false]]);
  const look = JSON.parse(h.calls.filter((c) => c.url.endsWith('/v1/credits/look'))[0].body);
  assert.strictEqual(look.id, 'creditsabcdefgh123'); assert.strictEqual(look.hours, 12);
  const off = make({}, { info: { protocol: 6 } });
  await new Promise((r) => off.listener({ type: 'chat', platform: 'rumble', user: 'U', text: 'hi', badges: [], id: '1' }, { id: 'x' }, r));
  await sleep(2400);
  assert.strictEqual(off.calls.filter((c) => c.url.includes('/v1/credits/')).length, 0);
});

test('emoji overlay: the emojis of a line, its pictures and the sender\'s roles go to the relay; a line without any does not', async () => {
  const h = make({ overlayId: 'abc00000000', chat: { em: { on: true, id: 'emojiabcdefgh1234', global: true, s: { move: 'rain' } } } }, { info: { protocol: 6 } });
  const send = (user, p, extra) => new Promise((r) => h.listener(Object.assign({ type: 'chat', platform: 'rumble', user, text: p.filter((x) => typeof x === 'string').join(' '), badges: [], id: user, rich: { p, b: [] } }, extra || {}), { id: 'x' }, r));
  await send('Anna', ['hot 🔥🔥', { u: 'https://x.example/r+smile.gif', a: ':r+smile:' }], { badges: ['moderator'] });
  await send('Ben', ['just words']);
  await send('Cleo', ['!burst']);
  await sleep(500);
  const items = h.calls.filter((c) => c.url.endsWith('/v1/emoji/add')).flatMap((c) => JSON.parse(c.body).items);
  assert.deepStrictEqual(items.map((i) => i.user), ['Anna', 'Cleo']);
  assert.deepStrictEqual(items[0].emotes, [{ c: '🔥' }, { c: '🔥' }, { u: 'https://x.example/r+smile.gif', n: 'r+smile' }]);
  assert.ok(items[0].roles.indexOf('moderator') !== -1);
  assert.strictEqual(items[1].cmd, '!burst');
  const looks = h.calls.filter((c) => c.url.endsWith('/v1/emoji/look')).map((c) => JSON.parse(c.body));
  assert.deepStrictEqual(looks.slice(0, 2).map((l) => [l.id, !!l.style]), [['emojiabcdefgh1234', true], ['abc00000000', true]]);
});

test('donation voice: SimpleVoice is told which alert it takes turns with; VoiceStudio and the test line are not', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const run = async (patch, msg) => {
    const h = make(Object.assign({ chat: { on: false, id: CHAT, dv: { on: true, voice: 'money', order: 'before' } } }, patch), { info: { protocol: 6 } });
    h.listener(Object.assign({ type: 'chat', platform: 'rumble', user: 'Rich', text: '', badges: [], id: 'g1' }, msg), { id: 'x' }, () => {});
    await new Promise((r) => setTimeout(r, 60));
    return h.posts.filter((p) => p.voice === 'money')[0];
  };
  const gift = { don: { kind: 'gifted', count: 5 } };
  assert.deepStrictEqual(JSON.parse(JSON.stringify((await run({}, gift)).turn)), { kind: 'gift', name: 'Rich', amount: 5, order: 'before' });
  assert.strictEqual((await run({ engine: 'voicestudio' }, gift)).turn, undefined);
  assert.strictEqual((await run({}, Object.assign({ lid: 'test-1' }, gift))).turn, undefined);
});

test('emote-only messages: each one reaches the chat overlay, also two different ones right after each other', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make({ chat: { on: true, id: CHAT } }, { info: { protocol: 6 } });
  const send = (file) => new Promise((r) => h.listener({ type: 'chat', platform: 'rumble', user: 'Fan', text: '', badges: [],
    rich: { c: '', a: '', b: [], p: [{ u: 'https://example.test/' + file, a: '' }] } }, { id: 'x' }, r));
  await send('one.png');
  await send('two.png');
  await send('two.png'); // the same again within 3 seconds: a repeat, as for words
  await new Promise((r) => setTimeout(r, 80));
  const lines = h.posts.filter((p) => p.kind === 'chatline');
  assert.strictEqual(lines.length, 2);
  assert.ok(lines[0].text.includes('one.png') && lines[1].text.includes('two.png'));
  assert.strictEqual(h.posts.length, 2, 'nothing is spoken');
});

test('rumble raid: SimpleVoice gets the event, after the donation voice; VoiceStudio does not', async () => {
  const run = async (patch) => {
    const h = make(patch, { info: { protocol: 6 } });
    h.listener({ type: 'chat', platform: 'rumble', user: 'Raider', text: '', badges: [], id: 'r1', don: { kind: 'raid' } }, { id: 'x' }, () => {});
    await new Promise((r) => setTimeout(r, 80));
    return h.calls.filter((c) => c.url.includes('/v1/alerts/event') || c.url.includes('/send'));
  };
  const dv = { chat: { on: false, id: 'chatabcdefghijklmnopq1', dv: { on: true, voice: 'money', order: 'before' } } };
  const both = await run(dv);
  assert.strictEqual(both.length, 2);
  assert.ok(both[0].url.includes('/send') && both[1].url.endsWith('/v1/alerts/event'));
  const ev = JSON.parse(both[1].body);
  assert.strictEqual(ev.kind, 'raid'); assert.strictEqual(ev.name, 'Raider'); assert.ok(ev.id.startsWith('rumble-raid-Raider-'));
  assert.strictEqual((await run({})).filter((c) => c.url.includes('/v1/alerts/event')).length, 1, 'also without the donation voice');
  assert.strictEqual((await run({ engine: 'voicestudio' })).length, 0);
});

// ---- the chat bot -----------------------------------------------------------------------------------------------------
const botCfg = (bot, patch) => Object.assign({ bot, mappings: [{ command: 'paul', voice: 'anna' }, { command: 'dwarf', voice: 'bob' }] }, patch || {});
const settle = (ms) => new Promise((r) => setTimeout(r, ms || 60));
const VOICES = { words: ['voices'], text: 'Voices: {voices}' };

// A chat page of one channel: its heartbeat, its lines and the switch.
function chatPage(h, platform, room, tab) {
  const sender = { id: 'x', tab: { id: tab || 7 }, frameId: 0 };
  let n = 0;
  return {
    status: async () => { h.listener({ type: 'chatstatus', platform, room, listening: true, seen: 0, last: '' }, sender, () => {}); await settle(); },
    arm: (on) => new Promise((r) => h.listener({ type: 'botarm', key: platform + ':' + room, on: on !== false }, { id: 'x' }, r)),
    say: async (user, text, badges) => {
      await new Promise((r) => h.listener({ type: 'chat', platform, room, user, text, badges, id: platform + room + (tab || 7) + '-' + (++n) }, sender, r));
      await settle();
    },
    now: (item) => new Promise((r) => h.listener({ type: 'botnow', item }, { id: 'x' }, r))
  };
}
const typedTexts = (h) => h.typed.map((t) => t.msg.text);

test('chat bot: a command is answered only in a chat that is switched on, in the tab it came from', async () => {
  const h = make(botCfg({ replies: [VOICES] }));
  const own = chatPage(h, 'rumble', 'popup 1'), other = chatPage(h, 'rumble', 'popup 2', 8);
  await own.status();
  await own.arm(false);
  await own.say('viewer', '!voices');
  assert.strictEqual(h.typed.length, 0, 'unticked');
  await other.arm(false);
  await own.arm();
  await other.say('viewer2', '!voices');
  assert.strictEqual(h.typed.length, 0, 'the unticked chat stays silent');
  await own.say('viewer3', '!voices');
  assert.deepStrictEqual(typedTexts(h), ['Voices: !paul, !dwarf']);
  assert.strictEqual(h.typed[0].tab, 7);
  assert.strictEqual(h.typed[0].msg.room, 'popup 1');
  assert.strictEqual(h.posts.length, 0, 'nothing is spoken');
  await own.say('viewer4', '!paul hello');
  assert.strictEqual(h.posts.length, 1, 'voice commands work as before');
});

test('chat bot: its own line is never a command and never read; hidden from the overlay only when asked', async () => {
  const CHAT = 'chatabcdefghijklmnopq1';
  const h = make(botCfg({ replies: [{ words: ['list'], text: '{voices} are on' }] }, { readAll: true, allVoice: 'anna', allIgnoreBang: false, allCooldownSec: 0, chat: { on: true, id: CHAT } }), { info: { protocol: 6 } });
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await page.arm();
  await page.say('viewer', '!list');
  assert.deepStrictEqual(typedTexts(h), ['!paul, !dwarf are on']);
  const before = h.posts.filter((p) => p.kind !== 'chatline').length;
  const overlayBefore = h.posts.filter((p) => p.kind === 'chatline').length;
  h.listener({ type: 'chat', platform: 'rumble', room: 'popup 1', user: 'Streamer', text: '!paul, !dwarf are on', badges: [], id: 'own1', rich: { c: '', a: '', b: [], p: ['!paul, !dwarf are on'] } }, { id: 'x', tab: { id: 7 }, frameId: 0 }, () => {});
  await settle(150);
  assert.strictEqual(h.posts.filter((p) => p.kind !== 'chatline').length, before, 'the line starting with !paul did not use the voice and was not read');
  assert.strictEqual(h.posts.filter((p) => p.kind === 'chatline').length, overlayBefore + 1, 'it is in the chat overlay');

  const hidden = make(botCfg({ replies: [{ words: ['list'], text: 'the list', hide: true, hideCmd: true }] }, { readAll: true, allVoice: 'anna', allIgnoreBang: false, chat: { on: true, id: CHAT } }), { info: { protocol: 6 } });
  const p2 = chatPage(hidden, 'rumble', 'popup 1');
  await p2.status();
  await p2.arm();
  const line = (user, text, id) => new Promise((r) => hidden.listener({ type: 'chat', platform: 'rumble', room: 'popup 1', user, text, badges: [], id, rich: { c: '', a: '', b: [], p: [text] } }, { id: 'x', tab: { id: 7 }, frameId: 0 }, r));
  await line('viewer', '!list', 'h1');
  await settle();
  await line('Streamer', 'the list', 'h2');
  await settle(150);
  assert.deepStrictEqual(typedTexts(hidden), ['the list']);
  assert.strictEqual(hidden.posts.length, 0, 'neither the command nor the reply reaches the overlay or the voice');
});

test('chat bot: the spam guard and the level of a reply', async () => {
  const h = make(botCfg({ replies: [{ words: ['a'], text: 'aa' }, { words: ['vip'], text: 'for subs', access: 'subs' }], spam: { viewer: 30, command: 0 } }));
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await page.arm();
  await page.say('v1', '!a');
  await page.say('v1', '!a please');
  assert.deepStrictEqual(typedTexts(h), ['aa'], 'the same viewer has to wait');
  await page.say('v2', '!vip', []);
  assert.strictEqual(h.typed.length, 1, 'not a subscriber');
  await page.say('v3', '!vip', ['subscriber']);
  assert.deepStrictEqual(typedTexts(h), ['aa', 'for subs']);
});

test('chat bot: a greeting without "!" is answered, a greeting for somebody else is not; a hidden voice still speaks', async () => {
  const h = make({ bot: { replies: [{ bang: false, words: ['hello', 'good morning'], text: 'Welcome {user}, voices: {voices}' }], spam: { viewer: 0, command: 0 } },
    mappings: [{ command: 'paul', voice: 'anna' }, { command: 'secret', voice: 'bob', unlisted: true }] });
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await page.say('anna', 'hello Mike');
  await page.say('anna', '!hello');
  assert.strictEqual(h.typed.length, 0);
  await page.say('anna', 'Hello!');
  await page.say('bob', 'good morning');
  assert.deepStrictEqual(typedTexts(h), ['Welcome @anna, voices: !paul', 'Welcome @bob, voices: !paul']);
  assert.strictEqual(h.posts.length, 0);
  await page.say('bob', '!secret hi');
  assert.strictEqual(h.posts.length, 1);
});

test('chat bot: three commands of one reply, the owner and listed names are not slowed down; others are', async () => {
  const reply = { words: ['first', 'middle', 'last'], text: 'answer' };
  const run = async (user, badges, free) => {
    const h = make(botCfg({ replies: [reply], spam: { free: free || '' } }));
    const page = chatPage(h, 'rumble', 'popup 1');
    await page.status();
    for (const w of reply.words) await page.say(user, '!' + w, badges);
    return h.typed.length;
  };
  assert.strictEqual(await run('viewer', []), 1, 'a viewer waits (cooldown per viewer and per command)');
  assert.strictEqual(await run('TheBoss', ['admin']), 3, 'Rumble: the owner badge');
  assert.strictEqual(await run('thechannel', []), 3, 'the relay says it is the channel owner');
  assert.strictEqual(await run('Alt', [], 'mod\nalt'), 3, 'a listed name');
});

test('chat bot: each reply and timed message speaks with its own voice for the program in use; the "@" only when asked', async () => {
  const voice = { simplevoice: 'own-sv', voicestudio: 'own-vs' };
  const h = make(botCfg({ replies: [{ words: ['hi'], text: '@{user} try !paul', speak: true, voice }, { words: ['at'], text: '@{user} hi', speak: true, sayAt: true }, { words: ['list'], text: '{voices}', speak: true, comma: false }], spam: { viewer: 0, command: 0 } }, { botVoice: 'shared' }));
  const page = chatPage(h, 'kick', 'me');
  await page.status();
  await page.say('Anna', '!hi');
  await page.say('Anna', '!at');
  await page.say('Anna', '!list');
  await settle(100);
  assert.deepStrictEqual(typedTexts(h), ['@Anna try !paul', '@Anna hi', '!paul !dwarf'], 'the chat shows the "@"');
  assert.deepStrictEqual(h.posts.map((p) => [p.voice, p.text]), [['own-sv', 'Anna try paul'], ['shared', '@Anna hi'], ['shared', 'paul dwarf']]);
  const n = await page.now({ text: 'Join @us', speak: true, voice: { simplevoice: 'timed-voice' } });
  await settle(100);
  assert.ok(n.ok);
  assert.deepStrictEqual(h.posts.slice(-1).map((p) => [p.voice, p.text]), [['timed-voice', 'Join us']]);
});

// A notice row of the chat page (subscription, gift).
function notice(h, platform, room, user, don, tab) {
  return new Promise((r) => h.listener({ type: 'chat', platform, room, user, text: '', badges: [], id: 'n' + Math.random(), don }, { id: 'x', tab: { id: tab || 7 }, frameId: 0 }, r)).then(() => settle(120));
}

test('shout-outs: a subscription or gift in a ticked chat gets its line there; off, unticked or ignored gets none', async () => {
  const shout = { sub: { on: true, text: 'Thanks for subscribing, {user}!' }, gift: { on: true, text: '{user} gifted {count} subs!', speak: true, voice: { simplevoice: 'giftvoice' } } };
  const h = make(botCfg({ shout }, { ignoredNames: 'Nightbot' }));
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await notice(h, 'rumble', 'popup 1', 'Anna', { kind: 'sub' });
  await notice(h, 'rumble', 'popup 1', 'Ben', { kind: 'gifted', count: 5 });
  await notice(h, 'rumble', 'popup 1', 'Nightbot', { kind: 'sub' });
  await notice(h, 'rumble', 'popup 1', 'Carl', { kind: 'rant', text: '$5' });
  await settle(150);
  assert.deepStrictEqual(typedTexts(h), ['Thanks for subscribing, @Anna!', '@Ben gifted 5 subs!']);
  assert.ok(h.typed.every((t) => t.tab === 7));
  assert.deepStrictEqual(h.posts.filter((p) => p.voice === 'giftvoice').map((p) => p.text), ['Ben gifted 5 subs!'], 'spoken with its own voice, without the "@"');
  await page.arm(false);
  await notice(h, 'rumble', 'popup 1', 'Dora', { kind: 'sub' });
  const off = make(botCfg({}));
  const p2 = chatPage(off, 'rumble', 'popup 1');
  await p2.status();
  await notice(off, 'rumble', 'popup 1', 'Anna', { kind: 'sub' });
  assert.strictEqual(h.typed.length, 2, 'unticked chat');
  assert.strictEqual(off.typed.length, 0, 'shout-outs are off to begin with');
});

test('shout-outs: "Collect" names everybody of that time in one line; the limit per minute makes a line wait, never drops it', async () => {
  const h = make(botCfg({ shout: { sub: { on: true, text: 'Welcome {user}!', collect: true, collectSec: 5 } }, spam: { perMinute: 1 } }));
  const page = chatPage(h, 'youtube', 'vid1');
  await page.status();
  await notice(h, 'youtube', 'vid1', '@anna', { kind: 'sub' });
  await notice(h, 'youtube', 'vid1', 'ben', { kind: 'sub' });
  await notice(h, 'youtube', 'vid1', 'ben', { kind: 'sub' });
  assert.strictEqual(h.typed.length, 0, 'still collecting');
  const s = h.store.session.botShout;
  assert.strictEqual(s.length, 1);
  s[0].due = Date.now() - 1; // the collecting time is over
  await settle(1100);
  await page.status();
  await settle(200);
  assert.deepStrictEqual(typedTexts(h), ['Welcome @anna, @ben!']);
  await notice(h, 'youtube', 'vid1', 'carl', { kind: 'sub' });
  h.store.session.botShout[0].due = Date.now() - 1;
  await settle(1100);
  await page.status();
  await settle(200);
  assert.strictEqual(h.typed.length, 1, 'the limit per minute is used up');
  assert.strictEqual(h.store.session.botShout.length, 1, 'the line waits');
  assert.ok(h.store.session.botShout[0].due > Date.now() + 50000, 'until a place is free');
  h.store.session.botShout = []; // nothing left waiting: the next run stops its timer
  await settle(1100);
  await page.status();
  await settle(200);
});

test('shout-outs: follows come from SimpleVoice OBS; the first answer only sets the starting point', async () => {
  let seq = 3;
  const items = [{ seq: 1, platform: 'rumble', name: 'old1' }, { seq: 2, platform: 'rumble', name: 'old2' }, { seq: 3, platform: 'kick', name: 'old3' }];
  const asked = [];
  const h = make(botCfg({ shout: { follow: { on: true, text: 'Thanks for the follow, {user}!' } } }), {
    follows: (url) => { const since = +new URL(url).searchParams.get('since'); asked.push(since); return { ok: true, seq, items: items.filter((i) => i.seq > since) }; }
  });
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await settle(300);
  assert.deepStrictEqual(asked, [0]);
  assert.strictEqual(h.typed.length, 0, 'nobody who followed before is greeted');
  items.push({ seq: 4, platform: 'rumble', name: 'NewFan' }, { seq: 5, platform: 'twitch', name: 'NoChatOpen' });
  seq = 5;
  await settle(3100);
  await page.status();
  await settle(400);
  assert.deepStrictEqual(asked, [0, 3]);
  assert.deepStrictEqual(typedTexts(h), ['Thanks for the follow, @NewFan!'], 'Twitch has no open chat: nothing written there');
  h.store.local.config.bot.shout.follow.on = false; // ends the asking every 3 seconds (else it runs while the chat counts as open)
  await settle(3300);
});

test('chat bot: a spoken text reads its links in full only when ticked', async () => {
  const h = make(botCfg({}, { botVoice: 'v' }));
  const page = chatPage(h, 'kick', 'me');
  await page.status();
  await page.now({ text: 'Shop: https://www.example.org/shop', speak: true });
  await page.now({ text: 'Shop: https://www.example.org/shop', speak: true, links: true });
  await page.now({ text: 'Shop: https://www.example.org/shop', speak: true, links: true, scheme: true });
  await settle(150);
  assert.deepStrictEqual(h.posts.map((p) => p.text), ['Shop: link', 'Shop: double u double u double u dot example dot org slash shop', 'Shop: h t t p s colon slash slash double u double u double u dot example dot org slash shop']);
});

test('timed messages have their own shared voice; an older setup keeps the one it had for both', async () => {
  const old = S.sanitizeConfig({ engine: 'simplevoice', overlayId: 'abcdefgh', botVoice: 'narrator', botVoiceName: 'Narrator' }, 'abcdefgh').config;
  assert.strictEqual(old.botTimedVoice, 'narrator');
  assert.strictEqual(old.botTimedVoiceName, 'Narrator');
  assert.strictEqual(S.sanitizeConfig({ overlayId: 'abcdefgh', botVoice: 'narrator', botTimedVoice: '' }, 'abcdefgh').config.botTimedVoice, '', 'emptied on purpose');
  const before = make(botCfg({}, { botVoice: 'oldvoice' })); // saved by 0.5.3: no botTimedVoice
  const bp = chatPage(before, 'kick', 'me');
  await bp.status();
  await bp.now({ text: 'Old timed', speak: true, kind: 'timed' });
  await settle(150);
  assert.deepStrictEqual(before.posts.map((p) => p.voice), ['oldvoice'], 'the voice it had is kept for timed messages');
  assert.strictEqual(S.withDefaults({ botVoice: 'v', profiles: { voicestudio: { botVoice: 'w' } } }).profiles.voicestudio.botTimedVoice, 'w', 'and in the other program');
  const h = make(botCfg({}, { botVoice: 'replyvoice', botTimedVoice: 'timedvoice' }));
  const page = chatPage(h, 'kick', 'me');
  await page.status();
  await page.now({ text: 'Follow us', speak: true, kind: 'timed' });
  await page.now({ text: 'A reply', speak: true });
  await settle(150);
  assert.deepStrictEqual(h.posts.map((p) => [p.voice, p.text]), [['timedvoice', 'Follow us'], ['replyvoice', 'A reply']]);
});

test('chat bot: the cooldown per command counts per platform', async () => {
  const h = make(botCfg({ replies: [VOICES], spam: { viewer: 0, command: 30 } }));
  const t = chatPage(h, 'twitch', 'me'), k = chatPage(h, 'kick', 'me', 8);
  await t.status();
  await k.status();
  await t.arm();
  await k.arm();
  await t.say('v1', '!voices');
  await t.say('v2', '!voices');
  await k.say('v3', '!voices');
  assert.deepStrictEqual(h.typed.map((x) => x.tab), [7, 8], 'one answer in each chat');
});

test('chat bot: two open copies of one chat give one answer', async () => {
  const h = make(botCfg({ replies: [VOICES] }));
  const popup = chatPage(h, 'rumble', 'popup 1'), page = chatPage(h, 'rumble', 'v123', 8);
  await popup.status();
  await page.status();
  await popup.arm();
  await page.arm();
  await page.say('viewer', '!voices');
  await popup.say('viewer', '!voices');
  assert.strictEqual(h.typed.length, 1);
});

test('chat bot: the reply is also spoken with the chosen voice, without the "!"', async () => {
  const h = make(botCfg({ replies: [Object.assign({ speak: true }, VOICES)] }, { botVoice: 'narrator' }));
  const page = chatPage(h, 'kick', 'me');
  await page.status();
  await page.arm();
  await page.say('viewer', '!voices');
  await settle(100);
  assert.strictEqual(h.posts.length, 1);
  assert.strictEqual(h.posts[0].text, 'Voices: paul, dwarf');
  assert.strictEqual(h.posts[0].voice, 'narrator');
});

test('chat bot: "Send now" writes into every switched-on chat of the ticked platforms, and says when none is', async () => {
  const h = make(botCfg({}));
  const r = chatPage(h, 'rumble', 'popup 1'), t = chatPage(h, 'twitch', 'me', 8);
  await r.status();
  await t.status();
  await r.arm(false);
  await t.arm(false);
  let res = await r.now({ text: 'hello' });
  assert.match(res.error, /No open chat is switched on/);
  await r.arm();
  await t.arm();
  res = await r.now({ text: 'hello', plats: { twitch: false } });
  assert.deepStrictEqual(res.results.map((x) => x.platform + ':' + x.ok), ['rumble:true']);
  assert.deepStrictEqual(typedTexts(h), ['hello']);
  res = await r.now({ text: 'x'.repeat(191) });
  assert.match(res.error, /longer than 190/);
  res = await r.now({ text: '/ban someone' });
  assert.match(res.error, /cannot start with/);
});

test('chat bot: a chat page that refuses is reported', async () => {
  const h = make(botCfg({ replies: [VOICES] }), { typeResult: () => ({ ok: false, why: 'no chat box on this page (are you logged in?)' }) });
  const page = chatPage(h, 'youtube', 'abc123');
  await page.status();
  await page.arm();
  await page.say('viewer', '!voices');
  assert.match(h.lastError(), /Chat bot \(YouTube\): no chat box/);
});

test('chat bot: a timed message is written once when due, and again only after its interval', async () => {
  const h = make(botCfg({ timed: { on: true, every: 10, start: 0, quiet: 0, lines: 0, items: [{ text: 'Follow!' }, { text: 'Discord!' }] } }));
  const page = chatPage(h, 'twitch', 'me');
  await page.arm(false);
  await page.status();
  assert.strictEqual(h.typed.length, 0, 'not in an unticked chat');
  await page.arm();
  await settle(100);
  assert.deepStrictEqual(typedTexts(h), ['Follow!']);
  await page.status();
  await page.say('viewer', 'hi');
  await settle(100);
  assert.strictEqual(h.typed.length, 1, 'the next one is due in 10 minutes');
  assert.strictEqual(h.store.session.botTimed.twitch.rot, 1);
});

test('chat bot: a timed message stays due while somebody is typing in the box', async () => {
  const h = make(botCfg({ timed: { on: true, start: 0, quiet: 0, lines: 0, items: [{ text: 'Follow!' }] } }), { typeResult: () => ({ ok: false, busy: true, why: 'something is already typed in the chat box' }) });
  const page = chatPage(h, 'twitch', 'me');
  await page.status();
  await page.arm();
  await settle(100);
  assert.strictEqual(h.typed.length, 1);
  const st = h.store.session.botTimed.twitch;
  assert.strictEqual(st.rot, 0, 'not counted as sent');
  assert.ok(st.retryAt > Date.now());
});

test('chat bot: nothing is written with the extension off', async () => {
  const h = make(botCfg({ replies: [VOICES], timed: { on: true, start: 0, lines: 0, quiet: 0, items: [{ text: 'x' }] } }, { enabled: false }));
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await page.arm();
  await page.say('viewer', '!voices');
  assert.strictEqual(h.typed.length, 0);
});

test('chat bot: with the streamer on the ignore list their commands stay unanswered, their own bot line still counts as the bot\'s', async () => {
  const h = make(botCfg({ replies: [VOICES], timed: { on: true, start: 0, lines: 0, quiet: 0, items: [{ text: 'Follow!' }] } }, { ignoredNames: 'Streamer' }));
  const page = chatPage(h, 'twitch', 'me');
  await page.status();
  await page.arm();
  await settle(100);
  await page.say('Streamer', '!voices');
  assert.deepStrictEqual(typedTexts(h), ['Follow!'], 'not answered');
  await page.say('Streamer', 'Follow!');
  await settle(100);
  assert.strictEqual(h.store.session.botTimed.twitch.own, true, 'the timer knows the last line is its own');
  await page.say('Nightbot_viewer', 'hi');
  await settle(100);
  assert.strictEqual(h.store.session.botTimed.twitch.own, false);
});

test('chat bot: a chat that was never touched is ticked', async () => {
  const h = make(botCfg({ replies: [VOICES] }));
  const page = chatPage(h, 'rumble', 'popup 9');
  await page.status();
  await page.say('viewer', '!voices');
  assert.deepStrictEqual(typedTexts(h), ['Voices: !paul, !dwarf']);
});

test('chat bot: a reply that met a locked send button is tried again a second later', async () => {
  let calls = 0;
  const h = make(botCfg({ replies: [VOICES] }), { typeResult: () => (++calls === 1 ? { ok: false, locked: true, why: 'the send button is locked (slow mode?)' } : { ok: true }) });
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await page.say('viewer', '!voices');
  assert.strictEqual(h.typed.length, 1);
  await settle(1200);
  assert.strictEqual(h.typed.length, 2);
});

test('chat bot: a timed message that met a locked send button comes back after a second, not after its interval', async () => {
  let calls = 0;
  const h = make(botCfg({ timed: { on: true, every: 10, start: 0, quiet: 0, lines: 0, items: [{ text: 'Follow!' }, { text: 'Discord!' }] } }),
    { typeResult: () => (++calls === 1 ? { ok: false, locked: true, why: 'the send button is locked (slow mode?)' } : { ok: true }) });
  const page = chatPage(h, 'rumble', 'popup 1');
  await page.status();
  await settle(100);
  assert.deepStrictEqual(typedTexts(h), ['Follow!']);
  await settle(1300);
  assert.deepStrictEqual(typedTexts(h), ['Follow!', 'Follow!'], 'the same message, once more');
  await settle(1300);
  assert.strictEqual(h.typed.length, 2, 'and then nothing until the next turn');
});

test('a hidden chat page is woken by the background script after the time it asks for', async () => {
  const h = make({});
  const started = Date.now();
  const res = await new Promise((r) => h.listener({ type: 'vswait', ms: 150 }, { id: 'x', tab: { id: 7 } }, r));
  assert.strictEqual(res.ok, true);
  assert.ok(Date.now() - started >= 140);
});
