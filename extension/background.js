/*
 * Background script: matches chat messages against your commands and forwards them to the relay.
 * Chrome runs it as a service worker and loads lib/shared.js here. Firefox runs it as an event page
 * and loads lib/shared.js first through the manifest (background.scripts).
 */
if (typeof importScripts === 'function') importScripts('lib/shared.js');
const S = self.VSShared;

async function getConfig() {
  const { config } = await chrome.storage.local.get('config');
  return Object.assign({}, S.DEFAULTS, config || {});
}

async function getStats() {
  const { stats } = await chrome.storage.session.get('stats');
  return Object.assign({ sent: 0, failed: 0, lastAt: 0, lastError: '', lastCommand: '', listeners: null }, stats || {});
}

async function saveStats(patch) {
  const stats = Object.assign(await getStats(), patch);
  await chrome.storage.session.set({ stats });
  return stats;
}

// Returns true if this user may speak now (and records the attempt).
async function cooldownOk(key, seconds) {
  if (!(seconds > 0)) return true;
  const now = Date.now();
  const { cooldowns } = await chrome.storage.session.get('cooldowns');
  const map = cooldowns || {};
  Object.keys(map).forEach((k) => { if (now - map[k] > 3600 * 1000) delete map[k]; });
  if (map[key] && now - map[key] < seconds * 1000) return false;
  map[key] = now;
  await chrome.storage.session.set({ cooldowns: map });
  return true;
}

// ---- the relay must be new enough and paired ---------------------------------------------
// The relay must answer GET /info (open, no secret) with protocol 3 or higher, a version that is new enough
// (relay 0.1.5, SimpleVoice OBS 1.1.0) and the program it serves (kind). Then the pairing secret is checked
// with one call that needs it (GET /status). If the relay is missing, too old, the other program or does not
// know the secret, the extension refuses to work: nothing is sent, the icon shows a red "!" and the popup and
// the settings say why. The secret comes from the relay, is pasted once in the settings and is kept in
// this browser only (never exported).
let gate = { ok: null, at: 0, url: '', engine: '' };

async function getSecret() {
  const { sbPairSecret } = await chrome.storage.local.get('sbPairSecret');
  return typeof sbPairSecret === 'string' ? sbPairSecret : '';
}

async function relayReady(cfg, force) {
  const url = S.trimUrl(cfg.relayUrl);
  const engine = S.isSimpleVoice(cfg) ? 'simplevoice' : 'voicestudio';
  const secret = await getSecret();
  const now = Date.now();
  if (!force && gate.ok !== null && gate.url === url && gate.engine === engine && gate.paired === !!secret && now - gate.at < (gate.ok ? 15000 : 3000)) return gate.ok;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  let next;
  try {
    const res = await fetch(url + '/info', { cache: 'no-store', signal: ctrl.signal });
    const info = res.ok ? await res.json().catch(() => null) : null;
    next = S.checkRelayInfo(info, engine);
    if (next.ok) {
      if (!secret) next = { ok: false, reason: 'nosecret', version: next.version, kind: next.kind };
      else {
        const st = await S.relayFetch(secret, url + '/status?id=' + encodeURIComponent(cfg.overlayId || 'x') + '&ext=' + encodeURIComponent(chrome.runtime.getManifest().version), { cache: 'no-store', signal: ctrl.signal });
        const state = S.pairingState(next, true, st.status);
        if (state !== 'ready') next = { ok: false, reason: state === 'badsecret' ? 'badsecret' : 'down', version: next.version, kind: next.kind, error: 'HTTP ' + st.status };
      }
    }
  } catch (e) {
    next = { ok: false, reason: 'down', version: '', error: e.name === 'AbortError' ? 'no answer' : 'connection refused' };
  } finally {
    clearTimeout(timer);
  }
  next.at = Date.now();
  next.url = url;
  next.engine = engine;
  next.paired = !!secret;
  const changed = gate.ok !== next.ok;
  gate = next;
  await chrome.storage.session.set({ relayGate: next });
  if (!next.ok) {
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setTitle({ title: 'VoiceStudio+SimpleVoice OBS Connector: ' + S.relayGateMessage(next) });
  } else if (changed) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: 'VoiceStudio+SimpleVoice OBS Connector' });
  }
  return next.ok;
}

async function postToRelay(cfg, payload, D) {
  if (D) { D.t.bs = Date.now(); payload.dbg = { n: D.n, t: Object.assign({}, D.t) }; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await S.relayFetch(await getSecret(), S.trimUrl(cfg.relayUrl) + '/send?id=' + encodeURIComponent(cfg.overlayId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    const data = await res.json().catch(() => ({}));
    if (D) { D.t.bd = Date.now(); D.sent = res.ok && !!data.ok; if (!D.sent) D.why = 'relay refused (' + res.status + ')'; }
    if (res.status === 401) gate = { ok: null, at: 0, url: '', engine: '' }; // the secret changed: check again before the next message
    if (!res.ok || !data.ok) throw new Error('Relay answered ' + res.status + (data.error ? ' (' + data.error + ')' : ''));
    const stats = await getStats();
    await saveStats({ sent: stats.sent + 1, lastAt: Date.now(), lastError: '', lastCommand: payload.command, listeners: data.listeners });
    chrome.action.setBadgeText({ text: '' });
    return { ok: true, listeners: data.listeners };
  } catch (e) {
    if (D && !D.sent) { D.t.bd = D.t.bd || Date.now(); if (D.why === 'not sent') D.why = 'relay not reachable'; }
    const msg = e.name === 'AbortError' ? 'Relay did not answer' : (e.message || String(e));
    const stats = await getStats();
    await saveStats({ failed: stats.failed + 1, lastAt: Date.now(), lastError: 'Cannot reach relay: ' + msg, listeners: null });
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
    chrome.action.setBadgeText({ text: '!' });
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

// ---- Rumble: permission levels ---------------------------------------------------------------------
// A voice or a clip with a level above "everyone" is only used on Rumble. The badges of the message come first;
// the user's own Rumble Live Stream API key adds the sure check: the subscriber list and the channel's own account
// name (the owner). The answer is kept for 30 seconds, so a busy chat does not ask Rumble for every command.
// Only names are kept: the answer also holds the stream key.
const RUMBLE_CACHE_MS = 30000;
let liveInflight = null;
let rumbleCache = { at: 0, key: '', parsed: null };

function hideKey(text, key) {
  let t = String(text || '');
  if (key) t = t.split(key).join('***').split(encodeURIComponent(key)).join('***');
  return t;
}

// Asks Rumble once. Returns { data } or { error }. Two asks at the same moment share one request.
function askRumble(cfg) {
  if (liveInflight) return liveInflight;
  liveInflight = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(S.RUMBLE_API + '?key=' + encodeURIComponent(cfg.rumbleKey), { cache: 'no-store', credentials: 'omit', signal: ctrl.signal });
      if (!res.ok) {
        return { error: (res.status === 401 || res.status === 403 || res.status === 404)
          ? 'Rumble did not accept the key (answer ' + res.status + ').' : 'Rumble answered ' + res.status + '.' };
      }
      const data = await res.json().catch(() => null);
      return data ? { data } : { error: 'Rumble gave no usable answer.' };
    } catch (e) {
      return { error: e.name === 'AbortError' ? 'Rumble did not answer in time.' : 'Cannot reach Rumble: ' + hideKey(e.message || String(e), cfg.rumbleKey) };
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => { liveInflight = null; });
  return liveInflight;
}

// The subscriber list and the admin name, from Rumble or from the last answer (30 s). Returns { parsed } or { error }.
async function rumbleLists(cfg) {
  const now = Date.now();
  if (rumbleCache.parsed && rumbleCache.key === cfg.rumbleKey && now - rumbleCache.at < RUMBLE_CACHE_MS) return { parsed: rumbleCache.parsed };
  const answer = await askRumble(cfg);
  await chrome.storage.session.set({ rumbleCheck: { at: Date.now(), ok: !!answer.data, error: answer.error || '' } });
  if (!answer.data) return { error: answer.error || 'Rumble gave no usable answer.' };
  const parsed = S.parseRumbleAnswer(answer.data);
  if (!parsed.ok) return { error: parsed.error };
  rumbleCache = { at: Date.now(), key: cfg.rumbleKey, parsed };
  return { parsed };
}

// Why a command was not read: shown in the popup (the red line). One short sentence.
async function refuse(why) {
  await saveStats({ lastError: 'Not read: ' + why });
}

// Does this chatter reach the level a voice or a soundbite needs? Everyone: yes. Other levels are checked on Rumble only.
// The badges (from the API or the chat page) are looked at first; when they are not enough and the Rumble key is
// saved, the subscriber list and the admin name are the sure check. Returns { ok } or { ok: false, why }.
async function chatterReaches(cfg, msg, need, what) {
  need = S.normalizeLevel(need);
  if (need === 'everyone') return { ok: true };
  const label = S.levelName(need);
  if (msg.platform !== 'rumble') return { ok: false, why: what + ' is for "' + label + '", and that is checked on Rumble only.' };
  if (S.levelAllows(need, S.chatterRank(msg.badges, ''))) return { ok: true };
  if (cfg.rumbleKey) {
    const r = await rumbleLists(cfg);
    if (r.error) return { ok: false, why: what + ': ' + r.error };
    if (S.levelAllows(need, S.chatterRank(msg.badges, S.rumbleGroup(r.parsed, msg.user)))) return { ok: true };
  }
  return { ok: false, why: (msg.user || 'This chatter') + ' is not allowed (' + what + ' is for "' + label + '")' + (cfg.rumbleKey ? '.' : '. The Rumble key in Settings makes this check sure.') };
}

// May this command be used by this chatter? Says why when not.
async function mayUse(cfg, mapping, msg) {
  const r = await chatterReaches(cfg, msg, mapping.access, '!' + S.normalizeCommand(mapping.command));
  if (!r.ok) await refuse(r.why);
  return r.ok;
}

// The same message must not be sent twice (for example while an old and a new copy of the chat
// reader briefly overlap).
const recentChat = new Map();
function isDuplicate(msg) {
  const now = Date.now();
  const key = [msg.platform, msg.user, msg.text].join('|');
  recentChat.forEach((t, k) => { if (now - t > 3000) recentChat.delete(k); });
  if (recentChat.has(key)) return true;
  recentChat.set(key, now);
  return false;
}

// ---- soundbites ---------------------------------------------------------------------------------
// The relay (SimpleVoice OBS) keeps the sound clips. The extension only asks which emote names have one,
// so that the chat page forwards a message that is nothing but such emotes. The names are kept in
// storage for the chat pages (they read them there). VoiceStudio's relay has no such list: then it is empty.
let sbCheckedAt = 0;
// Asks the relay which emote names have a clip. A normal check is made at most once a minute; a forced
// one (an emote name nobody knows yet showed up in the chat) at most every 3 seconds. When the relay does
// not answer, the old list is kept.
async function refreshSoundbites(force) {
  const now = Date.now();
  if (now - sbCheckedAt < (force ? 3000 : 60000)) return;
  sbCheckedAt = now;
  const cfg = await getConfig();
  let names = [];
  if (cfg.enabled && S.isSimpleVoice(cfg)) {
    names = null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const secret = await getSecret();
      const res = secret ? await S.relayFetch(secret, S.trimUrl(cfg.relayUrl) + '/v1/soundbites', { cache: 'no-store', signal: ctrl.signal }) : null;
      if (res && res.ok) {
        const data = await res.json();
        names = (data.soundbites || []).map((e) => String(e.name || '')).filter(Boolean).slice(0, 400);
      }
    } catch (e) { /* relay not reachable: keep the old list */ } finally { clearTimeout(timer); }
  }
  if (names === null) return;
  await chrome.storage.local.set({ soundbites: { names, at: now } });
}

// The clip names. When the text holds an emote name that is not in the list, the list is asked for again
// (a clip added a moment ago).
async function soundbiteNames(text) {
  await refreshSoundbites(false);
  let { soundbites } = await chrome.storage.local.get('soundbites');
  let names = (soundbites && soundbites.names) || [];
  if (text && S.unknownEmotes(text, names).length) {
    await refreshSoundbites(true);
    ({ soundbites } = await chrome.storage.local.get('soundbites'));
    names = (soundbites && soundbites.names) || [];
  }
  return names;
}

// Soundbites the owner gave a level (Settings). A chatter who does not reach it loses only that emote.
async function restrictEmotes(cfg, msg) {
  const { sbSubsOnly, sbLevels } = await chrome.storage.local.get(['sbSubsOnly', 'sbLevels']);
  const levels = S.soundbiteLevels(sbSubsOnly, sbLevels);
  const names = Object.keys(levels);
  const blocked = names.length ? S.emoteTokens(msg.text, names) : [];
  if (!blocked.length) return msg.text;
  const asked = {}, denied = [];
  for (const tok of blocked) {
    const name = tok.replace(/:/g, '').toLowerCase();
    const need = levels[name];
    if (!asked[need]) asked[need] = await chatterReaches(cfg, msg, need, tok);
    if (!asked[need].ok) {
      denied.push(name);
      if (denied.length === 1) await refuse(asked[need].why);
    }
  }
  return denied.length ? S.dropEmotes(msg.text, denied) : msg.text;
}

// Spam limits for clips (Settings, section 4): the same clip waits 20 s (default) whoever writes it, a different clip waits 10 s after any clip.
// A clip that has to wait is only taken out of the message. Runs one message at a time, so the state is not mixed up.
let clipChain = Promise.resolve();
function limitClips(text) {
  const run = clipChain.then(async () => {
    const names = await soundbiteNames(text);
    if (!names.length || !S.emoteTokens(text, names).length) return text;
    const { sbLimits } = await chrome.storage.local.get('sbLimits');
    const { clipState } = await chrome.storage.session.get('clipState');
    const r = S.applyClipLimits(text, names, S.soundbiteLimits(sbLimits), clipState, Date.now());
    await chrome.storage.session.set({ clipState: r.state });
    return r.text;
  });
  clipChain = run.catch(() => {});
  return run;
}

// ---- Debug timing (test build) --------------------------------------------------------------
// When it is switched on in the settings, every chat message with an emote or a command gets a list of
// times (milliseconds on this computer's clock) for each step, saved in the browser. The settings page
// puts them together with the relay's and the OBS page's times, so a delay can be pinned to one step.
// Switched off, nothing is measured or kept.
const SW_START = Date.now(); // when this background script started (a late start shows up as a delay)
let dbgOn = false;
let dbgCount = 0;
const dbgReady = chrome.storage.local.get('dbgOn').then((r) => { dbgOn = !!r.dbgOn; }, () => {});
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.dbgOn) dbgOn = !!ch.dbgOn.newValue; });

function dbgStart(msg) {
  const text = String(msg.text || '');
  if (!dbgOn || !(text.charAt(0) === '!' || /:[^\s:]{1,60}:/.test(text))) return null;
  const t = { sw: SW_START, ba: msg.recvAt || Date.now(), bh: Date.now() };
  const ts = msg.ts || {};
  ['cs', 'cw', 'hv'].forEach((k) => { if (typeof ts[k] === 'number') t[k] = ts[k]; });
  const api = apiSeen.get(S.chatterKey(msg.platform, msg.user) + '|' + S.cleanText(text));
  if (api) { t.rc = api.rc; t.rn = api.rn; t.ra = api.ra; }
  return { n: Date.now() * 10 + (dbgCount++ % 10), t, src: msg.platform + ' page', text: text.slice(0, 60), why: 'not sent', sent: false };
}
function dbgMark(D, key) { if (D && D.t[key] === undefined) D.t[key] = Date.now(); }
function dbgEnd(D, why) { if (D) D.why = why; }
async function dbgSave(D) {
  if (!D) return;
  D.t.be = Date.now();
  try {
    const { dbgLog } = await chrome.storage.local.get('dbgLog');
    const list = Array.isArray(dbgLog) ? dbgLog : [];
    list.push({ n: D.n, src: D.src, text: D.text, why: D.sent ? 'sent' : D.why, t: D.t });
    await chrome.storage.local.set({ dbgLog: list.slice(-200) });
  } catch (e) { /* the log is only for testing */ }
}

// What the background script has seen since it started (for "Copy log" when the log is empty).
const dbgStat = { since: SW_START, seen: 0, matched: 0, lastAt: 0 };

async function handleChat(msg) {
  await dbgReady;
  dbgStat.seen++;
  dbgStat.lastAt = Date.now();
  const D = dbgStart(msg);
  if (D) dbgStat.matched++;
  try {
    await handleChatInner(msg, D);
  } finally {
    await dbgSave(D);
  }
}

async function handleChatInner(msg, D) {
  if (isDuplicate(msg)) return dbgEnd(D, 'dropped: same message again');
  const cfg = await getConfig();
  dbgMark(D, 'bc');
  if (!cfg.enabled || !cfg.overlayId) return dbgEnd(D, 'dropped: extension off');
  if (S.isIgnoredName(cfg, msg.user)) return dbgEnd(D, 'dropped: ignored name'); // completely ignored (bots and so on)
  msg = Object.assign({}, msg, { text: await restrictEmotes(cfg, msg) });
  dbgMark(D, 'bl');
  msg = Object.assign({}, msg, { text: await limitClips(msg.text) });
  dbgMark(D, 'bq');
  const result = S.parse(msg.text, cfg.mappings, { removeCommand: cfg.removeCommand, maxChars: cfg.maxChars });
  const who = S.chatterKey(msg.platform, msg.user);

  if (result.match) {
    if (!(await mayUse(cfg, result.mapping, msg))) return dbgEnd(D, 'dropped: not allowed for this chatter');
    dbgMark(D, 'bm');
    if (!(await relayReady(cfg))) return dbgEnd(D, 'dropped: relay not ready');
    dbgMark(D, 'br');
    if (!(await cooldownOk(who, cfg.cooldownSec))) return dbgEnd(D, 'dropped: cooldown');
    await postToRelay(cfg, S.buildPayload(cfg, result, { user: msg.user, platform: msg.platform }), D);
    return;
  }

  // ---- soundbite emotes without a command ----
  // A message that is only emotes plays its clips. A message with text and emotes plays the clips too; the
  // text is only read when "Read all chat" is on (then the whole line is read, clips inside it).
  const sbNames = await soundbiteNames(msg.text);
  dbgMark(D, 'bn');
  const isOnly = sbNames.length && S.soundbiteOnly(msg.text, sbNames);
  const withText = sbNames.length && !isOnly && !cfg.readAll && S.emoteTokens(msg.text, sbNames).length;
  if (isOnly || withText) {
    if (!(await relayReady(cfg))) return dbgEnd(D, 'dropped: relay not ready');
    dbgMark(D, 'br');
    if (!(await cooldownOk('sb:' + who, cfg.cooldownSec))) return dbgEnd(D, 'dropped: cooldown');
    // The relay says nothing for a clip, but the request carries a voice like every other one.
    const first = (cfg.mappings || []).find((m) => m.voice);
    const voice = cfg.allVoice || (first && first.voice) || 'default';
    const clipText = isOnly ? S.cleanText(msg.text) : S.emoteTokens(msg.text, sbNames).join(' ');
    await postToRelay(cfg, S.buildChatPayload(cfg, clipText, voice, { user: msg.user, platform: msg.platform }, false), D);
    return;
  }

  // ---- read all chat ----
  if (!cfg.readAll) return dbgEnd(D, 'dropped: no clip left to play (spam limit, level or unknown emote)');
  const line = S.allLine(cfg, msg.text);
  if (!line.ok) return;
  if (!(await relayReady(cfg))) return;
  if (!(await cooldownOk('all:' + who, cfg.allCooldownSec))) return;
  // Voice ids belong to one program, so each program keeps its own chatter -> voice list.
  const cvKey = 'chatterVoices_' + (S.isSimpleVoice(cfg) ? 'simplevoice' : 'voicestudio');
  const stored = await chrome.storage.session.get([cvKey, 'lastSpeaker']);
  const lastSpeaker = stored.lastSpeaker;
  const assigned = stored[cvKey] || {};
  const pick = S.pickAllVoice(cfg, who, assigned);
  if (!pick.voice) {
    await saveStats({ lastError: 'Read all chat: choose a voice in the settings.' });
    return;
  }
  if (pick.assign) {
    assigned[who] = pick.assign;
    const keys = Object.keys(assigned);
    if (keys.length > 5000) delete assigned[keys[0]];
    await chrome.storage.session.set({ [cvKey]: assigned });
  }
  const now = Date.now();
  const withName = S.needsName(cfg, who, lastSpeaker, now);
  await chrome.storage.session.set({ lastSpeaker: { key: who, at: now } });
  await postToRelay(cfg, S.buildChatPayload(cfg, line.text, pick.voice, { user: msg.user, platform: msg.platform }, withName), D);
}

async function handleTest() {
  const cfg = await getConfig();
  if (!(await relayReady(cfg, true))) return { ok: false, error: S.relayGateMessage(gate) };
  const mapping = (cfg.mappings || []).find((m) => m.command && m.voice);
  if (!mapping) return { ok: false, error: 'Add a command and voice first.' };
  const result = { mapping, command: S.normalizeCommand(mapping.command), spoken: 'This is a test of the command !' + S.normalizeCommand(mapping.command) + '.' };
  return postToRelay(cfg, S.buildPayload(cfg, result, { user: 'test', platform: 'extension' }));
}

// Which chat tabs are open and being listened to (shown in the popup).
async function recordChatStatus(tabId, frameId, msg) {
  const { chatTabs } = await chrome.storage.session.get('chatTabs');
  const map = chatTabs || {};
  const now = Date.now();
  Object.keys(map).forEach((k) => { if (now - map[k].at > 60000) delete map[k]; });
  map[tabId + ':' + frameId] = {
    tab: tabId,
    platform: String(msg.platform || ''),
    listening: !!msg.listening,
    seen: Number(msg.seen) || 0,
    last: String(msg.last || '').slice(0, 40),
    at: now
  };
  await chrome.storage.session.set({ chatTabs: map });
}

// ---- update check -------------------------------------------------------------------------
// Asks GitHub which release is newest (public, no login, nothing about the user is sent) and stores
// the answer. It only informs: the user installs the new version by hand. At most once a day.
const UPDATE_EVERY = 24 * 3600 * 1000;
let updating = null;

async function checkForUpdate(force) {
  const cfg = await getConfig();
  if (!force && !cfg.updateCheck) return null;
  const { update } = await chrome.storage.local.get('update');
  if (!force && update && Date.now() - update.checkedAt < UPDATE_EVERY) return update;
  if (updating) return updating;
  updating = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(S.UPDATE_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', signal: ctrl.signal });
      if (!res.ok) throw new Error('GitHub answered ' + res.status);
      const tag = String((await res.json()).tag_name || '');
      if (!S.parseVersion(tag)) throw new Error('unexpected version');
      const next = { checkedAt: Date.now(), latest: tag.replace(/^[vV]/, ''), error: '' };
      await chrome.storage.local.set({ update: next });
      return next;
    } catch (e) {
      // keep the last known answer, try again in about 30 minutes
      const next = Object.assign({ latest: '' }, update || {}, { checkedAt: Date.now() - UPDATE_EVERY + 30 * 60 * 1000, error: e.name === 'AbortError' ? 'GitHub did not answer' : String(e.message || e) });
      await chrome.storage.local.set({ update: next });
      return next;
    } finally {
      clearTimeout(timer);
      updating = null;
    }
  })();
  return updating;
}

let chatQueue = Promise.resolve();

// ---- Rumble: the Live Stream API keeps the subscriber list fresh --------------------------------
// The chat page reader triggers the soundbites and commands. With a Rumble key saved and a Rumble chat open in
// a tab, the API is asked every 750 ms only to keep the subscriber list and the owner name up to date (the
// sure check for permission levels). It does not trigger anything. For the Debug timing it also notes when the
// API first listed each message, so the page and the API can be compared.
const RUMBLE_POLL_MS = 750;
const rp = { running: false, lastTab: 0, okAt: 0, state: { seen: {}, primed: false } };
// When the API first listed a message (user|text), for the Debug timing of the same message read from the page.
const apiSeen = new Map();

async function setRumbleApiState(ok, text) {
  try { await chrome.storage.session.set({ rumbleApi: { at: Date.now(), ok, text } }); } catch (e) { /* ignore */ }
}

function startRumblePoll() {
  if (rp.running) return;
  rp.running = true;
  rumblePollLoop().catch(() => {}).then(() => { rp.running = false; rp.okAt = 0; });
}

async function rumblePollLoop() {
  rp.state = { seen: {}, primed: false };
  let lastText = '';
  for (;;) {
    const cfg = await getConfig();
    if (!cfg.enabled || !cfg.overlayId || !cfg.rumbleKey) { await setRumbleApiState(false, 'not used (no Rumble key)'); return; }
    if (Date.now() - rp.lastTab > 90000) { await setRumbleApiState(false, 'stopped (no Rumble chat open)'); return; }
    const t0 = Date.now();
    const answer = await askRumble(cfg);
    const gotAt = Date.now();
    if (answer.data) {
      const parsed = S.parseRumbleAnswer(answer.data);
      if (parsed.ok) rumbleCache = { at: Date.now(), key: cfg.rumbleKey, parsed };
      const hasStream = Array.isArray(answer.data.livestreams) && answer.data.livestreams.some((l) => l && l.chat);
      const fresh = S.rumbleNewMessages(rp.state, answer.data);
      if (hasStream) rp.okAt = Date.now();
      const text = hasStream ? 'keeping the subscriber list up to date (every 0.75 s)' : 'no live stream found';
      if (text !== lastText) { lastText = text; await setRumbleApiState(hasStream, text); }
      else await chrome.storage.session.set({ rumbleApiTick: Date.now() }); // keeps this background script awake
      if (dbgOn) {
        const now = Date.now();
        apiSeen.forEach((v, k) => { if (now - v.ra > 60000) apiSeen.delete(k); });
        for (const m of fresh) apiSeen.set(S.chatterKey('rumble', m.user) + '|' + S.cleanText(m.text), { ra: gotAt, rc: m.createdMs || 0, rn: answer.data && Number(answer.data.now) > 0 ? Number(answer.data.now) * 1000 : 0 });
      }
    } else {
      rp.okAt = 0;
      const text = 'not working: ' + (answer.error || 'no answer');
      if (text !== lastText) { lastText = text; await setRumbleApiState(false, text); }
      else await chrome.storage.session.set({ rumbleApiTick: Date.now() });
    }
    const wait = RUMBLE_POLL_MS - (Date.now() - t0);
    await new Promise((r) => setTimeout(r, wait > 50 ? wait : 50));
  }
}


chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || sender.id !== chrome.runtime.id) return false;
  if (msg.type === 'dbgstate') {
    sendResponse({ on: dbgOn, stat: dbgStat, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (msg.type === 'chatstatus') {
    if (sender.tab) recordChatStatus(sender.tab.id, sender.frameId || 0, msg).catch(() => {});
    if (msg.platform === 'rumble') { rp.lastTab = Date.now(); startRumblePoll(); }
    refreshSoundbites(false).catch(() => {});
    return false;
  }
  if (msg.type === 'chat') {
    // one at a time, in arrival order, so quick messages are spoken in the order they were written
    msg.recvAt = Date.now();
    chatQueue = chatQueue.then(() => handleChat(msg)).then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'emotelist') {
    // From a chat page the Settings page opened: the emote list that page holds. Only plain names and files are kept.
    const groups = Array.isArray(msg.groups) ? msg.groups.slice(0, 20).map((g) => ({
      title: String((g && g.title) || ''), channel: String((g && g.channel) || ''), sitewide: !!(g && g.sitewide),
      emotes: (Array.isArray(g && g.emotes) ? g.emotes : []).slice(0, 500).map((e) => ({ name: String((e && e.name) || ''), subsOnly: !!(e && e.subsOnly), file: String((e && e.file) || '') })).filter((e) => e.name)
    })) : [];
    if (!sender || !sender.tab || !groups.length) { sendResponse({ ok: false }); return false; }
    chrome.storage.local.set({ emoteList: { at: Date.now(), tab: sender.tab.id, groups } }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'updatecheck') {
    checkForUpdate(!!msg.force).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'relaycheck') {
    getConfig().then((cfg) => relayReady(cfg, !!msg.force)).then(() => sendResponse({ ok: true, gate }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'rumblecheck') {
    // the "Test the key" button in the settings: one ask, only a short result goes back
    getConfig().then((cfg) => { if (!cfg.rumbleKey) return { ok: false, error: 'No Rumble key is saved.' }; return askRumble(cfg).then((a) => {
      if (!a.data) return { ok: false, error: a.error };
      const r = S.parseRumbleAnswer(a.data);
      return r.ok ? { ok: true, listed: r.listed, total: r.total, admin: r.admin } : { ok: false, error: r.error };
    }); }).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'resetvoices') {
    chrome.storage.session.remove(['chatterVoices', 'chatterVoices_voicestudio', 'chatterVoices_simplevoice', 'lastSpeaker']).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'test') {
    handleTest().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  return false;
});

// Chrome only adds content scripts to pages that load after the extension is installed or
// reloaded. So that nobody has to refresh their chat tab, add the chat readers to the tabs that
// are already open.
async function injectIntoOpenTabs() {
  const scripts = chrome.runtime.getManifest().content_scripts || [];
  for (const cs of scripts) {
    const hosts = Array.from(new Set(cs.matches.map((m) => (m.match(/^(https:\/\/[^/]+)\//) || [])[1]).filter(Boolean)));
    let tabs = [];
    try { tabs = await chrome.tabs.query({ url: hosts.map((h) => h + '/*') }); } catch (e) { continue; }
    for (const t of tabs) {
      chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: !!cs.all_frames }, files: cs.js }).catch(() => {});
    }
  }
}

chrome.runtime.onStartup.addListener(() => {
  checkForUpdate(false).catch(() => {});
  getConfig().then((cfg) => relayReady(cfg, true)).catch(() => {});
});

chrome.runtime.onInstalled.addListener(async () => {
  injectIntoOpenTabs().catch(() => {});
  checkForUpdate(false).catch(() => {});
  const cfg = await getConfig();
  relayReady(cfg, true).catch(() => {});
  if (!cfg.overlayId) {
    cfg.overlayId = S.randomId();
    await chrome.storage.local.set({ config: cfg });
  }
});
