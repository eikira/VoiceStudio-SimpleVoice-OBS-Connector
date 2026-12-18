/*
 * The parts the settings tabs share: small elements, the list of settings made from a table, the scaled preview
 * and copying an address. Used by credits-ui.js and emoji-ui.js (and el() by chatmaker-ui.js).
 */
(function () {
  'use strict';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function button(text, fn, title) { var b = el('button', 'small', text); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', fn); return b; }
  function select(list, value, fn) {
    var s = el('select');
    list.forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; s.appendChild(op); });
    s.value = value; s.addEventListener('change', function () { fn(s.value); });
    return s;
  }
  // A table of settings. [title, open] starts a folding group; [key, label, type, ...] is one setting:
  // 'tog' | 'text' | 'color' | 'sel' (then the choices) | 'range' (then min, max, step, unit).
  // o: get(key), set(key, value), maxLength(key), group(title, element), row(key, input).
  // Returns a function that fills the controls from the current settings.
  function fields(host, table, o) {
    var fill = [], group = null;
    host.textContent = '';
    table.forEach(function (f) {
      if (f.length === 2) {
        group = el('details', 'cmGroup'); group.open = f[1]; group.appendChild(el('summary', '', f[0])); host.appendChild(group);
        if (o.group) o.group(f[0], group);
        return;
      }
      var k = f[0], t = f[2], unit = t === 'range' ? f[6] || '' : '', row, i, out;
      if (t === 'tog') {
        row = el('label', 'inline'); i = el('input'); i.type = 'checkbox';
        row.appendChild(i); row.appendChild(document.createTextNode(' ' + f[1]));
        i.addEventListener('change', function () { o.set(k, i.checked); });
      } else {
        row = el('label', 'cmRow'); row.appendChild(el('span', '', f[1]));
        if (t === 'sel') i = select(f[3], f[3][0][0], function (v) { o.set(k, v); });
        else {
          i = el('input'); i.type = t === 'range' ? 'range' : t === 'color' ? 'color' : 'text';
          if (t === 'range') { i.min = f[3]; i.max = f[4]; i.step = f[5]; }
          if (t === 'text') i.maxLength = o.maxLength(k);
          i.addEventListener('input', function () { if (out) out.textContent = i.value + unit; o.set(k, t === 'range' ? parseFloat(i.value) : i.value); });
        }
        var box = el('span', 'cmRange'); box.appendChild(i);
        if (t === 'range') { out = el('output'); box.appendChild(out); }
        row.appendChild(box);
      }
      if (o.row) o.row(k, i);
      fill.push(function () { var v = o.get(k); if (t === 'tog') i.checked = !!v; else { i.value = v; if (out) out.textContent = v + unit; } });
      group.appendChild(row);
    });
    return function () { fill.forEach(function (x) { x(); }); };
  }
  // A page of the given size in a frame, scaled to the width of its box. Returns { box, frame, fit }.
  function stage(host, o) {
    var box = el('div', 'cmStage bg-dark ' + o.cls), frame = el('iframe');
    frame.title = o.title; frame.src = o.src;
    frame.addEventListener('load', o.onload);
    box.appendChild(frame); host.appendChild(box);
    var fit = function () { var w = box.clientWidth; if (!w) return; var k = w / o.width; frame.style.transform = 'scale(' + k + ')'; box.style.height = o.height * k + 'px'; };
    if (window.ResizeObserver) new ResizeObserver(function () { requestAnimationFrame(fit); }).observe(box);
    return { box: box, frame: frame, fit: fit };
  }
  function copy(text, done) { navigator.clipboard.writeText(text).then(done); }
  window.UIKit = { el: el, button: button, select: select, fields: fields, stage: stage, copy: copy };
})();
