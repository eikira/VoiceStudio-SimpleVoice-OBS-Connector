/*
 * Settings page: the "Credits" tab of 2. Chatmaker + Credits. A preview of the roll on the left, its options on
 * the right. The settings live in the chatmaker's settings (chat.cr) and are saved with its Save button.
 */
(function () {
  'use strict';
  var V = window.VSChat;
  var $ = function (i) { return document.getElementById(i); };
  var cr = null, opts = {}, frame = null, ready = false, timer = 0, fillControls = function () {};
  var el = window.UIKit.el;

  var FIELDS = [
    ['Groups', true], ['showRants', 'Rants and Super Chats', 'tog'], ['hRants', 'Heading', 'text'], ['showGifts', 'Gifted subs', 'tog'], ['hGifts', 'Heading', 'text'],
    ['showSubs', 'New subscribers', 'tog'], ['hSubs', 'Heading', 'text'], ['showFollows', 'New followers (needs a platform connected in SimpleVoice OBS)', 'tog'], ['hFollows', 'Heading', 'text'],
    ['showChat', 'Everyone who chatted', 'tog'], ['hChat', 'Heading', 'text'], ['columns', 'Columns of chatters', 'range', 1, 4, 1], ['showAmounts', 'Show amounts and numbers of gifts', 'tog'],
    ['Rounds', true], ['loops', 'How often it rolls', 'range', 1, 20, 1], ['time', 'All rounds together take (hh:mm:ss, empty = by speed)', 'text'], ['speed', 'Speed', 'range', 20, 400, 5],
    ['Texts', true], ['title', 'Title at the top', 'text'], ['closing', 'Closing line (stays on screen)', 'text'], ['exclude', 'Names to leave out (commas)', 'text'],
    ['Look', false], ['size', 'Name size', 'range', 14, 120, 1], ['headSize', 'Heading size', 'range', 16, 160, 1],
    ['align', 'Align', 'sel', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]], ['font', 'Font (on the OBS PC, empty = standard)', 'text'],
    ['titleFont', 'Title font (empty = as above)', 'text'], ['headFont', 'Heading font', 'text'], ['nameFont', 'Name font', 'text'], ['amountFont', 'Amount and gift number font', 'text'], ['closingFont', 'Closing line font', 'text'],
    ['titleColor', 'Title colour', 'color'], ['closingColor', 'Closing line colour', 'color'],
    ['color', 'Name colour', 'color'], ['headColor', 'Heading colour', 'color'], ['outline', 'Outline around the letters', 'range', 0, 8, 1], ['bg', 'Background colour', 'color'], ['bgOpacity', 'Background (0 = see-through)', 'range', 0, 100, 5]
  ];

  function dirty() { document.dispatchEvent(new Event('vs-dirty', { bubbles: true })); clearTimeout(timer); timer = setTimeout(paint, 250); }
  function paint() {
    if (cr && frame && ready && frame.contentWindow && document.body.classList.contains('creditstab')) frame.contentWindow.postMessage({ type: 'credits', style: cr.s, people: V.CREDITS_DEMO }, '*');
  }

  // a total time replaces the speed
  var speedInput = null;
  function timeRules() { if (speedInput) speedInput.disabled = !!V.timeSeconds(cr.s.time); }
  function build() {
    fillControls = window.UIKit.fields($('crControls'), FIELDS, {
      get: function (k) { return cr.s[k]; },
      set: function (k, v) { cr.s[k] = v; if (k === 'time') timeRules(); dirty(); },
      maxLength: function (k) { return k === 'exclude' ? 600 : 80; },
      row: function (k, i) { if (k === 'speed') speedInput = i; if (k === 'time') i.placeholder = '00:03:00'; }
    });
  }

  function paintAddress() {
    if (!cr) return;
    $('crUrl').value = V.creditsUrl({ cr: cr }, opts.relayUrl ? opts.relayUrl() : '');
  }
  function tell(action, done) {
    chrome.runtime.sendMessage({ type: 'credits', action: action }, function (res) {
      void chrome.runtime.lastError;
      var e = $('crStat');
      e.textContent = res && res.ok ? done(res) : (res && res.error) || 'It did not work.';
      e.className = 'status ' + (res && res.ok ? 'good' : 'bad');
    });
  }

  function init(o) {
    opts = o || {};
    build();
    var preview = window.UIKit.stage($('crPreview'), { cls: 'crStage', title: 'Credits preview', src: 'credits/credits.html?preview=1', width: 960, height: 540, onload: function () { ready = true; paint(); } });
    frame = preview.frame;
    var fit = preview.fit;
    $('crOn').addEventListener('change', function () { cr.on = $('crOn').checked; dirty(); if (window.ChatmakerUI) window.ChatmakerUI.repaintAddress(); });
    $('crCopy').addEventListener('click', function () {
      window.UIKit.copy($('crUrl').value, function () { var e = $('crStat'); e.textContent = 'Address copied.'; e.className = 'status good'; });
    });
    $('crTest').addEventListener('click', function () {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'credits', style: cr.s, people: V.CREDITS_DEMO }, '*');
      tell('test', function (r) { return r.listeners ? 'Test roll running in OBS with made-up names (saved look).' : 'The preview rolls. OBS has no credits page open.'; });
    });
    $('crStopTest').addEventListener('click', function () {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'stop' }, '*');
      tell('stoptest', function () { return 'Test stopped.'; });
    });
    $('crHours').addEventListener('change', function () { var h = parseInt($('crHours').value, 10); cr.hours = h >= 1 && h <= 24 ? h : 6; $('crHours').value = cr.hours; dirty(); });
    $('crRoll').addEventListener('click', function () {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'roll' }, '*');
      tell('roll', function (r) { return r.listeners ? 'Rolling in OBS with ' + r.people + ' name(s). Save first if you changed the look.' : 'The preview rolls. OBS has no credits page open (' + r.people + ' name(s) on the list).'; });
    });
    $('crReset').addEventListener('click', function () {
      if (!confirm('Empty the credits list now? The names collected so far are gone.')) return;
      tell('reset', function () { return 'The list is empty.'; });
    });
    // the tab switch of the settings page only hides and shows panes: the left side follows the pane
    var pane = document.querySelector('#chatmaker [data-pane="credits"]'), page = $('chatmaker');
    var follow = function () {
      var on = !pane.hidden && !page.hidden;
      if (document.body.classList.contains('creditstab') === on) return;
      document.body.classList.toggle('creditstab', on);
      if (on) { fit(); paint(); }
    };
    var watch = new MutationObserver(follow);
    watch.observe(pane, { attributes: true, attributeFilter: ['hidden'] });
    watch.observe(page, { attributes: true, attributeFilter: ['hidden'] });
    follow();
  }

  function fill(chat) {
    cr = chat.cr;
    if (!cr.id) cr.id = 'credits' + V.randomControlKey();
    $('crOn').checked = cr.on;
    $('crHours').value = cr.hours;
    fillControls();
    timeRules();
    paintAddress();
    paint();
  }

  window.CreditsUI = { init: init, fill: fill, repaintAddress: paintAddress };
})();
