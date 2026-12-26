/*
 * Shared chat-capture logic. A platform script calls VSCapture.start(...) with
 * selectors; this file watches the chat list, picks out messages that begin with
 * "!" (or every line, while "Read all chat" is on) and forwards them to the service worker, which
 * decides what to do with them.
 * It also reports a small status (listening or not, messages seen) that the popup shows, and writes the lines of
 * the chat bot into the chat box (content/send.js) when the service worker asks for it.
 */
(function () {
  'use strict';
  var GRACE_MS = 3000;      // on first attach, ignore the chat history that loads right after
  var SETTLE_MS = 150;      // let the page finish rendering the message
  var LATE_MS = 250, LATE_TRIES = 12; // a row that is not complete yet is looked at again, for up to 3 seconds
  var DUPLICATE_MS = 3000;  // some chat add-ons render a message twice
  var HEARTBEAT_MS = 20000; // how often the status is reported (kept rare: each report wakes the extension)
  var POLL_MS = 1000;       // how often we check that we are attached to the live chat list

  window.VSCapture = {
    // A short text from the page, quoted, for the structure findings of the readers (their probe).
    quote: function (s) { return '"' + String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60) + '"'; },
    /*
     * opts: {
     *   platform, containerSelector, messageSelector,
     *   extract(el) -> { id, user, text, badges? } | null,
     *   probe(el) -> [{ part, detail, odd? }]   (optional: what the row looks like, for the structure loader and
     *                                            logger; never used to decide anything)
     *   room() -> the channel or stream this chat page shows ('' when unknown)
     *   compose() -> { input, button, kind } | null   the chat box and its send button, see content/send.js
     * }
     */
    start: function (opts) {
      var bound = null;
      var observer = null;
      var boundAt = 0;
      var firstBind = true;
      var elSig = new WeakMap();   // last message signature handled per row (rows may be reused by the page)
      var pending = new WeakSet();
      var seenIds = [];
      var recent = {};
      var dead = false;
      // The newest copy of this script on the page owns the chat. Older copies (from before an
      // extension reload, or injected twice) notice the changed marker and stop.
      var token = Math.random().toString(36).slice(2);
      var root = document.documentElement;
      root.setAttribute('data-vs-capture', token);
      var timers = [];

      function stop() {
        dead = true;
        if (observer) observer.disconnect();
        if (goneObserver) goneObserver.disconnect();
        timers.forEach(clearInterval);
        document.removeEventListener('vs-frame-wanted', onFrameWanted);
        // a newer copy of this script sets it for itself
        if (root.getAttribute('data-vs-capture') === token) setAwake();
      }
      // "Read all chat" switch, mirrored from the settings. When off, only "!" lines leave the page.
      // chatOn: the chat overlay (Settings > Chatmaker) is switched on, so every line leaves the page with how it looks.
      var forwardAll = false;
      var chatOn = false;
      var creditsOn = false;  // the credits roll collects everyone who takes part
      var emojisOn = false;   // the emoji overlay needs the emotes of every line
      var donVoice = false;   // donations are read aloud: their rows leave the page even when nothing else does
      var delOn = false;      // removed messages are reported, so the chat overlay can remove them too
      var timedOn = false;    // timed messages wait for quiet moments, so they need to know about every line
      var plainOn = false;    // a chat bot reply to a word without "!" (such as "hello") needs the lines without "!"
      var shoutOn = false;    // a shout-out for subscriptions or gifts needs their notice rows
      var enabledOn = false;  // the extension is switched on
      var rowLine = new WeakMap(), reportedGone = new WeakSet(), lineNo = 0, goneObserver = null;
      function setFlags(c) {
        donVoice = !!(c && c.enabled !== false && c.chat && c.chat.dv && c.chat.dv.on);
        delOn = !!(c && c.enabled !== false && c.chat && c.chat.on && c.chat.removeDeleted !== false);
        forwardAll = !!(c && c.readAll && c.enabled !== false);
        chatOn = !!(c && c.enabled !== false && c.chat && c.chat.on && c.chat.id);
        creditsOn = !!(c && c.enabled !== false && c.chat && c.chat.cr && c.chat.cr.on && c.chat.cr.id);
        emojisOn = !!(c && c.enabled !== false && c.chat && c.chat.em && c.chat.em.on && c.chat.em.id);
        timedOn = !!(c && c.enabled !== false && c.bot && c.bot.timed && c.bot.timed.on);
        var sh = c && c.bot && c.bot.shout;
        shoutOn = !!(c && c.enabled !== false && sh && ((sh.sub && sh.sub.on) || (sh.gift && sh.gift.on)));
        plainOn = !!(c && c.enabled !== false && c.bot && Array.isArray(c.bot.replies) && c.bot.replies.some(function (r) { return r && r.on !== false && r.bang === false; }));
        enabledOn = !!(c && c.enabled !== false);
        setAwake();
      }
      // While a chat is read, the page is told it is in front (content/awake.js), so it goes on drawing new
      // lines and unlocking its send button in a tab that cannot be seen.
      function setAwake() {
        var on = !dead && enabledOn && !!(bound && bound.isConnected);
        root.setAttribute('data-vs-awake', on ? '1' : '0');
      }
      // runs `fn` after `ms`, also on time in a hidden tab
      function later(fn, ms) {
        if (window.VSSend && window.VSSend.wait) window.VSSend.wait(ms).then(fn); else setTimeout(fn, ms);
      }
      // the hidden page asks for its next animation frame (content/awake.js)
      var onFrameWanted = function () {
        later(function () { if (!dead) document.dispatchEvent(new Event('vs-frame')); }, 50);
      };
      document.addEventListener('vs-frame-wanted', onFrameWanted);
      function roomNow() { try { return String((opts.room && opts.room()) || ''); } catch (e) { return ''; } }
      try {
        chrome.storage.local.get('config', function (r) { setFlags(r && r.config); });
        chrome.storage.onChanged.addListener(function (ch, area) {
          if (area === 'local' && ch.config) setFlags(ch.config.newValue);
        });
      } catch (e) { /* extension reloaded */ }

      // ---- how a row looks (for the chat overlay): name colour, avatar, badge pictures, the message with its emote pictures ----
      // opts.rich = { name, body, badge, avatar } are selectors of the platform script. Only pictures with an https address are used.
      function pick(root, sel) { if (!sel) return null; try { return root.querySelector(sel); } catch (e) { return null; } }
      function absUrl(src) {
        try { var u = new URL(String(src || ''), location.href); return u.protocol === 'https:' ? u.href : ''; } catch (e) { return ''; }
      }
      function hexOf(c) {
        var m = /rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(c || '');
        if (!m) return '';
        return '#' + [m[1], m[2], m[3]].map(function (v) { var h = Number(v).toString(16); return h.length < 2 ? '0' + h : h; }).join('');
      }
      function partsOf(node, acc) {
        for (var i = 0; i < node.childNodes.length && acc.length < 80; i++) {
          var n = node.childNodes[i];
          if (n.nodeType === 3) {
            var t = n.textContent.replace(/[\u200b-\u200d\ufeff]/g, '');
            if (!t) continue;
            if (typeof acc[acc.length - 1] === 'string') acc[acc.length - 1] += t; else acc.push(t);
          } else if (n.nodeType === 1) {
            var tag = n.tagName;
            if (tag === 'IMG') {
              var u = absUrl(n.currentSrc || n.getAttribute('src'));
              var alt = n.getAttribute('alt') || n.getAttribute('title') || n.getAttribute('aria-label') || '';
              if (u) acc.push({ u: u, a: alt }); else if (alt) acc.push(alt);
            } else if (tag !== 'SVG' && tag !== 'svg' && tag !== 'SCRIPT' && tag !== 'STYLE') partsOf(n, acc);
          }
        }
        return acc;
      }
      function ctxOf(img, row) {
        var s = [img.className, img.id, img.getAttribute('alt'), img.getAttribute('title'), img.getAttribute('src')], p = img.parentElement, k = 0;
        while (p && p !== row && k < 3) { s.push(p.className, p.id); p = p.parentElement; k++; }
        return s.join(' ');
      }
      function findAvatar(row, bodyEl) {
        var R = opts.rich || {}, cand = null, a = pick(row, R.avatar);
        if (a) cand = a.tagName === 'IMG' ? a : a.querySelector('img');
        if (!cand) {
          var imgs = row.querySelectorAll('img');
          for (var i = 0; i < imgs.length; i++) {
            var im = imgs[i];
            if (bodyEl && bodyEl.contains(im)) continue;
            var ctx = ctxOf(im, row);
            if (/badge|emote|emoticon|emoji|reaction|sticker|flair/i.test(ctx)) continue;
            if (/avatar|profile|userpic|user-image|author-photo|photo|ggpht|googleusercontent|pfp|channel.?image/i.test(ctx)) { cand = im; break; }
          }
        }
        var src = cand ? absUrl(cand.currentSrc || cand.getAttribute('src')) : '';
        return src.replace(/=s\d+-/, '=s96-');
      }
      function richOf(row) {
        var R = opts.rich || {}, out = { c: '', a: '', p: [], b: [] };
        var nameEl = pick(row, R.name), bodyEl = pick(row, R.body);
        try {
          if (nameEl) {
            var nc = getComputedStyle(nameEl).color, bc = bodyEl ? getComputedStyle(bodyEl).color : '';
            if (nc && nc !== bc) out.c = hexOf(nc);
          }
        } catch (e) { /* no colour */ }
        if (bodyEl) out.p = partsOf(bodyEl, []);
        if (R.badge) {
          var list;
          try { list = row.querySelectorAll(R.badge); } catch (e) { list = []; }
          for (var i = 0; i < list.length && out.b.length < 6; i++) {
            var b = list[i], img = b.tagName === 'IMG' ? b : b.querySelector('img');
            var label = b.getAttribute('aria-label') || b.getAttribute('alt') || b.getAttribute('title') || (img ? (img.getAttribute('alt') || img.getAttribute('title')) : '') || b.getAttribute('type') || '';
            out.b.push({ l: String(label).slice(0, 60), u: img ? absUrl(img.currentSrc || img.getAttribute('src')) : '' });
          }
        }
        out.a = findAvatar(row, bodyEl);
        // some rows (Rumble rants, gifts) paint the picture as a background
        var bg = !out.a && pick(row, R.avatarBg);
        if (bg) { var m = /url\(["']?([^"')]+)/.exec((bg.style && bg.style.backgroundImage) || ''); if (m) out.a = absUrl(m[1]); }
        return out;
      }
      // For the structure loader: is there an avatar picture on the row? (Only the address's host is written down, no names.)
      function avatarProbe(row) {
        var u = '';
        try { u = findAvatar(row, pick(row, (opts.rich || {}).body)); } catch (e) { u = ''; }
        if (!u) return { part: 'row', detail: 'avatar: no picture found on the row (the chat overlay shows a letter instead)' };
        var host = ''; try { host = new URL(u).hostname; } catch (e) { host = ''; }
        return { part: 'row', detail: 'avatar: picture found (' + host + ')' };
      }
      // Names of the emotes that have a sound clip (kept in storage by the extension). A message that
      // holds one of them also leaves the page, even when it is not a command and "Read all chat" is off.
      var emoteNames = {};
      function setEmotes(v) {
        emoteNames = {};
        ((v && v.names) || []).forEach(function (n) { emoteNames[String(n).toLowerCase()] = true; });
      }
      try {
        chrome.storage.local.get('soundbites', function (r) { setEmotes(r && r.soundbites); });
        chrome.storage.onChanged.addListener(function (ch, area) {
          if (area === 'local' && ch.soundbites) setEmotes(ch.soundbites.newValue);
        });
      } catch (e) { /* extension reloaded */ }
      function hasEmote(text) {
        var re = /:((?:[rR]\+)?[A-Za-z0-9_-]{1,40}):/g, m;  // r+ is how Rumble writes its own emotes
        while ((m = re.exec(text))) { if (emoteNames[m[1].toLowerCase()]) return true; }
        return false;
      }
      // ---- chat structure (Settings: 6. Behavior + Spamguard > Chat loader, and Debug > Structure logger) ----
      // probe() describes a row: where the name, message, roles and time are. Once per page a short report goes to the
      // extension (the loader waits for it); while the structure logger is on, the findings are counted and sent every
      // 30 seconds. This only describes the page: it never changes what is read or who may use what. No names.
      var STRUCT_REPORT_ROWS = 5, STRUCT_FLUSH_MS = 30000, STRUCT_FIRST_ROWS = 30;
      var structOn = false;
      var structProbed = new WeakSet();
      var structCounts = {};   // part|odd|detail -> times seen since the last flush (only while the logger is on)
      var structReport = { rows: 0, sent: false, seen: {}, started: Date.now() };
      var structLastFlush = Date.now();
      try {
        chrome.storage.local.get('structOn', function (r) { structOn = !!(r && r.structOn); });
        chrome.storage.onChanged.addListener(function (ch, area) {
          if (area === 'local' && ch.structOn) structOn = !!ch.structOn.newValue;
        });
      } catch (e) { /* extension reloaded */ }
      function structSendReport() {
        if (structReport.sent || !structReport.rows) return;
        structReport.sent = true;
        var items = Object.keys(structReport.seen).map(function (k) { return structReport.seen[k]; });
        safeSend({ type: 'structreport', platform: opts.platform, rows: structReport.rows, items: items.slice(0, 200) });
      }
      function structFlush() {
        var keys = Object.keys(structCounts);
        if (!keys.length) return;
        var items = keys.slice(0, 200).map(function (k) { return structCounts[k]; });
        structCounts = {};
        safeSend({ type: 'structlog', platform: opts.platform, items: items });
      }
      function structRow(el) {
        if (!opts.probe || (!structOn && structReport.sent) || structProbed.has(el)) return;
        structProbed.add(el);
        var items;
        try { items = opts.probe(el) || []; } catch (e) { return; }
        if (opts.rich) items = items.concat([avatarProbe(el)]);
        structReport.rows++;
        items.forEach(function (it) {
          if (!it || !it.part || !it.detail) return;
          var key = it.part + '|' + (it.odd ? 1 : 0) + '|' + it.detail;
          if (!structReport.sent && !structReport.seen[key]) structReport.seen[key] = { part: it.part, detail: it.detail, odd: !!it.odd };
          if (structOn) {
            if (structCounts[key]) structCounts[key].n++;
            else structCounts[key] = { part: it.part, detail: it.detail, odd: !!it.odd, n: 1 };
          }
        });
        if (structReport.rows >= STRUCT_REPORT_ROWS) structSendReport();
      }
      function structAdded(mutations) {
        if (!opts.probe || (!structOn && structReport.sent)) return;
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var node = added[j];
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches(opts.messageSelector)) structRow(node);
            else if (node.querySelectorAll) structExisting(node);
          }
        }
      }
      function structExisting(box) {
        if (!opts.probe || !box) return;
        var rows = box.querySelectorAll(opts.messageSelector);
        for (var i = Math.max(0, rows.length - STRUCT_FIRST_ROWS); i < rows.length; i++) structRow(rows[i]);
      }

      var seenCount = 0;   // live chat messages noticed (any message, not only commands)
      var lastCommand = '';

      function safeSend(msg) {
        if (dead) return;
        try {
          chrome.runtime.sendMessage(msg, function () { void chrome.runtime.lastError; });
        } catch (e) {
          stop(); // extension was reloaded; this old script stops quietly
        }
      }

      function report() {
        setAwake();
        safeSend({ type: 'chatstatus', platform: opts.platform, room: roomNow(), listening: !!(bound && bound.isConnected), seen: seenCount, last: lastCommand });
      }

      function sigOf(info) { return info ? (info.id || '') + '|' + (info.user || '') + '|' + (info.text || '') + '|' + donKey(info) + '|' + (info.pics || '') : ''; }
      // The row as the platform script reads it, plus the addresses of the pictures in the message. A message made only
      // of emotes has no words (Rumble names an emote only when it has a sound clip), but its pictures are its content.
      function read(el) {
        var info = opts.extract(el);
        var body = info && opts.rich ? pick(el, opts.rich.body) : null;
        if (body) info.pics = partsOf(body, []).filter(function (p) { return p.u; }).map(function (p) { return p.u; }).join(' ');
        return info;
      }
      // Is there anything to send on? Pictures count while the chat overlay, the emoji overlay or the credits roll is on.
      function hasContent(info) { return !!(info.text || info.don || (info.pics && (chatOn || emojisOn || creditsOn))); }
      function donKey(info) { return info.don ? info.don.kind + ' ' + (info.don.text || '') + ' ' + (info.don.count || '') : ''; }
      function isGone(el) { try { return !!(opts.deleted && opts.deleted(el)); } catch (e) { return false; } }
      // A moderator removed a message: the page marks the row. Only rows that were sent on are reported, once.
      function checkGone(node) {
        var el = node && (node.nodeType === 1 ? node : node.parentElement);
        var row = el && el.closest ? el.closest(opts.messageSelector) : null;
        if (!delOn || !row || !rowLine.has(row) || reportedGone.has(row) || !isGone(row)) return;
        reportedGone.add(row);
        safeSend({ type: 'chatdel', platform: opts.platform, ids: [rowLine.get(row)] });
      }

      function process(el) {
        if (dead || pending.has(el)) return;
        pending.add(el);
        var seenAt = Date.now(); // for "Debug timing" in the settings
        var tries = 0;
        // a row can appear a moment before its words or its amount: it is read as soon as they are there
        function unfinished(info) {
          return !info || !hasContent(info) || !!(info.don && info.don.kind === 'rant' && !info.don.text) || !!(info.don && !info.user);
        }
        later(function attempt() {
          if (dead) return;
          var info;
          try { info = read(el); } catch (e) { info = null; }
          if (unfinished(info) && ++tries <= LATE_TRIES && el.isConnected !== false && !isGone(el)) { later(attempt, LATE_MS); return; }
          pending.delete(el);
          try { structRow(el); } catch (e) { /* only a description of the page */ }
          if (!info || !hasContent(info) || isGone(el)) return;
          var sig = sigOf(info);
          if (elSig.get(el) === sig) return;
          elSig.set(el, sig);
          seenCount++;
          var text = String(info.text || '').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
          var isBang = text.charAt(0) === '!';
          // a Rumble rant, gift or raid always goes on: SimpleVoice's alerts need what is seen here
          var forAlert = opts.platform === 'rumble' && !!info.don && (info.don.kind === 'rant' || info.don.kind === 'gifted' || info.don.kind === 'raid');
          if (!isBang && !forwardAll && !chatOn && !creditsOn && !emojisOn && !timedOn && !plainOn && !(info.don && (donVoice || shoutOn)) && !forAlert && !hasEmote(text)) return;
          var rich = null;
          if ((chatOn || emojisOn) && opts.rich) { try { rich = richOf(el); } catch (e) { rich = null; } }
          var firstOfKind = false;
          if (isBang) {
            firstOfKind = lastCommand !== text.slice(0, 40);
            lastCommand = text.slice(0, 40);
          }
          if (info.id) {
            if (seenIds.indexOf(info.id) !== -1) return;
            seenIds.push(info.id);
            if (seenIds.length > 500) seenIds.shift();
          }
          var key = (info.user || '') + '|' + text + '|' + donKey(info) + '|' + (info.pics || '');
          var now = Date.now();
          if (recent[key] && now - recent[key] < DUPLICATE_MS) return;
          recent[key] = now;
          Object.keys(recent).forEach(function (k) { if (now - recent[k] > 10000) delete recent[k]; });
          info.text = text;
          var sentAt = Date.now();
          var out = { type: 'chat', platform: opts.platform, room: roomNow(), user: info.user || '', text: info.text, badges: info.badges || [], id: info.id || '',
            ts: { cs: seenAt, cw: sentAt, hv: document.visibilityState === 'visible' ? 0 : 1 } };
          if (rich) out.rich = rich;
          if (info.don) out.don = info.don;
          out.lid = token.slice(0, 8) + '-' + (++lineNo);
          rowLine.set(el, out.lid);
          safeSend(out);
          if (firstOfKind) report();
        }, opts.settleMs || SETTLE_MS);
      }

      function markExisting(root) {
        var existing = root.querySelectorAll(opts.messageSelector);
        for (var i = 0; i < existing.length; i++) {
          try { elSig.set(existing[i], sigOf(read(existing[i]))); } catch (e) { /* ignore */ }
        }
      }

      function onMutations(mutations) {
        if (Date.now() - boundAt < GRACE_MS) {
          // the chat history that loads at the start is not read, but it shows the structure of the rows
          try { structAdded(mutations); } catch (e) { /* only a description of the page */ }
          return;
        }
        for (var i = 0; i < mutations.length; i++) {
          if (opts.watchInside) {
            // Some chats (Kick) reuse a row for a new message instead of adding a new one.
            var t = mutations[i].target;
            var el = t && (t.nodeType === 1 ? t : t.parentElement);
            var row = el && el.closest ? el.closest(opts.messageSelector) : null;
            if (row) process(row);
          }
          var added = mutations[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var node = added[j];
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches(opts.messageSelector)) process(node);
            if (node.querySelectorAll) {
              var inner = node.querySelectorAll(opts.messageSelector);
              for (var k = 0; k < inner.length; k++) process(inner[k]);
            }
          }
        }
      }

      function attach(container) {
        if (observer) observer.disconnect();
        if (goneObserver) goneObserver.disconnect();
        observer = null;
        bound = container;
        if (bound) {
          boundAt = Date.now();
          if (!firstBind) {
            // The page replaced its chat list while we were running. What is already in the new
            // list is old; everything that arrives from now on is live, so no waiting period.
            boundAt = 0;
            markExisting(bound);
          }
          firstBind = false;
          observer = new MutationObserver(onMutations);
          observer.observe(bound, { childList: true, subtree: true, characterData: !!opts.watchInside });
          if (opts.deleted) {
            goneObserver = new MutationObserver(function (list) {
              list.forEach(function (m) {
                checkGone(m.target);
                for (var i = 0; i < (m.addedNodes || []).length; i++) checkGone(m.addedNodes[i]);
              });
            });
            goneObserver.observe(bound, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'is-deleted'] });
          }
          try { structExisting(bound); } catch (e) { /* only a description of the page */ }
        }
        report();
      }

      // Chat pages are single-page apps: keep checking that we are attached to the live list.
      timers.push(setInterval(function () {
        if (dead) return;
        if (root.getAttribute('data-vs-capture') !== token) { stop(); return; }
        if (bound && bound.isConnected) return; // still attached: nothing to look up
        var container = document.querySelector(opts.containerSelector);
        if (container === bound) return;
        attach(container);
      }, POLL_MS));

      timers.push(setInterval(function () { if (!dead) report(); }, HEARTBEAT_MS));
      timers.push(setInterval(function () {
        if (dead) return;
        // a quiet chat: send what was seen so far after 20 seconds
        if (!structReport.sent && structReport.rows && Date.now() - structReport.started > 20000) structSendReport();
        if (structOn && Date.now() - structLastFlush >= STRUCT_FLUSH_MS) { structLastFlush = Date.now(); structFlush(); }
      }, 10000));
      // The chat bot writes a line. Only the newest copy of this script answers, and only while the page still shows
      // the chat the line is meant for (a single-page site may have moved to another channel meanwhile).
      try {
        chrome.runtime.onMessage.addListener(function (msg, sender, respond) {
          if (!msg || msg.type !== 'botsend' || dead || root.getAttribute('data-vs-capture') !== token) return false;
          if (!opts.compose || !window.VSSend) respond({ ok: false, why: 'this page cannot be written to' });
          else if (!msg.room || roomNow() !== msg.room) respond({ ok: false, why: 'the page shows another chat now' });
          else window.VSSend.send(opts.compose, String(msg.text || '')).then(respond);
          return true;
        });
      } catch (e) { /* extension reloaded */ }
      // for the platform scripts: is this emote name one that has a sound clip?
      opts.isEmote = function (name) { return !!emoteNames[String(name || '').replace(/:/g, '').toLowerCase()]; };
      report();
    }
  };
})();
