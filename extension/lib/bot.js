/*
 * The chat bot: replies to chat commands and timed messages. Only logic, no browser calls, so it can be tested:
 * cleaning the settings, placeholders, splitting into chats of at most 190 characters, the Spamguard, knowing
 * the bot's own lines again and the rules of the timer.
 * Loaded before lib/shared.js by the background script, the settings page and the popup.
 */
(function (root) {
  'use strict';

  var LIMIT = 190;        // the most characters of one chat message
  var MAX_REPLIES = 20;   // command replies
  var MAX_WORDS = 3;      // command words of one reply
  var MAX_WORD = 30;      // characters of a reply's command (the "!" not counted); a voice command has at most 8
  var MAX_TIMED = 20;     // timed messages
  var MAX_PARTS = 10;     // chats one long reply is split into, at most
  var MAX_TEMPLATE = 1000; // a saved text is never longer than this (it may hold several {voices})
  var OWN_MS = 120000;    // how long a line the bot wrote is known again
  var POST_GAP_MS = 60000; // two timed messages of one platform are at least this far apart
  var PLATFORMS = ['rumble', 'youtube', 'twitch', 'kick'];
  // Shout-outs: the streamer's own line for a new follower, subscriber or gifter. Off to begin with.
  var SHOUTS = ['follow', 'sub', 'gift'];
  var SHOUT_TEXT = { follow: 'Thanks for the follow, {user}!', sub: 'Thank you for subscribing, {user}!', gift: '{user} just gifted {count} subs, thank you!' };
  var SHOUT_NAMES = { follow: 'Follow', sub: 'Subscription', gift: 'Gifted subs' };
  var PLATFORM_NAMES = { rumble: 'Rumble', youtube: 'YouTube', twitch: 'Twitch', kick: 'Kick' };

  function int(v, min, max, fallback) {
    var n = typeof v === 'number' ? v : parseInt(v, 10);
    return isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  }
  function bool(v, fallback) { return typeof v === 'boolean' ? v : fallback; }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function list(v) { return Array.isArray(v) ? v : []; }
  // A voice per program: SimpleVoice OBS and VoiceStudio have different voices, so each keeps its own choice.
  function voiceMap(raw) {
    var r = obj(raw);
    return { voicestudio: typeof r.voicestudio === 'string' ? r.voicestudio.slice(0, 200) : '', simplevoice: typeof r.simplevoice === 'string' ? r.simplevoice.slice(0, 200) : '' };
  }
  function platforms(raw) {
    var r = obj(raw), out = {};
    PLATFORMS.forEach(function (p) { out[p] = r[p] !== false; });
    return out;
  }

  // A chat message is one line. (The zero width joiner stays: some emojis are made with it.)
  function oneLine(text) {
    return String(text || '').replace(/[\u0000-\u001f\u007f\u200b\u2028\u2029\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function cleanWord(w) { return oneLine(String(w || '').trim().replace(/^!+/, '')).toLowerCase(); }

  // A command as the viewer writes it: with the "!", or without it when the reply is set to plain words.
  function trigger(reply, word) { return (reply && reply.bang === false ? '' : '!') + word; }

  function wordProblem(w) {
    var c = cleanWord(w);
    if (!c) return 'A command word is empty.';
    if (Array.from(c).length > MAX_WORD) return 'Command "' + c + '" is too long. Maximum is ' + MAX_WORD + ' characters.';
    if (!/^[A-Za-z0-9_\- \u00c0-\uffff]+$/.test(c)) return 'Command "' + c + '" may only contain letters, numbers, spaces, - and _.';
    return '';
  }

  // The length the settings count: {voices} is left out, its names are split into as many chats as needed.
  function textLength(text) { return oneLine(String(text || '').replace(/\{voices\}/gi, '')).length; }

  // A chat site runs a line that starts with "/" or "." as a chat command (/ban and so on): the bot never writes one.
  function startsLikeSiteCommand(text) { return /^[\/.]/.test(oneLine(text)); }

  // ---- settings -----------------------------------------------------------------------------------------------------
  // `level` cleans an access level (normalizeLevel of lib/shared.js).
  function sanitizeBot(raw, level, warnings) {
    var r = obj(raw), t = obj(r.timed), s = obj(r.spam), seen = {};
    var warn = function (w) { if (warnings) warnings.push(w); };
    var replies = [];
    if (list(r.replies).length > MAX_REPLIES) warn('Only the first ' + MAX_REPLIES + ' command replies were taken.');
    list(r.replies).slice(0, MAX_REPLIES).forEach(function (x) {
      x = obj(x);
      var words = [], bang = bool(x.bang, true);
      list(x.words).forEach(function (w) {
        w = cleanWord(w);
        if (!w || words.length >= MAX_WORDS) return;
        if (wordProblem(w)) { warn('Skipped a command word: ' + wordProblem(w)); return; }
        var name = trigger({ bang: bang }, w);
        if (seen[name]) { warn('Skipped "' + name + '" in the command replies: it was listed twice.'); return; }
        seen[name] = true;
        words.push(w);
      });
      var text = typeof x.text === 'string' ? x.text.slice(0, MAX_TEMPLATE) : '';
      if (!words.length || !oneLine(text)) { if (words.length || oneLine(text)) warn('Skipped a command reply without a command or without a text.'); return; }
      if (textLength(text) > LIMIT || startsLikeSiteCommand(text)) { warn('Skipped "' + trigger({ bang: bang }, words[0]) + '": its text is longer than ' + LIMIT + ' characters or starts with / or .'); return; }
      replies.push({
        on: bool(x.on, true), bang: bang, words: words, text: text,
        access: level ? level(x.access) : String(x.access || 'everyone'),
        hideCmd: bool(x.hideCmd, false), hide: bool(x.hide, false), speak: bool(x.speak, false), plats: platforms(x.plats),
        comma: bool(x.comma, true), sayAt: bool(x.sayAt, false), voice: voiceMap(x.voice), voiceName: voiceMap(x.voiceName),
        links: bool(x.links, false), scheme: bool(x.scheme, false)
      });
    });
    var shout = {};
    SHOUTS.forEach(function (k) {
      var x = obj(obj(r.shout)[k]);
      var text = typeof x.text === 'string' ? x.text.slice(0, MAX_TEMPLATE) : SHOUT_TEXT[k];
      if (!oneLine(text) || textLength(text) > LIMIT || startsLikeSiteCommand(text)) {
        if (typeof x.text === 'string') warn('Shout-out "' + SHOUT_NAMES[k] + '": its text was empty, longer than ' + LIMIT + ' characters or started with / or . and was set back.');
        text = SHOUT_TEXT[k];
      }
      shout[k] = {
        on: bool(x.on, false), text: text, plats: platforms(x.plats), hide: bool(x.hide, false), speak: bool(x.speak, false),
        comma: bool(x.comma, true), sayAt: bool(x.sayAt, false), voice: voiceMap(x.voice), voiceName: voiceMap(x.voiceName),
        links: bool(x.links, false), scheme: bool(x.scheme, false), collect: bool(x.collect, false), collectSec: int(x.collectSec, 5, 600, 30)
      };
    });
    var items = [];
    if (list(t.items).length > MAX_TIMED) warn('Only the first ' + MAX_TIMED + ' timed messages were taken.');
    list(t.items).slice(0, MAX_TIMED).forEach(function (x) {
      x = obj(x);
      var text = typeof x.text === 'string' ? x.text.slice(0, MAX_TEMPLATE) : '';
      if (!oneLine(text)) return;
      if (textLength(text) > LIMIT || startsLikeSiteCommand(text) || /\{user\}/i.test(text)) { warn('Skipped a timed message: longer than ' + LIMIT + ' characters, starting with / or . or holding {user}.'); return; }
      var every = int(x.every, 0, 60, 0);
      items.push({
        on: bool(x.on, true), text: text, every: every ? Math.max(5, every) : 0,
        hide: bool(x.hide, false), speak: bool(x.speak, false), plats: platforms(x.plats),
        comma: bool(x.comma, true), voice: voiceMap(x.voice), voiceName: voiceMap(x.voiceName),
        links: bool(x.links, false), scheme: bool(x.scheme, false)
      });
    });
    return {
      replies: replies,
      shout: shout,
      timed: {
        on: bool(t.on, false),
        every: int(t.every, 5, 60, 15),
        quiet: int(t.quiet, 0, 600, 10),
        lines: int(t.lines, 0, 100, 3),
        start: int(t.start, 0, 60, 5),
        perHour: int(t.perHour, 1, 30, 6),
        order: t.order === 'random' ? 'random' : 'list',
        skipOwn: bool(t.skipOwn, true),
        items: items
      },
      spam: {
        viewer: int(s.viewer, 0, 3600, 30),
        command: int(s.command, 0, 3600, 15),
        perMinute: int(s.perMinute, 1, 30, 6),
        repeatMax: int(s.repeatMax, 0, 20, 2),
        repeatMin: int(s.repeatMin, 1, 60, 5),
        free: typeof s.free === 'string' ? s.free.slice(0, 5000) : '' // names the cooldowns and the repeat pause leave alone
      }
    };
  }

  // Why the settings on the page cannot be saved, or ''. `voiceWords` are the voice commands (tab Voices).
  function problem(bot, voiceWords) {
    var taken = {}, mine = {}, i, k, self, where;
    list(voiceWords).forEach(function (w) { taken[cleanWord(w)] = true; });
    var replies = list(obj(bot).replies);
    if (replies.length > MAX_REPLIES) return 'At most ' + MAX_REPLIES + ' command replies.';
    for (i = 0; i < replies.length; i++) {
      var r = replies[i], words = list(r.words).map(cleanWord).filter(Boolean);
      where = 'Command reply ' + (i + 1);
      if (!words.length) return where + ' has a text but no command.';
      var name = trigger(r, words[0]);
      if (!oneLine(r.text)) return '"' + name + '" has no reply text.';
      if (textLength(r.text) > LIMIT) return 'The reply of "' + name + '" is ' + textLength(r.text) + ' characters. At most ' + LIMIT + '.';
      if (startsLikeSiteCommand(r.text)) return 'The reply of "' + name + '" starts with / or . (chat sites run those as commands).';
      for (k = 0; k < words.length; k++) {
        if (wordProblem(words[k])) return wordProblem(words[k]);
        name = trigger(r, words[k]);
        // "!paul" is a voice command, so "!paul hello" cannot be a reply's command
        var first = words[k].split(' ')[0];
        if (r.bang !== false && taken[first]) return '!' + first + ' is already a voice command (tab Voices). Use another word.';
        if (mine[name]) return '"' + name + '" is used twice in the command replies.';
        mine[name] = true;
      }
    }
    for (i = 0; i < replies.length; i++) {
      self = findReply(replies, replies[i].text);
      if (self) return 'The text "' + oneLine(replies[i].text).slice(0, 40) + '" is read as the command "' + self.name + '": the bot would answer itself. Change the text.';
    }
    var shout = obj(obj(bot).shout);
    for (i = 0; i < SHOUTS.length; i++) {
      var sk = SHOUTS[i], so = obj(shout[sk]), stext = typeof so.text === 'string' ? so.text : '';
      where = 'Shout-out "' + SHOUT_NAMES[sk] + '"';
      if (so.on && !oneLine(stext)) return where + ' has no text.';
      if (textLength(stext) > LIMIT) return where + ' is ' + textLength(stext) + ' characters. At most ' + LIMIT + '.';
      if (startsLikeSiteCommand(stext)) return where + ' starts with / or . (chat sites run those as commands).';
      if (sk !== 'gift' && /\{count\}/i.test(stext)) return where + ': {count} only works for gifted subs.';
      self = findReply(replies, stext);
      if (self) return where + ' is read as the command "' + self.name + '": the bot would answer itself.';
    }
    var items = list(obj(obj(bot).timed).items);
    if (items.length > MAX_TIMED) return 'At most ' + MAX_TIMED + ' timed messages.';
    for (i = 0; i < items.length; i++) {
      var t = items[i];
      where = 'Timed message ' + (i + 1);
      if (textLength(t.text) > LIMIT) return where + ' is ' + textLength(t.text) + ' characters. At most ' + LIMIT + '.';
      if (startsLikeSiteCommand(t.text)) return where + ' starts with / or . (chat sites run those as commands).';
      if (/\{user\}/i.test(t.text)) return where + ': {user} only works in command replies.';
      self = findReply(replies, t.text);
      if (self) return where + ' is read as the command "' + self.name + '": the bot would answer itself.';
    }
    return '';
  }

  // ---- the text -------------------------------------------------------------------------------------------------------
  // The voice commands as {voices} writes them: !paul, !dwarf ... (never who may use them), without those the user
  // keeps out of the list.
  function voiceList(mappings) {
    var out = [];
    list(mappings).forEach(function (m) {
      var w = m && m.voice && !m.unlisted ? cleanWord(m.command) : '';
      if (w && out.indexOf('!' + w) === -1) out.push('!' + w);
    });
    return out;
  }

  // Splits into chats of at most `max` characters. Only at spaces, so a command is never cut in half.
  function split(text, max) {
    var out = [], cur = '';
    oneLine(text).split(' ').forEach(function (w) {
      while (w.length > max) { // one word longer than a whole chat (a very long address)
        var cut = max, c = w.charCodeAt(cut - 1);
        if (c >= 0xd800 && c <= 0xdbff) cut--; // not between the two halves of an emoji
        if (cur) { out.push(cur); cur = ''; }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      if (!w) return;
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= max) cur += ' ' + w;
      else { out.push(cur); cur = w; }
    });
    if (cur) out.push(cur);
    // the comma of a list is not left at the end of a chat
    return out.map(function (p, i) { return i < out.length - 1 ? p.replace(/,$/, '') : p; });
  }

  // A viewer's name inside the bot's line: nothing in it may act as a command.
  function cleanName(name) { return oneLine(name).replace(/[\/\\]/g, '').replace(/^[.!\s]+/, '').slice(0, 50); }

  // A name as a mention, so the chat site highlights it: "@name". YouTube names start with "@" already: never "@@".
  function mention(name) { var n = cleanName(name).replace(/^@+/, ''); return n ? '@' + n : ''; }

  // The saved text with its placeholders filled in, as the chats to write: { parts } or { error }. {user} is the
  // viewer as a mention ("@{user}" gives no second "@"); ctx.users (collected shout-outs) names several. {count}: gifts.
  function compose(template, ctx) {
    ctx = ctx || {};
    var text = oneLine(template), voices = list(ctx.voices);
    if (/\{voices\}/i.test(text) && !voices.length) return { error: 'There are no voice commands to list (tab Voices), so {voices} is empty.' };
    var names = (Array.isArray(ctx.users) ? ctx.users : [ctx.user]).map(mention).filter(Boolean);
    var who = names.length ? names.join(', ') : 'you', count = String(int(ctx.count, 1, 100000, 1));
    text = text.replace(/\{voices\}/gi, function () { return voices.join(ctx.comma === false ? ' ' : ', '); })
      .replace(/@?\{user\}/gi, function () { return who; }).replace(/\{count\}/gi, function () { return count; });
    var parts = split(text, LIMIT).map(function (p) { return p.replace(/^[\/.\s]+/, ''); }).filter(Boolean);
    if (!parts.length) return { error: 'The text is empty.' };
    return { parts: parts.slice(0, MAX_PARTS) };
  }

  // Which of these replies does a text ask for? { reply, index, word, name } or null.
  // With the "!": the text starts with the command ("!voices please"); the longest one counts ("!good morning" before
  // "!good"). Without it: the whole message is the command ("Hello!"), so a viewer who greets another viewer
  // ("hello Mike") gets no answer (owner decision).
  function findReply(replies, text) {
    var line = oneLine(text).toLowerCase(), plain = line.replace(/[\s.,!?\u2026]+$/, ''), best = null;
    list(replies).forEach(function (r, index) {
      list(r.words).forEach(function (w) {
        w = cleanWord(w);
        var name = trigger(r, w);
        var hit = !!w && (r.bang === false ? plain === w : line === name || line.indexOf(name + ' ') === 0);
        if (hit && (!best || w.length > best.word.length)) best = { reply: r, index: index, word: w, name: name };
      });
    });
    return best;
  }

  // The reply this chat line asks for on this platform, or null.
  function matchReply(bot, platform, text) {
    var replies = list(obj(bot).replies);
    var hit = findReply(replies.filter(function (r) { return r.on && r.plats[platform] !== false; }), text);
    if (hit) hit.index = replies.indexOf(hit.reply);
    return hit;
  }

  // A web address in a chat line (with or without http:// or www.). Also used for "Skip lines with links" (lib/shared.js).
  var LINK_SRC = "(?:https?:\\/\\/|www\\.)\\S+|\\b[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:com|net|org|io|gg|tv|co|me|ly|xyz|de|ch|uk|us|ru|fm|app|dev|gl|link|cc)\\b(?:\\/\\S*)?";
  // Every sign allowed in a web address, as a word for the voice.
  var SIGNS = { '.': 'dot', '/': 'slash', '-': 'dash', '_': 'underscore', ':': 'colon', '?': 'question mark', '=': 'equals',
    '&': 'and', '#': 'hash', '@': 'at', '%': 'percent', '+': 'plus', '~': 'tilde', '!': 'exclamation mark', '$': 'dollar',
    "'": 'apostrophe', '(': 'open bracket', ')': 'close bracket', '*': 'star', ',': 'comma', ';': 'semicolon', '[': 'open square bracket', ']': 'close square bracket' };
  // An address read out in full: www.example.org/shop -> "double u double u double u dot example dot org slash shop".
  // "http://" and "https://" are left out unless `scheme`; punctuation after the address stays as it was.
  function spellLink(link, scheme) {
    var tail = (/[.,!?;:)\]]+$/.exec(link) || [''])[0], out = [];
    link = link.slice(0, link.length - tail.length);
    var m = /^(https?):\/\//i.exec(link);
    if (m) { if (scheme) out.push(m[1].toLowerCase().split('').join(' '), 'colon slash slash'); link = link.slice(m[0].length); }
    link.split(/([^\p{L}\p{N}]+)/u).forEach(function (part, i) {
      if (!part) return;
      if (i % 2) Array.from(part).forEach(function (c) { if (SIGNS[c]) out.push(SIGNS[c]); });
      else out.push(/^www$/i.test(part) ? 'double u double u double u' : part);
    });
    return out.join(' ') + tail;
  }

  // The text the voice says: "!paul" is said "paul"; "@Anna" is said "Anna" unless `sayAt`; with `links` every address is
  // read out ({ scheme }: also "https://"), else the voice says "link" for it (lib/shared.js). Only the spoken copy
  // changes: the chat and the chat overlay always show what was written.
  function spoken(text, sayAt, links) {
    var t = String(text || '');
    // (a mail address counts too: its name and the "@" are read with it)
    if (links) t = t.replace(new RegExp('(?:[\\w.+-]+@)?(?:' + LINK_SRC + ')', 'gi'), function (l) { return spellLink(l, !!links.scheme); });
    t = t.replace(/(^|\s)!(?=\S)/g, '$1');
    return sayAt ? t : t.replace(/(^|\s)@(?=\S)/g, '$1');
  }

  // Is this name on a list (one name per line, or separated by , or ;)? Capitals and a leading "@" do not matter.
  function nameListed(names, user) {
    var u = String(user || '').trim().replace(/^@/, '').toLowerCase();
    return !!u && String(names || '').split(/[\n,;]+/).some(function (n) { return n.trim().replace(/^@/, '').toLowerCase() === u; });
  }

  // ---- Spamguard -------------------------------------------------------------------------------------------------------
  // May this viewer get this reply now? Only an accepted reply is written into `state` ({v, c, m, r}). `free`: the
  // channel owner or a listed name, who skips the cooldowns and the repeat pause; the limit per minute counts for all.
  // A refusal says which rule: kind viewer, command, minute or repeat.
  function guard(spam, state, who, key, now, free) {
    var hour = 3600000, pause = spam.repeatMin * 60000, rk = who + '|' + key;
    state.v = state.v || {}; state.c = state.c || {}; state.r = state.r || {};
    state.m = list(state.m).filter(function (t) { return now - t < 60000; });
    Object.keys(state.v).forEach(function (k) { if (now - state.v[k] > hour) delete state.v[k]; });
    Object.keys(state.c).forEach(function (k) { if (now - state.c[k] > hour) delete state.c[k]; });
    Object.keys(state.r).forEach(function (k) {
      state.r[k] = state.r[k].filter(function (t) { return now - t < hour; });
      if (!state.r[k].length) delete state.r[k];
    });
    if (!free && spam.viewer && state.v[who] && now - state.v[who] < spam.viewer * 1000) return { ok: false, kind: 'viewer', why: 'the viewer has to wait (cooldown per viewer)' };
    if (!free && spam.command && state.c[key] && now - state.c[key] < spam.command * 1000) return { ok: false, kind: 'command', why: 'this command has to wait (cooldown per command)' };
    if (state.m.length >= spam.perMinute) return { ok: false, kind: 'minute', why: 'the limit of replies per minute is reached' };
    var mine = list(state.r[rk]).filter(function (t) { return now - t < pause; });
    if (!free && spam.repeatMax && mine.length >= spam.repeatMax) return { ok: false, kind: 'repeat', why: 'the viewer got this reply often enough (repeat pause)' };
    state.v[who] = now;
    state.c[key] = now;
    state.m.push(now);
    if (spam.repeatMax) state.r[rk] = mine.concat([now]);
    return { ok: true };
  }

  // The limit of replies per minute, shared by replies and shout-outs: takes a place now, or says when one is free.
  function minuteSlot(spam, state, now) {
    state.m = list(state.m).filter(function (t) { return now - t < 60000; });
    if (state.m.length < spam.perMinute) { state.m.push(now); return { ok: true }; }
    return { ok: false, at: state.m[0] + 60000 };
  }

  // ---- the bot's own lines ----------------------------------------------------------------------------------------------
  // The words of a line without emote codes, emojis and punctuation: a chat page shows emotes as pictures, which
  // are not part of the text it gives back.
  function wordsOf(text) {
    return oneLine(text).toLowerCase().replace(/:[^\s:]{1,60}:/g, ' ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').split(' ').filter(Boolean);
  }

  function sameLine(sent, seen) {
    var a = wordsOf(sent), b = wordsOf(seen);
    if (!a.length) return oneLine(sent) === oneLine(seen);
    if (!b.length) return false;
    if (a.join('') === b.join('')) return true;
    // words turned into pictures are missing: what is left must be in the same order and most of the line
    for (var i = 0, j = 0; i < b.length; i++, j++) {
      while (j < a.length && a[j] !== b[i]) j++;
      if (j === a.length) return false;
    }
    return b.length >= 3 && b.join('').length >= 0.6 * a.join('').length;
  }

  // Is this chat line one the bot wrote a moment ago? `sent` is [{platform, text, at, hide, by}]. The first name a
  // line comes back under is kept, so a viewer who copies it afterwards is not taken for the bot.
  function findOwn(sent, platform, who, text, now) {
    for (var i = sent.length - 1; i >= 0; i--) if (now - sent[i].at > OWN_MS) sent.splice(i, 1);
    for (var j = 0; j < sent.length; j++) {
      var e = sent[j];
      if (e.platform === platform && (!e.by || e.by === who) && sameLine(e.text, text)) { e.by = who; return e; }
    }
    return null;
  }

  // ---- timed messages: one state per platform -------------------------------------------------------------------------
  function newTimer(now) { return { since: now, lineAt: 0, lines: 0, own: false, posts: [], last: 0, retryAt: 0, clock: {}, rot: 0, prev: -1 }; }

  // A chat line was seen. `lines` counts the viewers' lines since the last timed message.
  function noteLine(st, own, now) {
    st.lineAt = now;
    st.own = !!own;
    if (!own) st.lines++;
  }

  // What is due now: { key, index, item } or { wait: why, at }. why: off, none, time, hour, gap, quiet, lines, own.
  function timedNext(timed, st, platform, now, random) {
    if (!timed.on) return { wait: 'off' };
    var shared = [], clocks = [], start = st.since + timed.start * 60000;
    timed.items.forEach(function (item, index) {
      if (!item.on || item.plats[platform] === false) return;
      if (!item.every) { shared.push(index); return; }
      var key = 'own' + index;
      clocks.push({ key: key, index: index, at: st.clock[key] || st.since + Math.max(timed.start, item.every) * 60000 });
    });
    if (shared.length) clocks.push({ key: 'list', at: st.clock.list || start });
    if (!clocks.length) return { wait: 'none' };
    clocks.sort(function (a, b) { return a.at - b.at; });
    var due = clocks[0];
    if (now < due.at) return { wait: 'time', at: due.at };
    var posts = list(st.posts).filter(function (t) { return now - t < 3600000; });
    if (posts.length >= timed.perHour) return { wait: 'hour', at: posts[posts.length - timed.perHour] + 3600000 };
    if (st.retryAt > now) return { wait: 'gap', at: st.retryAt };
    if (st.last && now - st.last < POST_GAP_MS) return { wait: 'gap', at: st.last + POST_GAP_MS };
    if (st.lines < timed.lines) return { wait: 'lines', have: st.lines, need: timed.lines };
    if (timed.skipOwn && st.own) return { wait: 'own' };
    if (timed.quiet && st.lineAt && now - st.lineAt < timed.quiet * 1000) return { wait: 'quiet', at: st.lineAt + timed.quiet * 1000 };
    var index = due.index;
    if (due.key === 'list') {
      if (timed.order === 'random') {
        var pool = shared.length > 1 ? shared.filter(function (i) { return i !== st.prev; }) : shared;
        index = pool[Math.floor((random || Math.random)() * pool.length)];
      } else index = shared[st.rot % shared.length];
    }
    return { key: due.key, index: index, item: timed.items[index] };
  }

  // The message of `next` was written (or failed for good): set its next time.
  function timedSent(timed, st, next, now) {
    var every = next.key === 'list' ? timed.every : timed.items[next.index].every;
    st.clock[next.key] = now + every * 60000;
    st.posts = list(st.posts).filter(function (t) { return now - t < 3600000; }).concat([now]);
    st.last = now;
    st.lines = 0;
    st.retryAt = 0;
    if (next.key === 'list') { st.rot++; st.prev = next.index; }
  }

  var api = {
    LIMIT: LIMIT, MAX_REPLIES: MAX_REPLIES, MAX_WORDS: MAX_WORDS, MAX_WORD: MAX_WORD, MAX_TIMED: MAX_TIMED,
    PLATFORMS: PLATFORMS, PLATFORM_NAMES: PLATFORM_NAMES, SHOUTS: SHOUTS, SHOUT_NAMES: SHOUT_NAMES, LINK_SRC: LINK_SRC,
    oneLine: oneLine, cleanWord: cleanWord, trigger: trigger, textLength: textLength, startsLikeSiteCommand: startsLikeSiteCommand,
    sanitizeBot: sanitizeBot, voiceMap: voiceMap, problem: problem,
    voiceList: voiceList, split: split, compose: compose, matchReply: matchReply, spoken: spoken, nameListed: nameListed,
    guard: guard, minuteSlot: minuteSlot, sameLine: sameLine, findOwn: findOwn,
    newTimer: newTimer, noteLine: noteLine, timedNext: timedNext, timedSent: timedSent
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VSBot = api;
})(typeof self !== 'undefined' ? self : this);
