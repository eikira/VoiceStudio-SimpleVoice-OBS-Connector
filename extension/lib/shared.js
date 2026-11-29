/*
 * Shared helpers: defaults, command matching and payload building.
 * Loaded by the service worker, the options page and the popup.
 * Also loadable in Node for tests (module.exports at the bottom).
 */
(function (root) {
  'use strict';

  var ENGINES = ['voicestudio', 'simplevoice'];
  var ENGINE_NAMES = { voicestudio: 'VoiceStudio', simplevoice: 'SimpleVoice OBS' };
  // SimpleVoice OBS has one model and always answers with WAV; it runs on the relay's own address.
  var SIMPLEVOICE_MODEL = 'omnivoice';

  var DEFAULTS = {
    enabled: true,
    engine: 'voicestudio', // 'voicestudio' | 'simplevoice': which program makes the speech
    relayUrl: 'http://127.0.0.1:8787',
    overlayId: '',
    voiceStudioUrl: 'http://127.0.0.1:3900',
    model: 'tts-1-hd',
    format: 'wav',
    speed: 1,
    mappings: [], // [{ command, voice, speed, model }]  speed/model blank = use the defaults above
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
    rumbleKey: '' // Rumble Live Stream API key: the sure check for permission levels (never exported, never sent to the relay)
  };

  // VoiceStudio's voice list also holds 13 fixed names (alloy, ash, nova ...) that are not voices: each one only
  // points to the active engine's default voice. Only the voices that exist in VoiceStudio (type "profile") are
  // offered. Entries without a type (an older VoiceStudio, SimpleVoice OBS, plain strings) are kept as they are.
  function realVoices(list) {
    return (Array.isArray(list) ? list : []).filter(function (v) {
      return !(v && typeof v === 'object' && typeof v.type === 'string' && v.type !== 'profile');
    });
  }

  // What each program keeps for itself (sections 2, 3 and 5 of the settings): the speech defaults,
  // the commands and the read-all-chat setup. Everything else (addresses, OBS ID, behaviour) is shared.
  var PROFILE_KEYS = ['model', 'format', 'speed', 'mappings',
    'readAll', 'allVoiceMode', 'allVoice', 'allVoiceName', 'allVoices', 'allSayName', 'allNameVoice', 'allNameVoiceName',
    'allSkipRepeatName', 'allIgnoreLinks', 'allIgnoreBang', 'allCooldownSec', 'maxQueue', 'ignoredNames', 'blockedWords'];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  // The settings of one program, taken from a flat config (the flat config mirrors the program in use).
  function profileOf(cfg) {
    var p = {};
    PROFILE_KEYS.forEach(function (k) { p[k] = clone(cfg[k] !== undefined ? cfg[k] : DEFAULTS[k]); });
    return p;
  }

  function defaultProfile() { return profileOf(DEFAULTS); }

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

  var SPEED_MIN = 0.5;
  var SPEED_MAX = 1.5;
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

  // Returns a number in 0.1 steps within the allowed range, or null if blank/invalid.
  function parseSpeed(value) {
    if (value === '' || value === null || value === undefined) return null;
    var n = typeof value === 'number' ? value : parseFloat(String(value).replace(',', '.'));
    if (!isFinite(n)) return null;
    return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, n)) * 10) / 10;
  }

  // The values offered in the speed dropdowns: "0.5" ... "1.5".
  function speedChoices() {
    var out = [];
    for (var i = Math.round(SPEED_MIN * 10); i <= Math.round(SPEED_MAX * 10); i++) out.push((i / 10).toFixed(1));
    return out;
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

  // The address that answers /v1/audio/voices, /v1/models and /v1/audio/speech.
  // SimpleVoice OBS is its own relay, so it is the relay address.
  function speechBase(cfg) {
    // VoiceStudio is reached through the relay too (it knows where VoiceStudio is): relay address + /vs
    return trimUrl(cfg.relayUrl) + (isSimpleVoice(cfg) ? '' : '/vs');
  }

  function speechEndpoint(cfg) {
    return speechBase(cfg) + '/v1/audio/speech';
  }

  // The request body VoiceStudio gets for a mapping (also used for the Test button).
  function speechBody(cfg, mapping, text) {
    var body = isSimpleVoice(cfg) ? {
      model: SIMPLEVOICE_MODEL, // the one model it has; a model saved for VoiceStudio is ignored
      input: text,
      voice: mapping.voice,
      response_format: 'wav'
    } : {
      model: String(mapping.model || '').trim() || cfg.model || DEFAULTS.model,
      input: text,
      voice: mapping.voice,
      response_format: cfg.format || DEFAULTS.format
    };
    var speed = parseSpeed(mapping.speed);
    if (speed === null) speed = parseSpeed(cfg.speed);
    if (speed !== null) body.speed = speed;
    return body;
  }

  // What the extension sends to the relay.
  function basePayload(cfg, body, meta, command) {
    meta = meta || {};
    var payload = {
      endpoint: speechEndpoint(cfg),
      model: body.model,
      voice: body.voice,
      format: body.response_format,
      text: body.input,
      user: meta.user || '',
      platform: meta.platform || '',
      command: command
    };
    if (typeof body.speed === 'number') payload.speed = body.speed;
    return payload;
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
  var FORMATS = ['wav', 'mp3', 'flac', 'opus', 'aac'];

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
    out.format = FORMATS.indexOf(raw.format) !== -1 ? raw.format : DEFAULTS.format;
    var sp = parseSpeed(raw.speed);
    out.speed = sp === null ? DEFAULTS.speed : sp;
    ['readAll', 'allSayName', 'allSkipRepeatName', 'allIgnoreLinks', 'allIgnoreBang'].forEach(function (k) {
      out[k] = typeof raw[k] === 'boolean' ? raw[k] : DEFAULTS[k];
    });
    out.allVoiceMode = ALL_MODES.indexOf(raw.allVoiceMode) !== -1 ? raw.allVoiceMode : DEFAULTS.allVoiceMode;
    ['allVoice', 'allVoiceName', 'allNameVoice', 'allNameVoiceName'].forEach(function (k) { out[k] = shortText(raw[k], 200); });
    out.allVoices = [];
    (Array.isArray(raw.allVoices) ? raw.allVoices : []).slice(0, 100).forEach(function (v) {
      var id = v && shortText(v.id, 200);
      if (id && !out.allVoices.some(function (x) { return x.id === id; })) out.allVoices.push({ id: id, name: shortText(v.name, 200) });
    });
    out.allCooldownSec = clampInt(raw.allCooldownSec, 0, 3600, DEFAULTS.allCooldownSec);
    out.maxQueue = clampInt(raw.maxQueue, 1, 100, DEFAULTS.maxQueue);
    out.ignoredNames = typeof raw.ignoredNames === 'string' ? raw.ignoredNames.slice(0, 5000) : DEFAULTS.ignoredNames;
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
      var s = parseSpeed(m.speed);
      out.mappings.push({
        command: c,
        voice: voice,
        voiceName: shortText(m.voiceName, 200),
        speed: s === null ? '' : s.toFixed(1),
        model: shortText(m.model, 100),
        access: normalizeLevel(m.access) // who may use this voice (see LEVELS)
      });
    });
    return out;
  }

  // Turns anything (an old saved config, or the content of an imported file) into a clean config.
  // Unknown keys are dropped, wrong values fall back to the defaults. `keepId` is used when the
  // input has no valid OBS ID. Returns { config, warnings }.
  function sanitizeConfig(raw, keepId, keepKey) {
    var warnings = [];
    raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var out = {};
    out.enabled = typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULTS.enabled;
    out.engine = ENGINES.indexOf(raw.engine) !== -1 ? raw.engine : DEFAULTS.engine;
    ['relayUrl', 'voiceStudioUrl'].forEach(function (k) {
      var u = typeof raw[k] === 'string' ? trimUrl(raw[k]) : '';
      if (u && u.length <= 300 && isValidHttpUrl(u)) out[k] = u;
      else {
        out[k] = DEFAULTS[k];
        if (raw[k] !== undefined) warnings.push((k === 'relayUrl' ? 'Relay address' : 'VoiceStudio address') + ' in the file was not valid; the default was used.');
      }
    });
    if (typeof raw.overlayId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(raw.overlayId)) out.overlayId = raw.overlayId;
    else {
      out.overlayId = keepId || '';
      if (raw.overlayId !== undefined) warnings.push('The OBS ID in the file was not valid; the current one was kept.');
    }
    out.removeCommand = typeof raw.removeCommand === 'boolean' ? raw.removeCommand : DEFAULTS.removeCommand;
    out.maxChars = clampInt(raw.maxChars, 10, 2000, DEFAULTS.maxChars);
    out.cooldownSec = clampInt(raw.cooldownSec, 0, 3600, DEFAULTS.cooldownSec);
    out.updateCheck = typeof raw.updateCheck === 'boolean' ? raw.updateCheck : DEFAULTS.updateCheck;
    // The Rumble key is a secret: a file never carries it, an import keeps this browser's own key.
    out.rumbleKey = cleanRumbleKey(keepKey !== undefined ? keepKey : raw.rumbleKey);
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
    delete clean.rumbleKey; // a secret: it is never exported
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
  function parseImport(text, keepId, keepKey) {
    if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is too big to be a settings file.' };
    var doc;
    try { doc = JSON.parse(text); } catch (e) { return { ok: false, error: 'This is not a settings file (it could not be read).' }; }
    if (!doc || typeof doc !== 'object' || (doc.app !== EXPORT_APP && doc.app !== EXPORT_APP_OLD) || doc.kind !== 'settings' || !doc.settings || typeof doc.settings !== 'object') {
      return { ok: false, error: 'This file was not made by VoiceStudio+SimpleVoice OBS Connector "Export settings".' };
    }
    if (typeof doc.format !== 'number' || doc.format > EXPORT_FORMAT) {
      return { ok: false, error: 'This file was made by a newer version of the extension. Update the extension first.' };
    }
    var r = sanitizeConfig(doc.settings, keepId, keepKey === undefined ? '' : keepKey);
    return { ok: true, config: r.config, warnings: r.warnings };
  }

  // ---- read all chat ------------------------------------------------------------------------
  var ALL_MODES = ['fixed', 'random', 'perChatter'];
  var RELAY_MIN_VERSION = '0.1.1';
  var RELAY_MIN_PROTOCOL = 2;
  var URL_RE = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|gg|tv|co|me|ly|xyz|de|ch|uk|us|ru|fm|app|dev|gl|link|cc)\b(?:\/\S*)?/i;
  var EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}]/gu;

  // A list typed into a text box: one entry per line (commas and semicolons work too).
  function splitList(text) {
    return String(text || '').split(/[\n,;]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function isIgnoredName(cfg, user) {
    var u = String(user || '').trim().replace(/^@/, '').toLowerCase();
    if (!u) return false;
    return splitList(cfg.ignoredNames).some(function (n) { return n.replace(/^@/, '').toLowerCase() === u; });
  }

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
    if (cfg.allIgnoreLinks && URL_RE.test(t)) return { ok: false, reason: 'link' };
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
    var payload = basePayload(cfg, speechBody(cfg, { voice: voice, model: '', speed: '' }, spoken), meta, '');
    payload.kind = 'chat';
    payload.maxQueue = clampInt(cfg.maxQueue, 1, 100, DEFAULTS.maxQueue);
    if (withName) {
      var introText = spokenName(meta.user) + ' says';
      if (cfg.allNameVoice && cfg.allNameVoice !== voice) {
        var ib = speechBody(cfg, { voice: cfg.allNameVoice, model: '', speed: '' }, introText);
        payload.intro = { text: ib.input, voice: ib.voice, model: ib.model };
        if (typeof ib.speed === 'number') payload.intro.speed = ib.speed;
      } else {
        payload.text = (introText + ': ' + payload.text).slice(0, 2000); // same voice: one clip is enough (the relay accepts 2000 characters)
      }
    }
    return payload;
  }

  // What the relay answered to GET /info (null if it could not be read) -> { ok, reason, version }.
  // reason: 'old' (protocol below 2, no /info, or for VoiceStudio no voicestudio address in /info). 'down' is set by the caller when nothing answered.
  function checkRelayInfo(info, engine) {
    var version = info && typeof info.version === 'string' ? info.version : '';
    var name = info && typeof info.name === 'string' ? info.name : '';
    if (info && typeof info.protocol === 'number' && info.protocol >= RELAY_MIN_PROTOCOL) {
      // SimpleVoice OBS is selected, but the program at the relay address is the standalone VoiceStudio relay
      if (engine === 'simplevoice' && /voicestudio/i.test(name)) return { ok: false, reason: 'other', version: version, name: name };
      // VoiceStudio is reached through the relay: the relay must be one that can do that (its /info names the address it uses)
      if (engine === 'voicestudio' && typeof info.voicestudio !== 'string') return { ok: false, reason: 'old', version: version };
      return { ok: true, reason: '', version: version };
    }
    return { ok: false, reason: 'old', version: version };
  }

  // The short version for the popup: one sentence. The long one stays in the settings.
  function relayGateShort(gate) {
    if (!gate || gate.ok) return '';
    var sv = gate.engine === 'simplevoice';
    var tag = sv ? 'Relay (SV)' : 'Relay (VS)';
    if (gate.reason === 'other') return 'Wrong program at this address. Check Settings, section 2.';
    if (gate.reason === 'old') return tag + ' is too old or is another program. Update it.';
    return tag + ' is not running. ' + (sv ? 'Start SimpleVoice OBS.' : 'Start the relay.');
  }

  function relayGateMessage(gate) {
    if (!gate || gate.ok) return '';
    var where = gate.url ? ' at ' + gate.url : '';
    if (gate.reason === 'other') {
      return 'The program' + where + ' is the VoiceStudio relay, but "SimpleVoice OBS" is selected in the settings (section 2). Choose VoiceStudio there, or enter the address of SimpleVoice OBS. Nothing is spoken until this fits.';
    }
    if (gate.engine === 'simplevoice') {
      if (gate.reason === 'old') {
        return 'The program on the relay address is too old or is not SimpleVoice OBS. This extension needs SimpleVoice OBS 1.0.0 or newer and will not speak anything until you update it.';
      }
      return 'SimpleVoice OBS is not running or not reachable' + where + ' (' + (gate.error || 'no answer') + '). Start SimpleVoice OBS; the extension will not speak anything until it is running. Using VoiceStudio with the standalone relay instead? Choose VoiceStudio in the settings (section 2). The program on another computer? Paste its pairing code in the Pairing section, or set its address as Relay address.';
    }
    if (gate.reason === 'old') {
      return 'Your relay' + (gate.version ? ' (version ' + gate.version + ')' : '') + ' is too old. This extension needs relay ' + RELAY_MIN_VERSION + ' or newer and will not speak anything until you update it.';
    }
    return 'The relay is not running or not reachable' + where + ' (' + (gate.error || 'no answer') + '). Using SimpleVoice OBS instead? Choose it in the settings (section 2). The relay on another computer? Set its address as Relay address. This extension needs relay ' + RELAY_MIN_VERSION + ' or newer running and will not speak anything until it is.';
  }

  // ---- finding out which program is running ---------------------------------------------------
  // SimpleVoice OBS answers GET /v1/models on the relay address (the standalone relay does not).
  // VoiceStudio answers it on its own address. `fetchFn` is fetch (or a fake in the tests).
  // Resolves to { ok, why }: why says what happened, so "not found" can be explained.
  var PROBE_TIMEOUT_MS = 20000;

  // SimpleVoice OBS: GET /v1/models on the relay address answers with a model list (quick, the Go relay).
  // VoiceStudio: GET /health on its own address. Not /v1/models: VoiceStudio builds that list by checking
  // every installed engine (seconds, in a shared worker pool, and it keeps working after the browser gives up),
  // so asking for it again and again made it slower and slower. /health answers from the event loop at once.
  var PROBES = {
    simplevoice: { path: '/v1/models', name: 'a model list' },
    voicestudio: { path: '/health', name: 'a VoiceStudio health answer' }
  };

  function probeOk(kind, d) {
    if (kind === 'voicestudio') return !!(d && typeof d === 'object' && d.status === 'ok' && d.version !== undefined);
    return Array.isArray(d) || !!(d && typeof d === 'object' && (Array.isArray(d.data) || Array.isArray(d.models)));
  }

  function probe(fetchFn, url, timeoutMs, kind) {
    kind = kind === 'voicestudio' ? 'voicestudio' : 'simplevoice';
    var ms = timeoutMs || PROBE_TIMEOUT_MS;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    var notIt = 'answered, but not with ' + PROBES[kind].name;
    return Promise.resolve().then(function () {
      return fetchFn(trimUrl(url) + PROBES[kind].path, ctrl ? { signal: ctrl.signal } : {}); // plain request, same as the Load buttons
    }).then(function (r) {
      if (!r || !r.ok) {
        if (kind === 'voicestudio' && r && r.status === 503) return { ok: false, why: 'is running but still starting up (try again in a moment)' };
        return { ok: false, why: 'answered with HTTP ' + (r && r.status ? r.status : 'error') + ' (not this program)' };
      }
      return r.json().then(function (d) {
        return probeOk(kind, d) ? { ok: true, why: 'ok' } : { ok: false, why: notIt };
      }, function () { return { ok: false, why: notIt }; });
    }, function (e) {
      return { ok: false, why: e && e.name === 'AbortError' ? 'no answer within ' + Math.round(ms / 1000) + ' seconds' : 'nothing is listening there (connection refused)' };
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    });
  }

  // Both are asked on the relay address: SimpleVoice OBS is the relay itself (/v1/models); with VoiceStudio the
  // relay passes the call through (/vs/health). A relay older than 0.1.1 has no /vs and answers 404.
  function probeEngines(fetchFn, cfg, timeoutMs) {
    return Promise.all([
      probe(fetchFn, cfg.relayUrl, timeoutMs, 'simplevoice'),
      probe(fetchFn, trimUrl(cfg.relayUrl) + '/vs', timeoutMs, 'voicestudio')
    ]).then(function (r) {
      return { simplevoice: r[0].ok, voicestudio: r[1].ok, why: { simplevoice: r[0].why, voicestudio: r[1].why } };
    });
  }

  // What to do with the result of probeEngines. `current` is the engine chosen now.
  // Never changes a choice when both (or none) answered: the user decides then.
  function chooseEngine(found, current) {
    var cur = ENGINES.indexOf(current) !== -1 ? current : DEFAULTS.engine;
    if (found.simplevoice && found.voicestudio) return { engine: cur, change: false, note: 'both' };
    if (found.simplevoice) return { engine: 'simplevoice', change: cur !== 'simplevoice', note: 'simplevoice' };
    if (found.voicestudio) return { engine: 'voicestudio', change: cur !== 'voicestudio', note: 'voicestudio' };
    return { engine: cur, change: false, note: 'none' };
  }

  // ---- Rumble Live Stream API ---------------------------------------------------------------------
  // The subscriber list and the channel's own account name (the owner), for the permission levels. Needs the
  // user's own API key.
  var RUMBLE_API = 'https://rumble.com/-livestream-api/get-data';
  var MAX_SUBSCRIBERS = 20000;

  function nameKey(user) { return String(user || '').trim().replace(/^@/, '').toLowerCase(); }

  // The Rumble key, from what the user pasted: the bare key or the whole address with ?key=...
  // Returns '' when it does not look like a key.
  function cleanRumbleKey(text) {
    var t = String(text || '').trim();
    var m = /[?&]key=([^&\s#]+)/.exec(t);
    if (m) { try { t = decodeURIComponent(m[1]); } catch (e) { t = m[1]; } }
    return /^[^\s&"'<>?#]{8,300}$/.test(t) ? t : '';
  }

  // Reads the answer of the API. Only the subscriber names and the channel's own account name are kept:
  // the answer also holds the stream key and more, which must not be stored.
  // Returns { ok, names, admin, listed, total, error }.
  function parseRumbleAnswer(data) {
    var bad = function (e) { return { ok: false, names: [], admin: '', listed: 0, total: 0, error: e }; };
    if (!data || typeof data !== 'object') return bad('Rumble gave no usable answer.');
    var subs = data.subscribers;
    if (!subs || typeof subs !== 'object') return bad('The answer from Rumble has no subscriber data. Is this the right key?');
    var total = Number(subs.num_subscribers) || 0;
    var list = subs.recent_subscribers;
    if (!Array.isArray(list)) {
      if (total > 0) return bad('The answer from Rumble lists no subscribers although it counts ' + total + '.');
      list = [];
    }
    var seen = {}, names = [];
    list.forEach(function (e) {
      if (!e || typeof e !== 'object') return;
      var k = nameKey(e.username || e.user);
      if (k && !seen[k] && names.length < MAX_SUBSCRIBERS) { seen[k] = true; names.push(k); }
    });
    return { ok: true, names: names, admin: nameKey(data.username), listed: names.length, total: Math.max(total, names.length), error: '' };
  }

  // Which group is this account in? 'admin' (the channel's own account), 'subscriber' or ''.
  function rumbleGroup(parsed, user) {
    var u = nameKey(user);
    if (!u || !parsed || !parsed.ok) return '';
    if (parsed.admin && parsed.admin === u) return 'admin';
    return parsed.names.indexOf(u) !== -1 ? 'subscriber' : '';
  }

  // ---- permission levels: who may use a voice or a soundbite --------------------------------------
  // A ladder: someone who reaches a level also reaches every level below it. 'subs' keeps the name it had
  // when it was the only restriction. The whale levels are sitewide on Rumble (what the person gave to Rumble
  // in total, not to this channel). Admin is also Rumble's own staff; the channel owner is found by name.
  var LEVELS = [
    { id: 'everyone', label: 'Everyone' },
    { id: 'subs', label: 'Subscribers and above' },
    { id: 'supporter', label: 'Rumble supporter, gray whale and above (sitewide)' },
    { id: 'supporter-plus', label: 'Rumble supporter+, yellow whale and above (sitewide)' },
    { id: 'supporter-plus-plus', label: 'Rumble supporter++, blue whale and above (sitewide)' },
    { id: 'moderator', label: 'Moderators and above' },
    { id: 'admin', label: 'Admins and above' },
    { id: 'owner', label: 'Only the channel owner' }
  ];
  function levelRank(id) {
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return i;
    return 0;
  }
  function normalizeLevel(v) { return LEVELS[levelRank(v)].id === v ? v : 'everyone'; }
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

  // The level a list of badges shows (API names like "whale-blue" or the names read from the chat page).
  function badgeLevel(badges) {
    var best = 0;
    (badges || []).forEach(function (b) {
      var t = String(b).toLowerCase(), r = 0;
      if (t.indexOf('admin') !== -1) r = 6;
      else if (t.indexOf('moderator') !== -1) r = 5;
      else if (t.indexOf('whale') !== -1 && t.indexOf('blue') !== -1 || t.indexOf('supporter++') !== -1) r = 4;
      else if (t.indexOf('whale') !== -1 && t.indexOf('yellow') !== -1 || t.indexOf('supporter+') !== -1) r = 3;
      else if (t.indexOf('whale') !== -1 || t.indexOf('supporter') !== -1) r = 2;
      else if (t.indexOf('subscriber') !== -1 || t === 'sub' || t.indexOf('recurring_subscription') !== -1) r = 1;
      if (r > best) best = r;
    });
    return best;
  }
  // The highest level found, from the badges and from Rumble's lists ('admin' there is the channel's own account).
  function chatterRank(badges, group) {
    return Math.max(badgeLevel(badges), group === 'admin' ? 7 : group === 'subscriber' ? 1 : 0);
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
  function emoteSource(text) {
    var u;
    try { u = new URL(String(text || '').trim()); } catch (e) { return { platform: '', url: '' }; }
    if (u.protocol !== 'https:') return { platform: '', url: '' };
    var h = u.hostname.toLowerCase().replace(/^(www|m|studio)\./, '');
    if (h === 'rumble.com') return { platform: 'rumble', url: u.href };
    if (h === 'twitch.tv') return { platform: 'twitch', url: '' };
    if (h === 'kick.com') return { platform: 'kick', url: '' };
    if (h === 'youtube.com' || h === 'youtu.be') {
      var id = u.searchParams.get('v') || '';
      var m = /^\/(?:live|embed|shorts)\/([\w-]{11})(?:\/|$)/.exec(u.pathname);
      if (!id && m) id = m[1];
      if (!id && h === 'youtu.be') id = u.pathname.slice(1, 12);
      return { platform: 'youtube', url: /^[\w-]{11}$/.test(id) ? 'https://www.youtube.com/live_chat?is_popout=1&v=' + id : '' };
    }
    return { platform: '', url: '' };
  }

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

  // ---- Rumble chat from the Live Stream API -------------------------------------------------
  // The API lists the last chat messages of each live stream (newest first) with the badges of the
  // writer and the emotes already written as :name:. The state remembers how often each message was
  // seen, so two identical messages in the same second are both counted, and a message is never
  // handed out twice. The first call only learns what is there. A message older than 20 seconds
  // (by Rumble's own clock) is never handed out. Returns the new messages, oldest first.
  var RUMBLE_MAX_AGE = 20;
  function rumbleNewMessages(state, data) {
    var list = [];
    var nowSec = data && Number(data.now) > 0 ? Number(data.now) : Math.floor(Date.now() / 1000);
    ((data && Array.isArray(data.livestreams)) ? data.livestreams : []).forEach(function (ls) {
      var msgs = ls && ls.chat && Array.isArray(ls.chat.recent_messages) ? ls.chat.recent_messages : [];
      for (var i = msgs.length - 1; i >= 0; i--) {
        var m = msgs[i];
        if (!m || typeof m !== 'object') continue;
        var text = typeof m.text === 'string' ? m.text : '';
        var at = Date.parse(m.created_on);
        list.push({
          base: [ls.id, m.username, m.created_on, text].join('|'),
          user: String(m.username || ''), text: text, badges: Array.isArray(m.badges) ? m.badges.map(String) : [],
          age: isFinite(at) ? nowSec - Math.floor(at / 1000) : 0
        });
      }
    });
    var counts = {};
    list.forEach(function (m) { counts[m.base] = (counts[m.base] || 0) + 1; });
    var out = [], used = {};
    list.forEach(function (m) {
      used[m.base] = (used[m.base] || 0) + 1;
      var before = state.seen[m.base] || 0;
      if (used[m.base] > before && state.primed && m.age <= RUMBLE_MAX_AGE && m.text.trim()) out.push(m);
    });
    state.seen = counts;
    state.primed = true;
    return out;
  }
  var api = {
    emoteTokens: emoteTokens,
    unknownEmotes: unknownEmotes,
    dropEmotes: dropEmotes,
    rumbleNewMessages: rumbleNewMessages,
    soundbiteOnly: soundbiteOnly,
    realVoices: realVoices,
    RUMBLE_API: RUMBLE_API,
    nameKey: nameKey,
    cleanRumbleKey: cleanRumbleKey,
    parseRumbleAnswer: parseRumbleAnswer,
    rumbleGroup: rumbleGroup,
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
    ENGINES: ENGINES,
    ENGINE_NAMES: ENGINE_NAMES,
    SIMPLEVOICE_MODEL: SIMPLEVOICE_MODEL,
    isSimpleVoice: isSimpleVoice,
    engineName: engineName,
    speechBase: speechBase,
    relayPage: relayPage,
    probe: probe,
    probeEngines: probeEngines,
    chooseEngine: chooseEngine,
    SIMPLEVOICE_RELEASES_PAGE: SIMPLEVOICE_RELEASES_PAGE,
    RELAY_MIN_VERSION: RELAY_MIN_VERSION,
    RELAY_MIN_PROTOCOL: RELAY_MIN_PROTOCOL,
    splitList: splitList,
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
    SPEED_MIN: SPEED_MIN,
    SPEED_MAX: SPEED_MAX,
    MAX_COMMAND_CHARS: MAX_COMMAND_CHARS,
    trimUrl: trimUrl,
    normalizeCommand: normalizeCommand,
    parseSpeed: parseSpeed,
    speedChoices: speedChoices,
    commandProblem: commandProblem,
    cleanText: cleanText,
    parse: parse,
    randomId: randomId,
    speechEndpoint: speechEndpoint,
    speechBody: speechBody,
    buildPayload: buildPayload,
    overlayUrl: overlayUrl,
    permissionPattern: permissionPattern,
    soundbiteNameOk: soundbiteNameOk,
    emoteSource: emoteSource,
    parseYouTubeEmoji: parseYouTubeEmoji,
    parseEmoteGroups: parseEmoteGroups,
    isValidHttpUrl: isValidHttpUrl
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VSShared = api;
})(typeof self !== 'undefined' ? self : this);
