/* Keeps selected text selectable. The pages refresh their status lines every few seconds; writing the same text again
   would still replace the text node and drop a selection inside it, so writes that change nothing are skipped. */
(function () {
  'use strict';
  if (typeof Node === 'undefined') return;
  var d = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  if (!d || !d.set) return;
  Object.defineProperty(Node.prototype, 'textContent', {
    configurable: true,
    enumerable: d.enumerable,
    get: d.get,
    set: function (v) {
      if (this.nodeType === 1 && v != null && this.childNodes.length <= 1 &&
          (!this.firstChild || this.firstChild.nodeType === 3) && d.get.call(this) === String(v)) return;
      d.set.call(this, v);
    }
  });
})();
