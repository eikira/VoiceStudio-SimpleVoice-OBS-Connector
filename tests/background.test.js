'use strict';
// Runs background.js in a small fake browser (no Chrome needed): the subscriber check and the soundbites.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'extension');

function make(cfgPatch, opts) {
  opts = opts || {};
  const store = {
    local: { config: Object.assign({ enabled: true, overlayId: 'abc', relayUrl: 'http://127.0.0.1:8787', engine: 'simplevoice', cooldownSec: 0,
      mappings: [{ command: 'sub', voice: 'anna', access: 'subs' }, { command: 'all', voice: 'bob' }], rumbleKey: 'abcdefghij12345' }, cfgPatch || {}) },
    session: {}
  };
  store.local.sbLimits = opts.limits || { clip: 0, gap: 0 };   // the other tests send clips quickly; the limits have their own test
  const area = (n) => ({
    get: async (k) => { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (store[n][x] !== undefined) o[x] = store[n][x]; }); return o; },
    set: async (o) => { Object.assign(store[n], o); }
  });
  let listener;
  const posts = [];
  let rumbleCalls = 0;
  const chrome = {
    storage: { local: area('local'), session: area('session'), onChanged: { addListener() {} } },
    runtime: { id: 'x', onMessage: { addListener: (f) => { listener = f; } }, onInstalled: { addListener() {} }, onStartup: { addListener() {} }, getManifest: () => ({ version: '0' }) },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} }, scripting: {}, tabs: { onUpdated: { addListener() {} }, query: async () => [] },
    permissions: { contains: async () => true }
  };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  async function fetch(url, o) {
    if (url.endsWith('/info')) return ok({ name: 'SimpleVoice OBS', version: '1.0.4', protocol: 99 });
    if (url.endsWith('/v1/soundbites')) { if (opts.clipsDown) throw new Error('down'); return ok({ soundbites: opts.clips || [] }); }
    if (url.includes('rumble.com/-livestream-api')) {
      rumbleCalls++;
      if (opts.rumble403) return { ok: false, status: 403, json: async () => ({}) };
      if (opts.rumbleFn) return ok(opts.rumbleFn());
      return ok({ username: 'TheChannel', subscribers: { num_subscribers: 2, recent_subscribers: [{ username: 'SubOne' }, { username: 'SubTwo' }] } });
    }
    if (url.includes('/send')) { posts.push(JSON.parse(o.body)); return ok({ ok: true, listeners: 1 }); }
    return { ok: false, status: 404, json: async () => ({}) };
  }
  const ctx = vm.createContext({ chrome, fetch, self: {}, console, setTimeout, clearTimeout, AbortController, Promise, Date, Map, Array, Object, JSON, String, Number, Math, URL });
  vm.runInContext(fs.readFileSync(path.join(dir, 'lib', 'shared.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'background.js'), 'utf8'), ctx);
  let n = 0;
  const chat = (platform, user, text, badges) => new Promise((r) => listener({ type: 'chat', platform, user, text, badges, id: String(++n) }, { id: 'x' }, r));
  const lastError = () => (store.session.stats && store.session.stats.lastError) || '';
  const status = async (platform) => { listener({ type: 'chatstatus', platform, listening: true, seen: 0, last: '' }, { id: 'x', tab: { id: 1 }, frameId: 0 }, () => {}); };
  return { listener: (m, s, r) => listener(m, s, r), chat, status, posts, lastError, rumbleCalls: () => rumbleCalls, store };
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
  assert.strictEqual(h.rumbleCalls(), 1, 'Rumble is asked once for these commands (30 s)');
});

test('subscribers-only voice: other platforms, missing key and a refused key say why', async () => {
  let h = make();
  await h.chat('twitch', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /Rumble only/);
  h = make({ rumbleKey: '' });
  await h.chat('rumble', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /Rumble key in Settings/);
  h = make({}, { rumble403: true });
  await h.chat('rumble', 'SubOne', '!sub hello');
  assert.strictEqual(h.posts.length, 0);
  assert.match(h.lastError(), /did not accept the key/);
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
  const h = make({ engine: 'voicestudio', voiceStudioUrl: 'http://127.0.0.1:3900' }, { clips: [{ name: 'choppa' }] });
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
  await h.chat('twitch', 'SubOne', ':nein:');
  assert.match(h.lastError(), /Rumble only/);
});

test('the Rumble API delivers the chat: new messages are read once, old ones never, admin badge is allowed', async () => {
  let t = 1795782389;
  const msgs = [{ username: 'Old', badges: [], text: ':BobRoss:', created_on: new Date((t - 5) * 1000).toISOString() }];
  const data = () => ({ now: t, username: 'TheChannel', subscribers: { num_subscribers: 0, recent_subscribers: [] },
    livestreams: [{ id: 's1', chat: { recent_messages: msgs.slice().reverse() } }] });
  const h = make({}, { clips: clipsNein, rumbleFn: data });
  h.store.local.sbSubsOnly = ['nein'];
  await h.status('rumble');
  await sleep(300);
  assert.strictEqual(h.posts.length, 0, 'the messages that were already there are not read');
  t += 1;
  msgs.push({ username: 'Plain', badges: [], text: 'good evening :BobRoss:', created_on: new Date(t * 1000).toISOString() });
  msgs.push({ username: 'Boss', badges: ['verified', 'admin'], text: ':nein:', created_on: new Date(t * 1000).toISOString() });
  await sleep(1300);
  assert.strictEqual(h.posts.length, 2, JSON.stringify(h.posts));
  await sleep(1100);
  assert.strictEqual(h.posts.length, 2, 'not read twice');
  // while the API works, the page reader's copy of a Rumble message is skipped
  await h.chat('rumble', 'Plain', ':BobRoss:');
  assert.strictEqual(h.posts.length, 2);
  assert.match(JSON.stringify(h.store.session.rumbleApi || {}), /reading the chat/);
  h.store.local.config.enabled = false; // ends the polling loop
  await sleep(900);
});

// ---- permission levels --------------------------------------------------------------------------
test('levels: a voice for moderators is read for moderators, admins and the channel owner, not for subscribers or whales', async () => {
  const h = make({ mappings: [{ command: 'mod', voice: 'anna', access: 'moderator' }], rumbleKey: '' });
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
  const h = make({ mappings: [{ command: 'sub', voice: 'anna', access: 'subs' }, { command: 'own', voice: 'anna', access: 'owner' }, { command: 'wh', voice: 'anna', access: 'supporter-plus' }] });
  await h.chat('rumble', 'SubOne', '!sub a', []);
  assert.strictEqual(h.posts.length, 1, 'on the list, without a badge');
  await h.chat('rumble', 'SubOne', '!wh a', []);
  assert.strictEqual(h.posts.length, 1, 'a subscriber is not a yellow whale');
  await h.chat('rumble', 'Whale', '!wh a', ['whale-yellow']);
  await h.chat('rumble', 'Whale2', '!wh b', ['whale-blue']);
  assert.strictEqual(h.posts.length, 3, 'yellow and blue reach yellow');
  await h.chat('rumble', 'Ad', '!own a', ['admin']);
  assert.strictEqual(h.posts.length, 3, 'an admin badge is not the channel owner');
  await h.chat('rumble', 'theChannel', '!own a', []);
  assert.strictEqual(h.posts.length, 4);
});

test('levels: a soundbite can have its own level, and a level of everyone cancels the old subscriber list', async () => {
  const h = make({}, { clips: clipsNein });
  h.store.local.sbLevels = { nein: 'supporter-plus' };
  await h.chat('rumble', 'a', ':nein:', ['whale-gray']);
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
