/* Twitch chat (main page, popout and embed). Works with and without 7TV. */
VSCapture.start({
  platform: 'twitch',
  containerSelector: '.chat-scrollable-area__message-container, .chat-list--default, .chat-list--other, .chat-room__content',
  messageSelector: '.chat-line__message, .seventv-message, .user-notice-line, [data-test-selector="user-notice-line"]',
  // for the chat bot: the channel of this page, its chat box and send button
  room: function () {
    var p = location.pathname.split('/').filter(Boolean);
    var i = ['popout', 'embed', 'moderator', 'u'].indexOf(p[0]) !== -1 ? 1 : 0;
    return (p[i] || '').toLowerCase();
  },
  compose: function () {
    var box = document.querySelector('[data-a-target="chat-input"]');
    return box ? { input: box, button: document.querySelector('[data-a-target="chat-send-button"]'), kind: 'editor' } : null;
  },
  deleted: function (el) {
    return el.classList.contains('chat-line__message--deleted-notice') || !!el.querySelector('[data-a-target="chat-deleted-message-placeholder"], .chat-line__message--deleted-notice');
  },
  // for the chat overlay (Settings > Chatmaker): where the name, the message and the badge pictures are
  rich: {
    name: '.chat-author__display-name, .seventv-chat-user-username, .chatter-name',
    body: "[data-a-target='chat-line-message-body'], [data-test-selector='chat-line-message-body'], .seventv-chat-message-body",
    badge: 'img.chat-badge, .seventv-chat-badge img'
  },
  extract: function (el) {
    var notice = '.user-notice-line, [data-test-selector="user-notice-line"]';
    // a subscription, gift or raid notice; a message written inside it belongs to the notice
    if (el.matches && el.matches(notice)) {
      var all = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      var who = el.querySelector('.chat-author__display-name, .chatter-name');
      var kind = /\braid/i.test(all) ? 'raid' : /\bgift/i.test(all) ? 'gifted' : 'sub';
      var n = /gift(?:ing|ed)\s+(\d+)/i.exec(all);
      return { id: '', user: who ? who.textContent.trim() : all.split(' ')[0], text: all.slice(0, 200), don: { kind: kind, count: kind === 'gifted' ? (n ? +n[1] : 1) : 0 } };
    }
    if (el.parentElement && el.parentElement.closest && el.parentElement.closest(notice)) return null;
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
    var out = { id: '', user: nameEl ? nameEl.textContent.trim() : '', text: text };
    var bits = 0;
    Array.prototype.forEach.call(el.querySelectorAll('.chat-line__message--cheer-amount'), function (c) { bits += parseInt(c.textContent, 10) || 0; });
    if (bits) out.don = { kind: 'bits', text: bits + ' bits' };
    return out;
  },
  // What a row looks like (structure loader and logger, see content/common.js). Twitch badges are only written down:
  // the reader does not use them; the relay checks the owner and the subscribers.
  probe: function (el) {
    var out = [];
    function which(list) { for (var i = 0; i < list.length; i++) if (el.querySelector(list[i])) return list[i]; return ''; }
    var n = which(['.chat-author__display-name', '.seventv-chat-user-username', '.chatter-name']);
    out.push(n ? { part: 'name', detail: 'found in ' + n } : { part: 'name', detail: 'MISSING: no known name element', odd: true });
    var m = which(["[data-a-target='chat-line-message-body']", "[data-test-selector='chat-line-message-body']", '.seventv-chat-message-body', '.text-fragment', '[data-a-target="chat-message-text"]']);
    out.push(m ? { part: 'message', detail: 'found in ' + m } : { part: 'message', detail: 'MISSING: no known message element', odd: true });
    var badges = el.querySelectorAll('img.chat-badge, .seventv-chat-badge img');
    if (!badges.length) out.push({ part: 'roles', detail: 'no badges on the row' });
    Array.prototype.forEach.call(badges, function (b) {
      out.push({ part: 'roles', detail: 'badge ' + VSCapture.quote(b.getAttribute('alt')) + ' (written down only; not used for permissions)' });
    });
    var t = which(['.chat-line__timestamp', 'time', '[datetime]']);
    out.push(t ? { part: 'time', detail: 'found in ' + t } : { part: 'time', detail: 'not on the row (the time the extension saw it is used)' });
    return out;
  }
});
