/* Rumble live chat: the chat popout (/chat/popup/...) and the chat inside a live page. */
// Rumble shows an emote as a picture without any name in it (alt and title are empty; the file name is
// something like iw9Cc.baa.png). The names are in the page itself: the script that starts the chat holds
// the whole emote list (name and picture file), which is read once. The emote buttons of the page
// (data-js-emote=":bbc:" next to the same picture) add to it. The list is kept and only grows.
// A picture in a chat message is then turned back into :name: when that name has a sound clip.
var emoteByPicture = {};
var emoteFrom = {};       // picture file -> the channel that owns the emote (for "forget" in Settings)
var forgotten = {};       // forgotten while this page is open: not learned again before it is loaded again
function keepEmotes() {
  try { chrome.storage.local.set({ rumbleEmotes: emoteByPicture, rumbleEmoteFrom: emoteFrom }); } catch (e) { /* extension reloaded */ }
}
function pictureKey(img) {
  var src = String(img.getAttribute('src') || '').split('?')[0];
  return src.split('/').pop();
}
function learnEmotes() {
  var added = false;
  document.querySelectorAll('[data-js-emote]').forEach(function (el) {
    var name = String(el.getAttribute('data-js-emote') || '').replace(/:/g, '').trim();
    var img = el.tagName === 'IMG' ? el : el.querySelector('img');
    var key = img ? pictureKey(img) : '';
    if (name && key && !forgotten[key] && emoteByPicture[key] !== name) { emoteByPicture[key] = name; added = true; }
  });
  if (added) keepEmotes();
}
// The emote list inside the page's own script (see parseEmoteGroups in lib/shared.js). Tried until it is found.
function learnFromPageData() {
  var found = false;
  document.querySelectorAll('script:not([src])').forEach(function (sc) {
    var text = sc.textContent || '';
    if (found || text.indexOf('RumbleChat(') === -1) return;
    var r = self.VSShared ? self.VSShared.parseEmoteGroups(text) : { error: 'no parser' };
    if (r.error) return;
    found = true;
    // The Settings page asks for this list through a tab it opened itself (see "Open in a tab" there).
    try { chrome.runtime.sendMessage({ type: 'emotelist', groups: r.groups }, function () { void chrome.runtime.lastError; }); } catch (e) { /* extension reloaded */ }
    var added = false;
    r.groups.forEach(function (g) {
      g.emotes.forEach(function (e) {
        var key = String(e.file).split('?')[0].split('/').pop();
        if (!key || forgotten[key]) return;
        var owner = g.sitewide ? 'Rumble, for every channel' : String(g.channel || '').slice(0, 80);
        if (emoteByPicture[key] !== e.name || (owner && emoteFrom[key] !== owner)) { emoteByPicture[key] = e.name; if (owner) emoteFrom[key] = owner; added = true; }
      });
    });
    if (added) keepEmotes();
  });
  return found;
}
var pageDataTries = 0;
var pageDataTimer = setInterval(function () {
  if (learnFromPageData() || ++pageDataTries > 30) clearInterval(pageDataTimer);
}, 1000);

try {
  chrome.storage.local.get(['rumbleEmotes', 'rumbleEmoteFrom'], function (r) {
    var saved = (r && r.rumbleEmotes) || {}, from = (r && r.rumbleEmoteFrom) || {};
    Object.keys(saved).forEach(function (k) { if (!emoteByPicture[k]) emoteByPicture[k] = saved[k]; });
    Object.keys(from).forEach(function (k) { if (!emoteFrom[k]) emoteFrom[k] = from[k]; });
    learnEmotes();
    learnFromPageData();
  });
} catch (e) { /* extension reloaded */ }
setInterval(learnEmotes, 4000);
// Settings "forget": drop them here too, else this page would write them back.
try {
  chrome.storage.onChanged.addListener(function (changes, area) {
    var gone = area === 'local' && changes.rumbleForgot && changes.rumbleForgot.newValue;
    if (!gone) return;
    (gone.keys || []).forEach(function (k) { forgotten[k] = 1; delete emoteByPicture[k]; delete emoteFrom[k]; });
  });
} catch (e) { /* extension reloaded */ }

// At most once every 2 seconds, so a busy chat does not make the page read its data again and again.
var lastRelearn = 0;
function relearnNow() {
  var now = Date.now();
  if (now - lastRelearn < 2000) return;
  lastRelearn = now;
  learnEmotes();
  if (!pageDataFound) pageDataFound = learnFromPageData();
}
var pageDataFound = false;

// The message text. A picture is written as :name: when its name is known and has a sound clip; any
// other picture adds nothing, as before. A picture with a name in alt or title is read from there too.
function messageText(node, isEmote) {
  var out = '';
  node.childNodes.forEach(function (n) {
    if (n.nodeType === 3) { out += n.textContent; return; }
    if (n.nodeType !== 1) return;
    if (n.tagName === 'IMG') {
      if (!emoteByPicture[pictureKey(n)]) relearnNow(); // a picture that is not known yet: look at the page again now, not only at the next timer
      var names = [emoteByPicture[pictureKey(n)], n.getAttribute('alt'), n.getAttribute('title'), n.getAttribute('data-emote'), n.getAttribute('data-name'), n.getAttribute('aria-label')];
      for (var i = 0; i < names.length; i++) {
        var nm = String(names[i] || '').replace(/:/g, '').trim();
        if (nm && isEmote(nm)) { out += ' :' + nm + ': '; break; }
      }
      return;
    }
    out += messageText(n, isEmote);
  });
  return out;
}

// The badges next to a name, as the same words the Rumble API uses (admin, moderator, subscriber, whale-gray,
// whale-yellow, whale-blue). Each badge picture has a title and a file name (locals_48.png, whale_blue_48.png,
// moderator_48.png). A subscriber's row also carries the class chat-history--subscribed.
// The word for one badge picture, or '' when it is not a role the reader knows.
function badgeWord(img) {
  var t = (String(img.getAttribute('title') || '') + ' ' + String(img.getAttribute('src') || '')).toLowerCase();
  if (t.indexOf('admin') !== -1) return 'admin';
  if (t.indexOf('moderator') !== -1) return 'moderator';
  if (t.indexOf('locals') !== -1) return 'subscriber'; // a Locals supporter counts as a Sub (before the supporter words below)
  if (t.indexOf('supporter++') !== -1 || t.indexOf('whale_blue') !== -1) return 'whale-blue';
  if (t.indexOf('supporter+') !== -1 || t.indexOf('whale_yellow') !== -1) return 'whale-yellow';
  if (t.indexOf('supporter') !== -1 || t.indexOf('whale_gray') !== -1) return 'whale-gray';
  if (/\bsub\b/.test(t)) return 'subscriber';
  return '';
}
function rowBadges(el) {
  var out = [];
  el.querySelectorAll('.chat-history--badges-wrapper img').forEach(function (img) {
    var w = badgeWord(img);
    if (w) out.push(w);
  });
  // Rumble's own chat script adds this class exactly for a paid subscriber of the channel or a Locals supporter.
  if (el.classList.contains('chat-history--subscribed') && out.indexOf('subscriber') === -1) out.push('subscriber');
  return out;
}

// ---- chat structure (see "probe" in content/common.js): what a row looks like, against what the reader expects ----
// Rumble's chat script (2026-12) builds a row as: li.chat-history--row (data-message-id, data-message-user-id = the
// account, data-entity-type = "user" or "channel", class chat-history--subscribed for a paid subscriber or a Locals
// supporter) > .chat-history--username, .chat-history--badges-wrapper img.chat-history--user-badge (title = the
// badge's name, src = its picture), .chat-history--message. A row has no time. Rants and notifications are other rows.
function fileOf(src) { return String(src || '').split('?')[0].split('/').pop().slice(0, 60); }
function rowClasses(el) { return VSCapture.quote(String(el.className || '').replace(/\bjs-[\w-]+/g, '')); }
function probeRow(el) {
  var out = [];
  if (el.classList.contains('chat-history--rant')) {
    out.push({ part: 'row', detail: 'rant row (paid message): read as a donation' });
    return out;
  }
  if (el.querySelector('.js-chat-gift__author-name')) { out.push({ part: 'row', detail: 'gift row: read as a donation' }); return out; }
  if (el.classList.contains('chat-history__incoming-raid-container')) { out.push({ part: 'row', detail: 'raid row: read as a donation' }); return out; }
  if (el.querySelector('.chat-history--notification, .chat-history--general-notification')) {
    out.push({ part: 'row', detail: 'notification row: not a chat message' });
    return out;
  }
  var name = el.querySelector('.chat-history--username');
  var msg = el.querySelector('.chat-history--message');
  if (!name && !msg) {
    out.push({ part: 'row', detail: 'row without a name and without a message, classes ' + rowClasses(el), odd: true });
    return out;
  }
  out.push(name ? { part: 'name', detail: 'found in .chat-history--username' }
    : { part: 'name', detail: 'MISSING: no .chat-history--username in a row with classes ' + rowClasses(el), odd: true });
  out.push(msg ? { part: 'message', detail: 'found in .chat-history--message' }
    : { part: 'message', detail: 'MISSING: no .chat-history--message in a row with classes ' + rowClasses(el), odd: true });
  var kind = el.getAttribute('data-entity-type');
  if (kind === 'channel') out.push({ part: 'name', detail: 'written under a channel name (data-entity-type "channel"): the badges are still the account\'s' });
  else if (kind === 'user') out.push({ part: 'name', detail: 'written as the account (data-entity-type "user")' });
  else out.push({ part: 'name', detail: 'no data-entity-type on the row', odd: true });
  if (!el.getAttribute('data-message-user-id')) out.push({ part: 'name', detail: 'no account id (data-message-user-id) on the row', odd: true });
  var words = [];
  var wrap = el.querySelector('.chat-history--badges-wrapper');
  if (!wrap) out.push({ part: 'roles', detail: 'no badges on the row' });
  else {
    wrap.querySelectorAll('img').forEach(function (img) {
      var w = badgeWord(img);
      var what = 'title ' + VSCapture.quote(img.getAttribute('title')) + ', file ' + fileOf(img.getAttribute('src'));
      if (w) { words.push(w); out.push({ part: 'roles', detail: w + ' <- ' + what }); }
      else if (/verified/i.test(what)) out.push({ part: 'roles', detail: 'verified (not a role) <- ' + what });
      else out.push({ part: 'roles', detail: 'UNKNOWN badge, not used for permissions: ' + what, odd: true });
    });
    if (!wrap.querySelector('img')) out.push({ part: 'roles', detail: 'no badges on the row' });
  }
  var marked = el.classList.contains('chat-history--subscribed');
  var subBadge = words.indexOf('subscriber') !== -1;
  if (marked && subBadge) out.push({ part: 'roles', detail: 'row marked subscribed (chat-history--subscribed) and a subscriber badge' });
  else if (marked) out.push({ part: 'roles', detail: 'row marked subscribed (chat-history--subscribed) without a subscriber badge: counted as subscriber' });
  else if (subBadge) out.push({ part: 'roles', detail: 'subscriber badge, but the row is not marked subscribed (chat-history--subscribed)', odd: true });
  var t = el.querySelector('time, [datetime], [data-timestamp], [data-time], [class*="timestamp"]');
  if (t) out.push({ part: 'time', detail: 'a time is on the row now: ' + t.tagName.toLowerCase() + ' ' + VSCapture.quote(t.className), odd: true });
  else out.push({ part: 'time', detail: 'not on the row (the time the extension saw it is used)' });
  return out;
}

var rumbleOpts = {
  platform: 'rumble',
  containerSelector: '#chat-history-list, .chat--height',
  // rows of the list: messages, rants, subscription notices, gifts and raids (the last two are not .chat-history--row)
  messageSelector: '.chat-history--row, #chat-history-list > li',
  // for the chat overlay (Settings > Chatmaker); the avatar is looked for by its name (see findAvatar in content/common.js)
  rich: { name: '.chat-history--username, .chat-history--rant-username, .chat-history--notification-username', body: '.chat-history--message, .chat-history--rant-text', badge: '.chat-history--badges-wrapper img', avatarBg: '.chat--profile-pic' },
  // Rumble marks a message a moderator removed (and every message of a muted user) with this class.
  deleted: function (el) { return el.classList.contains('chat-history--row--deleted'); },
  settleMs: 350,
  // for the chat bot: the chat of this page, its box and send button. Only the chat form is used, never the box for
  // the comments under the video.
  room: function () {
    var popup = /^\/chat\/popup\/(\d+)/.exec(location.pathname);
    return popup ? 'popup ' + popup[1] : location.pathname.replace(/^\//, '').split('-')[0].replace(/\.html$/, '');
  },
  compose: function () {
    var form = document.getElementById('chat-message-form');
    var box = form && form.elements.namedItem('message');
    return box ? { input: box, button: form.elements.namedItem('send'), kind: 'field' } : null;
  },
  extract: function (el) {
    var isEmote = rumbleOpts.isEmote || function () { return false; };
    var id = el.getAttribute('data-message-id') || '';
    function txt(sel) { var n = el.querySelector(sel); return n ? n.textContent.trim() : ''; }
    // gifted subscriptions: their own row, not a .chat-history--row
    if (el.querySelector('.js-chat-gift__author-name')) {
      return { id: id, user: txt('.js-chat-gift__author-name'), badges: [], text: '', don: { kind: 'gifted', count: parseInt(txt('.js-chat-gift__gift-count'), 10) || 1 } };
    }
    if (el.classList.contains('chat-history__incoming-raid-container')) {
      return { id: id, user: txt('[data-js="raid_owner_name"]'), badges: [], text: '', don: { kind: 'raid' } };
    }
    // a subscription (or Locals supporter) notice
    if (el.querySelector('.chat-history--notification')) {
      return { id: id, user: txt('.chat-history--notification-username'), badges: rowBadges(el), text: txt('.chat-history--notification-text'), don: { kind: 'sub' } };
    }
    var rant = el.classList.contains('chat-history--rant');
    var msg = el.querySelector(rant ? '.chat-history--rant-text' : '.chat-history--message');
    if (!msg) return null;
    var out = { id: id, user: txt(rant ? '.chat-history--rant-username' : '.chat-history--username'), badges: rowBadges(el), text: messageText(msg, isEmote) };
    if (rant) out.don = { kind: 'rant', text: txt('.chat-history--rant-price') };
    return out;
  },
  probe: probeRow
};
VSCapture.start(rumbleOpts);
