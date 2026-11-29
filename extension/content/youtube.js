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
