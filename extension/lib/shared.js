/*
 * Shared helpers: defaults, command matching and payload building.
 * Loaded by the service worker, the options page, the popup and (as a content script) the YouTube and Rumble chat pages.
 * Also loadable in Node for tests (module.exports at the bottom).
 */
(function (root) {
  'use strict';

  // The chat overlay settings (lib/chatmaker.js) are loaded before this file on the pages that need them.
  var C = root.VSChat || (typeof require === 'function' ? require('./chatmaker.js') : null);
  // The chat bot (lib/bot.js): also loaded before this file where it is needed.
  var B = root.VSBot || (typeof require === 'function' ? require('./bot.js') : null);
  var ENGINES = ['voicestudio', 'simplevoice'];
  var ENGINE_NAMES = { voicestudio: 'VoiceStudio', simplevoice: 'SimpleVoice OBS' };
  // SimpleVoice OBS has one model and always answers with WAV; it runs on the relay's own address.
  var SIMPLEVOICE_MODEL = 'omnivoice';

  var DEFAULTS = {
    enabled: true,
    engine: 'voicestudio', // 'voicestudio' | 'simplevoice': which program makes the speech
    relayUrl: 'http://127.0.0.1:8787',
    overlayId: '',
    model: 'tts-1-hd', // VoiceStudio only: the model that speaks (a command can pick another one)
    mappings: [], // [{ command, voice, model }]  model blank = use the default model above
    removeCommand: true,
    maxChars: 190,
    cooldownSec: 0,
    updateCheck: true, // once a day, ask GitHub whether a newer version exists (only tells you, installs nothing)
    // ---- read all chat (not only commands) ----
    readAll: false,
    allVoiceMode: 'fixed',   // 'fixed' | 'random' (new voice every line) | 'perChatter' (each chatter keeps one voice)
    allVoice: '',
    allVoiceName: '',
    allVoices: [],           // the voices the random modes choose from: [{ id, name }]
    allSayName: false,       // say "Paul says" before the line
    allNameVoice: '',        // voice for the name part; blank = same voice as the line
    allNameVoiceName: '',
    allSkipRepeatName: true, // do not repeat the name when the same chatter writes again right after
    allIgnoreLinks: true,
    allIgnoreBang: true,     // ignore lines that start with "!" (other bots' commands)
    allCooldownSec: 10,      // one line per chatter in this time
    maxQueue: 5,             // how many chat lines may wait in OBS; the oldest waiting one is dropped
    ignoredNames: 'Nightbot\nStreamElements\nStreamlabs\nMoobot\nFossabot\nWizebot',
    blockedWords: '',
    botVoice: '',            // the voice for chat replies and timed messages that are also spoken; blank = see background.js
    botVoiceName: '',
    botTimedVoice: '',       // the shared voice of spoken timed messages (an older config takes botVoice); blank = automatic
    botTimedVoiceName: '',
    // ---- chat replies and timed messages (lib/bot.js): the same for both programs ----
    bot: B ? B.sanitizeBot({}) : { replies: [], timed: { on: false, items: [] }, spam: {} },
    // ---- the chat overlay (Settings > Chatmaker): the same for both programs ----
    chat: C ? C.sanitizeChat({}) : { on: false, id: '', folder: '', preset: 'classic', s: {} }
  };

  // VoiceStudio's voice list also holds 13 fixed names (alloy, ash, nova ...) that are not voices: each one only
  // points to the active engine's default voice. Only the voices that exist in VoiceStudio (type "profile") are
  // offered. Entries without a type (an older VoiceStudio, SimpleVoice OBS, plain strings) are kept as they are.
  function realVoices(list) {
    return (Array.isArray(list) ? list : []).filter(function (v) {
      return !(v && typeof v === 'object' && typeof v.type === 'string' && v.type !== 'profile');
    });
  }

  // What each program keeps for itself (sections 3 and 5 of the settings): the speech defaults,
  // the commands and the read-all-chat setup. Everything else (addresses, OBS ID, behaviour) is shared.
  var PROFILE_KEYS = ['model', 'mappings', 'botVoice', 'botVoiceName', 'botTimedVoice', 'botTimedVoiceName',
    'readAll', 'allVoiceMode', 'allVoice', 'allVoiceName', 'allVoices', 'allSayName', 'allNameVoice', 'allNameVoiceName',
    'allSkipRepeatName', 'allIgnoreLinks', 'allIgnoreBang', 'allCooldownSec', 'maxQueue', 'blockedWords'];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  // The settings of one program, taken from a flat config (the flat config mirrors the program in use).
  function profileOf(cfg) {
    var p = {};
    PROFILE_KEYS.forEach(function (k) { p[k] = clone(cfg[k] !== undefined ? cfg[k] : DEFAULTS[k]); });
    return p;
  }

  function defaultProfile() { return profileOf(DEFAULTS); }

  // The timed messages got their own shared voice in 0.5.4: settings saved before keep the voice they had for both.
  function upgradeTimedVoice(c) {
    if (c && typeof c === 'object' && c.botTimedVoice === undefined && typeof c.botVoice === 'string') {
      c.botTimedVoice = c.botVoice;
      c.botTimedVoiceName = typeof c.botVoiceName === 'string' ? c.botVoiceName : '';
    }
    return c;
  }

  // One list of ignored names for both programs since 0.5.4: settings saved before (namesV2 not set) bring the list of
  // each program and the Chatmaker's "hide these names"; all of them become the one list, each name once.
  function mergeNames(c) {
    if (c.namesV2 === true) return c;
    var lists = [typeof c.ignoredNames === 'string' ? c.ignoredNames : DEFAULTS.ignoredNames];
    Object.keys(c.profiles && typeof c.profiles === 'object' ? c.profiles : {}).forEach(function (k) { var p = c.profiles[k]; if (p && typeof p.ignoredNames === 'string') lists.push(p.ignoredNames); });
    if (c.chat && c.chat.s && typeof c.chat.s.ignore === 'string') lists.push(c.chat.s.ignore.replace(/[,\s;]+/g, '\n'));
    var seen = {}, out = [];
    lists.join('\n').split(/[\n,;]+/).forEach(function (n) { n = n.trim(); var k = n.replace(/^@/, '').toLowerCase(); if (k && !seen[k]) { seen[k] = true; out.push(n); } });
    c.ignoredNames = out.join('\n').slice(0, 5000);
    c.namesV2 = true;
    return c;
  }

  // The saved settings as the background script and the settings page read them: the defaults for what is missing.
  function withDefaults(stored) {
    var c = upgradeTimedVoice(Object.assign({}, stored && typeof stored === 'object' ? stored : {}));
    if (c.profiles && typeof c.profiles === 'object') {
      var p = {};
      Object.keys(c.profiles).forEach(function (k) { p[k] = upgradeTimedVoice(Object.assign({}, c.profiles[k])); });
      c.profiles = p;
    }
    return Object.assign({}, DEFAULTS, stored && typeof stored === 'object' ? mergeNames(c) : c);
  }

  // Makes sure cfg.profiles holds both programs. The one in use comes from the flat fields (which is also what the
  // background script reads); the other one is kept as it was, or starts empty. A config saved before this existed
  // (no profiles) becomes the setup of the program that was selected, the other starts empty.
  function completeProfiles(cfg) {
    var out = Object.assign({}, cfg);
    var cur = ENGINES.indexOf(out.engine) !== -1 ? out.engine : DEFAULTS.engine;
    var old = out.profiles && typeof out.profiles === 'object' ? out.profiles : {};
    out.profiles = {};
    ENGINES.forEach(function (e) {
      out.profiles[e] = e === cur ? profileOf(out) : (old[e] && typeof old[e] === 'object' ? Object.assign(defaultProfile(), clone(old[e])) : defaultProfile());
    });
    return out;
  }

  // A command is at most 9 characters including the "!", which the extension adds itself,
  // so the part you type is at most 8.
  var MAX_COMMAND_CHARS = 8;
  var CMD_RE = /^!([A-Za-z0-9_\-\u00c0-\uffff]+)(?:[\s\u00a0]+([\s\S]*))?$/;

  function trimUrl(u) {
    return String(u || '').trim().replace(/\/+$/, '');
  }

  function normalizeCommand(c) {
    return String(c || '').trim().replace(/^!+/, '').toLowerCase();
  }

  // Returns an explanation if the command cannot be saved, or '' if it is fine.
  // `command` is what the user typed after the "!".
  function commandProblem(command) {
    var c = normalizeCommand(command);
    if (!c) return 'A command is empty.';
    var len = Array.from(c).length;
    if (len > MAX_COMMAND_CHARS) {
      return 'Command "!' + c + '" is too long. Maximum is ' + MAX_COMMAND_CHARS + ' characters.';
    }
    if (!/^[A-Za-z0-9_\-\u00c0-\uffff]+$/.test(c)) return 'Command "!' + c + '" may only contain letters, numbers, - and _.';
    return '';
  }

  function cleanText(text) {
    return String(text || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  }

  function truncate(text, max) {
    var chars = Array.from(text);
    return chars.length > max ? chars.slice(0, max).join('').trim() : text;
  }

  /*
   * Decide whether a chat message is one of our commands.
   * Returns { match: true, mapping, command, spoken } or { match: false, reason }.
   */
  function parse(text, mappings, opts) {
    opts = opts || {};
    var cleaned = cleanText(text);
    var m = CMD_RE.exec(cleaned);
    if (!m) return { match: false, reason: 'not-a-command' };
    var command = m[1].toLowerCase();
    var mapping = null;
    for (var i = 0; i < (mappings || []).length; i++) {
      if (normalizeCommand(mappings[i].command) === command && mappings[i].voice) {
        mapping = mappings[i];
        break;
      }
    }
    if (!mapping) return { match: false, reason: 'unknown-command' };
    var spoken = opts.removeCommand === false ? cleaned : cleanText(m[2] || '');
    if (!spoken) return { match: false, reason: 'empty' };
    var max = opts.maxChars > 0 ? opts.maxChars : DEFAULTS.maxChars;
    return { match: true, mapping: mapping, command: command, spoken: truncate(spoken, max) };
  }

  function randomId() {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    var c = root.crypto || (typeof require === 'function' ? require('crypto').webcrypto : null);
    var bytes = new Uint8Array(20);
    c.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function isSimpleVoice(cfg) {
    return !!cfg && cfg.engine === 'simplevoice';
  }

  function engineName(cfg) {
    return ENGINE_NAMES[isSimpleVoice(cfg) ? 'simplevoice' : 'voicestudio'];
  }

  // The address that answers /v1/audio/voices and /v1/models (and takes the speech request).
  // SimpleVoice OBS is its own relay, so it is the relay address; VoiceStudio is reached through the relay: relay address + /vs.
  function speechBase(cfg) {
    return trimUrl(cfg.relayUrl) + (isSimpleVoice(cfg) ? '' : '/vs');
  }

  // What is said and with which voice (and, for VoiceStudio, which model). The format is always WAV; there is no speed.
  function speechBody(cfg, mapping, text) {
    return {
      model: isSimpleVoice(cfg) ? SIMPLEVOICE_MODEL : (String(mapping.model || '').trim() || cfg.model || DEFAULTS.model),
      input: String(text == null ? '' : text).replace(SPOKEN_LINK_RE, 'link'),
      voice: mapping.voice
    };
  }

  // What the extension sends to the relay (the relay knows where its program is; no address goes along).
  function basePayload(cfg, body, meta, command) {
    meta = meta || {};
    return {
      model: body.model,
      voice: body.voice,
      text: body.input,
      user: meta.user || '',
      platform: meta.platform || '',
      command: command
    };
  }

  function buildPayload(cfg, result, meta) {
    return basePayload(cfg, speechBody(cfg, result.mapping, result.spoken), meta, result.command);
  }

  function overlayUrl(cfg) {
    return trimUrl(cfg.relayUrl) + '/overlay.html?id=' + encodeURIComponent(cfg.overlayId);
  }

  var LOCAL_HOSTS = ['localhost', '127.0.0.1'];

  // Chrome host-permission pattern for a URL, or null if it is already covered by the manifest.
  function permissionPattern(url) {
    try {
      var u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (LOCAL_HOSTS.indexOf(u.hostname) !== -1) return null;
      return u.protocol + '//' + u.hostname + '/*';
    } catch (e) {
      return null;
    }
  }

  function isValidHttpUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (e) {
      return false;
    }
  }

  // ---- update check (GitHub releases) -------------------------------------------------------
  var REPO = 'eikira/VoiceStudio-SimpleVoice-OBS-Connector';
  var UPDATE_API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
  var RELEASES_PAGE = 'https://github.com/' + REPO + '/releases/latest';
  var RELAY_RELEASES_PAGE = 'https://github.com/eikira/VoiceStudio-OBS-Connector-Relay/releases/latest';
  var SIMPLEVOICE_RELEASES_PAGE = 'https://github.com/eikira/SimpleVoice-OBS/releases/latest';

  // Where to get the relay for the chosen engine (SimpleVoice OBS is its own relay).
  function relayPage(engine) {
    return engine === 'simplevoice' ? SIMPLEVOICE_RELEASES_PAGE : RELAY_RELEASES_PAGE;
  }

  // "v0.0.9" / "0.1" -> [0,0,9]; anything else (for example "1.0-beta") is refused.
  function parseVersion(s) {
    s = String(s || '').trim().replace(/^[vV]/, '');
    if (!s) return null;
    var out = [];
    var parts = s.split('.');
    for (var i = 0; i < parts.length; i++) {
      if (!/^\d{1,7}$/.test(parts[i])) return null;
      out.push(parseInt(parts[i], 10));
    }
    return out;
  }

  // True if `latest` is a higher version than `current`.
  function newerThan(latest, current) {
    var a = parseVersion(latest);
    var b = parseVersion(current);
    if (!a || !b) return false;
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0;
      var y = b[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  // ---- settings backup: export / import --------------------------------------------------
  var EXPORT_APP = 'VoiceStudio+SimpleVoice OBS Connector';
  var EXPORT_APP_OLD = 'VoiceStudio OBS Connector'; // files made before 0.2.0 still import
  var EXPORT_FORMAT = 2; // 2: both programs' setups (profiles)
  var MAX_IMPORT_BYTES = 512 * 1024;
  var MAX_MAPPINGS = 200;

  function shortText(v, max) {
    return typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim() : '';
  }

  function clampInt(v, min, max, fallback) {
    var n = typeof v === 'number' ? v : parseInt(v, 10);
    return isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  }

  // The part of a config that each program keeps for itself (see PROFILE_KEYS), cleaned.
  function sanitizeProfile(raw, warnings, label) {
    var out = {};
    raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    out.model = shortText(raw.model, 100) || DEFAULTS.model;
    // older settings and backups also carry speed and format: they are ignored
    ['readAll', 'allSayName', 'allSkipRepeatName', 'allIgnoreLinks', 'allIgnoreBang'].forEach(function (k) {
      out[k] = typeof raw[k] === 'boolean' ? raw[k] : DEFAULTS[k];
    });
    out.allVoiceMode = ALL_MODES.indexOf(raw.allVoiceMode) !== -1 ? raw.allVoiceMode : DEFAULTS.allVoiceMode;
    ['allVoice', 'allVoiceName', 'allNameVoice', 'allNameVoiceName', 'botVoice', 'botVoiceName'].forEach(function (k) { out[k] = shortText(raw[k], 200); });
    // the timed messages got their own shared voice in 0.5.4: a setup from before keeps the one it had for both
    out.botTimedVoice = shortText(raw.botTimedVoice === undefined ? raw.botVoice : raw.botTimedVoice, 200);
    out.botTimedVoiceName = shortText(raw.botTimedVoice === undefined ? raw.botVoiceName : raw.botTimedVoiceName, 200);
    out.allVoices = [];
    (Array.isArray(raw.allVoices) ? raw.allVoices : []).slice(0, 100).forEach(function (v) {
      var id = v && shortText(v.id, 200);
      if (id && !out.allVoices.some(function (x) { return x.id === id; })) out.allVoices.push({ id: id, name: shortText(v.name, 200) });
    });
    out.allCooldownSec = clampInt(raw.allCooldownSec, 0, 3600, DEFAULTS.allCooldownSec);
    out.maxQueue = clampInt(raw.maxQueue, 1, 100, DEFAULTS.maxQueue);
    out.blockedWords = typeof raw.blockedWords === 'string' ? raw.blockedWords.slice(0, 5000) : DEFAULTS.blockedWords;

    out.mappings = [];
    var list = Array.isArray(raw.mappings) ? raw.mappings : [];
    if (list.length > MAX_MAPPINGS) warnings.push((label ? label + ': ' : '') + 'Only the first ' + MAX_MAPPINGS + ' commands were taken.');
    var seen = {};
    list.slice(0, MAX_MAPPINGS).forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      var c = normalizeCommand(typeof m.command === 'string' ? m.command : '');
      var problem = commandProblem(c);
      if (problem) { warnings.push((label ? label + ': ' : '') + 'Skipped a command: ' + problem); return; }
      if (seen[c]) { warnings.push((label ? label + ': ' : '') + 'Skipped "!' + c + '": it was listed twice.'); return; }
      var voice = shortText(m.voice, 200);
      if (!voice) { warnings.push((label ? label + ': ' : '') + 'Skipped "!' + c + '": it has no voice.'); return; }
      seen[c] = true;
      out.mappings.push({
        command: c,
        voice: voice,
        voiceName: shortText(m.voiceName, 200),
        model: shortText(m.model, 100),
        access: normalizeLevel(m.access), // who may use this voice (see LEVELS)
        unlisted: m.unlisted === true     // kept out of {voices} in the chat bot's texts
      });
    });
    return out;
  }

  // Turns anything (an old saved config, or the content of an imported file) into a clean config.
  // Unknown keys are dropped, wrong values fall back to the defaults. `keepId` is used when the
  // input has no valid OBS ID. Returns { config, warnings }.
  function sanitizeConfig(raw, keepId) {
    var warnings = [];
    raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var out = {};
    out.enabled = typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULTS.enabled;
    out.engine = ENGINES.indexOf(raw.engine) !== -1 ? raw.engine : DEFAULTS.engine;
    var ru = typeof raw.relayUrl === 'string' ? trimUrl(raw.relayUrl) : '';
    if (ru && ru.length <= 300 && isValidHttpUrl(ru)) out.relayUrl = ru;
    else {
      out.relayUrl = DEFAULTS.relayUrl;
      if (raw.relayUrl !== undefined) warnings.push('Relay address in the file was not valid; the default was used.');
    }
    if (typeof raw.overlayId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(raw.overlayId)) out.overlayId = raw.overlayId;
    else {
      out.overlayId = keepId || '';
      if (raw.overlayId !== undefined) warnings.push('The OBS ID in the file was not valid; the current one was kept.');
    }
    out.removeCommand = typeof raw.removeCommand === 'boolean' ? raw.removeCommand : DEFAULTS.removeCommand;
    out.maxChars = clampInt(raw.maxChars, 10, 2000, DEFAULTS.maxChars);
    out.cooldownSec = clampInt(raw.cooldownSec, 0, 3600, DEFAULTS.cooldownSec);
    out.updateCheck = typeof raw.updateCheck === 'boolean' ? raw.updateCheck : DEFAULTS.updateCheck;
    out.chat = C ? C.sanitizeChat(raw.chat) : DEFAULTS.chat; // files made before the chat overlay existed have none: the defaults
    out.bot = B ? B.sanitizeBot(raw.bot, normalizeLevel, warnings) : DEFAULTS.bot; // the same: older files have none
    out.ignoredNames = mergeNames(Object.assign({}, raw)).ignoredNames; // one list for both programs (mergeNames)
    out.namesV2 = true;
    if (out.chat && out.chat.s) out.chat.s.ignore = '';
    // The program in use comes from the flat fields (what files and settings made before two setups existed have).
    Object.assign(out, sanitizeProfile(raw, warnings, ''));
    // The other program: its own saved setup, or empty.
    var other = out.engine === 'simplevoice' ? 'voicestudio' : 'simplevoice';
    var rp = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles[other] : null;
    out.profiles = {};
    out.profiles[out.engine] = profileOf(out);
    out.profiles[other] = rp ? sanitizeProfile(rp, warnings, ENGINE_NAMES[other]) : defaultProfile();
    return { config: out, warnings: warnings };
  }

  // The file content for "Export settings".
  function buildExport(cfg, extensionVersion) {
    var clean = sanitizeConfig(cfg, cfg && cfg.overlayId).config;
    return {
      app: EXPORT_APP,
      kind: 'settings',
      format: EXPORT_FORMAT,
      extensionVersion: String(extensionVersion || ''),
      exportedAt: new Date().toISOString(),
      settings: clean
    };
  }

  // Reads the text of a chosen file. Returns { ok:true, config, warnings } or { ok:false, error }.
  function parseImport(text, keepId) {
    if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is too big to be a settings file.' };
    var doc;
    try { doc = JSON.parse(text); } catch (e) { return { ok: false, error: 'This is not a settings file (it could not be read).' }; }
    if (!doc || typeof doc !== 'object' || (doc.app !== EXPORT_APP && doc.app !== EXPORT_APP_OLD) || doc.kind !== 'settings' || !doc.settings || typeof doc.settings !== 'object') {
      return { ok: false, error: 'This file was not made by VoiceStudio+SimpleVoice OBS Connector "Export settings".' };
    }
    if (typeof doc.format !== 'number' || doc.format > EXPORT_FORMAT) {
      return { ok: false, error: 'This file was made by a newer version of the extension. Update the extension first.' };
    }
    var r = sanitizeConfig(doc.settings, keepId);
    return { ok: true, config: r.config, warnings: r.warnings };
  }

  // ---- read all chat ------------------------------------------------------------------------
  var ALL_MODES = ['fixed', 'random', 'perChatter'];
  // The relay must be new enough: protocol 4 (signed calls, /info names the program) and at least this version.
  var RELAY_MIN_PROTOCOL = 4;
  var RELAY_ALERTS_PROTOCOL = 5; // the signed role check and the OBS address calls
  var RELAY_CHAT_PROTOCOL = 6;   // chat lines and the chat pages (Chatmaker)
  var RELAY_MIN_VERSIONS = { voicestudio: '0.1.5', simplevoice: '1.1.0' };
  var SPOKEN_LINK_RE = /(?:https?:\/\/|www\.)\S+/gi; // the voice says "link" instead of the address
  var EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}]/gu;

  // A list typed into a text box: one entry per line (commas and semicolons work too).
  function splitList(text) {
    return String(text || '').split(/[\n,;]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  // Names on the list are ignored completely: no chat line, no beep, no command, no soundbite, no speech, no reply.
  function isIgnoredName(cfg, user) { return B.nameListed(cfg.ignoredNames, user); } // background and settings only (they load lib/bot.js)

  function hasBlockedWord(cfg, text) {
    var words = splitList(cfg.blockedWords).slice(0, 300);
    for (var i = 0; i < words.length; i++) {
      var esc = words[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp('(?<![\\p{L}\\p{N}])' + esc + '(?![\\p{L}\\p{N}])', 'iu').test(text)) return true;
    }
    return false;
  }

  // Decides whether a chat line may be read aloud and cleans it. Returns { ok, text } or { ok:false, reason }.
  function allLine(cfg, text) {
    var t = cleanText(text);
    if (!t) return { ok: false, reason: 'empty' };
    if (cfg.allIgnoreBang && t.charAt(0) === '!') return { ok: false, reason: 'bang' };
    // the link pattern is lib/bot.js's, asked here and not when this file loads: the chat pages load this file alone
    if (cfg.allIgnoreLinks && new RegExp(B.LINK_SRC, 'i').test(t)) return { ok: false, reason: 'link' };
    if (hasBlockedWord(cfg, t)) return { ok: false, reason: 'blocked-word' };
    t = cleanText(t.replace(EMOJI_RE, ' '));
    if (!/[\p{L}\p{N}]/u.test(t)) return { ok: false, reason: 'nothing-to-read' };
    var max = cfg.maxChars > 0 ? cfg.maxChars : DEFAULTS.maxChars;
    return { ok: true, text: truncate(t, max) };
  }

  function chatterKey(platform, user) {
    return String(platform || '') + ':' + String(user || '').toLowerCase();
  }

  function poolIds(cfg) {
    return (cfg.allVoices || []).map(function (v) { return v && v.id; }).filter(Boolean);
  }

  // Which voice reads this line. `assigned` is the map chatter -> voice of this browser session.
  // Returns { voice, assign } where assign is a voice to remember for the chatter (or undefined).
  function pickAllVoice(cfg, key, assigned, rnd) {
    rnd = rnd || Math.random;
    var pool = poolIds(cfg);
    if (cfg.allVoiceMode === 'fixed' || !pool.length) return { voice: cfg.allVoice || '' };
    function randomFrom(list) { return list[Math.min(list.length - 1, Math.floor(rnd() * list.length))]; }
    if (cfg.allVoiceMode === 'random') return { voice: randomFrom(pool) };
    var current = assigned && assigned[key];
    if (current && pool.indexOf(current) !== -1) return { voice: current };
    // new chatter: take one of the voices that are used by the fewest chatters, so chatters sound different
    var counts = {};
    pool.forEach(function (v) { counts[v] = 0; });
    Object.keys(assigned || {}).forEach(function (k) { if (counts[assigned[k]] !== undefined) counts[assigned[k]]++; });
    var least = Math.min.apply(null, pool.map(function (v) { return counts[v]; }));
    var v = randomFrom(pool.filter(function (x) { return counts[x] === least; }));
    return { voice: v, assign: v };
  }

  // "xX_paul_1234" -> "xX paul": easier to pronounce.
  function spokenName(user) {
    var n = String(user || '').trim().replace(/^@/, '');
    var c = n.replace(/[_\-.]+/g, ' ').replace(/\s*\d{3,}\s*$/, '').replace(/\s+/g, ' ').trim();
    return Array.from(c || n).slice(0, 30).join('');
  }

  // Say the name unless the same chatter was also the last one (within two minutes).
  function needsName(cfg, key, last, now) {
    if (!cfg.allSayName) return false;
    if (cfg.allSkipRepeatName && last && last.key === key && now - last.at < 120000) return false;
    return true;
  }

  function buildChatPayload(cfg, spoken, voice, meta, withName) {
    meta = meta || {};
    var payload = basePayload(cfg, speechBody(cfg, { voice: voice, model: '' }, spoken), meta, '');
    payload.kind = 'chat';
    payload.maxQueue = clampInt(cfg.maxQueue, 1, 100, DEFAULTS.maxQueue);
    if (withName) {
      var introText = spokenName(meta.user) + ' says';
      if (cfg.allNameVoice && cfg.allNameVoice !== voice) {
        var ib = speechBody(cfg, { voice: cfg.allNameVoice, model: '' }, introText);
        payload.intro = { text: ib.input, voice: ib.voice, model: ib.model };
      } else {
        payload.text = (introText + ': ' + payload.text).slice(0, 2000); // same voice: one clip is enough (the relay accepts 2000 characters)
      }
    }
    return payload;
  }

  // What the relay answered to GET /info (null if it could not be read) -> { ok, reason, version, kind }.
  // /info is open: it needs no secret. `kind` is the program the relay serves ('voicestudio' or 'simplevoice'); the relay
  // decides, so when it differs from `engine` the answer is reason 'other' (the settings then follow the relay).
  // reason: 'old' (protocol below 4, no kind, or a version below the minimum for that program).
  // 'down' is set by the caller when nothing answered.
  function checkRelayInfo(info, engine) {
    var version = info && typeof info.version === 'string' ? info.version : '';
    var kind = info && (info.kind === 'voicestudio' || info.kind === 'simplevoice') ? info.kind : '';
    if (!info || typeof info.protocol !== 'number' || info.protocol < RELAY_MIN_PROTOCOL || !kind) return { ok: false, reason: 'old', version: version, kind: kind };
    if (!parseVersion(version) || newerThan(RELAY_MIN_VERSIONS[kind], version)) return { ok: false, reason: 'old', version: version, kind: kind };
    if (kind !== engine) return { ok: false, reason: 'other', version: version, kind: kind };
    return { ok: true, reason: '', version: version, kind: kind, protocol: info.protocol };
  }

  // The short version for the popup: one sentence. The long one stays in the settings.
  function relayGateShort(gate) {
    if (!gate || gate.ok) return '';
    var sv = gate.engine === 'simplevoice';
    var tag = sv ? 'Relay (SV)' : 'Relay (VS)';
    if (gate.reason === 'nosecret') return 'Not paired yet. Open Settings, "Pairing with Speechrelay".';
    if (gate.reason === 'badsecret') return 'The pairing secret is wrong. Open Settings and paste it again.';
    if (gate.reason === 'other') return 'The relay is the other program. Open Settings, "Pairing with Speechrelay".';
    if (gate.reason === 'old') return tag + ' is too old. Update it.';
    return tag + ' is not running. ' + (sv ? 'Start SimpleVoice OBS.' : 'Start the relay.');
  }

  function relayGateMessage(gate) {
    if (!gate || gate.ok) return '';
    var where = gate.url ? ' at ' + gate.url : '';
    var sv = gate.engine === 'simplevoice';
    if (gate.reason === 'nosecret') {
      return 'This extension is not paired with the Speechrelay yet. Open the relay\'s page (the relay shows the pairing secret and a pairing code), paste one of them in the settings under "Pairing with Speechrelay" and press Connect. Nothing is spoken until then.';
    }
    if (gate.reason === 'badsecret') {
      return 'The relay' + where + ' did not accept the pairing secret. The secret may have been reset on the relay. Copy the current secret or pairing code from the relay and paste it in the settings under "Pairing with Speechrelay". Nothing is spoken until then.';
    }
    if (gate.reason === 'other') {
      return 'The relay' + where + ' serves ' + ENGINE_NAMES[gate.kind] + ', not ' + ENGINE_NAMES[gate.engine] + '. The settings follow the relay: open them to switch. Nothing is spoken until they do.';
    }
    if (gate.reason === 'old') {
      return 'Your ' + (sv ? 'SimpleVoice OBS' : 'relay') + (gate.version ? ' (version ' + gate.version + ')' : '') + ' is too old. This extension needs ' + (sv ? 'SimpleVoice OBS ' : 'relay ') + RELAY_MIN_VERSIONS[sv ? 'simplevoice' : 'voicestudio'] + ' or newer and will not speak anything until you update it.';
    }
    var prog = sv ? 'SimpleVoice OBS' : 'The relay';
    var tail = ' The extension does not speak anything until it answers.';
    if (gate.error === 'no answer') {
      // The address exists but nothing answered in time: a wrong address, another network, or a firewall.
      return prog + ' did not answer' + where + '. Check that the address in the settings is the one the relay listens on (the relay\'s "Listening address" page). If it runs on another computer, paste its pairing code in the settings under "Pairing with Speechrelay" and check the firewall there.' + tail;
    }
    return prog + ' is not running' + where + ' (' + (gate.error || 'no connection') + '). ' +
      (sv ? 'Start SimpleVoice OBS.' : 'Start the relay.') + ' On another computer? Paste its pairing code in the settings under "Pairing with Speechrelay".' + tail;
  }

  // ---- signed calls (protocol 4) ----------------------------------------------------------
  // Every call to the relay (except /info) is signed with the pairing secret; the secret itself never travels.
  // Header: "Authorization: SV4 t=<unix ms> n=<random hex> s=<HMAC-SHA256 hex>". The HMAC key is the secret (UTF-8);
  // the signed text is the lines SV4, METHOD, path+query, t, n and the SHA-256 of the body, joined by "\n".
  // The relay accepts a time within a minute of its own clock; if ours is off it says so and tells its time.
  var clockOffset = 0; // relay time minus our time, learned from a refused call

  function toHex(buf) {
    var a = new Uint8Array(buf), out = '';
    for (var i = 0; i < a.length; i++) out += (a[i] < 16 ? '0' : '') + a[i].toString(16);
    return out;
  }
  function utf8(text) { return new TextEncoder().encode(text); }
  function cryptoApi() {
    var c = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!c || !c.subtle) throw new Error('This browser cannot sign calls (no WebCrypto).');
    return c;
  }
  function requestPath(url) {
    var u = new URL(url);
    return u.pathname + u.search;
  }
  // bodyBytes: Uint8Array or null. Resolves to the header value.
  async function signedHeader(secret, method, url, bodyBytes, now, nonce) {
    var c = cryptoApi();
    var t = String(now);
    var n = nonce || toHex(c.getRandomValues(new Uint8Array(16)));
    var bodyHash = toHex(await c.subtle.digest('SHA-256', bodyBytes || new Uint8Array(0)));
    var text = ['SV4', String(method).toUpperCase(), requestPath(url), t, n, bodyHash].join('\n');
    var key = await c.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    var sig = toHex(await c.subtle.sign('HMAC', key, utf8(text)));
    return 'SV4 t=' + t + ' n=' + n + ' s=' + sig;
  }
  // The body as bytes (and the content type a FormData needs), so that exactly the signed bytes are sent.
  async function bodyToBytes(body) {
    if (body === undefined || body === null) return { bytes: null, body: undefined, type: '' };
    if (typeof body === 'string') return { bytes: utf8(body), body: body, type: '' };
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var resp = new Response(body);
      var buf = new Uint8Array(await resp.arrayBuffer());
      return { bytes: buf, body: buf, type: resp.headers.get('content-type') || '' };
    }
    if (body instanceof Uint8Array) return { bytes: body, body: body, type: '' };
    if (body instanceof ArrayBuffer) { var u = new Uint8Array(body); return { bytes: u, body: u, type: '' }; }
    throw new Error('This body cannot be signed.');
  }
  // fetch() with a signed Authorization header. Without a secret it sends the call as it is (the relay refuses it).
  // If the relay says our clock is off it tells its own time: we adjust and try once more.
  async function relayFetch(secret, url, opts, fetchFn) {
    opts = Object.assign({}, opts || {});
    var doFetch = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    if (!secret) return doFetch(url, opts);
    var method = opts.method || 'GET';
    var b = await bodyToBytes(opts.body);
    var headers = Object.assign({}, opts.headers || {});
    if (b.type && !headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = b.type;
    opts.body = b.body;
    for (var attempt = 0; attempt < 2; attempt++) {
      headers.Authorization = await signedHeader(secret, method, url, b.bytes, Date.now() + clockOffset);
      var res = await doFetch(url, Object.assign({}, opts, { headers: headers }));
      if (res.status !== 401 || attempt === 1 || typeof res.clone !== 'function') return res;
      var info = null;
      try { info = await res.clone().json(); } catch (e) { info = null; }
      if (!info || info.clock !== true || typeof info.time !== 'number') return res;
      clockOffset = info.time - Date.now();
    }
  }

  // Which of the three states the pairing is in, from what /info and one checked call (/status with the secret) said.
  // 'ready' | 'nosecret' | 'badsecret' | 'down' | 'old' | 'other'
  function pairingState(gate, hasSecret, statusCode) {
    if (!gate) return 'down';
    if (gate.reason === 'down' || gate.reason === 'old' || gate.reason === 'other') return gate.reason;
    if (!hasSecret) return 'nosecret';
    if (statusCode === 401) return 'badsecret';
    return statusCode === 200 ? 'ready' : 'down';
  }

  // ---- roles checked by the relay ---------------------------------------------------------------
  // The relay can check, with the Rumble Live Stream API, whether a chat name is a subscriber or the channel's
  // own account (POST /v1/roles/check, signed). The extension never has the API key. The answer is
  // { known, subscriber, owner }; this turns it into the group chatterRank() understands.
  function nameKey(user) { return String(user || '').trim().replace(/^@/, '').toLowerCase(); }

  function roleGroup(answer) {
    if (!answer || answer.known !== true) return '';
    if (answer.owner === true) return 'admin';
    return answer.subscriber === true ? 'subscriber' : '';
  }

  // ---- permission levels: who may use a voice or a soundbite --------------------------------------
  // A ladder: someone who reaches a level also reaches every level below it.
  //   everyone   anybody in the chat
  //   supporter  any Rumble whale (gray, yellow, blue): it is sitewide, at least 1 USD given anywhere on Rumble,
  //              not to this channel, so it sits BELOW the paid channel subscribers
  //   subs       a paid subscription of this channel: a Rumble subscriber or a Locals supporter (diamond badge)
  //   moderator  a moderator of the channel
  //   owner      the channel owner (Rumble's "admin" badge, the crown; on the other platforms the owner the relay knows)
  var LEVELS = [
    { id: 'everyone', label: 'Everyone' },
    { id: 'supporter', label: 'Rumble supporters and above (any whale, sitewide)' },
    { id: 'subs', label: 'Subscribers and above (paid: channel subscription or Locals)' },
    { id: 'moderator', label: 'Moderators and above' },
    { id: 'owner', label: 'Only the channel owner (admin)' }
  ];
  function levelRank(id) {
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return i;
    return 0;
  }
  // Older saved levels: the two old whale levels (yellow, blue) became 'supporter'; "Admins and above" became the
  // channel owner level (on Rumble the admin badge is the channel owner).
  function normalizeLevel(v) {
    if (v === 'supporter-plus' || v === 'supporter-plus-plus') return 'supporter';
    if (v === 'admin') return 'owner';
    return LEVELS[levelRank(v)].id === v ? v : 'everyone';
  }
  function levelName(id) { return LEVELS[levelRank(id)].label; }
  // The pairing code from the SimpleVoice OBS panel: SVOBS1-<base64url JSON {a: address, s: secret}>-<4 check characters>.
  // Returns {address, secret} or null; a plain secret is not a code.
  function parsePairCode(text) {
    var m = /^SVOBS1-([A-Za-z0-9_-]+)-([A-Z0-9]{4})$/.exec(String(text || '').trim());
    if (!m) return null;
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var crc = -1;
    for (var i = 0; i < m[1].length; i++) {
      crc ^= m[1].charCodeAt(i);
      for (var k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    crc = (crc ^ -1) >>> 0;
    var check = '';
    for (var j = 0; j < 4; j++) check += alphabet.charAt((crc >>> (5 * j)) & 31);
    if (check !== m[2]) return null;
    try {
      var b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var o = JSON.parse(atob(b64));
      if (!o || typeof o.a !== 'string' || typeof o.s !== 'string' || !o.s) return null;
      return { address: trimUrl(o.a), secret: o.s };
    } catch (e) { return null; }
  }

  // The level a list of badges shows (API names like "whale-blue" or the names read from the chat page). A whale is only
  // a supporter: it never counts as a subscriber. The Locals words are checked before the supporter words, because a
  // Locals supporter ("locals_supporter") is a paid subscriber.
  function badgeLevel(badges) {
    var best = 0;
    (badges || []).forEach(function (b) {
      var t = String(b).toLowerCase(), r = 0;
      if (t.indexOf('admin') !== -1) r = levelRank('owner');
      else if (t.indexOf('moderator') !== -1) r = levelRank('moderator');
      else if (t.indexOf('locals') !== -1) r = levelRank('subs');
      else if (t.indexOf('subscriber') !== -1 || t === 'sub' || t.indexOf('recurring_subscription') !== -1) r = levelRank('subs');
      else if (t.indexOf('whale') !== -1 || t.indexOf('supporter') !== -1) r = levelRank('supporter');
      if (r > best) best = r;
    });
    return best;
  }
  // The highest level found, from the badges and from the relay's role check ('admin' there is the channel's own account).
  function chatterRank(badges, group) {
    return Math.max(badgeLevel(badges), group === 'admin' ? levelRank('owner') : group === 'subscriber' ? levelRank('subs') : 0);
  }
  function levelAllows(need, rank) { return rank >= levelRank(need); }
  // Soundbite levels by lower-case name: the old "subscribers only" list plus the per-clip levels.
  function soundbiteLevels(subsList, levels) {
    var out = {};
    (Array.isArray(subsList) ? subsList : []).forEach(function (n) { out[String(n).toLowerCase()] = 'subs'; });
    Object.keys(levels && typeof levels === 'object' ? levels : {}).forEach(function (n) { out[n.toLowerCase()] = normalizeLevel(levels[n]); });
    Object.keys(out).forEach(function (n) { if (out[n] === 'everyone') delete out[n]; });
    return out;
  }

  // A soundbite that is renamed or removed in SimpleVoice OBS keeps its level: move or drop the entry (levels is the
  // saved map, keyed by lower-case name; the result is a new map).
  function moveSoundbiteLevel(levels, from, to) {
    var out = {};
    Object.keys(levels && typeof levels === 'object' ? levels : {}).forEach(function (n) { out[n] = levels[n]; });
    var a = String(from || '').toLowerCase(), b = String(to || '').toLowerCase();
    if (a in out) {
      var lv = out[a];
      delete out[a];
      if (b) out[b] = lv;
    }
    return out;
  }
  // Largest recording or sound the extension sends to SimpleVoice OBS (the relay refuses more).
  var MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

  // What the relay says about where it listens (from /info): a line for the settings page.
  function listeningText(info) {
    if (!info || !info.listening) return '';
    if (info.listening === '127.0.0.1' || info.listening === 'localhost') return 'this PC only (127.0.0.1)';
    return info.listening + (info.adapter ? ' (' + info.adapter + ')' : '');
  }

  // ---- soundbites: :name: in a message (Rumble writes its emotes this way) -----------------------
  var EMOTE_RE = /:((?:[rR]\+)?[A-Za-z0-9_-]{1,40}):/g; // r+ is how Rumble writes its own emotes
  // True when the message holds nothing but known soundbite emotes (and spaces). Such a message is
  // sent to the relay even when "Read all chat" is off; the relay plays the clips and says nothing.
  function soundbiteOnly(text, names) {
    var known = knownMap(names);
    var found = 0;
    var rest = cleanText(text).replace(EMOTE_RE, function (all, name) {
      if (known[name.toLowerCase()]) { found++; return ' '; }
      return all;
    });
    return found > 0 && rest.trim() === '';
  }

  // ---- the emote list of a Rumble chat page (to add soundbites) --------------------------------
  // The page starts its chat with RumbleChat( ..., {items:[{id,title,channel_id,emotes:[{name,is_subs_only,
  // position,file}]}]}, ...). That is JavaScript, not JSON: its keys have no quotes.
  var SB_NAME_RE = /^(?:[rR]\+)?[A-Za-z0-9_-]{1,40}$/; // the same rule as the relay's
  function soundbiteNameOk(name) { return SB_NAME_RE.test(String(name || '')); }
  // What an address in the "Add a soundbite" box is: { platform, url }. url is the page to read the emotes from
  // ('' when no list can be read for that platform or the address is not complete). YouTube: the chat popout page of the stream.

  // From the "{" at start to its closing "}" as JSON text (unquoted keys get quotes), or '' if it is not closed.
  function jsObjectToJson(src, start) {
    var out = '', depth = 0, i = start, q = false;
    while (i < src.length) {
      var c = src[i];
      if (q) {
        out += c;
        if (c === '\\') { out += src[i + 1] || ''; i += 2; continue; }
        if (c === '"') q = false;
        i++;
        continue;
      }
      if (c === '"') { q = true; out += c; i++; continue; }
      if (c === '{' || c === '[') depth++;
      if (c === '}' || c === ']') {
        depth--;
        out += c;
        i++;
        if (depth === 0) return out;
        continue;
      }
      var m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 40));
      if (m) {
        var after = src.slice(i + m[0].length).match(/^\s*(.)/);
        out += after && after[1] === ':' ? '"' + m[0] + '"' : m[0];
        i += m[0].length;
        continue;
      }
      out += c;
      i++;
    }
    return '';
  }

  // The emote groups of a chat page: [{ title, channel, sitewide, emotes: [{ name, subsOnly, file }] }].
  // The channel's own groups come first, Rumble's sitewide group last. Returns { error } when the page has no list.
  function parseEmoteGroups(html) {
    html = String(html || '');
    var from = html.indexOf('RumbleChat(');
    var m = /\{items:\[\{id:\d+,title:/.exec(from < 0 ? html : html.slice(from));
    if (!m) return { error: 'This page has no emote list.' };
    var data;
    try { data = JSON.parse(jsObjectToJson(html, (from < 0 ? 0 : from) + m.index)); } catch (e) { data = null; }
    if (!data || !Array.isArray(data.items)) return { error: 'The emote list on this page could not be read.' };
    var groups = data.items.map(function (g) {
      var title = String(g.title || '');
      return {
        title: title,
        channel: title.replace(/\s+Emotes$/i, ''),
        sitewide: /^Rumble Emotes$/i.test(title),
        emotes: (Array.isArray(g.emotes) ? g.emotes : []).filter(function (e) { return e && e.name; }).map(function (e) {
          return { name: String(e.name), subsOnly: e.is_subs_only === true, file: String(e.file || '') };
        })
      };
    });
    groups.sort(function (a, b) { return (a.sitewide ? 1 : 0) - (b.sitewide ? 1 : 0); });
    return { groups: groups };
  }

  // The custom emoji of a YouTube live chat page. YouTube has no list for them in its API; the chat page itself
  // holds the picker's emoji in its start data (ytInitialData). Every object there that says isCustomEmoji is one.
  // Returns { groups } like parseEmoteGroups, or { error }. Written from how other tools read this data, not yet
  // tried on a real YouTube page.
  function parseYouTubeEmoji(text) {
    text = String(text || '');
    var at = text.indexOf('ytInitialData');
    var br = at < 0 ? -1 : text.indexOf('{', at);
    if (br < 0) return { error: 'This page has no YouTube chat data.' };
    var data;
    try { data = JSON.parse(jsObjectToJson(text, br)); } catch (e) { data = null; }
    if (!data || typeof data !== 'object') return { error: 'The chat data on this page could not be read.' };
    var byChannel = {}, order = [], seen = {};
    (function walk(o, depth) {
      if (!o || typeof o !== 'object' || depth > 40) return;
      if (!Array.isArray(o) && o.isCustomEmoji === true && o.image && Array.isArray(o.image.thumbnails) && o.image.thumbnails.length) {
        var short = Array.isArray(o.shortcuts) && o.shortcuts.length ? String(o.shortcuts[0]) : '';
        var label = o.image.accessibility && o.image.accessibility.accessibilityData ? String(o.image.accessibility.accessibilityData.label || '') : '';
        var name = (short || label).replace(/:/g, '').trim();
        var url = String(o.image.thumbnails[o.image.thumbnails.length - 1].url || '');
        if (name && /^https:\/\//.test(url) && !seen[name.toLowerCase()]) {
          seen[name.toLowerCase()] = true;
          var id = String(o.emojiId || '');
          var chan = id.indexOf('/') > 0 ? id.slice(0, id.indexOf('/')) : '';
          if (!byChannel[chan]) { byChannel[chan] = []; order.push(chan); }
          byChannel[chan].push({ name: name, subsOnly: false, file: url });
        }
      }
      Object.keys(o).forEach(function (k) { walk(o[k], depth + 1); });
    })(data, 0);
    if (!order.length) return { error: 'This chat page has no custom emoji (members-only emoji only show when you are signed in and a member).' };
    return { groups: order.map(function (c) {
      return { title: 'YouTube emoji', channel: c ? 'YouTube channel ' + c : 'YouTube', sitewide: false, emotes: byChannel[c] };
    }) };
  }

  // ---- soundbite emotes in a text -----------------------------------------------------------
  function knownMap(names) {
    var known = {};
    (names || []).forEach(function (n) { known[String(n).toLowerCase()] = true; });
    return known;
  }
  // The :name: parts of a text whose name is in the list (as written, in order).
  function emoteTokens(text, names) {
    var known = knownMap(names), out = [], m;
    EMOTE_RE.lastIndex = 0;
    while ((m = EMOTE_RE.exec(String(text || '')))) { if (known[m[1].toLowerCase()]) out.push(m[0]); }
    return out;
  }
  // The :name: parts that are NOT in the list (an emote the extension has no clip for, or a clip it does not know yet).
  function unknownEmotes(text, names) {
    var known = knownMap(names), out = [], m;
    EMOTE_RE.lastIndex = 0;
    while ((m = EMOTE_RE.exec(String(text || '')))) { if (!known[m[1].toLowerCase()]) out.push(m[0]); }
    return out;
  }
  // ---- spam limits for soundbites -------------------------------------------------------------
  // clip: seconds before the SAME clip may play again, no matter who writes it. gap: seconds after any clip before a
  // DIFFERENT one may play. 0 turns a limit off. Kept in storage (sbLimits), not in the exported settings.
  var SB_LIMIT_DEFAULTS = { clip: 20, gap: 10 };
  function soundbiteLimits(raw) {
    var out = { clip: SB_LIMIT_DEFAULTS.clip, gap: SB_LIMIT_DEFAULTS.gap };
    ['clip', 'gap'].forEach(function (k) {
      var n = raw && raw[k] !== '' && raw[k] !== null ? Number(raw[k]) : NaN;
      if (isFinite(n)) out[k] = Math.max(0, Math.min(3600, Math.round(n)));
    });
    return out;
  }
  // Goes through the clips of one message in order. A clip that is not allowed yet is taken out of the text (the rest of the
  // message stays). state = {last: {name: ms}, any: {name, at}}; the returned state is the one to keep.
  function applyClipLimits(text, names, limits, state, now) {
    var known = knownMap(names), st = { last: Object.assign({}, state && state.last), any: state && state.any ? { name: state.any.name, at: state.any.at } : null };
    var lim = soundbiteLimits(limits), dropped = [];
    var out = String(text || '').replace(EMOTE_RE, function (all, name) {
      var key = String(name).toLowerCase();
      if (!known[key]) return all;
      var sameWait = lim.clip > 0 && st.last[key] && now - st.last[key] < lim.clip * 1000;
      var gapWait = lim.gap > 0 && st.any && st.any.name !== key && now - st.any.at < lim.gap * 1000;
      if (sameWait || gapWait) { dropped.push(key); return ' '; }
      st.last[key] = now;
      st.any = { name: key, at: now };
      return all;
    }).replace(/[ \t]{2,}/g, ' ').trim();
    Object.keys(st.last).forEach(function (k) { if (now - st.last[k] > 3600 * 1000) delete st.last[k]; });
    return { text: out, dropped: dropped, state: st };
  }

  // The text without the :name: parts of the listed names.
  function dropEmotes(text, names) {
    var drop = knownMap(names);
    return String(text || '').replace(EMOTE_RE, function (all, name) { return drop[name.toLowerCase()] ? ' ' : all; })
      .replace(/[ \t]{2,}/g, ' ').trim();
  }

  // ---- Debug timing: turns the saved steps into text to copy ----
  var DBG_LABELS = {
    cs: 'chat page saw the message', cw: 'chat page timer fired (after its wait)',
    ba: 'background script got the message', bh: 'handling started (after any message before it)', bc: 'settings read',
    bl: 'level check done', bq: 'spam limit done', bm: 'permission for the command done', bn: 'emote list done',
    br: 'relay check done', bs: 'sent to the relay', rs: 'relay received it', rb: 'relay passed it to OBS',
    bd: 'relay answered the extension', oe: 'OBS page got it', oq: 'OBS page started it (waiting over)',
    oa: 'OBS page asked for the audio', sr: 'relay got the audio request', sp: 'relay: voice engine finished the speech', sd: 'relay had the audio ready (after joining/resampling)',
    oh: 'OBS page got the answer', od: 'audio downloaded', op: 'play() called', os: 'SOUND STARTED', oz: 'sound ended (its own length)',
    be: 'extension finished the message'
  };
  var DBG_ORDER = Object.keys(DBG_LABELS);
  var DBG_SKIP = { sw: 1, hv: 1 };
  function dbgClock(ms) {
    var d = new Date(ms);
    function p(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
    return p(d.getHours(), 2) + ':' + p(d.getMinutes(), 2) + ':' + p(d.getSeconds(), 2) + '.' + p(d.getMilliseconds(), 3);
  }
  // Puts the extension's own record and the one that came back through the relay and OBS together.
  // offset: how many ms the relay's clock is ahead of this computer's (its own times are corrected by it).
  var DBG_RELAY_KEYS = ['rs', 'rb', 'sr', 'sp', 'sd'];
  function debugMerge(local, remote, offset) {
    var byN = {}, off = typeof offset === 'number' && isFinite(offset) ? Math.round(offset) : 0;
    (Array.isArray(remote) ? remote : []).forEach(function (r) {
      if (!r || typeof r.n !== 'number') return;
      var t = Object.assign({}, r.t || {});
      DBG_RELAY_KEYS.forEach(function (k) { if (typeof t[k] === 'number' && t[k] > 0) t[k] -= off; });
      byN[r.n] = t;
    });
    return (Array.isArray(local) ? local : []).map(function (r) {
      return { n: r.n, src: r.src, text: r.text, why: r.why, t: Object.assign({}, r.t || {}, byN[r.n] || {}), viaOBS: !!byN[r.n] };
    });
  }
  function formatDebugLog(head, records) {
    var out = [];
    Object.keys(head).forEach(function (k) { out.push(k + ': ' + head[k]); });
    out.push('Times are milliseconds on one clock (this computer). "+N" = since the first step, "(+N)" = since the step before.');
    out.push('');
    records.forEach(function (r, i) {
      var keys = Object.keys(r.t).filter(function (k) { return !DBG_SKIP[k] && typeof r.t[k] === 'number' && r.t[k] > 0; })
        .sort(function (a, b) { return r.t[a] - r.t[b] || DBG_ORDER.indexOf(a) - DBG_ORDER.indexOf(b); });
      var first = keys.length ? r.t[keys[0]] : 0;
      out.push('#' + (i + 1) + '  ' + (first ? dbgClock(first) : '--') + '  ' + r.src + '  "' + r.text + '"  [' + r.why + ']');
      if (r.t.os && first) out.push('   chat to sound started: ' + (r.t.os - first) + ' ms');
      else if (r.why === 'sent') out.push('   no sound time from OBS (OBS page not connected, old, or still waiting)');
      var big = { ms: -1, key: '' };
      keys.forEach(function (k, j) {
        var d = j ? r.t[k] - r.t[keys[j - 1]] : 0;
        if (j && d > big.ms && k !== 'oz' && k !== 'be') big = { ms: d, key: k }; // the sound's own length and the extension's tail are no wait
        out.push('   +' + (r.t[k] - first) + (j ? ' (+' + d + ')' : '') + '  ' + (DBG_LABELS[k] || k));
      });
      if (big.ms >= 0 && keys.length > 1) out.push('   longest wait: ' + big.ms + ' ms before "' + (DBG_LABELS[big.key] || big.key) + '"');
      if (r.t.hv === 1) out.push('   the chat tab was in the background (the browser slows its timers)');
      if (r.t.er) out.push('   OBS reported an error for this message');
      if (r.t.sw && r.t.bh) out.push('   background script ran ' + (r.t.bh - r.t.sw) + ' ms before handling this' + (r.t.bh - r.t.sw < 2000 ? ' (just started)' : ''));
      out.push('');
    });
    return out.join('\n');
  }


  // ---- chat structure: the loader on the Commands page and the structure logger (Debug) ---------------------------
  // The reader's rules (where the name, the message and the roles are) stay fixed in the platform scripts. The loader
  // checks a chat page against them and the logger writes down, per platform, what the reader finds and anything that
  // goes against what the code expects. Nothing here changes who may use a voice or a soundbite. No chat names are kept.
  var STRUCT_KEEP_MS = 30 * 24 * 3600 * 1000; // "only the last 30 days"
  var STRUCT_MAX = 500;                       // different entries at most (a repeat only counts up)
  var STRUCT_PARTS = ['name', 'message', 'roles', 'time', 'row'];

  // The page the chat loader reads (6. Behavior + Spamguard): { platform, url }. A YouTube address becomes its chat
  // popout, where the reader runs and the custom emoji are; Rumble, Twitch and Kick stay as they are.
  function chatSource(text) {
    var u, none = { platform: '', url: '' };
    try { u = new URL(String(text || '').trim()); } catch (e) { return none; }
    if (u.protocol !== 'https:') return none;
    var h = u.hostname.toLowerCase().replace(/^(www|m|studio)\./, '');
    if (h === 'rumble.com' || h === 'twitch.tv' || h === 'kick.com') return { platform: h.split('.')[0], url: u.href };
    if (h !== 'youtube.com' && h !== 'youtu.be') return none;
    var m = /^\/(?:live|embed|shorts)\/([\w-]{11})(?:\/|$)/.exec(u.pathname);
    var id = u.searchParams.get('v') || (m && m[1]) || (h === 'youtu.be' ? u.pathname.slice(1, 12) : '');
    return { platform: 'youtube', url: /^[\w-]{11}$/.test(id) ? 'https://www.youtube.com/live_chat?is_popout=1&v=' + id : '' };
  }

  // One entry of the structure log, cleaned: platform, part (name, message, roles, time, row), what was found.
  function structEntry(e) {
    if (!e || typeof e !== 'object') return null;
    var platform = String(e.platform || '');
    var part = String(e.part || '');
    var detail = String(e.detail || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    if (!/^(rumble|twitch|youtube|kick)$/.test(platform) || STRUCT_PARTS.indexOf(part) === -1 || !detail) return null;
    return { platform: platform, part: part, detail: detail, odd: !!e.odd };
  }

  // Adds findings to the log. The same finding again only counts up and moves its "last seen". With keep30 the entries
  // not seen for 30 days are dropped. At most STRUCT_MAX different entries (the ones not seen for the longest go first).
  function structLogAdd(list, items, now, keep30) {
    var out = (Array.isArray(list) ? list : []).filter(function (x) { return x && typeof x === 'object' && x.platform && x.part; });
    (Array.isArray(items) ? items : []).forEach(function (raw) {
      var e = structEntry(raw);
      if (!e) return;
      var hit = null;
      for (var i = 0; i < out.length; i++) {
        if (out[i].platform === e.platform && out[i].part === e.part && out[i].detail === e.detail) { hit = out[i]; break; }
      }
      var n = Math.max(1, Math.min(100000, Math.floor(Number(raw.n) || 1))); // how often it was seen since the last report
      if (hit) { hit.count = (hit.count || 1) + n; hit.last = now; }
      else out.push({ platform: e.platform, part: e.part, detail: e.detail, odd: e.odd, count: n, first: now, last: now });
    });
    if (keep30) out = out.filter(function (x) { return now - (x.last || 0) <= STRUCT_KEEP_MS; });
    if (out.length > STRUCT_MAX) {
      out.sort(function (a, b) { return (b.last || 0) - (a.last || 0); });
      out = out.slice(0, STRUCT_MAX);
    }
    return out;
  }

  // The log as text, per platform and part. "!" marks a finding that goes against what the code expects.
  function structLogText(head, list) {
    var lines = [];
    Object.keys(head || {}).forEach(function (k) { lines.push(k + ': ' + head[k]); });
    var rows = (Array.isArray(list) ? list : []).slice();
    if (!rows.length) { lines.push('', 'The structure log is empty.'); return lines.join('\n'); }
    var day = function (ms) { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); };
    ['rumble', 'youtube', 'twitch', 'kick'].forEach(function (p) {
      var mine = rows.filter(function (x) { return x.platform === p; });
      if (!mine.length) return;
      lines.push('', '== ' + p);
      STRUCT_PARTS.forEach(function (part) {
        mine.filter(function (x) { return x.part === part; }).sort(function (a, b) { return (b.count || 0) - (a.count || 0); }).forEach(function (x) {
          lines.push((x.odd ? '! ' : '  ') + part + ': ' + x.detail + '  (' + (x.count || 1) + 'x, first ' + day(x.first || 0) + ', last ' + day(x.last || 0) + ' UTC)');
        });
      });
    });
    return lines.join('\n');
  }

  // "Load" on the Commands page: the page source has no chat rows (they are drawn later by the page's script), but
  // on Rumble the script that draws them is in the source. It must still name what the reader looks for.
  var RUMBLE_STRUCT_MARKS = [
    { part: 'row', mark: 'chat-history--row' },
    { part: 'name', mark: 'chat-history--username' },
    { part: 'message', mark: 'chat-history--message' },
    { part: 'roles', mark: 'chat-history--badges-wrapper' },
    { part: 'roles', mark: 'chat-history--subscribed' }
  ];
  function structSourceCheck(platform, html) {
    if (platform !== 'rumble') return { checked: false, found: [], missing: [] };
    var text = String(html || ''), found = [], missing = [];
    RUMBLE_STRUCT_MARKS.forEach(function (m) { (text.indexOf(m.mark) !== -1 ? found : missing).push(m); });
    return { checked: true, found: found, missing: missing };
  }

  var api = {
    debugMerge: debugMerge,
    formatDebugLog: formatDebugLog,
    emoteTokens: emoteTokens,
    unknownEmotes: unknownEmotes,
    dropEmotes: dropEmotes,
    soundbiteOnly: soundbiteOnly,
    realVoices: realVoices,
    roleGroup: roleGroup,
    nameKey: nameKey,
    LEVELS: LEVELS,
    levelRank: levelRank,
    normalizeLevel: normalizeLevel,
    levelName: levelName,
    badgeLevel: badgeLevel,
    parsePairCode: parsePairCode,
    soundbiteLimits: soundbiteLimits,
    applyClipLimits: applyClipLimits,
    chatterRank: chatterRank,
    levelAllows: levelAllows,
    soundbiteLevels: soundbiteLevels,
    moveSoundbiteLevel: moveSoundbiteLevel,
    MAX_UPLOAD_BYTES: MAX_UPLOAD_BYTES,
    listeningText: listeningText,
    PROFILE_KEYS: PROFILE_KEYS,
    profileOf: profileOf,
    defaultProfile: defaultProfile,
    completeProfiles: completeProfiles,
    withDefaults: withDefaults,
    ENGINES: ENGINES,
    ENGINE_NAMES: ENGINE_NAMES,
    isSimpleVoice: isSimpleVoice,
    engineName: engineName,
    speechBase: speechBase,
    relayPage: relayPage,
    RELAY_MIN_PROTOCOL: RELAY_MIN_PROTOCOL,
    RELAY_ALERTS_PROTOCOL: RELAY_ALERTS_PROTOCOL,
    RELAY_CHAT_PROTOCOL: RELAY_CHAT_PROTOCOL,
    RELAY_MIN_VERSIONS: RELAY_MIN_VERSIONS,
    signedHeader: signedHeader,
    relayFetch: relayFetch,
    resetClock: function () { clockOffset = 0; },
    pairingState: pairingState,
    isIgnoredName: isIgnoredName,
    allLine: allLine,
    chatterKey: chatterKey,
    pickAllVoice: pickAllVoice,
    spokenName: spokenName,
    needsName: needsName,
    buildChatPayload: buildChatPayload,
    checkRelayInfo: checkRelayInfo,
    relayGateMessage: relayGateMessage,
    relayGateShort: relayGateShort,
    sanitizeConfig: sanitizeConfig,
    buildExport: buildExport,
    parseImport: parseImport,
    MAX_IMPORT_BYTES: MAX_IMPORT_BYTES,
    UPDATE_API: UPDATE_API,
    RELEASES_PAGE: RELEASES_PAGE,
    RELAY_RELEASES_PAGE: RELAY_RELEASES_PAGE,
    parseVersion: parseVersion,
    newerThan: newerThan,
    DEFAULTS: DEFAULTS,
    MAX_COMMAND_CHARS: MAX_COMMAND_CHARS,
    trimUrl: trimUrl,
    normalizeCommand: normalizeCommand,
    commandProblem: commandProblem,
    cleanText: cleanText,
    parse: parse,
    randomId: randomId,
    speechBody: speechBody,
    buildPayload: buildPayload,
    overlayUrl: overlayUrl,
    permissionPattern: permissionPattern,
    soundbiteNameOk: soundbiteNameOk,
    chatSource: chatSource,
    STRUCT_KEEP_MS: STRUCT_KEEP_MS,
    STRUCT_MAX: STRUCT_MAX,
    structEntry: structEntry,
    structLogAdd: structLogAdd,
    structLogText: structLogText,
    structSourceCheck: structSourceCheck,
    parseYouTubeEmoji: parseYouTubeEmoji,
    parseEmoteGroups: parseEmoteGroups,
    isValidHttpUrl: isValidHttpUrl
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VSShared = api;
})(typeof self !== 'undefined' ? self : this);
