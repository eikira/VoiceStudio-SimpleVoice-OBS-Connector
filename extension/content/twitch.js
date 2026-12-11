/* Twitch chat (main page, popout and embed). Works with and without 7TV. */
VSCapture.start({
  platform: 'twitch',
  containerSelector: '.chat-scrollable-area__message-container, .chat-list--default, .chat-list--other, .chat-room__content',
  messageSelector: '.chat-line__message, .seventv-message',
  extract: function (el) {
    if (el.classList.contains('chat-line__message--deleted-notice') ||
        el.querySelector('[data-a-target="chat-deleted-message-placeholder"]')) return null;
    var text;
    var body = el.querySelector(
      "[data-a-target='chat-line-message-body'], [data-test-selector='chat-line-message-body'], .seventv-chat-message-body"
    );
    if (body) {
      text = body.textContent;
    } else {
      // Fallback if Twitch renames the wrapper: join the text pieces of the message.
      var parts = el.querySelectorAll('.text-fragment, [data-a-target="chat-message-text"]');
      if (!parts.length) return null;
      text = Array.prototype.map.call(parts, function (p) { return p.textContent; }).join('');
    }
    var nameEl = el.querySelector('.chat-author__display-name, .seventv-chat-user-username, .chatter-name');
    return { id: '', user: nameEl ? nameEl.textContent.trim() : '', text: text };
  },
  // What a row looks like (structure loader and logger, see content/common.js). Twitch badges are only written down:
  // the reader does not use them; the relay checks the owner and the subscribers.
  probe: function (el) {
    var out = [];
    function q(s) { return '"' + String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60) + '"'; }
    function which(list) { for (var i = 0; i < list.length; i++) if (el.querySelector(list[i])) return list[i]; return ''; }
    var n = which(['.chat-author__display-name', '.seventv-chat-user-username', '.chatter-name']);
    out.push(n ? { part: 'name', detail: 'found in ' + n } : { part: 'name', detail: 'MISSING: no known name element', odd: true });
    var m = which(["[data-a-target='chat-line-message-body']", "[data-test-selector='chat-line-message-body']", '.seventv-chat-message-body', '.text-fragment', '[data-a-target="chat-message-text"]']);
    out.push(m ? { part: 'message', detail: 'found in ' + m } : { part: 'message', detail: 'MISSING: no known message element', odd: true });
    var badges = el.querySelectorAll('img.chat-badge, .seventv-chat-badge img');
    if (!badges.length) out.push({ part: 'roles', detail: 'no badges on the row' });
    Array.prototype.forEach.call(badges, function (b) {
      out.push({ part: 'roles', detail: 'badge ' + q(b.getAttribute('alt')) + ' (written down only; not used for permissions)' });
    });
    var t = which(['.chat-line__timestamp', 'time', '[datetime]']);
    out.push(t ? { part: 'time', detail: 'found in ' + t } : { part: 'time', detail: 'not on the row (the time the extension saw it is used)' });
    return out;
  }
});
