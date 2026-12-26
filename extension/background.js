/*
 * Background script: matches chat messages against your commands and forwards them to the relay.
 * Chrome runs it as a service worker and loads lib/shared.js here. Firefox runs it as an event page
 * and loads lib/shared.js first through the manifest (background.scripts).
 */
if (typeof importScripts === 'function') importScripts('lib/emoji.js', 'lib/chatmaker.js', 'lib/bot.js', 'lib/shared.js');
const S = self.VSShared;
const VC = self.VSChat;

const SWITCHED_OFF = 'The extension is switched off (6. Behavior + Spamguard, tab General).';

async function getConfig() {
  const { config } = await chrome.storage.local.get('config');
  return S.withDefaults(config);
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
// The relay must answer GET /info (open, no secret) with protocol 4 or higher, a version that is new enough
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

// Is a program that makes speech behind the relay? SimpleVoice OBS is its own relay. The standalone relay only passes
// calls on to VoiceStudio, so VoiceStudio is asked through it.
let voiceState = { ok: false, at: 0, url: '' };
async function voiceReady(cfg, force) {
  const simple = S.isSimpleVoice(cfg);
  const url = S.trimUrl(cfg.relayUrl);
  if (!force && voiceState.url === url && Date.now() - voiceState.at < (voiceState.ok ? 8000 : 3000)) return voiceState.ok;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  let ok = false;
  try {
    // SimpleVoice OBS has its own voice, unless its engine is set to None (no voice and no soundbites)
    if (simple) ok = (await (await fetch(url + '/info', { cache: 'no-store', signal: ctrl.signal })).json()).engine !== 'off';
    else ok = (await S.relayFetch(await getSecret(), url + '/vs/health', { cache: 'no-store', signal: ctrl.signal })).ok;
  } catch (e) { ok = simple; /* no answer: VoiceStudio is not connected; SimpleVoice is found out by the send itself */ } finally { clearTimeout(timer); }
  voiceState = { ok, at: Date.now(), url };
  return ok;
}

async function postToRelay(cfg, payload, D) {
  if (!(await voiceReady(cfg))) {
    const error = S.isSimpleVoice(cfg) ? 'The engine of SimpleVoice OBS is set to None.' : 'VoiceStudio is not connected to the relay.';
    if (D) D.why = 'no voice program';
    await saveStats({ lastError: 'Not read: ' + error });
    return { ok: false, error };
  }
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

// ---- permission levels ------------------------------------------------------------------------------
// The badges the chat page shows come first (only the Rumble reader reads badges). As an extra check the relay (which
// holds the platform keys; the extension never does) is asked with a signed call whether the name is a subscriber or
// the channel's own account. The answer is kept for 30 seconds, so a busy chat does not ask the relay for every
// command. An old relay, an unknown answer or an error count as "not verified": the badges alone decide then.
const ROLE_CACHE_MS = 30000;
const roleCache = new Map(); // platform|name -> { at, group }

async function relayRole(cfg, platform, user) {
  const name = S.nameKey(user);
  if (!name) return '';
  const key = platform + '|' + name;
  const hit = roleCache.get(key);
  if (hit && Date.now() - hit.at < ROLE_CACHE_MS) return hit.group;
  let group = '';
  try {
    if ((await relayReady(cfg)) && gate.protocol >= S.RELAY_ALERTS_PROTOCOL) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const res = await S.relayFetch(await getSecret(), S.trimUrl(cfg.relayUrl) + '/v1/roles/check', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ platform, user: String(user).slice(0, 80) }), signal: ctrl.signal
        });
        if (res.ok) group = S.roleGroup(await res.json().catch(() => null));
      } finally { clearTimeout(timer); }
    }
  } catch (e) { group = ''; }
  if (roleCache.size > 500) roleCache.clear();
  roleCache.set(key, { at: Date.now(), group });
  return group;
}

// Why a command was not read: shown in the popup (the red line). One short sentence.
async function refuse(why) {
  await saveStats({ lastError: 'Not read: ' + why });
}

// Does this chatter reach the level a voice or a soundbite needs? Everyone: yes. For every other level the badges in
// the chat page count first; when they are not enough the relay's role check (owner, subscriber) is the extra check.
// Returns { ok } or { ok: false, why }.
async function chatterReaches(cfg, msg, need, what) {
  need = S.normalizeLevel(need);
  if (need === 'everyone') return { ok: true };
  const label = S.levelName(need);
  if (S.levelAllows(need, S.chatterRank(msg.badges, ''))) return { ok: true };
  const group = await relayRole(cfg, msg.platform, msg.user);
  if (S.levelAllows(need, S.chatterRank(msg.badges, group))) return { ok: true };
  return { ok: false, why: (msg.user || 'This chatter') + ' is not allowed (' + what + ' is for "' + label + '")' };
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
  // emote pictures count too: two messages with the same words and different emotes are two messages
  const pics = ((msg.rich && Array.isArray(msg.rich.p) && msg.rich.p) || []).map((p) => (p && p.u) || '').join(' ');
  const key = [msg.platform, msg.user, msg.text, msg.don ? msg.don.kind + msg.don.text + msg.don.count : '', pics].join('|');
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

// ---- Debug timing --------------------------------------------------------------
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

// ---- Chat overlay (Settings > Chatmaker): every chat line, not only commands, goes to the chat page in OBS ----------
// The chat page listens to its own ID (cfg.chat.id) by asking the relay (lib/link.js) and only draws. The relay passes on just
// text, voice, model, user, platform, command and kind, so how the line looks (colour, avatar, badges, emote pictures)
// travels packed inside the text (lib/chatmaker.js packLine). A voice is required by the relay; "-" is not read by
// anything, because no speech page listens to this ID. Lines are sent in order, one at a time, without holding up speech.
let chatFwd = Promise.resolve();
let chatStatLast = { ok: null, at: 0 };
// What the settings page shows ("OBS is connected" / the last error). Written when it changes, else at most every 5 seconds.
async function saveChatStat(ok, listeners, error) {
  const now = Date.now();
  if (chatStatLast.ok === ok && now - chatStatLast.at < 5000) return;
  chatStatLast = { ok, at: now };
  await chrome.storage.session.set({ chatStat: { at: now, ok, listeners: typeof listeners === 'number' ? listeners : null, error: error || '' } });
}
// The rooms of the chat: all platforms together (chat.id), one room per platform (chat.id-<platform>) and, when
// "also on the global address" is on, the global overlay (its ID is cfg.overlayId). The relay keeps one look per room.
function chatRooms(cfg) {
  const rooms = [cfg.chat.id].concat(VC.PLATFORMS.map((p) => VC.roomId(cfg.chat, p)));
  if (cfg.chat.global && cfg.overlayId) rooms.push(cfg.overlayId);
  return rooms;
}
let chatPushed = '';
// Tells the relay the look of the chat (once per change). Sets the rooms of the chat; takes it off the global address when that switch is off.
async function pushChatStyle(cfg) {
  const sig = [S.trimUrl(cfg.relayUrl), cfg.chat.id, cfg.chat.ck || '', cfg.chat.global ? cfg.overlayId : '-', JSON.stringify(VC.styleDiff(cfg.chat.s))].join('|');
  if (sig === chatPushed) return { ok: true };
  const url = S.trimUrl(cfg.relayUrl) + '/v1/chat/style';
  const secret = await getSecret();
  const style = VC.styleDiff(cfg.chat.s);
  const calls = [{ ids: chatRooms(cfg), style, key: cfg.chat.ck || undefined }];
  if (!cfg.chat.global && cfg.overlayId) calls.push({ ids: [cfg.overlayId], style: null });
  for (const body of calls) {
    const res = await S.relayFetch(secret, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { if (res.status === 401) gate = { ok: null, at: 0, url: '', engine: '' }; return { ok: false, error: 'Relay answered ' + res.status + ' for the chat look.' }; }
  }
  chatPushed = sig;
  return { ok: true };
}

// Sends one chat line (a "chatline": no voice, never spoken) to the chat rooms. Returns { ok, listeners, error }.
async function sendChatLine(cfg, msg) {
  if (!(await relayReady(cfg))) return { ok: false, error: 'The relay is not ready (see the pairing page).' };
  if (!(gate.protocol >= S.RELAY_CHAT_PROTOCOL)) return { ok: false, error: 'The relay is too old for the chat overlay. Update the relay.' };
  const pushed = await pushChatStyle(cfg).catch((e) => ({ ok: false, error: String(e.message || e) }));
  if (!pushed.ok) { await saveChatStat(false, null, pushed.error); return pushed; }
  const plat = VC.PLATFORMS.indexOf(msg.platform) !== -1 ? msg.platform : '';
  const to = [];
  if (plat) to.push(VC.roomId(cfg.chat, plat));
  if (cfg.chat.global && cfg.overlayId) to.push(cfg.overlayId);
  // nothing is shown longer than "Max characters per message"
  const whole = msg.rich && Array.isArray(msg.rich.p) && msg.rich.p.length ? msg.rich.p : [String(msg.text || '')];
  const short = Object.assign({}, msg, { rich: Object.assign({}, msg.rich, { p: VC.cutParts(whole, cfg.maxChars) }) });
  const payload = { kind: 'chatline', text: VC.packLine(short), user: String(msg.user || '').slice(0, 60), platform: String(msg.platform || ''), to };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  let out;
  try {
    const res = await S.relayFetch(await getSecret(), S.trimUrl(cfg.relayUrl) + '/send?id=' + encodeURIComponent(cfg.chat.id), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctrl.signal
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) gate = { ok: null, at: 0, url: '', engine: '' };
    out = res.ok && data.ok ? { ok: true, listeners: data.listeners } : { ok: false, error: 'Relay answered ' + res.status };
  } catch (e) {
    out = { ok: false, error: e.name === 'AbortError' ? 'Relay did not answer' : (e.message || String(e)) };
  } finally {
    clearTimeout(timer);
  }
  await saveChatStat(out.ok, out.listeners, out.error);
  return out;
}

function forwardChat(cfg, msg) {
  const chat = cfg.chat;
  if (!chat || !chat.on || !chat.id || !msg.rich) return;
  if (chat.plats && chat.plats[msg.platform] === false) return; // this platform is switched off for the chat
  chatFwd = chatFwd.then(() => sendChatLine(cfg, msg)).catch(() => {});
}

// The amount as a number (100 bits are about one dollar).
function cleanDonation(don) {
  const text = String((don && don.text) || '');
  // only money counts as an amount (a membership milestone has a number in its words too)
  const money = don && ['rant', 'superchat', 'sticker', 'bits'].indexOf(don.kind) !== -1;
  const amount = money ? VC.amountOf(text) / (don.kind === 'bits' ? 100 : 1) : 0;
  return VC.cleanDon(Object.assign({}, don, { amount }));
}

// The donation voice: "Name donated $5: message", only on the global OBS address, never dropped by the chat queue.
async function speakDonation(cfg, msg, D) {
  const voice = cfg.chat.dv.voice || cfg.allVoice || ((cfg.mappings || []).find((m) => m.voice) || {}).voice;
  if (!voice) { await saveStats({ lastError: 'Donation voice: choose a voice in the Chatmaker.' }); return dbgEnd(D, 'dropped: no donation voice'); }
  // notices carry the site's own sentence as their text: only what a person wrote with money is read
  const written = ['rant', 'superchat', 'bits'].indexOf(msg.don.kind) !== -1 ? String(msg.text || '').replace(/^!\S+\s*/, '') : '';
  const line = written ? S.allLine(cfg, written) : { ok: false };
  const spoken = String(msg.user || 'Someone') + ' ' + VC.donSpoken(msg.don, msg.platform) + (line.ok ? ': ' + line.text : '');
  if (!(await relayReady(cfg))) return dbgEnd(D, 'dropped: relay not ready');
  const payload = S.buildChatPayload(cfg, spoken, voice, { user: msg.user, platform: msg.platform }, false);
  delete payload.kind;
  delete payload.maxQueue;
  payload.gain = cfg.chat.dv.vol;
  // SimpleVoice OBS: the voice and the alert of the same donation take turns (the test line speaks at once)
  if (S.isSimpleVoice(cfg) && String(msg.lid || '').indexOf('test-') !== 0) {
    const kind = { rant: 'tip', superchat: 'tip', sticker: 'tip', bits: 'tip', gifted: 'gift', sub: 'sub', raid: 'raid' }[msg.don.kind];
    const amount = kind === 'tip' ? msg.don.amount : kind === 'gift' ? (msg.don.count || 1) : 0;
    if (kind) payload.turn = { kind, name: String(msg.user || '').slice(0, 60), amount: amount || 0, order: cfg.chat.dv.order === 'before' ? 'before' : 'after' };
  }
  await postToRelay(cfg, payload, D);
}

// Orders for the chat page: remove these lines, or all of them. They go to every chat room.
async function sendChatControl(order) {
  const cfg = await getConfig();
  if (!cfg.chat || !cfg.chat.on || !cfg.chat.id) return { ok: false, error: 'Switch the chat overlay on and click Save first.' };
  if (!(await relayReady(cfg)) || !(gate.protocol >= S.RELAY_CHAT_PROTOCOL)) return { ok: false, error: 'The relay is not ready or too old for the chat overlay.' };
  const to = chatRooms(cfg).filter((id) => id !== cfg.chat.id);
  const payload = { kind: 'chatline', text: JSON.stringify(Object.assign({ v: 1 }, order)), user: '', platform: '', to };
  try {
    const res = await S.relayFetch(await getSecret(), S.trimUrl(cfg.relayUrl) + '/send?id=' + encodeURIComponent(cfg.chat.id), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    return res.ok ? { ok: true } : { ok: false, error: 'Relay answered ' + res.status };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
function removeChatLines(ids) {
  chatFwd = chatFwd.then(async () => {
    const cfg = await getConfig();
    if (cfg.chat && cfg.chat.removeDeleted !== false) await sendChatControl({ x: ids });
  }).catch(() => {});
}

// "Send test line" in Settings > Chatmaker: one made-up line through the same path (also pushes the look).
async function chatTest(donation) {
  const cfg = await getConfig();
  if (!cfg.chat || !cfg.chat.id) return { ok: false, error: 'Click Save first.' };
  if (!cfg.enabled) return { ok: false, error: SWITCHED_OFF };
  const m = VC.randomLine({ donation: !!donation });
  const msg = {
    user: m.user, platform: m.platform, don: m.don, lid: 'test-' + Date.now(), text: m.parts.map((p) => (p.t === 't' ? p.v : p.a)).join(''),
    rich: { c: m.color, b: m.badges.map((b) => ({ l: b.type, u: '' })), p: m.parts.map((p) => (p.t === 't' ? p.v : { u: p.u, a: p.a })) }
  };
  const out = await sendChatLine(cfg, msg);
  if (msg.don && cfg.chat.dv && cfg.chat.dv.on) await speakDonation(cfg, msg, null);
  return out;
}

// When the look is saved, the relay is told at once (not only with the next chat line).
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !ch.config) return;
    getConfig().then((cfg) => { if (cfg.chat && cfg.chat.em && cfg.chat.em.id && cfg.enabled) relayReady(cfg).then((ok) => ok && pushEmojiLook(cfg)).catch(() => {}); }).catch(() => {});
    getConfig().then((cfg) => { if (creditsOn(cfg)) relayReady(cfg).then((ok) => ok && pushCreditsLook(cfg)).catch(() => {}); }).catch(() => {});
    getConfig().then((cfg) => { if (cfg.chat && cfg.chat.on && cfg.chat.id && cfg.enabled) return relayReady(cfg).then((ok) => ok && gate.protocol >= S.RELAY_CHAT_PROTOCOL && pushChatStyle(cfg)); }).catch(() => {});
  });
} catch (e) { /* tests without it */ }

// ---- Structure logger (Debug): what the chat readers find on each platform ------------------------------------
// The chat pages count their findings and send them every 30 seconds while the logger is switched on (structOn).
// One write at a time, so two pages at once do not overwrite each other. "Only the last 30 days" (struct30, on by
// default) drops entries not seen for 30 days.
let structChain = Promise.resolve();
function structLogSave(msg) {
  structChain = structChain.then(async () => {
    const { structOn, struct30, structLog } = await chrome.storage.local.get(['structOn', 'struct30', 'structLog']);
    if (!structOn) return;
    const items = (Array.isArray(msg.items) ? msg.items : []).slice(0, 200).map((it) => Object.assign({}, it, { platform: msg.platform }));
    await chrome.storage.local.set({ structLog: S.structLogAdd(structLog, items, Date.now(), struct30 !== false) });
  }).catch(() => {});
  return structChain;
}

// What the background script has seen since it started (for "Copy log" when the log is empty).
// The Rumble alert of SimpleVoice OBS is triggered by the Live Stream API, but shows the name seen in the chat (a rant
// can be posted under a channel name). The chat is quicker than the API, so the relay is told what was seen.
async function noteChatName(cfg, msg) {
  const secret = await getSecret();
  if (!secret) return;
  const gift = msg.don.kind === 'gifted';
  const body = { kind: gift ? 'gift' : 'tip', name: String(msg.user || '').slice(0, 60), text: gift ? '' : String(msg.text || '').slice(0, 200), amount: gift ? (msg.don.count || 1) : msg.don.amount };
  if (!body.name || !(body.amount > 0)) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    await S.relayFetch(secret, S.trimUrl(cfg.relayUrl) + '/v1/alerts/chatname', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (e) { /* the relay is not reachable: the alert then shows the name the API gives */ } finally { clearTimeout(timer); }
}

// ---- emoji overlay: which emojis were written, and by what kind of viewer; the page decides what to do with them ------
const EM = self.VSEmoji;
let emojiQueue = [], emojiTimer = 0, emojiSent = '';
function emojiOn(cfg) { return !!(cfg.enabled && cfg.chat && cfg.chat.em && cfg.chat.em.on && cfg.chat.em.id); }
// One chat line -> what the emoji page needs of it, or null when there is nothing for it.
function emojiItem(msg) {
  const rich = msg.rich || {}, parts = Array.isArray(rich.p) && rich.p.length ? rich.p : [String(msg.text || '')];
  const emotes = [], words = [];
  let text = '';
  for (const p of parts) {
    if (typeof p === 'string') { text += p + ' '; EM.emojisIn(p).forEach((c) => emotes.push({ c })); (p.match(/:[^:\s]{1,24}:/g) || []).forEach((w) => words.push(w.slice(1, -1))); }
    else if (p && p.u) emotes.push({ u: String(p.u), n: String(p.a || '').replace(/^:|:$/g, '').slice(0, 40) });
  }
  const labels = Array.isArray(rich.b) && rich.b.length ? rich.b.map((b) => VC.badgeType(b && b.l, b && b.u)) : (msg.badges || []).map((b) => VC.badgeType(String(b)));
  const don = msg.don;
  const kind = !don ? '' : ['rant', 'superchat', 'sticker', 'bits'].indexOf(don.kind) !== -1 ? 'tip' : don.kind === 'gifted' ? 'gift' : don.kind === 'sub' ? 'sub' : '';
  const first = text.trim().split(/\s+/)[0] || '';
  const cmd = first.charAt(0) === '!' ? first.slice(0, 20) : '';
  if (!emotes.length && !words.length && !cmd && !kind) return null;
  return { platform: msg.platform, user: String(msg.user || '').slice(0, 60), roles: labels.filter((x) => x !== 'other'), kind, cmd, words: words.slice(0, 20), emotes: emotes.slice(0, 40) };
}
function noteEmoji(cfg, msg) {
  if (!emojiOn(cfg)) return;
  const item = emojiItem(msg);
  if (!item) return;
  emojiQueue.push(item);
  if (emojiQueue.length > 100) emojiQueue.shift();
  if (!emojiTimer) emojiTimer = setTimeout(flushEmoji, 150); // quick: emojis should follow the chat at once
}
// The look goes to the emoji address, and to the global address when that switch is on (else it is taken off there).
async function pushEmojiLook(cfg) {
  const em = cfg.chat.em, sig = [S.trimUrl(cfg.relayUrl), em.id, em.global ? cfg.overlayId : '-', JSON.stringify(em.s)].join('|');
  if (sig === emojiSent) return { ok: true };
  const calls = [{ id: em.id, style: em.s }];
  if (cfg.overlayId) calls.push({ id: cfg.overlayId, style: em.global && em.on ? em.s : null });
  for (const body of calls) {
    const out = await creditsCall(cfg, '/v1/emoji/look', body);
    if (!out.ok) return out;
  }
  emojiSent = sig;
  return { ok: true };
}
async function flushEmoji() {
  emojiTimer = 0;
  const cfg = await getConfig();
  if (!emojiOn(cfg) || !emojiQueue.length || !(await relayReady(cfg))) return;
  const items = emojiQueue.splice(0, 60);
  await pushEmojiLook(cfg);
  await creditsCall(cfg, '/v1/emoji/add', { items }); // emojis that could not be sent are not shown later
  if (emojiQueue.length && !emojiTimer) emojiTimer = setTimeout(flushEmoji, 150);
}
// "Test" and "Clear all" of the settings page.
async function emojiOrder(action, items) {
  const cfg = await getConfig();
  if (!cfg.chat || !cfg.chat.em || !cfg.chat.em.id) return { ok: false, error: 'Click Save first.' };
  if (!(await relayReady(cfg))) return { ok: false, error: 'The relay is not ready (see the pairing page).' };
  const look = await pushEmojiLook(cfg);
  if (!look.ok) return look;
  return creditsCall(cfg, '/v1/emoji/do', { action, items });
}

// ---- credits roll: the relay keeps the list; here the chat lines are turned into entries and sent in bunches ------------
let creditsQueue = [], creditsTimer = 0, creditsSent = '';
function creditsOn(cfg) { return !!(cfg.enabled && cfg.chat && cfg.chat.cr && cfg.chat.cr.on && cfg.chat.cr.id); }
function noteCredit(cfg, msg) {
  if (!creditsOn(cfg)) return;
  const don = msg.don, kind = !don ? 'chat' : ['rant', 'superchat', 'sticker', 'bits'].indexOf(don.kind) !== -1 ? 'tip' : don.kind === 'gifted' ? 'gift' : don.kind === 'sub' ? 'sub' : '';
  if (!kind || !msg.user) return; // a raid is not somebody taking part in the chat
  creditsQueue.push({ platform: msg.platform, name: String(msg.user).slice(0, 60), kind, amount: kind === 'tip' ? don.amount : kind === 'gift' ? (don.count || 1) : 0, chatted: kind === 'chat' || kind === 'tip' });
  if (creditsQueue.length > 500) creditsQueue.shift();
  if (!creditsTimer) creditsTimer = setTimeout(flushCredits, 2000);
}
// A signed call to the credits part of the relay.
async function creditsCall(cfg, path, body) {
  const secret = await getSecret();
  if (!secret) return { ok: false, error: 'Paste the pairing secret first.' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await S.relayFetch(secret, S.trimUrl(cfg.relayUrl) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: ctrl.signal });
    if (res.status === 404) return { ok: false, error: 'The relay is too old for this: update the relay.' };
    if (res.status === 413) return { ok: false, error: 'Too large for the relay: use smaller pictures.' };
    const data = await res.json().catch(() => ({}));
    return res.ok && data.ok ? data : { ok: false, error: 'Relay answered ' + res.status };
  } catch (e) { return { ok: false, error: 'The relay is not reachable.' }; } finally { clearTimeout(timer); }
}
// Tells the relay the look and the hours (once per change).
async function pushCreditsLook(cfg) {
  const cr = cfg.chat.cr, sig = [S.trimUrl(cfg.relayUrl), cr.id, cr.hours, JSON.stringify(cr.s)].join('|');
  if (sig === creditsSent) return { ok: true };
  const out = await creditsCall(cfg, '/v1/credits/look', { id: cr.id, style: cr.s, hours: cr.hours });
  if (out.ok) creditsSent = sig;
  return out;
}
async function flushCredits() {
  creditsTimer = 0;
  const cfg = await getConfig();
  if (!creditsOn(cfg) || !creditsQueue.length || !(await relayReady(cfg))) return;
  const entries = creditsQueue.splice(0, 200);
  await pushCreditsLook(cfg);
  const out = await creditsCall(cfg, '/v1/credits/add', { entries });
  if (!out.ok) creditsQueue = entries.concat(creditsQueue).slice(-500); // kept for the next line
  else if (creditsQueue.length) creditsTimer = setTimeout(flushCredits, 500);
}
// "Test roll" and "Reset list" of the settings page.
async function creditsOrder(action) {
  const cfg = await getConfig();
  if (!cfg.chat || !cfg.chat.cr || !cfg.chat.cr.id) return { ok: false, error: 'Click Save first.' };
  if (!(await relayReady(cfg))) return { ok: false, error: 'The relay is not ready (see the pairing page).' };
  const look = await pushCreditsLook(cfg);
  if (!look.ok) return look;
  return creditsCall(cfg, '/v1/credits/' + action, {});
}

const dbgStat = { since: SW_START, seen: 0, matched: 0, lastAt: 0 };

// A raid on Rumble is only shown in its chat (the Live Stream API has none), so SimpleVoice OBS learns of it here.
async function noteRaid(cfg, msg) {
  const secret = await getSecret();
  const name = String(msg.user || '').slice(0, 40);
  if (!secret || !name) return;
  const id = 'rumble-raid-' + name + '-' + Math.floor(Date.now() / 120000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await S.relayFetch(secret, S.trimUrl(cfg.relayUrl) + '/v1/alerts/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform: 'rumble', kind: 'raid', name, id }), signal: ctrl.signal });
    if (res.status === 404) await saveStats({ lastError: 'Update SimpleVoice OBS to show Rumble raid alerts.' });
  } catch (e) { /* the relay is not reachable: no alert */ } finally { clearTimeout(timer); }
}

// ---- chat bot: replies to chat commands and timed messages (Settings > Commands and voices) -----------------------------
// The bot writes into the chat page itself (content/send.js), so it works only while that page is open and logged in,
// in every open chat except those the user unticked (local.botRooms, "platform:room": false; popup or settings): a chat
// that is only being watched has to be unticked, or it gets the replies and timed messages too. Rules: lib/bot.js.
const BOT = self.VSBot;
const CHAT_LIVE_MS = 150000; // a chat page counts as open this long after its last report (a hidden tab reports once a minute)
const PART_GAP_MS = 2000;    // between the chats of a text that had to be split
const RETRY_MS = 1000;       // a line that was not sent (busy box, locked button) is tried again this much later
const RETRIES = 10;          // at most this often for a reply
const TIMED_TRIES = 15;      // and this often for a timed message, then it waits for its next turn
const botSent = [];          // lines the bot just wrote, to know them again: [{ platform, text, at, hide, by }]
const botRecent = new Map(); // platform|name|text -> time: the same line from two open copies of a chat counts once
const typeChains = new Map(); // per chat page: one line is typed at a time
const timedBusy = new Set();  // platforms with a timed message on its way
const botSpoken = new Map();  // text -> time: a timed message written to several chats is spoken once per interval
let botStateChain = Promise.resolve(); // the bot's stored state is read and written one step at a time (never nest botRun)

function botRun(fn) { const run = botStateChain.then(fn); botStateChain = run.catch(() => {}); return run; }
const botPause = (ms) => new Promise((r) => setTimeout(r, ms));
function botSettings(cfg) { return BOT.sanitizeBot(cfg.bot, S.normalizeLevel); }

async function botRooms() {
  const { botRooms: rooms } = await chrome.storage.local.get('botRooms');
  return rooms && typeof rooms === 'object' ? rooms : {};
}

// Every chat is ticked until the user unticks it.
function roomOn(rooms, key) { return !(key in rooms) || rooms[key] > 0; }

// The open chat pages, with the chat ("room": channel or stream) each one shows.
async function liveChats() {
  const { chatTabs } = await chrome.storage.session.get('chatTabs');
  const rooms = await botRooms();
  const now = Date.now();
  return Object.keys(chatTabs || {}).map((k) => chatTabs[k])
    .filter((t) => t.listening && t.room && now - t.at < CHAT_LIVE_MS)
    .map((t) => ({ tab: t.tab, frame: t.frame || 0, platform: t.platform, room: t.room, key: t.platform + ':' + t.room, armed: roomOn(rooms, t.platform + ':' + t.room), at: t.at }));
}

// One switched-on chat per platform: the one that reported last.
function oneChatEach(chats) {
  const out = {};
  chats.filter((c) => c.armed).forEach((c) => { if (!out[c.platform] || c.at > out[c.platform].at) out[c.platform] = c; });
  return out;
}

// What the settings page shows per platform; a failure is also the red line of the popup.
function botNote(platform, ok, why) {
  return botRun(async () => {
    const { botLog } = await chrome.storage.session.get('botLog');
    const log = botLog || {};
    log[platform] = { at: Date.now(), ok, why: why || '' };
    await chrome.storage.session.set({ botLog: log });
    if (ok === false) await saveStats({ lastError: 'Chat bot (' + (BOT.PLATFORM_NAMES[platform] || platform) + '): ' + why });
  });
}

// Asks the chat page to type one line and press send.
function typeInChat(chat, text) {
  const key = chat.tab + ':' + chat.frame;
  const none = { ok: false, why: 'the chat page did not answer (reload it)' };
  const run = (typeChains.get(key) || Promise.resolve()).then(async () => {
    try {
      return (await chrome.tabs.sendMessage(chat.tab, { type: 'botsend', text, room: chat.room }, { frameId: chat.frame })) || none;
    } catch (e) { return none; }
  });
  typeChains.set(key, run.catch(() => {}));
  return run;
}

// A spoken copy of what the bot wrote (same way as every other speech). `item` is the reply, timed message or
// shout-out: its own voice for the program in use, else `shared` (the shared voice of its tab: replies botVoice, timed
// messages botTimedVoice, shout-outs none); whether the "@" is said.
async function botSpeak(cfg, text, platform, item, shared) {
  const own = item && item.voice && item.voice[S.isSimpleVoice(cfg) ? 'simplevoice' : 'voicestudio'];
  const voice = (typeof own === 'string' && own.trim()) || shared || cfg.allVoice || ((cfg.mappings || []).find((m) => m.voice) || {}).voice;
  if (!voice) { await saveStats({ lastError: 'Chat bot: choose a voice for spoken replies (3. Commands and voices, tab Commands).' }); return; }
  if (!(await relayReady(cfg))) return;
  const spoken = Array.from(BOT.spoken(text, !!(item && item.sayAt), item && item.links ? { scheme: !!item.scheme } : null)).slice(0, cfg.maxChars).join('');
  await postToRelay(cfg, S.buildChatPayload(cfg, spoken, voice, { user: '', platform }, false));
}

// Writes the chats of one text into one chat page and says what happened.
async function botPost(cfg, chat, parts, opts) {
  for (let i = 0; i < parts.length; i++) {
    if (i) await botPause(PART_GAP_MS);
    const line = { platform: chat.platform, text: parts[i], at: Date.now(), hide: !!opts.hide, by: '' };
    botSent.push(line); // before typing: the line can show up in the chat before the page has answered
    let res = await typeInChat(chat, parts[i]);
    // the line was not sent (somebody is typing in that box, or the send button is locked): a reply tries again
    // soon, and so does the rest of a split text; a timed message comes back by itself
    for (let n = 0; (res.busy || res.locked) && (opts.patient || i) && n < RETRIES; n++) {
      await botPause(RETRY_MS);
      line.at = Date.now();
      res = await typeInChat(chat, parts[i]);
    }
    if (!res.ok) return { ok: false, busy: !!(res.busy || res.locked) && !i, why: (i ? 'only ' + i + ' of ' + parts.length + ' chats written: ' : '') + res.why };
  }
  if (opts.speak) botSpeak(cfg, parts.join(' '), chat.platform, opts.item, opts.shared).catch(() => {});
  return { ok: true, chats: parts.length };
}

// A viewer used a command: check who, the Spamguard, then answer in the chat the command came from.
async function botAnswer(cfg, msg, hit) {
  const platform = msg.platform, reply = hit.reply;
  const may = await chatterReaches(cfg, msg, reply.access, hit.name);
  if (!may.ok) return botNote(platform, null, may.why);
  if (!(await relayReady(cfg))) return botNote(platform, false, 'the relay is not ready (see the pairing page)');
  const text = BOT.compose(reply.text, { user: msg.user, voices: BOT.voiceList(cfg.mappings), comma: reply.comma });
  if (text.error) return botNote(platform, false, text.error);
  const spam = botSettings(cfg).spam;
  const tryGuard = (free) => botRun(async () => {
    const { botGuard } = await chrome.storage.session.get('botGuard');
    const all = botGuard || {};
    const state = all[platform] || {}; // counted per platform: one chat never sees the answers in another
    const g = BOT.guard(spam, state, S.chatterKey(platform, msg.user), BOT.trigger(reply, reply.words[0]), Date.now(), free);
    if (g.ok) { all[platform] = state; await chrome.storage.session.set({ botGuard: all }); }
    return g;
  });
  let pass = await tryGuard(false);
  // a cooldown or the repeat pause: the channel owner and the listed names do not wait (asked only now, so nobody
  // else waits for the relay's role check)
  if (!pass.ok && pass.kind !== 'minute' && await botFree(cfg, msg, spam)) pass = await tryGuard(true);
  if (!pass.ok) return botNote(platform, null, '"' + hit.name + '" not answered: ' + pass.why);
  const chat = { tab: msg.tab, frame: msg.frame || 0, platform, room: msg.room };
  const res = await botPost(cfg, chat, text.parts, { hide: reply.hide, speak: reply.speak, patient: true, item: reply, shared: cfg.botVoice });
  return botNote(platform, res.ok, res.ok ? '"' + hit.name + '" answered' : res.why);
}

// The channel owner (badge, else the relay's role check) and the names listed in 6. Behavior + Spamguard.
async function botFree(cfg, msg, spam) {
  if (BOT.nameListed(spam.free, msg.user)) return true;
  if (S.levelAllows('owner', S.chatterRank(msg.badges, ''))) return true;
  return S.levelAllows('owner', S.chatterRank(msg.badges, await relayRole(cfg, msg.platform, msg.user)));
}

// A subscription or gift notice in a ticked chat: its shout-out is written into that chat.
async function shoutFromChat(cfg, msg) {
  if (!roomOn(await botRooms(), msg.platform + ':' + msg.room)) return;
  const chat = { tab: msg.tab, frame: msg.frame || 0, platform: msg.platform, room: msg.room };
  await shoutEvent(cfg, msg.platform, msg.don.kind === 'gifted' ? 'gift' : 'sub', msg.user, msg.don.count || 1, chat);
}

// Every chat line passes here before anything else is decided: did the bot write it itself, and does it ask for a
// command reply? Answering and counting run on the side, so they never hold up speech. An ignored name is never
// answered or counted, but the bot's own line is known again also when the streamer ignores their own name.
function botSeen(cfg, msg, ignored) {
  const bot = botSettings(cfg), now = Date.now();
  const own = BOT.findOwn(botSent, msg.platform, S.chatterKey(msg.platform, msg.user), msg.text, now);
  const hit = own || ignored ? null : BOT.matchReply(bot, msg.platform, msg.text);
  if (msg.room && msg.tab !== undefined && (own || !ignored) && (hit || bot.timed.on)) {
    botRooms().then((rooms) => {
      if (!roomOn(rooms, msg.platform + ':' + msg.room)) return;
      const key = msg.platform + '|' + (msg.user || '') + '|' + msg.text;
      botRecent.forEach((t, k) => { if (now - t > 3000) botRecent.delete(k); });
      if (botRecent.has(key)) return;
      botRecent.set(key, now);
      if (bot.timed.on) botRun(() => timedLine(msg.platform, !!own, now)).then(botTick).catch(() => {});
      if (hit) botAnswer(cfg, msg, hit).catch(() => {});
    }).catch(() => {});
  }
  return { own, hit };
}

async function timedLine(platform, own, now) {
  const { botTimed } = await chrome.storage.session.get('botTimed');
  const all = botTimed || {};
  if (!all[platform]) all[platform] = BOT.newTimer(now);
  BOT.noteLine(all[platform], own, now);
  await chrome.storage.session.set({ botTimed: all });
}

// Timed messages. The chat pages report every 20 seconds (once a minute in a hidden tab): that wakes this script and
// drives the timer, so no alarm permission is needed. A platform's timer starts when its chat is first seen and is
// forgotten when the chat is closed.
function botTick() {
  return botRun(async () => {
    const cfg = await getConfig();
    const timed = botSettings(cfg).timed;
    const { botTimed } = await chrome.storage.session.get('botTimed');
    const all = botTimed || {};
    const chats = cfg.enabled && timed.on ? oneChatEach(await liveChats()) : {};
    const now = Date.now();
    Object.keys(all).forEach((p) => { if (!chats[p]) delete all[p]; });
    const due = [];
    Object.keys(chats).forEach((p) => {
      if (!all[p]) all[p] = BOT.newTimer(now);
      if (timedBusy.has(p)) return;
      const next = BOT.timedNext(timed, all[p], p, now);
      if (next.item) { timedBusy.add(p); due.push([p, next]); }
    });
    await chrome.storage.session.set({ botTimed: all });
    due.forEach(([p, next]) => { timedPost(cfg, chats[p], next).catch(() => {}).then(() => timedBusy.delete(p)); });
  });
}

async function timedPost(cfg, chat, next) {
  const item = next.item;
  let res, ready = false, again = 0;
  if (!(await relayReady(cfg))) res = { ok: false, busy: true, why: 'the relay is not ready (see the pairing page)' };
  else {
    ready = true;
    const text = BOT.compose(item.text, { voices: BOT.voiceList(cfg.mappings), comma: item.comma });
    res = text.error ? { ok: false, why: text.error } : await botPost(cfg, chat, text.parts, { hide: item.hide });
    if (res.ok && item.speak) {
      const every = (item.every || botSettings(cfg).timed.every) * 60000;
      if (!(Date.now() - (botSpoken.get(item.text) || 0) < every - 60000)) {
        botSpoken.set(item.text, Date.now());
        botSpeak(cfg, text.parts.join(' '), chat.platform, item, cfg.botTimedVoice).catch(() => {});
      }
    }
  }
  await botRun(async () => {
    const { botTimed } = await chrome.storage.session.get('botTimed');
    const st = botTimed && botTimed[chat.platform];
    const timed = botSettings(await getConfig()).timed;
    if (!st) return;
    if (res.busy && !ready) again = 30000;                                // the relay is away
    else if (res.busy && (st.tries || 0) < TIMED_TRIES) { st.tries = (st.tries || 0) + 1; again = RETRY_MS; }
    if (again) st.retryAt = Date.now() + again;                          // try again
    else {
      st.tries = 0;
      if (timed.items[next.index]) BOT.timedSent(timed, st, next, Date.now()); // written, or refused: next time
    }
    await chrome.storage.session.set({ botTimed });
  });
  await botNote(chat.platform, res.ok, res.ok ? 'timed message ' + (next.index + 1) + ' written' : res.why);
  // the chat pages only report every 20 seconds or more: a short retry has its own timer
  if (again && again < 30000) setTimeout(() => { botTick().catch(() => {}); }, again + 50);
}

// ---- shout-outs: the streamer's own line for a new follower, subscriber or gifter --------------------------------------
// Subscriptions and gifts come from the chat page (a notice row), follows from SimpleVoice OBS (its platform
// connections; GET /v1/follows). Every event waits in session.botShout until it is due: at once, or after the
// collecting time, when one line names everybody of that time. Shout-outs share the limit of replies per minute;
// a line that would pass it waits for a free place instead of being dropped.
let followCheckedAt = 0, followOffUntil = 0, followTimer = null;

async function shoutEvent(cfg, platform, kind, user, count, chat) {
  const sh = botSettings(cfg).shout[kind];
  if (!sh || !sh.on || sh.plats[platform] === false || !user || S.isIgnoredName(cfg, user)) return;
  await botRun(async () => {
    const { botShout } = await chrome.storage.session.get('botShout');
    const all = Array.isArray(botShout) ? botShout : [];
    const now = Date.now();
    let e = sh.collect ? all.find((x) => x.platform === platform && x.kind === kind && x.collect) : null;
    if (!e) {
      e = { platform, kind, users: [], count: 0, due: now + (sh.collect ? sh.collectSec * 1000 : 0), collect: sh.collect, chat: chat || null };
      all.push(e);
    }
    if (!e.users.some((u) => u.toLowerCase() === String(user).toLowerCase())) e.users.push(String(user).slice(0, 60));
    e.count += Math.max(1, Math.min(100000, parseInt(count, 10) || 1));
    if (chat) e.chat = chat;
    await chrome.storage.session.set({ botShout: all.slice(-200) });
  });
  shoutFlush().catch(() => {});
}

let shoutTimer = null;
function shoutFlush() {
  return botRun(async () => {
    const cfg = await getConfig();
    const bot = botSettings(cfg);
    const { botShout, botGuard } = await chrome.storage.session.get(['botShout', 'botGuard']);
    let all = Array.isArray(botShout) ? botShout : [];
    const guard = botGuard || {};
    const now = Date.now(), send = [];
    const chats = oneChatEach(await liveChats());
    all = all.filter((e) => {
      if (e.due > now) return true;
      const sh = bot.shout[e.kind];
      if (!cfg.enabled || !sh || !sh.on) return false;                 // switched off meanwhile: dropped
      const chat = e.kind === 'follow' || !e.chat ? chats[e.platform] : e.chat;
      if (!chat) return false;                                           // no ticked chat of that platform is open
      const state = guard[e.platform] || (guard[e.platform] = {});
      const slot = BOT.minuteSlot(bot.spam, state, now);
      if (!slot.ok) { e.due = slot.at; return true; }                    // the limit per minute: later, not dropped
      send.push([e, sh, chat]);
      return false;
    });
    await chrome.storage.session.set({ botShout: all, botGuard: guard });
    if (shoutTimer) clearTimeout(shoutTimer);
    shoutTimer = null;
    if (all.length) shoutTimer = setTimeout(() => { shoutFlush().catch(() => {}); }, Math.max(200, Math.min(...all.map((e) => e.due)) - now + 50));
    return send;
  }).then((send) => Promise.all(send.map(async ([e, sh, chat]) => {
    const cfg = await getConfig();
    const name = 'shout-out ' + BOT.SHOUT_NAMES[e.kind].toLowerCase();
    if (!(await relayReady(cfg))) return botNote(e.platform, false, name + ': the relay is not ready (see the pairing page)');
    const text = BOT.compose(sh.text, { users: e.users, count: e.count, voices: BOT.voiceList(cfg.mappings), comma: sh.comma });
    if (text.error) return botNote(e.platform, false, name + ': ' + text.error);
    const res = await botPost(cfg, chat, text.parts, { hide: sh.hide, speak: sh.speak, patient: true, item: sh, shared: '' });
    return botNote(e.platform, res.ok, res.ok ? name + ' written (' + e.users.length + (e.users.length === 1 ? ' name)' : ' names)') : name + ': ' + res.why);
  })));
}

// Follows: SimpleVoice OBS numbers every follow its platform connections report. Asked every 3 seconds while a
// follow shout-out is on and a chat page is open (a hidden chat page reports only once a minute, too slow for a
// greeting); the first answer only sets the starting point, so nobody who followed before is greeted. An older
// SimpleVoice OBS has no such call: asked again after ten minutes.
async function followPoll(cfg) {
  const now = Date.now();
  const sh = botSettings(cfg).shout.follow;
  if (!cfg.enabled || !sh.on || !S.isSimpleVoice(cfg) || now - followCheckedAt < 3000 || now < followOffUntil) return;
  followCheckedAt = now;
  if (!(await liveChats()).some((c) => c.armed)) return; // no chat open: nothing to greet in, and no more asking
  if (!followTimer) followTimer = setTimeout(() => { followTimer = null; shoutWake(); }, 3100);
  if (!(await relayReady(cfg))) return;
  const base = S.trimUrl(cfg.relayUrl);
  const { botFollow } = await chrome.storage.session.get('botFollow');
  const mark = botFollow && botFollow.base === base ? botFollow.seq : null;
  let res;
  try {
    res = await S.relayFetch(await getSecret(), base + '/v1/follows?since=' + (mark === null ? 0 : mark));
  } catch (e) { return; }
  if (res.status === 404) { followOffUntil = now + 600000; return; }
  if (!res.ok) return;
  const j = await res.json().catch(() => null);
  if (!j || typeof j.seq !== 'number' || !Array.isArray(j.items)) return;
  await chrome.storage.session.set({ botFollow: { base, seq: j.seq } });
  if (mark === null || j.seq < mark) return; // the first answer, or SimpleVoice OBS started again: from now on
  for (const it of j.items) {
    if (it && typeof it.name === 'string' && BOT.PLATFORMS.indexOf(it.platform) !== -1) await shoutEvent(cfg, it.platform, 'follow', it.name, 1, null);
  }
}

// The chat pages wake this script (their reports, their lines): due shout-outs are written, follows are asked for.
let shoutWokeAt = 0;
function shoutWake() {
  if (Date.now() - shoutWokeAt < 1000) return; // a busy chat wakes it with every line: once a second is enough
  shoutWokeAt = Date.now();
  getConfig().then((cfg) => followPoll(cfg)).catch(() => {});
  shoutFlush().catch(() => {});
}

// For the settings page and the popup: the open chats, which are switched on, and what the timer waits for.
async function botStatus() {
  const cfg = await getConfig();
  const bot = botSettings(cfg);
  const chats = await liveChats();
  const { botTimed, botLog } = await chrome.storage.session.get(['botTimed', 'botLog']);
  const now = Date.now();
  const timed = {};
  Object.keys(oneChatEach(chats)).forEach((p) => {
    const st = botTimed && botTimed[p];
    const next = st ? BOT.timedNext(bot.timed, st, p, now) : { wait: bot.timed.on ? 'start' : 'off' };
    timed[p] = next.item ? { wait: 'now' } : next;
  });
  const seen = {};
  const list = chats.filter((c) => !seen[c.key] && (seen[c.key] = true)).map((c) => ({ key: c.key, platform: c.platform, room: c.room, armed: c.armed }));
  return { ok: true, enabled: cfg.enabled, used: bot.replies.length > 0 || bot.timed.on || BOT.SHOUTS.some((k) => bot.shout[k].on), timedOn: bot.timed.on, chats: list, timed, log: botLog || {}, now };
}

// The switch "the bot writes in this chat".
function botArm(key, on) {
  return botRun(async () => {
    const rooms = await botRooms();
    if (!/^(rumble|youtube|twitch|kick):.{1,120}$/.test(String(key))) return;
    rooms[key] = on ? Date.now() : -Date.now(); // the sign says ticked or not, the number when
    Object.keys(rooms).sort((a, b) => Math.abs(rooms[b]) - Math.abs(rooms[a])).slice(60).forEach((k) => delete rooms[k]);
    await chrome.storage.local.set({ botRooms: rooms });
  }).then(botTick).then(() => ({ ok: true }));
}

// "Send now" of a reply or a timed message on the settings page: into every switched-on chat of its platforms.
async function botNow(item) {
  const cfg = await getConfig();
  item = item || {};
  if (!cfg.enabled) return { ok: false, error: SWITCHED_OFF };
  if (!(await relayReady(cfg, true))) return { ok: false, error: S.relayGateMessage(gate) };
  if (BOT.textLength(item.text) > BOT.LIMIT) return { ok: false, error: 'The text is longer than ' + BOT.LIMIT + ' characters.' };
  if (BOT.startsLikeSiteCommand(item.text)) return { ok: false, error: 'A text cannot start with / or . (chat sites run those as commands).' };
  const text = BOT.compose(item.text, { user: 'test', count: 1, voices: BOT.voiceList(cfg.mappings), comma: item.comma });
  if (text.error) return { ok: false, error: text.error };
  const chats = oneChatEach(await liveChats());
  const platforms = Object.keys(chats).filter((p) => !item.plats || item.plats[p] !== false);
  if (!platforms.length) return { ok: false, error: 'No open chat is switched on for the bot. Open your chat page and switch it on in the list at the top of this tab.' };
  const results = await Promise.all(platforms.map(async (p) => {
    const res = await botPost(cfg, chats[p], text.parts, { hide: !!item.hide, patient: true });
    await botNote(p, res.ok, res.ok ? 'test written' : res.why);
    return { platform: p, ok: res.ok, chats: res.chats || 0, why: res.why || '' };
  }));
  const shared = item.kind === 'timed' ? cfg.botTimedVoice : item.kind === 'shout' ? '' : cfg.botVoice;
  if (item.speak && results.some((r) => r.ok)) botSpeak(cfg, text.parts.join(' '), platforms[0], item, shared).catch(() => {});
  return { ok: true, results };
}

// Saving other timed settings starts the timers again.
try {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !ch.config) return;
    const a = ch.config.oldValue && ch.config.oldValue.bot, b = ch.config.newValue && ch.config.newValue.bot;
    if (JSON.stringify(a && a.timed) !== JSON.stringify(b && b.timed)) botRun(() => chrome.storage.session.set({ botTimed: {} })).then(botTick).catch(() => {});
  });
} catch (e) { /* tests without it */ }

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
  const cfg = await getConfig();
  // The chat bot looks first: a command seen on a second open copy of a chat must not be lost to the duplicate check.
  const bot = cfg.enabled ? botSeen(cfg, msg, S.isIgnoredName(cfg, msg.user)) : { own: null, hit: null };
  if (isDuplicate(msg)) return dbgEnd(D, 'dropped: same message again');
  dbgMark(D, 'bc');
  if (!cfg.enabled || !cfg.overlayId) return dbgEnd(D, 'dropped: extension off');
  if (S.isIgnoredName(cfg, msg.user)) return dbgEnd(D, 'dropped: ignored name'); // completely ignored: not read, not shown, no beep
  if (bot.own) {
    // the bot's own line: never a command, never read by "Read all chat"; in the chat overlay unless switched off
    if (!bot.own.hide) forwardChat(cfg, msg);
    return dbgEnd(D, 'dropped: written by the chat bot');
  }
  if (msg.don) msg = Object.assign({}, msg, { don: cleanDonation(msg.don) });
  if (msg.don && (msg.don.kind === 'sub' || msg.don.kind === 'gifted') && msg.room && msg.tab !== undefined) shoutFromChat(cfg, msg).catch(() => {});
  shoutWake();
  noteCredit(cfg, msg);
  noteEmoji(cfg, msg);
  if (bot.hit && bot.hit.reply.hideCmd && !msg.don) return dbgEnd(D, 'dropped: a bot command, kept out of the overlay and not read');
  forwardChat(cfg, msg); // the chat overlay shows every other line; what is read aloud is decided below
  if (msg.don && msg.platform === 'rumble' && (msg.don.kind === 'rant' || msg.don.kind === 'gifted') && S.isSimpleVoice(cfg)) noteChatName(cfg, msg).catch(() => {});
  if (msg.don) {
    // With the donation voice on, it reads every donation (also one that holds a command). Without it, the words
    // of a rant, Super Chat or cheer are treated like any chat line; notices (subs, gifts, raids) are not read.
    const raid = msg.don.kind === 'raid' && msg.platform === 'rumble' && S.isSimpleVoice(cfg);
    if (cfg.chat && cfg.chat.dv && cfg.chat.dv.on) {
      // the voice line goes out first, so the OBS page already holds it when the raid alert arrives
      await speakDonation(cfg, msg, D);
      if (raid) await noteRaid(cfg, msg);
      return;
    }
    if (raid) noteRaid(cfg, msg).catch(() => {});
    if (['rant', 'superchat', 'bits'].indexOf(msg.don.kind) === -1) return dbgEnd(D, 'dropped: a notice, not a chat line');
  }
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
    const clips = isOnly ? S.cleanText(msg.text) : S.emoteTokens(msg.text, sbNames).join(' ');
    const clipText = Array.from(clips).slice(0, cfg.maxChars).join('');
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
  if (!cfg.enabled) return { ok: false, error: SWITCHED_OFF };
  const mapping = (cfg.mappings || []).find((m) => m.command && m.voice);
  if (!mapping) return { ok: false, error: 'Add a command and voice first.' };
  const result = { mapping, command: S.normalizeCommand(mapping.command), spoken: Array.from('This is a test of the command !' + S.normalizeCommand(mapping.command) + '.').slice(0, cfg.maxChars).join('') };
  return postToRelay(cfg, S.buildPayload(cfg, result, { user: 'test', platform: 'extension' }));
}

// Which chat tabs are open and being listened to (shown in the popup, and where the chat bot can write).
let statusChain = Promise.resolve(); // one write at a time, so two chat pages do not overwrite each other
function recordChatStatus(tabId, frameId, msg) {
  const run = statusChain.then(() => writeChatStatus(tabId, frameId, msg));
  statusChain = run.catch(() => {});
  return run;
}
async function writeChatStatus(tabId, frameId, msg) {
  const { chatTabs } = await chrome.storage.session.get('chatTabs');
  const map = chatTabs || {};
  const now = Date.now();
  Object.keys(map).forEach((k) => { if (now - map[k].at > CHAT_LIVE_MS) delete map[k]; });
  map[tabId + ':' + frameId] = {
    tab: tabId,
    frame: frameId,
    room: String(msg.room || '').slice(0, 120),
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

// ---- OBS addresses (SimpleVoice OBS, relay protocol 5): the relay owns them ---------------------------------
// One global address and one per platform. The extension asks with signed calls, keeps the last list so the
// settings and the popup can show it when the relay is not reachable, and follows the relay's global ID (the first
// extension that connects keeps the ID it already had; "New ID" makes the relay choose a new one).
let urlsInflight = null;

async function saveOverlayId(id) {
  const cfg = await getConfig();
  if (cfg.overlayId === id) return;
  const { config } = await chrome.storage.local.get('config');
  await chrome.storage.local.set({ config: Object.assign({}, S.DEFAULTS, config || {}, { overlayId: id }) });
}

async function relaySigned(cfg, method, path, bodyObj) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await S.relayFetch(await getSecret(), S.trimUrl(cfg.relayUrl) + path, Object.assign({ method, cache: 'no-store', signal: ctrl.signal },
      bodyObj ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyObj) } : {}));
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } finally { clearTimeout(timer); }
}

// Returns { ok, urls, cached, error }. urls = { global: {id,url,connected}, platforms: {rumble:{...},...}, at }.
async function obsUrls(opts) {
  opts = opts || {};
  if (urlsInflight) return urlsInflight;
  urlsInflight = (async () => {
    const cfg = await getConfig();
    const stored = (await chrome.storage.local.get('obsUrls')).obsUrls || null;
    const fail = (error) => ({ ok: false, urls: stored, cached: !!stored, error });
    if (!S.isSimpleVoice(cfg)) {
      // VoiceStudio: one address, made here.
      return { ok: true, urls: { at: Date.now(), global: { id: cfg.overlayId, url: cfg.overlayId ? S.overlayUrl(cfg) : '', connected: null }, platforms: {} }, cached: false, error: '' };
    }
    if (!(await relayReady(cfg, !!opts.force)) || !(gate.protocol >= S.RELAY_ALERTS_PROTOCOL)) {
      return fail(gate.ok ? 'This SimpleVoice OBS is too old for the platform addresses. Update it.' : S.relayGateShort(Object.assign({ engine: cfg.engine }, gate)));
    }
    try {
      let r = await relaySigned(cfg, 'GET', '/v1/alerts/urls');
      if (r.status !== 200 || !r.data || !r.data.global) return fail('SimpleVoice OBS answered ' + r.status + '.');
      if (opts.adopt !== false && cfg.overlayId && r.data.global.id !== cfg.overlayId) {
        const a = await relaySigned(cfg, 'POST', '/v1/alerts/adopt', { id: cfg.overlayId });
        if (a.status === 200 && a.data && a.data.global) r = a;
      }
      if (r.data.global.id !== cfg.overlayId) await saveOverlayId(r.data.global.id);
      const urls = { at: Date.now(), global: r.data.global, platforms: r.data.platforms || {} };
      await chrome.storage.local.set({ obsUrls: urls });
      return { ok: true, urls, cached: false, error: '' };
    } catch (e) {
      return fail(e.name === 'AbortError' ? 'SimpleVoice OBS did not answer.' : 'Cannot reach SimpleVoice OBS.');
    }
  })().finally(() => { urlsInflight = null; });
  return urlsInflight;
}

// "New ID": the relay makes a new address ('global' or a platform). The OBS sources that used the old one must be pasted again.
async function obsNewId(which) {
  const cfg = await getConfig();
  if (!S.isSimpleVoice(cfg)) return { ok: false, error: 'Only SimpleVoice OBS makes new addresses.' };
  if (!(await relayReady(cfg, true)) || !(gate.protocol >= S.RELAY_ALERTS_PROTOCOL)) return { ok: false, error: 'SimpleVoice OBS is not ready.' };
  try {
    const r = await relaySigned(cfg, 'POST', '/v1/alerts/newid', { which: String(which) });
    if (r.status !== 200 || !r.data || !r.data.global) return { ok: false, error: (r.data && r.data.error) || 'SimpleVoice OBS answered ' + r.status + '.' };
    if (which === 'global') await saveOverlayId(r.data.global.id);
    const urls = { at: Date.now(), global: r.data.global, platforms: r.data.platforms || {} };
    await chrome.storage.local.set({ obsUrls: urls });
    return { ok: true, urls };
  } catch (e) { return { ok: false, error: 'Cannot reach SimpleVoice OBS.' }; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || sender.id !== chrome.runtime.id) return false;
  if (msg.type === 'dbgstate') {
    sendResponse({ on: dbgOn, stat: dbgStat, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (msg.type === 'vswait') {
    // a hidden chat page asks to be woken: timers of this script are not slowed (content/send.js)
    setTimeout(() => sendResponse({ ok: true }), Math.max(0, Math.min(3000, Number(msg.ms) || 0)));
    return true;
  }
  if (msg.type === 'chatstatus') {
    if (sender.tab) recordChatStatus(sender.tab.id, sender.frameId || 0, msg).then(botTick).then(shoutWake).catch(() => {});
    refreshSoundbites(false).catch(() => {});
    return false;
  }
  if (msg.type === 'chat') {
    // one at a time, in arrival order, so quick messages are spoken in the order they were written
    msg.recvAt = Date.now();
    msg.tab = sender.tab ? sender.tab.id : undefined; // where the chat bot answers
    msg.frame = sender.frameId || 0;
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
  if (msg.type === 'structreport') {
    // From a chat page: what its rows look like (Settings, 6. Behavior + Spamguard > Chat loader waits for this). No names.
    if (!sender || !sender.tab) { sendResponse({ ok: false }); return false; }
    const items = (Array.isArray(msg.items) ? msg.items : []).slice(0, 200)
      .map((it) => S.structEntry(Object.assign({}, it, { platform: msg.platform }))).filter(Boolean);
    if (!items.length) { sendResponse({ ok: false }); return false; }
    const check = { at: Date.now(), tab: sender.tab.id, platform: items[0].platform, rows: Math.max(0, Math.floor(Number(msg.rows) || 0)), items };
    chrome.storage.local.set({ structCheck: check }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'structlog') {
    structLogSave(msg).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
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
  if (msg.type === 'voicestate') {
    getConfig().then((cfg) => relayReady(cfg).then((ok) => ok && voiceReady(cfg, true))).then((voice) => sendResponse({ voice: !!voice }), () => sendResponse({ voice: false }));
    return true;
  }
  if (msg.type === 'emoji') {
    emojiOrder(msg.action === 'clear' ? 'clear' : 'test', msg.items || []).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'credits') {
    creditsOrder(['reset', 'test', 'stoptest'].indexOf(msg.action) !== -1 ? msg.action : 'roll').then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'obsurls') {
    obsUrls({ force: !!msg.force }).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'chatdel') {
    // only a chat page may remove lines
    if (sender.tab && Array.isArray(msg.ids)) removeChatLines(msg.ids.slice(0, 50).map((x) => String(x).slice(0, 40)));
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === 'chatclear') {
    sendChatControl({ xa: 1 }).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'chattest') {
    chatTest(msg.donation).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'obsnewid') {
    obsNewId(msg.which).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'botstatus') {
    botStatus().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'botarm') {
    botArm(msg.key, !!msg.on).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'botnow') {
    botNow(msg.item).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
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
      chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: !!cs.all_frames }, files: cs.js, world: cs.world || 'ISOLATED' }).catch(() => {});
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
  // 0.4.0: a Rumble API key saved by an older version has no use here any more (the relay holds the key now): remove it.
  const stored = (await chrome.storage.local.get('config')).config;
  if (stored && Object.prototype.hasOwnProperty.call(stored, 'rumbleKey')) {
    delete stored.rumbleKey;
    await chrome.storage.local.set({ config: stored });
  }
});
