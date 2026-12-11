/* YouTube live chat (the /live_chat page, which is also the iframe inside a stream page). */
if (/^\/live_chat/.test(location.pathname)) VSCapture.start({
  platform: 'youtube',
  containerSelector: 'yt-live-chat-item-list-renderer #items',
  messageSelector: 'yt-live-chat-text-message-renderer',
  extract: function (el) {
    var msg = el.querySelector('#message');
    if (!msg) return null;
    var nameEl = el.querySelector('#author-name');
    return { id: el.id || '', user: nameEl ? nameEl.textContent.trim() : '', text: msg.textContent };
  },
  // What a row looks like (structure loader and logger, see content/common.js). YouTube roles are only written down:
  // the reader does not use them; the relay checks the owner.
  probe: function (el) {
    var out = [];
    function q(s) { return '"' + String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60) + '"'; }
    out.push(el.querySelector('#author-name') ? { part: 'name', detail: 'found in #author-name' } : { part: 'name', detail: 'MISSING: no #author-name', odd: true });
    out.push(el.querySelector('#message') ? { part: 'message', detail: 'found in #message' } : { part: 'message', detail: 'MISSING: no #message', odd: true });
    var type = el.getAttribute('author-type');
    if (type) out.push({ part: 'roles', detail: 'author-type ' + q(type) + ' (written down only; not used for permissions)' });
    var badges = el.querySelectorAll('yt-live-chat-author-badge-renderer');
    if (!badges.length && !type) out.push({ part: 'roles', detail: 'no badges on the row' });
    Array.prototype.forEach.call(badges, function (b) {
      var label = b.getAttribute('aria-label') || (b.querySelector('img') ? b.querySelector('img').getAttribute('alt') : '') || b.getAttribute('type') || '';
      out.push({ part: 'roles', detail: 'badge ' + q(String(label).replace(/\(.*\)/, '')) + ' (written down only; not used for permissions)' });
    });
    out.push(el.querySelector('#timestamp') ? { part: 'time', detail: 'found in #timestamp' } : { part: 'time', detail: 'not on the row (the time the extension saw it is used)' });
    return out;
  }
});

// The custom emoji of this chat (see parseYouTubeEmoji in lib/shared.js). The Settings page asks for them through a tab
// it opened itself (see "Open in a tab" there); nothing is sent unless the page holds a list.
if (/^\/live_chat/.test(location.pathname)) {
  var emojiTries = 0;
  var emojiTimer = setInterval(function () {
    var done = false;
    document.querySelectorAll('script:not([src])').forEach(function (sc) {
      var text = sc.textContent || '';
      if (done || text.indexOf('ytInitialData') === -1 || !self.VSShared) return;
      var r = self.VSShared.parseYouTubeEmoji(text);
      if (r.error) return;
      done = true;
      try { chrome.runtime.sendMessage({ type: 'emotelist', groups: r.groups }, function () { void chrome.runtime.lastError; }); } catch (e) { /* extension reloaded */ }
    });
    if (done || ++emojiTries > 15) clearInterval(emojiTimer);
  }, 1000);
}
