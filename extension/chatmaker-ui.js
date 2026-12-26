/*
 * Settings page "2. Chatmaker": the controls are made from VSChat.FIELDS (lib/chatmaker.js), so a new option is one entry there.
 * Parts: switches, live preview (the real chat page in a frame), tabs Presets / Lines / Look / Motion / Donations / Filters,
 * and the OBS address row in section 1. options.js calls ChatmakerUI.fill(cfg.chat) and ChatmakerUI.collect().
 */
(function () {
  'use strict';
  var V = window.VSChat;
  var $ = function (id) { return document.getElementById(id); };
  var chat = V.sanitizeChat({});
  var state = chat.s;
  var ctls = {};           // field key -> { row, get, set }
  var previewReady = false, timer = 0, relayGetter = function () { return ''; };
  var lastMine = '';   // the own preset that was chosen last: "Save preset as…" offers its name again
  var opt = {};

  var el = window.UIKit.el;

  // ---------------------------------------------------------------- one control per field
  function makeControl(f) {
    var row = el('div', 'cmRow'), lab = el('label', 'cmLab', f.label), box = el('div', 'cmCtl'), get, set, input;
    lab.style.margin = '0'; lab.style.fontWeight = '500';
    if (f.t === 'sel') {
      input = el('select');
      f.o.forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; input.appendChild(op); });
      get = function () { return input.value; }; set = function (v) { input.value = String(v); };
      input.addEventListener('change', function () { changed(f.k, get()); });
      box.appendChild(input);
    } else if (f.t === 'range') {
      input = el('input'); input.type = 'range'; input.min = f.min; input.max = f.max; input.step = f.step;
      var out = el('output', 'cmOut');
      var show = function () { out.textContent = input.value + (f.unit || ''); };
      get = function () { return parseFloat(input.value); }; set = function (v) { input.value = v; show(); };
      input.addEventListener('input', function () { show(); changed(f.k, get()); });
      box.appendChild(input); box.appendChild(out);
      if (f.k === 'sndVol' || f.k === 'donVol') {
        var tb = el('button', 'secondary', 'Play'); tb.type = 'button'; tb.title = 'Play the sound once, here in the preview';
        tb.addEventListener('click', function () { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ type: f.k === 'donVol' ? 'donsound' : 'sound' }, '*'); });
        box.appendChild(tb);
      }
    } else if (f.t === 'num') {
      input = el('input'); input.type = 'number'; input.min = f.min; input.max = f.max; input.step = f.step; input.style.width = '7em';
      get = function () { return parseFloat(input.value); }; set = function (v) { input.value = v; };
      input.addEventListener('input', function () { if (input.value !== '') changed(f.k, get()); });
      box.appendChild(input);
    } else if (f.t === 'text') {
      input = el('input'); input.type = 'text'; if (f.ph) input.placeholder = f.ph; input.spellcheck = false;
      get = function () { return input.value; }; set = function (v) { input.value = v; };
      input.addEventListener('input', function () { changed(f.k, get()); });
      box.appendChild(input);
    } else if (f.t === 'color') {
      input = el('input'); input.type = 'color';
      var auto = el('input'); auto.type = 'checkbox';
      var al = el('label', 'inline cmAuto'); al.style.margin = '0'; al.style.fontWeight = '400';
      al.appendChild(auto); al.appendChild(document.createTextNode(f.k === 'nameFixed' ? '' : 'theme default'));
      if (f.noAuto) al.style.display = 'none';
      get = function () { return auto.checked ? '' : input.value; };
      set = function (v) { auto.checked = !v && !f.noAuto; if (v) input.value = v; };
      input.addEventListener('input', function () { auto.checked = false; changed(f.k, get()); });
      auto.addEventListener('change', function () { changed(f.k, get()); });
      box.appendChild(input); box.appendChild(al);
    } else if (f.t === 'data') { // an own sound: any audio file, made small (mono, 11 kHz, 8 bit, at most 0.6 s) so it fits in the look
      input = el('input'); input.type = 'file'; input.accept = 'audio/*';
      var note = el('span', 'cmOut'), rm = el('button', 'secondary', 'Remove'); rm.type = 'button';
      get = function () { return state[f.k] || ''; };
      set = function (v) { note.textContent = v ? 'Sound loaded (' + Math.round(v.length * 0.75 / 100) / 10 + ' KB)' : 'No file'; rm.hidden = !v; };
      input.addEventListener('change', function () {
        var file = input.files && input.files[0]; if (!file) return;
        note.textContent = 'Converting...';
        toSmallWav(file).then(function (d) { set(d); changed(f.k, d); }, function () { note.textContent = 'This file could not be read as audio.'; });
        input.value = '';
      });
      rm.addEventListener('click', function () { set(''); changed(f.k, ''); });
      box.appendChild(input); box.appendChild(note); box.appendChild(rm);
    } else { // tog
      input = el('input'); input.type = 'checkbox';
      get = function () { return input.checked; }; set = function (v) { input.checked = !!v; };
      input.addEventListener('change', function () { changed(f.k, get()); });
      box.appendChild(input);
    }
    row.appendChild(lab); row.appendChild(box);
    return { row: row, get: get, set: set, f: f };
  }

  function changed(k, v) {
    state[k] = v;
    if (k === 'av') state.rows = V.cleanRows(state.rows, state.av), rowsUI.render();
    chat.preset = 'custom';
    refresh();
  }

  function visibility() {
    Object.keys(ctls).forEach(function (k) {
      var c = ctls[k]; c.row.hidden = !!(c.f.show && !c.f.show(state));
    });
    // a group with nothing visible disappears
    document.querySelectorAll('#cmBody .cmGroup').forEach(function (g) {
      g.hidden = !g.querySelector('.cmRow:not([hidden])');
    });
  }

  // ---------------------------------------------------------------- lines builder (drag the pieces where you want them)
  var rowsUI = (function () {
    var host = null, dragName = null;
    var SEC_NAMES = { l: 'Left', c: 'Center', r: 'Right' };
    // For the editor every line has its three sections filled; a line not arranged yet shows in the chat's alignment.
    function home() { return { left: 'l', center: 'c', right: 'r' }[state.align] || 'l'; }
    function parsed() {
      return V.parseRows(V.cleanRows(state.rows, state.av)).map(function (r) {
        if (r.auto && home() !== 'l') { r[home()] = r.l; r.l = []; }
        return r;
      });
    }
    function commit(rows) {
      state.rows = V.cleanRows(V.rowsToString(rows), state.av);
      chat.preset = 'custom';
      render(); refresh();
    }
    function remove(rows, name) { rows.forEach(function (r) { V.SECTIONS.forEach(function (k) { r[k] = r[k].filter(function (n) { return n !== name; }); }); }); }
    // the user put something into a section: from now on this line stays as arranged
    function put(rows, ri, key, name, at) {
      remove(rows, name);
      var sec = rows[ri][key];
      sec.splice(at === undefined ? sec.length : at, 0, name);
      rows[ri].auto = false;
      commit(rows);
    }
    // top / middle / bottom of one item
    function vert(name) {
      var box = el('span', 'cmV');
      [['top', 'T', 'Top'], ['middle', 'M', 'Middle'], ['bottom', 'B', 'Bottom']].forEach(function (a) {
        var b = el('button', 'cmMini' + (state['v_' + name] === a[0] ? ' on' : ''), a[1]);
        b.type = 'button'; b.title = V.ELEMENT_NAMES[name] + ': ' + a[2];
        b.addEventListener('click', function () { state['v_' + name] = a[0]; chat.preset = 'custom'; render(); refresh(); });
        box.appendChild(b);
      });
      return box;
    }
    function placeRow() {
      var row = el('div', 'cmPlace'), sel = el('select');
      row.appendChild(el('span', 'cmNo', ''));
      row.appendChild(el('span', '', 'Avatar'));
      V.FIELDS.filter(function (f) { return f.k === 'av'; })[0].o.forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; sel.appendChild(op); });
      sel.value = state.av;
      sel.addEventListener('change', function () { changed('av', sel.value); });
      row.appendChild(sel);
      if (state.av === 'left' || state.av === 'right') { row.appendChild(el('span', 'cmHint', 'in the whole box:')); row.appendChild(vert('avatar')); }
      return row;
    }
    function chip(name, ri, key, ci, rows) {
      var c = el('span', 'cmChip'); c.draggable = true; c.dataset.name = name;
      var l = el('button', 'cmMini', '\u2039'), r = el('button', 'cmMini', '\u203A');
      l.type = r.type = 'button'; l.title = 'Move left'; r.title = 'Move right';
      c.appendChild(l); c.appendChild(el('span', '', V.ELEMENT_NAMES[name])); c.appendChild(r);
      var vb = vert(name); c.appendChild(vb);
      var x = null;
      if (name !== 'text' && name !== 'amount') { x = el('button', 'cmMini', '\u00D7'); x.type = 'button'; x.title = 'Hide'; vb.appendChild(x); }
      // one step: within the section, then into the next section, then into the line above or below
      function move(d) {
        var sec = rows[ri][key], j = ci + d, s = V.SECTIONS.indexOf(key) + d;
        if (j >= 0 && j < sec.length) { sec.splice(ci, 1); sec.splice(j, 0, name); commit(rows); }
        else if (s >= 0 && s < 3) put(rows, ri, V.SECTIONS[s], name, d > 0 ? 0 : undefined);
        else if (rows[ri + d]) put(rows, ri + d, d > 0 ? 'l' : 'r', name, d > 0 ? 0 : undefined);
      }
      l.addEventListener('click', function () { move(-1); }); r.addEventListener('click', function () { move(1); });
      if (x) x.addEventListener('click', function () { if (name === 'avatar') state.av = 'off'; remove(rows, name); commit(rows); });
      c.addEventListener('dragstart', function (e) { dragName = name; e.dataTransfer.setData('text/plain', name); e.dataTransfer.effectAllowed = 'move'; c.classList.add('drag'); });
      c.addEventListener('dragend', function () { dragName = null; c.classList.remove('drag'); });
      c.addEventListener('dragover', function (e) { if (dragName && dragName !== name) { e.preventDefault(); e.stopPropagation(); c.classList.add('over'); } });
      c.addEventListener('dragleave', function () { c.classList.remove('over'); });
      c.addEventListener('drop', function (e) {
        e.preventDefault(); e.stopPropagation(); c.classList.remove('over');
        if (!dragName || dragName === name) return;
        var dn = dragName, after = e.clientX > c.getBoundingClientRect().left + c.offsetWidth / 2;
        var others = rows[ri][key].filter(function (n) { return n !== dn; });
        put(rows, ri, key, dn, others.indexOf(name) + (after ? 1 : 0));
      });
      return c;
    }
    function dropZone(z, onDrop) {
      z.addEventListener('dragover', function (e) { if (dragName) { e.preventDefault(); z.classList.add('over'); } });
      z.addEventListener('dragleave', function () { z.classList.remove('over'); });
      z.addEventListener('drop', function (e) { e.preventDefault(); z.classList.remove('over'); if (dragName) onDrop(dragName); });
    }
    function render() {
      if (!host) return;
      host.textContent = '';
      host.appendChild(placeRow());
      var rows = parsed(), used = {};
      rows.forEach(function (r, ri) {
        var line = el('div', 'cmLine');
        line.appendChild(el('span', 'cmNo', String(ri + 1)));
        var secs = el('div', 'cmSecs');
        V.SECTIONS.forEach(function (key) {
          var sec = el('div', 'cmSec'); sec.dataset.sec = key; sec.title = SEC_NAMES[key] + ' section of line ' + (ri + 1);
          sec.appendChild(el('span', 'cmSecName', key.toUpperCase()));
          r[key].forEach(function (n, ci) { used[n] = 1; sec.appendChild(chip(n, ri, key, ci, rows)); });
          dropZone(sec, function (dn) { put(rows, ri, key, dn); });
          secs.appendChild(sec);
        });
        line.appendChild(secs);
        host.appendChild(line);
      });
      // a new line starts unarranged
      function newLine(all, name) { remove(all, name); all.push({ auto: true, l: [], c: [], r: [] }); all[all.length - 1][home()].push(name); commit(all); }
      var pool = el('div', 'cmPool'), free = V.ELEMENTS.filter(function (n) { return !used[n] && (n !== 'avatar' || state.av === 'off'); });
      pool.appendChild(el('span', 'cmHint', free.length ? 'Hidden (click to add as a new line, or drag into a section):' : 'Everything is shown. Drag a piece into another section or line, or onto the empty line below.'));
      free.forEach(function (n) {
        var b = el('button', 'cmChip pool', V.ELEMENT_NAMES[n]); b.type = 'button'; b.draggable = true;
        b.addEventListener('click', function () { if (n === 'avatar') state.av = 'row'; newLine(parsed(), n); });
        b.addEventListener('dragstart', function (e) { dragName = n; e.dataTransfer.setData('text/plain', n); });
        b.addEventListener('dragend', function () { dragName = null; });
        pool.appendChild(b);
      });
      var nl = el('div', 'cmNew', '+ new line (drop here)');
      dropZone(nl, function (dn) { newLine(rows, dn); });
      host.appendChild(nl); host.appendChild(pool);
    }
    return { mount: function (h) { host = h; render(); }, render: render };
  })();

  // ---------------------------------------------------------------- an own sound: any audio file to a tiny WAV (about 6.6 KB)
  function toSmallWav(file) {
    var RATE = 11025, MAX = Math.floor(RATE * 0.6);
    return file.arrayBuffer().then(function (buf) {
      var A = window.AudioContext || window.webkitAudioContext, c = new A();
      return c.decodeAudioData(buf).then(function (b) { c.close(); return b; });
    }).then(function (b) {
      var n = Math.min(MAX, Math.ceil(b.duration * RATE)), oc = new OfflineAudioContext(1, Math.max(1, n), RATE), src = oc.createBufferSource();
      src.buffer = b; src.connect(oc.destination); src.start(0);
      return oc.startRendering();
    }).then(function (r) {
      var x = r.getChannelData(0), n = x.length, peak = 0, i;
      for (i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
      var k = peak > 0 ? 0.95 / peak : 1, fade = Math.min(n, 55), out = new Uint8Array(44 + n), dv = new DataView(out.buffer);
      var w = function (o, t) { for (var j = 0; j < t.length; j++) out[o + j] = t.charCodeAt(j); };
      w(0, 'RIFF'); dv.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
      dv.setUint32(24, RATE, true); dv.setUint32(28, RATE, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, 'data'); dv.setUint32(40, n, true);
      for (i = 0; i < n; i++) { var v = x[i] * k * (i >= n - fade ? (n - i) / fade : 1); out[44 + i] = Math.max(0, Math.min(255, Math.round(128 + v * 127))); }
      var bin = ''; for (i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
      return 'data:audio/wav;base64,' + btoa(bin);
    });
  }

  // ---------------------------------------------------------------- tabs made from the fields
  // Shown in 6. Behavior + Spamguard (tab Names + words) instead of the Filters tab; "ignore" is merged into the
  // extension's one list of ignored names, which are dropped before they reach the overlay.
  var SPAMGUARD = { ignore: true, block: true };
  function buildSpamguard() {
    var host = $('cmSpamHost');
    host.textContent = '';
    V.FIELDS.filter(function (f) { return f.k === 'block'; }).forEach(function (f) { var c = ctls[f.k] = makeControl(f); host.appendChild(c.row); });
  }
  function buildTab(pane, tab, intro) {
    pane.textContent = '';
    if (intro) pane.appendChild(intro);
    var groups = {};
    V.FIELDS.filter(function (f) { return f.tab === tab && f.t !== 'rows' && !f.inRows && !SPAMGUARD[f.k]; }).forEach(function (f) {
      var c = ctls[f.k] = makeControl(f), host = pane;
      if (f.group) {
        if (!groups[f.group]) {
          var d = el('details', 'cmGroup'); d.appendChild(el('summary', '', f.group));
          var inner = el('div', 'cmGrid'); d.appendChild(inner); groups[f.group] = inner; pane.appendChild(d);
          if (['Alignment', 'Avatar', 'Animation', 'How long', 'Sound', 'Donation sound', 'Amount range 1'].indexOf(f.group) !== -1) d.open = true;
        }
        host = groups[f.group];
      } else {
        if (!groups['']) { groups[''] = el('div', 'cmGrid'); pane.appendChild(groups['']); }
        host = groups[''];
      }
      host.appendChild(c.row);
    });
  }

  // ---------------------------------------------------------------- preview (the real chat page in a frame)
  var SIZES = [['1920x1080', 'OBS source 1920 x 1080'], ['1280x720', '1280 x 720'], ['600x1080', '600 x 1080 (tall)'], ['400x800', '400 x 800 (narrow)'], ['1920x300', '1920 x 300 (bar)'], ['custom', 'Custom size...']];
  var frame, wrap, sizeSel, previewBg, custW, custH;
  function fitPreview() {
    var w, h, p = sizeSel.value === 'custom' ? [custW.value, custH.value] : sizeSel.value.split('x'), stage = wrap.parentNode;
    // the preview fills the room it has, whatever its shape; the chosen size is shown inside it
    var availW = (stage.clientWidth || 800) - 14, availH = (stage.clientHeight || 244) - 14;
    w = Math.max(100, Math.min(8000, +p[0] || 1920)); h = Math.max(100, Math.min(8000, +p[1] || 300));
    var k = Math.max(0.02, Math.min(availW / w, availH / h));
    wrap.style.width = Math.round(w * k) + 'px'; wrap.style.height = Math.round(h * k) + 'px';
    frame.style.width = w + 'px'; frame.style.height = h + 'px'; frame.style.transform = 'scale(' + k + ')';
  }
  function maxChars() { var f = $('maxChars'); return (f && parseInt(f.value, 10)) || 190; }
  function sendStyle() {
    if (!previewReady || !frame.contentWindow) return;
    frame.contentWindow.postMessage({ type: 'style', s: state }, '*');
    frame.contentWindow.postMessage({ type: 'demo', on: true, rate: 1500, max: maxChars() }, '*');
  }
  function buildPreview(host) {
    var bar = el('div', 'cmPrevBar');
    sizeSel = el('select'); SIZES.forEach(function (s) { var o = el('option', '', s[1]); o.value = s[0]; sizeSel.appendChild(o); });
    sizeSel.value = '1280x720'; sizeSel.title = 'The size of your OBS Browser Source';
    custW = el('input'); custW.type = 'number'; custW.value = 1920; custH = el('input'); custH.type = 'number'; custH.value = 300;
    [custW, custH].forEach(function (i) { i.min = 100; i.max = 8000; i.step = 10; i.style.width = '5.5em'; i.hidden = true; i.addEventListener('input', fitPreview); });
    custW.title = 'Width in pixels'; custH.title = 'Height in pixels';
    previewBg = el('select'); [['dark', 'Dark'], ['light', 'Light'], ['green', 'Green'], ['check', 'Checkered']].forEach(function (s) { var o = el('option', '', s[1]); o.value = s[0]; previewBg.appendChild(o); });
    previewBg.title = 'Background behind the preview (OBS shows your scene there)';
    var more = el('button', 'small', 'More chat'); more.type = 'button'; more.title = 'Adds a few demo lines';
    more.addEventListener('click', sendStyle);
    var tab = el('button', 'small', 'Open in a tab'); tab.type = 'button'; tab.title = 'Opens the chat page in a browser tab with demo lines';
    tab.addEventListener('click', function () { window.open(chrome.runtime.getURL('chat/chat.html?demo=1&max=' + maxChars() + '&c=' + V.encodeStyle(state)), '_blank'); });
    bar.appendChild(sizeSel); bar.appendChild(custW); bar.appendChild(custH); bar.appendChild(previewBg); bar.appendChild(more); bar.appendChild(tab);
    var stage = el('div', 'cmStage bg-dark'); wrap = el('div', 'cmWrap'); frame = el('iframe'); frame.title = 'Chat preview'; frame.src = 'chat/chat.html';
    frame.addEventListener('load', function () { previewReady = true; sendStyle(); });
    wrap.appendChild(frame); stage.appendChild(wrap);
    sizeSel.addEventListener('change', function () { custW.hidden = custH.hidden = sizeSel.value !== 'custom'; fitPreview(); });
    previewBg.addEventListener('change', function () { stage.className = 'cmStage bg-' + previewBg.value; });
    host.appendChild(bar); host.appendChild(stage);
    window.addEventListener('resize', fitPreview);
    if (window.ResizeObserver) new ResizeObserver(function () { requestAnimationFrame(fitPreview); }).observe(stage);
    fitPreview();
  }

  // ---------------------------------------------------------------- presets gallery
  function applyPreset(id) {
    var s = V.applyPresetTo(state, chat, id);
    if (!s) return;
    Object.keys(state).forEach(function (k) { delete state[k]; });
    Object.assign(state, s);
    chat.preset = id;
    lastMine = id.indexOf('my-') === 0 ? id : '';
    syncControls(); rowsUI.render(); refresh();
    markPreset();
  }
  function markPreset() {
    document.querySelectorAll('#cmPresets .cmCard').forEach(function (c) { c.classList.toggle('cur', c.dataset.id === chat.preset); });
  }
  var shotWatch = null;
  function card(id, name, desc, style) {
    var c = el('div', 'cmCard'); c.dataset.id = id; c.tabIndex = 0; c.setAttribute('role', 'button');
    var shot = el('div', 'cmShot'); shot.dataset.src = 'chat/chat.html?demo=1&rate=900&c=' + V.encodeStyle(style);
    c.appendChild(shot); c.appendChild(el('b', '', name)); c.appendChild(el('small', '', desc));
    c.addEventListener('click', function () { applyPreset(id); });
    c.addEventListener('keydown', function (e) { if (e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); applyPreset(id); } });
    if (shotWatch) shotWatch.observe(shot);
    return c;
  }
  function mineCard(p) {
    var c = card(p.id, p.name, p.sound ? 'Your preset, with its notification sound' : 'Your preset', V.applyPresetTo(V.defaults(), chat, p.id));
    var bar = el('span', 'cmMineBar');
    var ren = el('button', 'cmMini', 'Rename'), del = el('button', 'cmMini', 'Delete'); ren.type = del.type = 'button';
    ren.addEventListener('click', function (e) {
      e.stopPropagation();
      var name = (prompt('New name for the preset "' + p.name + '":', p.name) || '').trim().slice(0, 40);
      if (!name || name === p.name) return;
      if (chat.mine.some(function (x) { return x !== p && x.name.toLowerCase() === name.toLowerCase(); })) { alert('There is already a preset with this name.'); return; }
      p.name = name; buildPresets($('cmPresets')); opt.save();
    });
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!confirm('Delete the preset "' + p.name + '"? This cannot be undone.')) return;
      chat.mine = chat.mine.filter(function (x) { return x.id !== p.id; });
      if (chat.preset === p.id) chat.preset = 'custom';
      buildPresets($('cmPresets')); opt.save();
    });
    bar.appendChild(ren); bar.appendChild(del); c.appendChild(bar);
    return c;
  }
  function buildPresets(pane) {
    pane.textContent = '';
    if (shotWatch) shotWatch.disconnect();
    // a live frame only while the card is on screen (that many running pages would be too much)
    shotWatch = !window.IntersectionObserver ? null : new IntersectionObserver(function (list) {
      list.forEach(function (en) {
        var s = en.target;
        if (en.isIntersecting && !s.firstChild) {
          var f = el('iframe'); f.src = s.dataset.src; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.style.transform = 'scale(' + (s.clientWidth / 960 || 0.23) + ')'; s.appendChild(f);
        } else if (!en.isIntersecting && s.firstChild) s.textContent = '';
      });
    }, { rootMargin: '80px' });
    pane.appendChild(el('p', 'note', 'Click a look to use it. Your filters and your notification sound stay. Change anything on the other tabs, then "Save preset as…" (next to Save) keeps it under a name.')).style.marginTop = '0';
    if (chat.mine.length) {
      pane.appendChild(el('label', '', 'Your presets'));
      var own = el('div', 'cmCards');
      chat.mine.forEach(function (p) { own.appendChild(mineCard(p)); });
      pane.appendChild(own);
      pane.appendChild(el('label', '', 'Built-in presets'));
    }
    V.PRESET_GROUPS.forEach(function (g) {
      pane.appendChild(el('label', 'cmGrp', g[1] + ' (' + g[2].length + ')'));
      var grid = el('div', 'cmCards');
      g[2].forEach(function (id) {
        var p = V.PRESETS.filter(function (x) { return x.id === id; })[0];
        grid.appendChild(card(p.id, p.name, p.desc || '', V.presetStyle(p.id)));
      });
      pane.appendChild(grid);
    });
    markPreset();
  }

  // ---------------------------------------------------------------- "Save preset" (button "Save preset as…" in the save bar)
  function saveAsOpen() {
    var mine = chat.mine.filter(function (p) { return p.id === lastMine; })[0];
    $('saveAsName').value = mine ? mine.name : '';
    $('saveAsSound').checked = mine ? mine.sound : false;
    $('saveAs').hidden = false; $('saveAsName').focus();
  }
  function saveAsDone() {
    var name = $('saveAsName').value.trim();
    var old = chat.mine.filter(function (p) { return p.name.toLowerCase() === name.toLowerCase(); })[0];
    if (old && !confirm('You already have a preset named "' + old.name + '". Replace it?')) return;
    var r = V.saveMine(chat, name, state, $('saveAsSound').checked);
    if (!r.ok) { opt.saveStatus(r.error, 'bad'); return; }
    chat.preset = r.id; lastMine = r.id;
    $('saveAs').hidden = true;
    buildPresets($('cmPresets'));
    opt.save().then(function (ok) { if (ok) opt.saveStatus(r.replaced ? 'Preset updated and saved.' : 'Preset saved.', 'good'); });
  }

  // ---------------------------------------------------------------- the address (section 1) and the status
  var WHICH = { 'chat-all': 'all', 'chat-rumble': 'rumble', 'chat-youtube': 'youtube', 'chat-twitch': 'twitch', 'chat-kick': 'kick' };
  function paintAddress() {
    Object.keys(WHICH).forEach(function (row) {
      var line = document.querySelector('.urlLine[data-which="' + row + '"]'); if (!line) return;
      var w = WHICH[row], on = w === 'all' ? chat.on : chat.on && chat.plats[w];
      line.querySelector('input').value = V.chatUrl(chat, relayGetter(), w);
      line.querySelector('.ucopy').disabled = false;
      line.classList.toggle('off', !on);
    });
    var roll = document.querySelector('.urlLine[data-which="chat-credits"]');
    if (roll && chat.cr) { roll.querySelector('input').value = V.creditsUrl(chat, relayGetter()); roll.querySelector('.ucopy').disabled = !chat.cr.id; roll.classList.toggle('off', !chat.cr.on); }
    var ctl = document.querySelector('.urlLine[data-which="chat-control"]');
    if (ctl) { ctl.querySelector('input').value = V.controlUrl(chat, relayGetter()); ctl.querySelector('.ucopy').disabled = false; ctl.classList.toggle('off', !chat.on); }
  }
  function refresh() {
    visibility(); paintAddress();
    clearTimeout(timer); timer = setTimeout(sendStyle, 140);
    var ev = new Event('vs-dirty', { bubbles: true }); document.dispatchEvent(ev);
  }
  function syncControls() {
    Object.keys(ctls).forEach(function (k) { ctls[k].set(state[k]); });
    $('cmOn').checked = !!chat.on; $('cmGlobal').checked = !!chat.global; $('cmDel').checked = chat.removeDeleted !== false;
    document.querySelectorAll('[data-cmpl]').forEach(function (c) { c.checked = chat.plats[c.dataset.cmpl] !== false; });
    visibility(); paintStat(lastStat);
  }
  var lastStat = null;
  function paintStat(st) {
    var e = $('cmStat'); if (!e) return;
    lastStat = st || null;
    if (!chat.on) { e.textContent = 'Off. Nothing is sent to the chat page.'; e.className = 'status muted'; return; }
    if (!st) { e.textContent = 'On. Waiting for the next chat line.'; e.className = 'status muted'; return; }
    if (st.ok) { e.textContent = 'Last line sent ' + new Date(st.at).toLocaleTimeString() + '. ' + (st.listeners > 0 ? 'The chat page in OBS is connected.' : 'The chat page in OBS is not connected yet (paste the address into a Browser Source).'); e.className = 'status ' + (st.listeners > 0 ? 'good' : 'muted'); }
    else { e.textContent = 'Could not send: ' + st.error; e.className = 'status bad'; }
  }

  // ---------------------------------------------------------------- start
  function init(opts) {
    relayGetter = opts.relayUrl; opt = opts;
    buildPreview($('cmPreview'));
    var linesIntro = el('div', 'cmRowsHost'); linesIntro.appendChild(el('label', '', 'The lines'));
    linesIntro.lastChild.style.margin = '0 0 4px';
    var rowsHost = el('div', 'cmRows'); linesIntro.appendChild(rowsHost);
    linesIntro.appendChild(el('p', 'note', 'Each line below is one line of the message and has a left (L), a center (C) and a right (R) section. Drag the pieces between sections and lines, use the arrows, or hide what you do not need. Pieces in one section stand in the order you give them. Amount shows on donations only. Time and badges can sit anywhere: put Time after Name, or on its own line. T M B on each piece puts it at the top, middle or bottom of its line. The avatar’s place is chosen in the first row: in the lines, or left or right of the message. How things look is set under Look.'));
    buildPresets($('cmPresets'));
    buildTab($('cmLines'), 'lines', linesIntro); rowsUI.mount(rowsHost);
    buildTab($('cmLook'), 'look'); buildTab($('cmMotion'), 'motion'); buildTab($('cmFilters'), 'filters'); buildTab($('cmDonations'), 'donations'); buildSpamguard();
    $('cmDel').addEventListener('change', function () { chat.removeDeleted = $('cmDel').checked; refresh(); });
    $('savePreset').addEventListener('click', saveAsOpen);
    $('saveAsOk').addEventListener('click', saveAsDone);
    $('saveAsNo').addEventListener('click', function () { $('saveAs').hidden = true; });
    $('saveAsName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); saveAsDone(); } });
    $('cmShowDon').addEventListener('click', function () {
      var m = V.randomLine({ donation: true });
      m.parts = V.cutParts(m.parts, maxChars());
      m._demo = true; m.id = 'show' + Date.now(); m.ts = Date.now();
      if (frame && frame.contentWindow) frame.contentWindow.postMessage({ type: 'chat', msg: m }, '*');
    });
    $('cmOn').addEventListener('change', function () { chat.on = $('cmOn').checked; paintStat(null); refresh(); });
    $('cmGlobal').addEventListener('change', function () { chat.global = $('cmGlobal').checked; refresh(); });
    document.querySelectorAll('[data-cmpl]').forEach(function (c) {
      c.addEventListener('change', function () { chat.plats[c.dataset.cmpl] = c.checked; refresh(); });
    });
    var roll = document.querySelector('.urlLine[data-which="chat-credits"]');
    roll.querySelector('.ucopy').addEventListener('click', function () {
      navigator.clipboard.writeText(roll.querySelector('input').value).then(function () { opts.status('Credits address copied. Add it in OBS as a Browser Source on your credits scene.', 'good'); });
    });
    var ctl = document.querySelector('.urlLine[data-which="chat-control"]');
    ctl.querySelector('.unew').addEventListener('click', function () {
      if (!confirm('Make a new control key? The old Chat controls address stops working: copy the new one into the OBS dock again.')) return;
      chat.ck = V.randomControlKey(); refresh(); opts.status('New control key made. Click Save, then copy the Chat controls address into the OBS dock again.', 'muted');
    });
    ctl.querySelector('.ucopy').addEventListener('click', function () {
      navigator.clipboard.writeText(ctl.querySelector('input').value).then(function () { opts.status('Chat controls address copied. In OBS: Docks > Custom Browser Docks (or open it in a browser tab).', 'good'); });
    });
    Object.keys(WHICH).forEach(function (row) {
      var line = document.querySelector('.urlLine[data-which="' + row + '"]');
      line.querySelector('.ucopy').addEventListener('click', function () {
        navigator.clipboard.writeText(line.querySelector('input').value).then(function () { opts.status('Chat address copied. Paste it into an OBS Browser Source (set its width and height to your canvas).', 'good'); });
      });
      var nb = line.querySelector('.unew');
      if (nb) nb.addEventListener('click', function () {
        if (!confirm('Make new chat addresses? The old ones stop working. You must paste the new addresses into the OBS sources again.')) return;
        chat.id = V.randomChatId(); chat.ck = V.randomControlKey(); refresh(); opts.status('New chat ID made. Click Save, then paste the new addresses into OBS.', 'muted');
      });
    });
    try {
      chrome.storage.session.get('chatStat').then(function (r) { paintStat(r.chatStat); });
      chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'session' && ch.chatStat) paintStat(ch.chatStat.newValue); });
    } catch (e) { /* no session storage */ }
    function tell(res, done) {
      var st = $('cmTestStat');
      st.textContent = res && res.ok ? done + (res.listeners === 0 ? ' No chat page in OBS is connected yet.' : '') : ((res && res.error) || 'Could not send. Save first and check the pairing.');
      st.className = 'status ' + (res && res.ok && res.listeners !== 0 ? 'good' : 'muted');
    }
    [['cmTest', { type: 'chattest' }, 'Sent a random test line.'], ['cmTestDon', { type: 'chattest', donation: true }, 'Sent a random test donation.'], ['cmClear', { type: 'chatclear' }, 'The overlay was cleared.']].forEach(function (b) {
      $(b[0]).addEventListener('click', function () {
        chrome.runtime.sendMessage(b[1], function (res) { void chrome.runtime.lastError; tell(res, b[2]); });
      });
    });
    syncControls(); rowsUI.render(); markPreset(); paintAddress();
  }

  window.ChatmakerUI = {
    init: init,
    fill: function (c) {
      chat = V.sanitizeChat(c);
      if (!chat.id) chat.id = V.randomChatId();
      if (!chat.ck) chat.ck = V.randomControlKey();
      if (window.CreditsUI) window.CreditsUI.fill(chat);
      if (window.EmojiUI) window.EmojiUI.fill(chat);
      state = chat.s;
      lastMine = chat.preset.indexOf('my-') === 0 ? chat.preset : '';
      if (ctls.fs) { syncControls(); rowsUI.render(); buildPresets($('cmPresets')); paintAddress(); sendStyle(); }
    },
    collect: function () { return JSON.parse(JSON.stringify(V.sanitizeChat(chat))); },
    repaintAddress: paintAddress
  };
})();
