/*
 * Settings page of the chat bot: the tabs "Commands", "Timed messages" and "Shout-outs" (3. Commands and voices) and
 * the Spamguard (6. Behavior + Spamguard, tab Chat bot). The rules are in lib/bot.js; writing into the chat happens in background.js and
 * content/send.js.
 */
(function () {
  'use strict';
  var S = window.VSShared, B = window.VSBot;
  var $ = function (id) { return document.getElementById(id); };
  var opts = { mappings: function () { return []; }, engine: function () { return 'voicestudio'; }, picker: null };
  var replyCards = [], timedCards = [], shoutCards = {};
  var lastChats = '';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function check(text, on, title) {
    var l = el('label', 'inline'), c = el('input');
    c.type = 'checkbox'; c.checked = !!on;
    l.append(c, document.createTextNode(text));
    if (title) l.title = title;
    return { el: l, box: c };
  }
  function num(id, fallback, min, max) {
    var n = parseInt($(id).value, 10);
    return isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  }
  function voiceWords() { return B.voiceList(opts.mappings()); }
  function setText(node, text, cls) { node.textContent = text || ''; node.className = 'status' + (cls ? ' ' + cls : ''); }

  // ---- the parts both kinds of card share ----------------------------------------------------------------------------
  function platformRow(plats) {
    var row = el('div', 'botPlats'), boxes = {};
    row.appendChild(el('span', 'muted', 'Platforms:'));
    B.PLATFORMS.forEach(function (p) {
      var c = check(B.PLATFORM_NAMES[p], !plats || plats[p] !== false);
      boxes[p] = c.box;
      row.appendChild(c.el);
    });
    return { el: row, get: function () { var o = {}; B.PLATFORMS.forEach(function (p) { o[p] = boxes[p].checked; }); return o; } };
  }

  // The text box with its live counter, and a preview of the chats when a placeholder is used. `comma()`: whether
  // {voices} is written with commas.
  function textBox(value, placeholder, comma) {
    var wrap = el('div', 'botText'), area = el('textarea'), count = el('div', 'botCount'), preview = el('div', 'botPreview');
    area.value = value || '';
    area.placeholder = placeholder;
    area.rows = 3;
    function paint() {
      var n = B.textLength(area.value), over = n > B.LIMIT;
      count.textContent = n + ' / ' + B.LIMIT + ' characters' + (/\{voices\}/i.test(area.value) ? ' (the voices not counted)' : '') + (over ? ': too long, cannot be saved' : '');
      count.classList.toggle('bad', over);
      area.classList.toggle('over', over);
      preview.textContent = '';
      if (/\{voices\}|\{user\}/i.test(area.value) && !over) {
        var r = B.compose(area.value, { user: 'Name', voices: voiceWords(), comma: comma() });
        if (r.error) preview.appendChild(el('div', 'bad', r.error));
        else {
          preview.appendChild(el('div', 'muted', r.parts.length === 1 ? 'Written as:' : 'Written as ' + r.parts.length + ' chats:'));
          r.parts.forEach(function (p) { preview.appendChild(el('div', 'botLine', p)); });
        }
      }
    }
    area.addEventListener('input', paint);
    wrap.append(area, count, preview);
    paint();
    return { el: wrap, area: area, paint: paint };
  }

  // "{voices} with commas", shown only while the text holds {voices}.
  function commaBox(on, area) {
    var c = check('{voices} with commas (!paul, !dwarf); unticked: !paul !dwarf', on !== false);
    function show() { c.el.hidden = !/\{voices\}/i.test(area.value); }
    area.addEventListener('input', show);
    return { el: c.el, box: c.box, show: show };
  }

  // The voice of the spoken copy, shown while "speak" is ticked. Each program keeps its own voice (vmap), the picker
  // shows the one of the program in use; empty = the shared voice below.
  function voiceBox(voice, names, speak, blank) {
    var row = el('div', 'row-line botVoiceRow'), host = el('div', 'botVoicePick');
    var vmap = B.voiceMap(voice), nmap = B.voiceMap(names), eng = '', pick = null;
    row.append(el('span', 'muted botLabel', 'Voice:'), host);
    function build() {
      if (pick) { vmap[eng] = pick.get(); nmap[eng] = pick.getName(); }
      eng = opts.engine();
      host.textContent = '';
      pick = opts.picker ? opts.picker({ value: vmap[eng], fallbackName: nmap[eng], placeholder: 'voice name / profile ID', blankLabel: blank || '- the shared voice (below) -' }) : null;
      if (pick) host.appendChild(pick.el);
    }
    function show() { row.hidden = !speak.checked; }
    speak.addEventListener('change', show);
    build();
    show();
    return {
      el: row, build: build,
      get: function () { if (pick) { vmap[eng] = pick.get(); nmap[eng] = pick.getName(); } return { voice: B.voiceMap(vmap), voiceName: B.voiceMap(nmap) }; }
    };
  }

  // "Read links in full" and "Also read https://", shown while the text is spoken.
  function linkBoxes(r, speak) {
    var full = check('Read links in full (www as "double u double u double u", "." as "dot", "/" as "slash"...); not ticked: the voice says "link"', r.links);
    var scheme = check('Also read "https://"', r.scheme);
    scheme.el.classList.add('indent');
    function show() { full.el.hidden = !speak.checked; scheme.el.hidden = !speak.checked || !full.box.checked; }
    speak.addEventListener('change', show);
    full.box.addEventListener('change', show);
    show();
    return { els: [full.el, scheme.el], get: function () { return { links: full.box.checked, scheme: scheme.box.checked }; } };
  }

  function sendNow(button, status, item) {
    button.addEventListener('click', function () {
      var it = item();
      if (!B.oneLine(it.text)) return setText(status, 'Write a text first.', 'bad');
      setText(status, 'Writing into the chat...', 'muted');
      button.disabled = true;
      chrome.runtime.sendMessage({ type: 'botnow', item: it }, function (res) {
        var lost = chrome.runtime.lastError;
        button.disabled = false;
        if (lost || !res) return setText(status, 'The extension did not answer.', 'bad');
        if (!res.ok) return setText(status, res.error || 'Not written.', 'bad');
        var bad = res.results.filter(function (r) { return !r.ok; });
        setText(status, res.results.map(function (r) { return B.PLATFORM_NAMES[r.platform] + ': ' + (r.ok ? 'written' : r.why); }).join('. ') + '.', bad.length ? 'bad' : 'good');
      });
    });
  }

  // ---- command replies -------------------------------------------------------------------------------------------------
  function addReply(r) {
    r = r || {};
    var card = el('div', 'botCard'), head = el('div', 'botHead');
    var on = check('On', r.on !== false);
    var words = el('div', 'botWords'), inputs = [];
    var bangOn = check('with !', r.bang !== false, 'Ticked: viewers write !command. Not ticked: the whole message must be just the command, for example hello.');
    for (var i = 0; i < B.MAX_WORDS; i++) {
      var w = el('div', 'cmd'), bang = el('span', 'bang', '!'), input = el('input', 'command');
      input.type = 'text';
      input.maxLength = 40;
      input.placeholder = i === 0 ? 'command' : 'also (optional)';
      input.setAttribute('aria-label', 'Command word ' + (i + 1));
      input.value = (r.words && r.words[i]) || '';
      input.addEventListener('input', function () { this.classList.toggle('over', Array.from(B.cleanWord(this.value)).length > B.MAX_WORD); });
      input.addEventListener('blur', function () { this.value = B.cleanWord(this.value); });
      w.append(bang, input);
      words.appendChild(w);
      inputs.push(input);
    }
    function paintBang() { words.classList.toggle('plain', !bangOn.box.checked); }
    bangOn.box.addEventListener('change', paintBang);
    paintBang();
    head.append(on.el, bangOn.el, words);
    var comma = null;
    var text = textBox(r.text, 'The reply, for example: Active voices: {voices}', function () { return !comma || comma.box.checked; });
    comma = commaBox(r.comma, text.area);
    comma.box.addEventListener('change', text.paint);
    comma.show();
    var whoRow = el('div', 'row-line'), who = el('select', 'who');
    S.LEVELS.forEach(function (l) { var o = el('option', '', l.label); o.value = l.id; who.appendChild(o); });
    who.value = S.normalizeLevel(r.access);
    whoRow.append(el('span', 'muted botLabel', 'Who may use it:'), who);
    var plats = platformRow(r.plats);
    var hide = check('Keep the reply out of the chat overlay', r.hide);
    var hideCmd = check('Also keep the viewer\'s command out of the overlay, and do not read it aloud', r.hideCmd);
    var speak = check('Speak the reply aloud', r.speak);
    var voice = voiceBox(r.voice, r.voiceName, speak.box);
    var sayAt = check('The voice says the @ (as in @{user}); the chat always shows it', r.sayAt);
    function showAt() { sayAt.el.hidden = !speak.box.checked || text.area.value.indexOf('@') === -1; }
    speak.box.addEventListener('change', showAt);
    text.area.addEventListener('input', showAt);
    showAt();
    var bar = el('div', 'toolbar'), test = el('button', 'small', 'Send now'), del = el('button', 'small', 'Remove');
    test.type = 'button'; del.type = 'button';
    test.title = 'Writes the reply into your switched-on chats now';
    bar.append(test, del);
    var status = el('div', 'status');
    var links = linkBoxes(r, speak.box);
    card.append(head, text.el, comma.el, whoRow, plats.el, hide.el, hideCmd.el, speak.el, voice.el, sayAt.el, links.els[0], links.els[1], bar, status);
    var me = {
      el: card,
      paint: text.paint,
      voice: voice,
      get: function () {
        var v = voice.get();
        return {
          on: on.box.checked, bang: bangOn.box.checked, words: inputs.map(function (x) { return B.cleanWord(x.value); }).filter(Boolean), text: text.area.value,
          access: who.value, hideCmd: hideCmd.box.checked, hide: hide.box.checked, speak: speak.box.checked, plats: plats.get(),
          comma: comma.box.checked, sayAt: sayAt.box.checked, voice: v.voice, voiceName: v.voiceName, links: links.get().links, scheme: links.get().scheme
        };
      }
    };
    sendNow(test, status, me.get);
    del.addEventListener('click', function () { card.remove(); replyCards.splice(replyCards.indexOf(me), 1); limits(); });
    replyCards.push(me);
    $('botReplies').appendChild(card);
    limits();
    return me;
  }

  // ---- timed messages ----------------------------------------------------------------------------------------------------
  function addTimed(t) {
    t = t || {};
    var card = el('div', 'botCard'), head = el('div', 'botHead');
    var on = check('On', t.on !== false);
    var everyWrap = el('div', 'row-line'), every = el('input');
    every.type = 'number'; every.min = 0; every.max = 60; every.value = t.every || 0;
    every.setAttribute('aria-label', 'Own interval in minutes');
    everyWrap.append(el('span', 'muted', 'Own interval (minutes, 0 = the shared one):'), every);
    head.append(on.el, everyWrap);
    var comma = null;
    var text = textBox(t.text, 'The message, for example: Join our Discord!', function () { return !comma || comma.box.checked; });
    comma = commaBox(t.comma, text.area);
    comma.box.addEventListener('change', text.paint);
    comma.show();
    var plats = platformRow(t.plats);
    var hide = check('Keep it out of the chat overlay', t.hide);
    var speak = check('Speak it aloud', t.speak);
    var voice = voiceBox(t.voice, t.voiceName, speak.box);
    var bar = el('div', 'toolbar'), test = el('button', 'small', 'Send now'), del = el('button', 'small', 'Remove');
    test.type = 'button'; del.type = 'button';
    test.title = 'Writes the message into your switched-on chats now';
    bar.append(test, del);
    var status = el('div', 'status');
    var links = linkBoxes(t, speak.box);
    card.append(head, text.el, comma.el, plats.el, hide.el, speak.el, voice.el, links.els[0], links.els[1], bar, status);
    var me = {
      el: card,
      paint: text.paint,
      voice: voice,
      get: function () {
        var n = parseInt(every.value, 10) || 0, v = voice.get();
        return { on: on.box.checked, text: text.area.value, every: n > 0 ? Math.max(5, Math.min(60, n)) : 0, hide: hide.box.checked, speak: speak.box.checked, plats: plats.get(),
          comma: comma.box.checked, voice: v.voice, voiceName: v.voiceName, links: links.get().links, scheme: links.get().scheme };
      }
    };
    sendNow(test, status, function () { return Object.assign(me.get(), { kind: 'timed' }); });
    del.addEventListener('click', function () { card.remove(); timedCards.splice(timedCards.indexOf(me), 1); limits(); });
    timedCards.push(me);
    $('botTimedItems').appendChild(card);
    limits();
    return me;
  }

  // ---- shout-outs: one card per event ----------------------------------------------------------------------------------
  var SHOUT_INFO = {
    follow: 'A new follower. Needs SimpleVoice OBS with the platform connected there (follows never show in a chat).',
    sub: 'A new subscriber or member, as the chat shows it (Rumble, YouTube, Twitch).',
    gift: 'Gifted subs: {user} is the one who gifted, {count} how many (the chat does not name who got them).'
  };
  function addShout(kind, s) {
    var card = el('div', 'botCard'), head = el('div', 'botHead');
    var on = check('On', s.on);
    head.append(on.el, el('b', '', B.SHOUT_NAMES[kind]));
    var comma = null;
    var text = textBox(s.text, kind === 'gift' ? '{user} just gifted {count} subs, thank you!' : 'Thanks, {user}!', function () { return !comma || comma.box.checked; });
    comma = commaBox(s.comma, text.area);
    comma.box.addEventListener('change', text.paint);
    comma.show();
    var plats = platformRow(s.plats);
    var collect = check('Collect for', s.collect, 'Ticked: everybody of this time is named in one line. Not ticked: one line each.');
    var secs = el('input');
    secs.type = 'number'; secs.min = 5; secs.max = 600; secs.value = s.collectSec;
    secs.setAttribute('aria-label', 'Seconds to collect');
    var collectRow = el('div', 'row-line botCollect');
    collectRow.append(collect.el, secs, el('span', 'muted', 'seconds, then one line names everybody'));
    function showSecs() { secs.disabled = !collect.box.checked; }
    collect.box.addEventListener('change', showSecs);
    showSecs();
    var hide = check('Keep it out of the chat overlay', s.hide);
    var speak = check('Speak it aloud', s.speak);
    var voice = voiceBox(s.voice, s.voiceName, speak.box, '- automatic -');
    var sayAt = check('The voice says the @ (as in @{user}); the chat always shows it', s.sayAt);
    function showAt() { sayAt.el.hidden = !speak.box.checked || text.area.value.indexOf('@') === -1 && !/\{user\}/i.test(text.area.value); }
    speak.box.addEventListener('change', showAt);
    text.area.addEventListener('input', showAt);
    showAt();
    var bar = el('div', 'toolbar'), test = el('button', 'small', 'Send now');
    test.type = 'button';
    test.title = 'Writes it into your switched-on chats now, with the name "test"';
    bar.append(test);
    var status = el('div', 'status');
    var links = linkBoxes(s, speak.box);
    card.append(head, el('div', 'note', SHOUT_INFO[kind]), text.el, comma.el, plats.el, collectRow, hide.el, speak.el, voice.el, sayAt.el, links.els[0], links.els[1], bar, status);
    var me = {
      el: card, paint: text.paint, voice: voice,
      get: function () {
        var v = voice.get(), n = parseInt(secs.value, 10);
        return { on: on.box.checked, text: text.area.value, plats: plats.get(), hide: hide.box.checked, speak: speak.box.checked,
          comma: comma.box.checked, sayAt: sayAt.box.checked, voice: v.voice, voiceName: v.voiceName, links: links.get().links, scheme: links.get().scheme,
          collect: collect.box.checked, collectSec: isFinite(n) ? Math.max(5, Math.min(600, n)) : 30 };
      }
    };
    sendNow(test, status, function () { return Object.assign(me.get(), { kind: 'shout' }); });
    shoutCards[kind] = me;
    $('botShouts').appendChild(card);
  }

  function limits() {
    $('botAddReply').disabled = replyCards.length >= B.MAX_REPLIES;
    $('botAddTimed').disabled = timedCards.length >= B.MAX_TIMED;
  }

  // ---- fill and collect -------------------------------------------------------------------------------------------------
  function fill(bot) {
    var b = B.sanitizeBot(bot, S.normalizeLevel);
    $('botReplies').textContent = '';
    $('botTimedItems').textContent = '';
    replyCards = []; timedCards = [];
    (b.replies.length ? b.replies : [{}]).forEach(addReply);
    (b.timed.items.length ? b.timed.items : [{}]).forEach(addTimed);
    $('botShouts').textContent = '';
    shoutCards = {};
    B.SHOUTS.forEach(function (k) { addShout(k, b.shout[k]); });
    $('botTimedOn').checked = b.timed.on;
    $('botEvery').value = b.timed.every;
    $('botQuiet').value = b.timed.quiet;
    $('botLines').value = b.timed.lines;
    $('botStart').value = b.timed.start;
    $('botPerHour').value = b.timed.perHour;
    $('botOrder').value = b.timed.order;
    $('botSkipOwn').checked = b.timed.skipOwn;
    $('botViewer').value = b.spam.viewer;
    $('botCommand').value = b.spam.command;
    $('botPerMinute').value = b.spam.perMinute;
    $('botRepeatMax').value = b.spam.repeatMax;
    $('botRepeatMin').value = b.spam.repeatMin;
    $('botFree').value = b.spam.free;
  }

  // What is on the page. Untouched empty cards are left out.
  function collect() {
    return {
      replies: replyCards.map(function (c) { return c.get(); }).filter(function (r) { return r.words.length || B.oneLine(r.text); }),
      shout: (function () { var o = {}; B.SHOUTS.forEach(function (k) { if (shoutCards[k]) o[k] = shoutCards[k].get(); }); return o; })(),
      timed: {
        on: $('botTimedOn').checked,
        every: num('botEvery', 15, 5, 60),
        quiet: num('botQuiet', 10, 0, 600),
        lines: num('botLines', 3, 0, 100),
        start: num('botStart', 5, 0, 60),
        perHour: num('botPerHour', 6, 1, 30),
        order: $('botOrder').value === 'random' ? 'random' : 'list',
        skipOwn: $('botSkipOwn').checked,
        items: timedCards.map(function (c) { return c.get(); }).filter(function (t) { return B.oneLine(t.text); })
      },
      spam: {
        viewer: num('botViewer', 30, 0, 3600),
        command: num('botCommand', 15, 0, 3600),
        perMinute: num('botPerMinute', 6, 1, 30),
        repeatMax: num('botRepeatMax', 2, 0, 20),
        repeatMin: num('botRepeatMin', 5, 1, 60),
        free: $('botFree').value.slice(0, 5000)
      }
    };
  }

  // ---- the open chats (switch the bot on per chat), and what the timer waits for --------------------------------------
  function clock(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  function waitText(n, now) {
    if (n.wait === 'time') return 'next message in ' + clock(n.at - now);
    if (n.wait === 'start') return 'starting';
    if (n.wait === 'now') return 'writing now';
    if (n.wait === 'lines') return 'due: waiting for more chat lines (' + n.have + ' of ' + n.need + ')';
    if (n.wait === 'own') return 'due: waiting for a chat line after the bot\'s own';
    if (n.wait === 'quiet') return 'due: waiting for a quiet moment';
    if (n.wait === 'hour') return 'the limit per hour is reached, next in ' + clock(n.at - now);
    if (n.wait === 'gap') return 'next try in ' + clock(n.at - now);
    if (n.wait === 'none') return 'no message is switched on for this platform';
    return 'off';
  }

  function chatName(c) { return B.PLATFORM_NAMES[c.platform] + ': ' + c.room; }

  function paintChats(res) {
    var sig = JSON.stringify(res.chats);
    if (sig === lastChats) return;
    lastChats = sig;
    document.querySelectorAll('.botChats').forEach(function (box) {
      box.textContent = '';
      box.appendChild(el('b', '', 'The bot writes in these chats'));
      if (!res.chats.length) {
        box.appendChild(el('div', 'muted', 'No chat page is open. Open your chat (the popout or the stream page) and it appears here.'));
        return;
      }
      res.chats.forEach(function (c) {
        var row = check(chatName(c), c.armed);
        row.box.addEventListener('change', function () {
          chrome.runtime.sendMessage({ type: 'botarm', key: c.key, on: row.box.checked }, function () { void chrome.runtime.lastError; lastChats = ''; poll(); });
        });
        box.appendChild(row.el);
      });
      box.appendChild(el('div', 'muted', 'Every chat starts ticked: untick a chat that is not yours, or the bot writes there too. Twitch and Kick remember an untick; YouTube and Rumble give every stream a new chat.'));
    });
  }

  function paintState(res) {
    var timed = [], replies = [], shouts = [];
    B.PLATFORMS.forEach(function (p) {
      var name = B.PLATFORM_NAMES[p], log = res.log[p];
      if (res.timed[p]) timed.push(name + ': ' + (res.timedOn ? waitText(res.timed[p], res.now) : 'timed messages are off (tick the box and click Save)'));
      if (log) {
        var line = name + ', ' + new Date(log.at).toTimeString().slice(0, 5) + ': ' + (log.ok === false ? 'not written: ' : '') + log.why;
        (/^shout-out/.test(log.why) ? shouts : /^(timed message|test written)/.test(log.why) ? timed : replies).push(line);
      }
    });
    [['botTimedState', timed], ['botReplyState', replies], ['botShoutState', shouts]].forEach(function (x) {
      var box = $(x[0]);
      box.textContent = '';
      x[1].forEach(function (line) { box.appendChild(el('div', '', line)); });
    });
  }

  function visible() {
    var page = $('commands');
    return !document.hidden && page && !page.hidden && !!page.querySelector('[data-pane="replies"]:not([hidden]), [data-pane="timed"]:not([hidden]), [data-pane="shout"]:not([hidden])');
  }

  function poll() {
    if (!visible()) return;
    chrome.runtime.sendMessage({ type: 'botstatus' }, function (res) {
      if (chrome.runtime.lastError || !res || !res.ok) return;
      paintChats(res);
      paintState(res);
    });
  }

  window.BotUI = {
    init: function (o) {
      opts = o;
      $('botAddReply').addEventListener('click', function () { addReply(); });
      $('botAddTimed').addEventListener('click', function () { addTimed(); });
      setInterval(poll, 1000);
      // the previews show the voices as they are on the tab "Voices" now
      window.addEventListener('hashchange', function () {
        replyCards.concat(timedCards, B.SHOUTS.map(function (k) { return shoutCards[k]; }).filter(Boolean)).forEach(function (c) { c.paint(); });
        poll();
      });
    },
    fill: fill,
    collect: collect,
    // the program changed: every card shows the voice it keeps for that program
    engineChanged: function () { replyCards.concat(timedCards, B.SHOUTS.map(function (k) { return shoutCards[k]; }).filter(Boolean)).forEach(function (c) { c.voice.build(); }); }
  };
})();
