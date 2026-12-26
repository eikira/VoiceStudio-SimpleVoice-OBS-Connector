/*
 * Types one line into a chat box and presses send (chat replies and timed messages). Each platform script says where
 * its box and button are: compose() -> { input, button, kind } or null.
 *   kind 'field'    an input or textarea (Rumble)
 *   kind 'editable' a contenteditable box that reads its own text (YouTube)
 *   kind 'editor'   a rich text editor that only takes typing through "beforeinput" (Twitch, Kick)
 * It never types into a box that already holds something, and it empties the box again when the chat did not take
 * the line.
 *
 * A tab that cannot be seen rounds the page's own timers up to a whole second or more, so every wait here is
 * also timed by the service worker, which is not slowed: whichever rings first counts.
 * Plain ASCII, like every content script.
 */
(function () {
  'use strict';
  var working = false; // one line at a time on a page
  var STEP_MS = 100;          // how often the button and the box are looked at
  var UNLOCK_MS = 2000;       // how long a locked send button is given before Enter is pressed
  var SENT_MS = 2000;         // how long the chat is given to empty the box

  function hidden() { return document.visibilityState !== 'visible'; }

  function wait(ms) {
    return new Promise(function (resolve) {
      var done = false;
      function go() { if (done) return; done = true; clearTimeout(timer); resolve(); }
      var timer = setTimeout(go, ms);
      if (!hidden()) return;
      try {
        chrome.runtime.sendMessage({ type: 'vswait', ms: ms }, function (res) {
          if (!chrome.runtime.lastError && res && res.ok) go();
        });
      } catch (e) { /* extension reloaded: the page's own timer is left */ }
    });
  }

  // Looks every STEP_MS until test() is true or `ms` have passed: true or false.
  function until(test, ms) {
    if (test()) return Promise.resolve(true);
    if (ms <= 0) return Promise.resolve(false);
    return wait(STEP_MS).then(function () { return until(test, ms - STEP_MS); });
  }

  // What is in the box; '' when it is empty. A picture (an emote) counts as something.
  function read(c) {
    var el = c.input, text;
    if (c.kind === 'field') return String(el.value || '').trim();
    if (el.hasAttribute('data-slate-editor')) {
      // Twitch: the placeholder is inside the box, so only what was really typed is counted
      text = Array.prototype.map.call(el.querySelectorAll('[data-slate-string]'), function (n) { return n.textContent; }).join('');
    } else text = el.textContent || '';
    text = text.replace(/[\u200b-\u200d\ufeff]/g, '').trim();
    return text || (el.querySelector('img, [data-slate-void], [data-lexical-decorator]') ? '?' : '');
  }

  function caretToEnd(el, all) {
    var range = document.createRange(), sel = window.getSelection();
    range.selectNodeContents(el);
    if (!all) range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function input(el, type, text) {
    var init = { inputType: type, bubbles: true, cancelable: true };
    if (text !== undefined) init.data = text;
    return init;
  }

  function type(c, text) {
    var el = c.input;
    if (c.kind === 'field') {
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return Promise.resolve();
    }
    if (c.kind === 'editable') {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', input(el, 'insertText', text)));
      return Promise.resolve();
    }
    el.focus();
    caretToEnd(el);
    // the editor takes over the caret a moment later
    return wait(120).then(function () { el.dispatchEvent(new InputEvent('beforeinput', input(el, 'insertText', text))); });
  }

  function clear(c) {
    var el = c.input;
    if (c.kind !== 'editor') {
      if (c.kind === 'field') el.value = ''; else el.textContent = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return Promise.resolve();
    }
    el.focus();
    caretToEnd(el, true);
    return wait(200).then(function () { el.dispatchEvent(new InputEvent('beforeinput', input(el, 'deleteContentBackward'))); });
  }

  function locked(button) { return !!(button.disabled || button.getAttribute('aria-disabled') === 'true'); }

  function pressEnter(el) {
    ['keydown', 'keypress', 'keyup'].forEach(function (t) {
      el.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    });
  }

  // compose() is asked again after typing: a page may have drawn a new button by then.
  function send(compose, text) {
    if (working) return Promise.resolve({ ok: false, busy: true, why: 'the bot is still writing the line before' });
    var c = compose();
    if (!c || !c.input || !c.input.isConnected) return Promise.resolve({ ok: false, why: 'no chat box on this page (are you logged in?)' });
    if (c.input.disabled || c.input.getAttribute('contenteditable') === 'false') return Promise.resolve({ ok: false, why: 'the chat box is locked' });
    if (read(c)) return Promise.resolve({ ok: false, busy: true, why: 'something is already typed in the chat box' });
    working = true;
    var before = document.activeElement; // the cursor goes back to where it was
    function done(result) {
      working = false;
      try {
        if (before && before !== c.input && before !== document.body && before.isConnected && before.focus) before.focus();
        else if (before !== c.input && document.activeElement === c.input) c.input.blur();
      } catch (e) { /* the cursor stays in the chat box */ }
      return result;
    }
    // isLocked: the send button never opened, so the line was not sent and can safely be tried again
    function fail(why, isLocked) {
      return clear(c).then(function () { return done({ ok: false, locked: !!isLocked, why: why }); });
    }
    function button() { return (compose() || c).button; }
    function open() { var b = button(); return !b || !locked(b); }
    function gone() { return !c.input.isConnected || !read(c); } // sent: the page has emptied the box
    return type(c, text).then(function () { return wait(50); }).then(function () {
      if (!read(c)) return done({ ok: false, why: 'the text could not be put into the chat box' });
      return until(open, UNLOCK_MS).then(function (unlocked) {
        var b = button();
        if (unlocked && b) b.click(); else pressEnter(c.input);
        return until(gone, SENT_MS).then(function (sent) {
          if (sent) return done({ ok: true });
          if (!unlocked) return fail('the send button is locked (slow mode?)', true);
          return fail('the chat did not take the message (slow mode, followers only or another rule of the chat)');
        });
      });
    }).catch(function (e) { return done({ ok: false, why: 'could not write: ' + (e && e.message ? e.message : e) }); });
  }

  window.VSSend = { send: send, type: type, read: read, clear: clear, wait: wait };
})();
