/* YouTube live chat (the /live_chat page, which is also the iframe inside a stream page). */
if (/^\/live_chat/.test(location.pathname)) VSCapture.start({
  platform: 'youtube',
  containerSelector: 'yt-live-chat-item-list-renderer #items',
  messageSelector: 'yt-live-chat-text-message-renderer, yt-live-chat-paid-message-renderer, yt-live-chat-paid-sticker-renderer, yt-live-chat-membership-item-renderer, ytd-sponsorships-live-chat-gift-purchase-announcement-renderer',
  deleted: function (el) { return el.hasAttribute('is-deleted'); },
  // for the chat bot: the video of this chat, its chat box and send button. The chat inside a stream page has no
  // video id in its own address: it is taken from the page around it.
  room: function () {
    var own = /[?&]v=([\w-]+)/.exec(location.search);
    if (own) return own[1];
    try {
      var top = window.top.location;
      var m = /[?&]v=([\w-]+)/.exec(top.search) || /\/(?:live|video)\/([\w-]+)/.exec(top.pathname);
      if (m) return m[1];
    } catch (e) { /* the chat sits in a page of another site */ }
    return '';
  },
  compose: function () {
    var box = document.querySelector('yt-live-chat-text-input-field-renderer #input');
    return box ? { input: box, button: document.querySelector('yt-live-chat-message-input-renderer #send-button button'), kind: 'editable' } : null;
  },
  // for the chat overlay (Settings > Chatmaker): where the name, the message, the badges and the avatar are
  rich: { name: '#author-name', body: '#message', badge: 'yt-live-chat-author-badge-renderer', avatar: '#author-photo img' },
  extract: function (el) {
    function txt(sel) { var n = el.querySelector(sel); return n ? n.textContent.trim() : ''; }
    var tag = String(el.tagName || '').toLowerCase();
    var msg = el.querySelector('#message');
    var out = { id: el.id || '', user: txt('#author-name'), text: msg ? msg.textContent : '' };
    if (tag === 'yt-live-chat-paid-message-renderer') out.don = { kind: 'superchat', text: txt('#purchase-amount') };
    else if (tag === 'yt-live-chat-paid-sticker-renderer') out.don = { kind: 'sticker', text: txt('#purchase-amount-chip') };
    else if (tag === 'yt-live-chat-membership-item-renderer') { out.don = { kind: 'sub', text: txt('#header-primary-text') }; if (!out.text.trim()) out.text = txt('#header-subtext'); }
    else if (tag === 'ytd-sponsorships-live-chat-gift-purchase-announcement-renderer') {
      var n = /\d+/.exec(txt('#primary-text'));
      out.don = { kind: 'gifted', count: n ? +n[0] : 1 }; out.text = '';
    } else if (!msg) return null;
    return out;
  },
  // What a row looks like (structure loader and logger, see content/common.js). YouTube roles are only written down:
  // the reader does not use them; the relay checks the owner.
  probe: function (el) {
    var out = [];
    out.push(el.querySelector('#author-name') ? { part: 'name', detail: 'found in #author-name' } : { part: 'name', detail: 'MISSING: no #author-name', odd: true });
    out.push(el.querySelector('#message') ? { part: 'message', detail: 'found in #message' } : { part: 'message', detail: 'MISSING: no #message', odd: true });
    var type = el.getAttribute('author-type');
    if (type) out.push({ part: 'roles', detail: 'author-type ' + VSCapture.quote(type) + ' (written down only; not used for permissions)' });
    var badges = el.querySelectorAll('yt-live-chat-author-badge-renderer');
    if (!badges.length && !type) out.push({ part: 'roles', detail: 'no badges on the row' });
    Array.prototype.forEach.call(badges, function (b) {
      var label = b.getAttribute('aria-label') || (b.querySelector('img') ? b.querySelector('img').getAttribute('alt') : '') || b.getAttribute('type') || '';
      out.push({ part: 'roles', detail: 'badge ' + VSCapture.quote(String(label).replace(/\(.*\)/, '')) + ' (written down only; not used for permissions)' });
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
