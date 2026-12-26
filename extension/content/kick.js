/* Kick chat: works on the channel page and in the chat popout. */
(function () {
  var USER = '.chat-entry-username, button.inline.font-bold[data-prevent-expand], button[title], button.font-bold';
  var CONTENT = '.chat-entry-content, .break-all, seventv-container, span[class*="font-normal"], div[class*="font-normal"]';

  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  VSCapture.start({
    platform: 'kick',
    containerSelector: '#chatroom-messages, #chatroom',
    messageSelector: '[data-chat-entry], #chatroom-messages [data-index], #chatroom [data-index]',
    watchInside: true,
    settleMs: 250,
    // for the chat bot: the channel of this page, its chat box and send button
    room: function () {
      var p = location.pathname.split('/').filter(Boolean);
      return (p[p[0] === 'popout' ? 1 : 0] || '').toLowerCase();
    },
    compose: function () {
      var box = document.querySelector('[data-testid="chat-input"]');
      return box ? { input: box, button: document.querySelector('#send-message-button'), kind: 'editor' } : null;
    },
    // for the chat overlay (Settings > Chatmaker); the avatar is looked for by its name (see findAvatar in content/common.js)
    rich: { name: USER, body: CONTENT, badge: '[class*="badge"] img, img[class*="badge"]' },
    extract: function (el) {
      if (el.querySelector('[class^="deleted-message"], .line-through')) return null;
      var userEl = el.querySelector(USER);
      var user = userEl ? clean(userEl.textContent) : '';
      var text = '';
      var nodes = Array.prototype.filter.call(el.querySelectorAll(CONTENT), function (n) {
        return !(userEl && (n === userEl || userEl.contains(n) || n.contains(userEl)));
      });
      // read only the outermost nodes: a parent already includes its children
      var roots = nodes.filter(function (n) { return !nodes.some(function (p) { return p !== n && p.contains(n); }); });
      text = clean(roots.map(function (n) { return n.textContent; }).join(' '));
      if (!text) {
        // fallback: everything in the row except the user name
        text = clean(el.textContent);
        if (user) { var i = text.indexOf(user); if (i !== -1) text = text.slice(i + user.length); }
        text = text.replace(/^[\s:]+/, '');
      }
      var mid = el.getAttribute('data-mid') || (el.querySelector('[data-mid]') || {}).getAttribute && el.querySelector('[data-mid]').getAttribute('data-mid') || '';
      return { id: mid, user: user, text: text };
    },
    // What a row looks like (structure loader and logger, see content/common.js). Kick badges are only written down:
    // the reader does not use them; the relay checks the owner.
    probe: function (el) {
      var out = [];
      var userEl = el.querySelector(USER);
      out.push(userEl ? { part: 'name', detail: 'found (' + userEl.tagName.toLowerCase() + ')' } : { part: 'name', detail: 'MISSING: no known name element', odd: true });
      var content = el.querySelector(CONTENT);
      out.push(content ? { part: 'message', detail: 'found (' + content.tagName.toLowerCase() + ')' } : { part: 'message', detail: 'no known message element: the whole row is read', odd: true });
      var badges = el.querySelectorAll('[class*="badge"] img, [class*="badge"] svg, img[class*="badge"], svg[class*="badge"]');
      if (!badges.length) out.push({ part: 'roles', detail: 'no badges on the row' });
      Array.prototype.forEach.call(badges, function (b) {
        // only the badge's own label: a parent with a title can be the name button (names are never written down)
        var label = b.getAttribute('alt') || b.getAttribute('title') || b.getAttribute('aria-label') || '';
        out.push({ part: 'roles', detail: 'badge ' + VSCapture.quote(label) + ' (written down only; not used for permissions)' });
      });
      var t = el.querySelector('time, [datetime], span[class*="time"]');
      out.push(t ? { part: 'time', detail: 'found (' + t.tagName.toLowerCase() + ')' } : { part: 'time', detail: 'not on the row (the time the extension saw it is used)' });
      return out;
    }
  });
})();
