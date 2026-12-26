/*
 * Settings page: the "Emojis" tab of 4. Soundbites + Emojis. The address, a preview with the mask editor drawn
 * over it, the settings, emote groups and own pictures. The settings live in the chat settings (chat.em) and are
 * saved with the Save button.
 */
(function () {
  'use strict';
  var E = window.VSEmoji, V = window.VSChat;
  var $ = function (i) { return document.getElementById(i); };
  var em = null, opts = {}, frame = null, layer = null, ready = false, timer = 0, fillControls = function () {};
  var tool = '', selected = -1, chatter = 0;

  var el = window.UIKit.el, button = window.UIKit.button, select = window.UIKit.select;
  function post(msg) { if (ready && frame && frame.contentWindow) frame.contentWindow.postMessage(msg, '*'); }
  function sendStyle() { post({ type: 'style', style: em.s }); }
  function paintPreset() { var p = $('emPreset'); if (p && em) p.value = em.s.preset || ''; }
  // a change by hand: the settings are no longer those of the preset
  function byHand() { em.s.preset = ''; paintPreset(); }
  function dirty() { document.dispatchEvent(new Event('vs-dirty', { bubbles: true })); clearTimeout(timer); timer = setTimeout(sendStyle, 200); }

  /* ------------------------------------------------------------------ the settings */
  var FIELDS = [
    ['Which emojis', true], ['unicode', 'Normal emojis typed in chat', 'tog'], ['platformEmotes', 'Emotes of the platforms (Rumble, Twitch, YouTube, Kick)', 'tog'],
    ['who', 'Who may', 'sel', E.WHO], ['allow', 'Only these (emojis or emote names; empty = all)', 'text'], ['block', 'Never these', 'text'],
    ['commandOn', 'A chat command fires a burst', 'tog'], ['command', 'The command', 'text'], ['commandSet', 'What it throws when no emoji follows it', 'text'],
    ['Movement', true], ['move', 'How they move', 'sel', E.MOVES], ['side', 'Gather on', 'sel', E.SIDES], ['point', 'Burst from', 'sel', E.SIDES.concat([['center', 'Middle']])],
    ['speed', 'Speed', 'range', E.RANGES.speed[0], E.RANGES.speed[1], 5, ' %'], ['life', 'How long they stay', 'range', E.RANGES.life[0], E.RANGES.life[1], 1, ' s'],
    ['Look', false], ['sizeMin', 'Smallest size', 'range', E.RANGES.sizeMin[0], E.RANGES.sizeMin[1], 4, ' px'], ['sizeMax', 'Largest size', 'range', E.RANGES.sizeMax[0], E.RANGES.sizeMax[1], 4, ' px'], ['grow', 'Bigger when many send the same one', 'tog'],
    ['spin', 'Spin', 'tog'], ['wobble', 'Wobble', 'tog'], ['pulse', 'Pulse', 'tog'], ['fade', 'Fade in and out', 'tog'], ['trail', 'Trail behind moving ones', 'tog'],
    ['opacity', 'Solidness', 'range', E.RANGES.opacity[0], E.RANGES.opacity[1], 5, ' %'], ['shadow', 'Shadow', 'tog'], ['outline', 'Border', 'range', E.RANGES.outline[0], E.RANGES.outline[1], 1, ' px'], ['outlineColor', 'Border colour', 'color'], ['glow', 'Glow', 'range', E.RANGES.glow[0], E.RANGES.glow[1], 1, ' px'], ['glowColor', 'Glow colour', 'color'],
    ['Areas', true], ['region', 'Where on the page', 'sel', E.REGIONS], ['edge', 'At the edge of a masked area', 'sel', E.EDGES],
    ['Amounts and timing', false], ['maxScreen', 'Most on screen', 'range', E.RANGES.maxScreen[0], E.RANGES.maxScreen[1], 5, ''],
    ['combo', 'Combo: many of the same one set off a burst', 'tog'], ['comboCount', 'How many make a combo', 'range', E.RANGES.comboCount[0], E.RANGES.comboCount[1], 1, ''], ['comboSeconds', 'Within', 'range', E.RANGES.comboSeconds[0], E.RANGES.comboSeconds[1], 1, ' s'],
    ['Events', false], ['onFollow', 'A follow sets off a burst (needs a platform connected in SimpleVoice OBS)', 'tog'], ['onSub', 'A subscription does', 'tog'], ['onRant', 'A rant or Super Chat does', 'tog'], ['onGift', 'Gifted subs do', 'tog'], ['eventCount', 'Emojis in a burst', 'range', E.RANGES.eventCount[0], E.RANGES.eventCount[1], 1, ''], ['eventSet', 'What an event throws', 'text']
  ];
  // the limits against spam are shown in 6. Behavior + Spamguard (tab Soundbites + Emojis)
  var LIMITS = [['Limits', true], ['perMessage', 'Most per message', 'range', E.RANGES.perMessage[0], E.RANGES.perMessage[1], 1, ''], ['perViewer', 'Most per viewer in 10 s (0 = no limit)', 'range', E.RANGES.perViewer[0], E.RANGES.perViewer[1], 1, ''], ['cooldown', 'Seconds a viewer waits (0 = none)', 'range', E.RANGES.cooldown[0], E.RANGES.cooldown[1], 1, ' s']];
  function build() {
    var o = {
      get: function (k) { return em.s[k]; },
      set: function (k, v) { em.s[k] = v; byHand(); dirty(); },
      maxLength: function () { return 600; },
      group: function (title, box) { if (title === 'Areas') box.appendChild(maskEditor()); }
    };
    var fillMain = window.UIKit.fields($('emControls'), FIELDS, o), fillLimits = window.UIKit.fields($('emLimits'), LIMITS, o);
    fillControls = function () { fillMain(); fillLimits(); };
  }

  /* ------------------------------------------------------------------ masks: shapes drawn over the preview */
  var maskSel = null, maskName = '';
  var HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  function mask() { return em.s.masks.filter(function (m) { return m.name === maskName; })[0] || em.s.masks[0] || null; }
  function newMask() {
    var n = 1;
    while (em.s.masks.some(function (m) { return m.name === 'Mask ' + n; })) n++;
    var m = { name: 'Mask ' + n, shapes: [] };
    em.s.masks.push(m); maskName = m.name;
    if (!em.s.mask) em.s.mask = m.name;
    return m;
  }
  function maskEditor() {
    var box = el('div', 'emMasks');
    var row = el('div', 'cmSwitches');
    maskSel = el('select');
    maskSel.addEventListener('change', function () { maskName = maskSel.value; selected = -1; paintMasks(); });
    row.append(el('span', '', 'Mask'), maskSel,
      button('New', function () { if (em.s.masks.length >= 8) return; newMask(); selected = -1; paintMasks(); dirty(); }),
      button('Rename', function () { var m = mask(); if (!m) return; var v = (prompt('Name of the mask', m.name) || '').trim().slice(0, 24); if (!v || em.s.masks.some(function (x) { return x !== m && x.name === v; })) return; if (em.s.mask === m.name) em.s.mask = v; em.s.groups.forEach(function (g) { if (g.mask === m.name) g.mask = v; }); m.name = v; maskName = v; paintMasks(); groupsDraw(); dirty(); }),
      button('Delete', function () { var m = mask(); if (!m || !confirm('Delete the mask "' + m.name + '"?')) return; em.s.masks = em.s.masks.filter(function (x) { return x !== m; }); if (em.s.mask === m.name) em.s.mask = em.s.masks.length ? em.s.masks[0].name : ''; em.s.groups.forEach(function (g) { if (g.mask === m.name) delete g.mask; }); maskName = ''; selected = -1; paintMasks(); groupsDraw(); dirty(); }),
      button('Use on the emoji address', function () { var m = mask(); if (m) { em.s.mask = m.name; paintMasks(); dirty(); } }, 'The mask this overlay address uses'));
    var tools = el('div', 'cmSwitches emTools');
    [['block-rect', 'Draw keep-out box'], ['block-ellipse', 'Draw keep-out oval'], ['allow-rect', 'Draw allowed box'], ['allow-ellipse', 'Draw allowed oval']].forEach(function (t) {
      var b = button(t[1], function () { tool = tool === t[0] ? '' : t[0]; paintMasks(); });
      b.dataset.tool = t[0];
      tools.appendChild(b);
    });
    tools.appendChild(button('Delete shape', function () { var m = mask(); if (m && selected >= 0) { m.shapes.splice(selected, 1); selected = -1; paintMasks(); dirty(); } }));
    box.append(row, tools, el('div', 'note', 'Choose a drawing button and drag on the preview. Drag a shape to move it; drag any corner or side to resize it. Red keeps emojis out; green: they only show inside. A different mask per scene: add &mask=NAME to a copy of the address.'));
    return box;
  }
  function paintMasks() {
    if (!maskSel || !layer) return;
    var m = mask();
    if (m) maskName = m.name;
    maskSel.textContent = '';
    if (!em.s.masks.length) { var none = el('option', '', 'none yet: just draw'); none.value = ''; maskSel.appendChild(none); }
    em.s.masks.forEach(function (x) { var o = el('option', '', x.name + (x.name === em.s.mask ? ' (in use)' : '')); o.value = x.name; maskSel.appendChild(o); });
    maskSel.value = m ? m.name : '';
    document.querySelectorAll('.emTools button[data-tool]').forEach(function (b) { b.classList.toggle('on', b.dataset.tool === tool); });
    layer.classList.toggle('drawing', !!tool);
    layer.textContent = '';
    (m ? m.shapes : []).forEach(function (s, i) {
      var d = el('div', 'emShape ' + s.m + (s.t === 'ellipse' ? ' oval' : '') + (i === selected ? ' sel' : ''));
      d.style.cssText = 'left:' + s.x + '%;top:' + s.y + '%;width:' + s.w + '%;height:' + s.h + '%';
      HANDLES.forEach(function (h) { var g = el('i', 'h-' + h); g.dataset.h = h; d.appendChild(g); });
      d.addEventListener('pointerdown', function (ev) { if (tool) return; ev.preventDefault(); ev.stopPropagation(); selected = i; drag(ev, s, ev.target.dataset.h || 'move'); });
      layer.appendChild(d);
    });
  }
  function drag(ev, s, how) {
    var r = layer.getBoundingClientRect(), x0 = ev.clientX, y0 = ev.clientY, sx = s.x, sy = s.y, sw = s.w, sh = s.h;
    var clamp = function (v, lo, hi) { return Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10; };
    function mv(e) {
      var dx = (e.clientX - x0) / r.width * 100, dy = (e.clientY - y0) / r.height * 100;
      if (how === 'move') { s.x = clamp(sx + dx, 0, 100 - s.w); s.y = clamp(sy + dy, 0, 100 - s.h); }
      else if (how !== 'draw') {
        // a corner or side handle: only its own edges move
        if (how.indexOf('w') !== -1) { s.x = clamp(sx + dx, 0, sx + sw - 2); s.w = clamp(sx + sw - s.x, 2, 100); }
        if (how.indexOf('e') !== -1) s.w = clamp(sw + dx, 2, 100 - sx);
        if (how.indexOf('n') !== -1) { s.y = clamp(sy + dy, 0, sy + sh - 2); s.h = clamp(sy + sh - s.y, 2, 100); }
        if (how.indexOf('s') !== -1) s.h = clamp(sh + dy, 2, 100 - sy);
      } else { var x1 = clamp(sx + dx, 0, 100), y1 = clamp(sy + dy, 0, 100); s.x = Math.min(sx, x1); s.y = Math.min(sy, y1); s.w = Math.abs(x1 - sx); s.h = Math.abs(y1 - sy); }
      paintMasks();
    }
    function up() {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (how === 'draw') {
        if (s.w < 2 || s.h < 2) { mask().shapes.pop(); selected = -1; }
        tool = ''; // one shape per click: it is selected at once and can be moved and resized
      }
      paintMasks(); dirty();
    }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    paintMasks();
  }
  function startDraw(ev) {
    if (!tool) { selected = -1; paintMasks(); return; }
    ev.preventDefault();
    var m = mask() || newMask();
    if (m.shapes.length >= 20) return;
    var r = layer.getBoundingClientRect(), p = tool.split('-');
    var s = { t: p[1], m: p[0], x: Math.round((ev.clientX - r.left) / r.width * 1000) / 10, y: Math.round((ev.clientY - r.top) / r.height * 1000) / 10, w: 0, h: 0 };
    m.shapes.push(s); selected = m.shapes.length - 1;
    drag(ev, s, 'draw');
  }

  /* ------------------------------------------------------------------ groups and own pictures */
  function groupsDraw() {
    var host = $('emGroups');
    host.textContent = '';
    em.s.groups.forEach(function (g, i) {
      var card = el('div', 'emGroup');
      var head = el('div', 'cmSwitches');
      var name = el('input'); name.type = 'text'; name.maxLength = 24; name.value = g.name; name.addEventListener('input', function () { g.name = name.value; dirty(); });
      var up = button('▲', function () { em.s.groups.splice(i - 1, 0, em.s.groups.splice(i, 1)[0]); groupsDraw(); dirty(); }, 'Higher: wins when an emote is in two groups');
      up.disabled = i === 0;
      head.append(name, up, button('Delete group', function () { em.s.groups.splice(i, 1); groupsDraw(); dirty(); }));
      var emotes = el('input'); emotes.type = 'text'; emotes.maxLength = 600; emotes.value = g.emotes; emotes.placeholder = 'The emojis and emote names of this group, for example 🔥 🚀 r+smile';
      emotes.addEventListener('input', function () { g.emotes = emotes.value; dirty(); });
      var grid = el('div', 'emGrid');
      var same = [['', 'As in general']];
      function row(label, control) { var l = el('label', 'cmRow'); l.append(el('span', '', label), control); grid.appendChild(l); }
      function set(k) { return function (v) { if (v === '') delete g[k]; else g[k] = k === 'spin' ? v === '1' : k === 'glow' ? parseFloat(v) : v; dirty(); }; }
      row('Movement', select(same.concat(E.MOVES), g.move || '', set('move')));
      row('Who may', select(same.concat(E.WHO), g.who || '', set('who')));
      row('Spin', select(same.concat([['1', 'Yes'], ['0', 'No']]), g.spin === undefined ? '' : g.spin ? '1' : '0', set('spin')));
      row('Mask', select(same.concat(em.s.masks.map(function (m) { return [m.name, m.name]; })), g.mask || '', set('mask')));
      [['sizeMin', 'Smallest size (px)'], ['sizeMax', 'Largest size (px)'], ['speed', 'Speed (%)'], ['life', 'Stays (s)'], ['glow', 'Glow (px)']].forEach(function (f) {
        var n = el('input'); n.type = 'number'; n.min = E.RANGES[f[0]][0]; n.max = E.RANGES[f[0]][1]; n.value = g[f[0]] === undefined ? '' : g[f[0]]; n.placeholder = 'as in general';
        n.addEventListener('input', function () { if (n.value === '') delete g[f[0]]; else g[f[0]] = parseFloat(n.value); dirty(); });
        row(f[1], n);
      });
      card.append(head, emotes, grid);
      host.appendChild(card);
    });
    if (!em.s.groups.length) host.appendChild(el('div', 'note', 'No group. Every emoji behaves as set above.'));
  }
  function ownDraw() {
    var host = $('emOwn');
    host.textContent = '';
    em.s.own.forEach(function (o, i) {
      var c = el('div', 'emPic'), img = el('img'); img.src = o.data; img.alt = o.name;
      c.append(img, el('span', '', ':' + o.name + ':'), button('×', function () { em.s.own.splice(i, 1); ownDraw(); dirty(); }, 'Remove'));
      host.appendChild(c);
    });
    if (!em.s.own.length) host.appendChild(el('div', 'note', 'No own picture. A small PNG, GIF, WebP or JPG (up to 60 KB) is written in chat as :name:.'));
  }
  function addOwn(file) {
    var st = $('emStat');
    function say(t) { st.textContent = t; st.className = 'status bad'; }
    if (!file) return;
    if (!/^image\/(png|gif|webp|jpeg)$/.test(file.type) || file.size > 60 * 1024) return say('Use a PNG, GIF, WebP or JPG of at most 60 KB.');
    var name = file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 24) || 'emoji' + (em.s.own.length + 1);
    var r = new FileReader();
    r.onload = function () {
      var next = em.s.own.filter(function (o) { return o.name !== name; }).concat([{ name: name, data: r.result }]);
      var clean = E.sanitizeStyle({ own: next }).own;
      if (clean.length < next.length) return say('No room for more pictures: remove one first.');
      em.s.own = clean; ownDraw(); dirty();
      st.textContent = 'Added :' + name + ':'; st.className = 'status good';
    };
    r.readAsDataURL(file);
  }

  /* ------------------------------------------------------------------ test */
  function demo() {
    var some = ['🔥', '😂', '❤️', '🎉', '👍', '🚀', '⭐', '😎'];
    em.s.groups.forEach(function (g) { some = some.concat(E.emojisIn(g.emotes)); });
    var list = [];
    for (var i = 0; i < 6; i++) list.push({ platform: 'rumble', user: 'Viewer' + (++chatter), roles: ['moderator'], emotes: [{ c: some[Math.floor(Math.random() * some.length)] }] });
    em.s.own.forEach(function (o) { list.push({ platform: 'rumble', user: 'Viewer' + (++chatter), roles: ['moderator'], words: [o.name] }); });
    return list;
  }
  function tell(action, items) {
    chrome.runtime.sendMessage({ type: 'emoji', action: action, items: items }, function (res) {
      void chrome.runtime.lastError;
      var e = $('emStat');
      e.textContent = !res || !res.ok ? (res && res.error) || 'It did not work.' : action === 'clear' ? 'Cleared.' : res.listeners ? 'Sent to OBS.' : 'Shown in the preview. OBS has no emoji page open.';
      e.className = 'status ' + (res && res.ok ? 'good' : 'bad');
    });
  }

  /* ------------------------------------------------------------------ start */
  function paintAddress() {
    if (!em) return;
    var url = String(opts.relayUrl ? opts.relayUrl() : '').replace(/\/+$/, '') + '/emoji/emoji.html?id=' + encodeURIComponent(em.id);
    $('emUrl').value = url;
    var line = document.querySelector('.urlLine[data-which="chat-emoji"]');
    if (line) { line.querySelector('input').value = url; line.querySelector('.ucopy').disabled = !em.id; line.classList.toggle('off', !em.on); }
  }
  function copy(input) { window.UIKit.copy(input.value, function () { if (opts.status) opts.status('Emoji address copied. Add it in OBS as a Browser Source, width and height = your canvas.', 'good'); $('emStat').textContent = 'Address copied.'; $('emStat').className = 'status good'; }); }

  function init(o) {
    opts = o || {};
    build();
    var preview = window.UIKit.stage($('emPreview'), { cls: 'emStage', title: 'Emoji preview', src: 'emoji/emoji.html?preview=1', width: 1920, height: 1080, onload: function () { ready = true; if (em) sendStyle(); } });
    frame = preview.frame;
    layer = el('div', 'emLayer');
    layer.addEventListener('pointerdown', startDraw);
    preview.box.appendChild(layer);
    $('emOn').addEventListener('change', function () { em.on = $('emOn').checked; paintAddress(); dirty(); });
    $('emGlobal').addEventListener('change', function () { em.global = $('emGlobal').checked; dirty(); });
    $('emCopy').addEventListener('click', function () { copy($('emUrl')); });
    var line = document.querySelector('.urlLine[data-which="chat-emoji"]');
    if (line) line.querySelector('.ucopy').addEventListener('click', function () { copy(line.querySelector('input')); });
    $('emTest').addEventListener('click', function () { var list = demo(); sendStyle(); list.forEach(function (m) { post({ type: 'chat', msg: m }); }); tell('test', list); });
    $('emTestEvent').addEventListener('click', function () { var m = { platform: 'rumble', user: 'Viewer' + (++chatter), kind: 'tip', roles: [], emotes: [] }; post({ type: 'chat', msg: m }); tell('test', [m]); });
    $('emClear').addEventListener('click', function () { post({ type: 'clear' }); tell('clear'); });
    $('emAddGroup').addEventListener('click', function () { if (em.s.groups.length >= 12) return; em.s.groups.push({ name: 'Group ' + (em.s.groups.length + 1), emotes: '' }); groupsDraw(); dirty(); });
    $('emFile').addEventListener('change', function () { addOwn($('emFile').files[0]); $('emFile').value = ''; });
    var preset = $('emPreset');
    Object.keys(E.PRESETS).forEach(function (k) { var o2 = el('option', '', E.PRESETS[k].name); o2.value = k; preset.appendChild(o2); });
    preset.addEventListener('change', function () {
      if (!E.PRESETS[preset.value]) return;
      em.s = E.sanitizeStyle(Object.assign({}, em.s, E.PRESETS[preset.value].s, { preset: preset.value }));
      paint(); post({ type: 'clear' }); dirty();
    });
  }

  function paint() { fillControls(); paintPreset(); paintMasks(); groupsDraw(); ownDraw(); }

  function fill(chat) {
    em = chat.em;
    if (!em.id) em.id = 'emoji' + V.randomControlKey();
    $('emOn').checked = em.on; $('emGlobal').checked = em.global;
    maskName = em.s.mask; selected = -1; tool = '';
    paint(); paintAddress(); sendStyle();
  }

  window.EmojiUI = { init: init, fill: fill, repaintAddress: paintAddress };
})();
