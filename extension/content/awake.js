/*
 * Runs in the chat page's own world. While the extension reads that chat (common.js sets data-vs-awake="1" on the
 * page), the page is told it is in front, also in a tab that cannot be seen: chat sites draw new lines and unlock
 * their send button only then. Animation frames, which the browser stops in such a tab, are run when common.js
 * rings ("vs-frame"). Without that mark everything behaves as usual. Plain ASCII, like every content script.
 */
(function () {
  'use strict';
  if (window.__vsAwake) return;
  window.__vsAwake = true;

  var proto = Document.prototype;
  var stateOf = Object.getOwnPropertyDescriptor(proto, 'visibilityState');
  var hiddenOf = Object.getOwnPropertyDescriptor(proto, 'hidden');
  function on() { return !!document.documentElement && document.documentElement.getAttribute('data-vs-awake') === '1'; }
  function away() { return stateOf.get.call(document) !== 'visible'; } // what the browser really says

  Object.defineProperty(proto, 'visibilityState', { configurable: true, enumerable: true, get: function () { return on() ? 'visible' : stateOf.get.call(this); } });
  Object.defineProperty(proto, 'hidden', { configurable: true, enumerable: true, get: function () { return on() ? false : hiddenOf.get.call(this); } });

  var nativeRaf = window.requestAnimationFrame, nativeCancel = window.cancelAnimationFrame;
  var waiting = new Map(); // frames asked for and not run yet: id -> function
  var asked = 0;

  function ask() {
    if (!waiting.size || !on() || !away() || Date.now() - asked < 2000) return;
    asked = Date.now();
    document.dispatchEvent(new Event('vs-frame-wanted'));
  }

  window.requestAnimationFrame = function (fn) {
    if (typeof fn !== 'function') return nativeRaf.call(window, fn);
    var id = nativeRaf.call(window, function (t) { if (waiting.delete(id)) fn(t); });
    waiting.set(id, fn);
    ask();
    return id;
  };
  window.cancelAnimationFrame = function (id) { waiting.delete(id); nativeCancel.call(window, id); };

  document.addEventListener('vs-frame', function () {
    asked = 0;
    if (!on() || !away()) return;
    var now = performance.now();
    Array.from(waiting.keys()).forEach(function (id) {
      var fn = waiting.get(id);
      if (!fn) return;
      waiting.delete(id);
      nativeCancel.call(window, id);
      try { fn(now); } catch (e) { setTimeout(function () { throw e; }, 0); }
    });
    ask(); // the frames those asked for
  });

  // the page is not told that it went away
  ['visibilitychange', 'webkitvisibilitychange'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (!on()) return;
      e.stopImmediatePropagation();
      asked = 0;
      ask();
    }, true);
  });
})();
