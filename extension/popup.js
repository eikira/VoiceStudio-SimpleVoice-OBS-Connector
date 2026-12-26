(function () {
  'use strict';
  var S = window.VSShared;
  var $ = function (id) { return document.getElementById(id); };
  var cfg = null;
  var obsListeners = null; // OBS pages connected to the global address (VoiceStudio: from /status)
  var urls = null;

  function paint(el, text, cls) {
    el.textContent = text;
    el.className = cls || '';
  }

  // Without a suitable relay (see background.js) the extension refuses to speak: say so loudly.
  function gateCheck(force) {
    var done = function (gate) {
      var bad = gate && gate.ok === false;
      $('gate').hidden = !bad;
      if (bad) { $('gateText').textContent = S.relayGateShort(gate); $('gateLink').href = S.relayPage(gate.engine); $('gateLink').textContent = gate.engine === 'simplevoice' ? 'Download SimpleVoice OBS' : 'Download relay'; }
    };
    if (force) {
      chrome.runtime.sendMessage({ type: 'relaycheck', force: true }, function (res) { void chrome.runtime.lastError; done(res && res.gate); });
    } else {
      chrome.runtime.sendMessage({ type: 'relaycheck' }, function (res) { void chrome.runtime.lastError; done(res && res.gate); });
    }
  }

  // "Send test" speaks: gray while no voice program is connected
  function voiceCheck() {
    chrome.runtime.sendMessage({ type: 'voicestate' }, function (res) {
      void chrome.runtime.lastError;
      var voice = !!(res && res.voice);
      $('test').disabled = !voice;
      $('test').title = voice ? '' : 'No voice program is connected to the relay.';
    });
  }

  function refresh() {
    chrome.storage.local.get('config').then(function (res) {
      cfg = Object.assign({}, S.DEFAULTS, res.config || {});
      $('enabled').checked = cfg.enabled;
      paint($('readAllState'), cfg.readAll ? 'on' : 'off', cfg.readAll ? 'good' : 'muted');
      var n = (cfg.mappings || []).filter(function (m) { return m.command && m.voice; }).length;
      paint($('cmds'), n ? n + ' set up' : 'none yet', n ? '' : 'bad');
      var sv = S.isSimpleVoice(cfg);
      $('relayLabel').textContent = sv ? 'Relay (SV)' : 'Relay (VS)';
      if (!cfg.overlayId) { paint($('relay'), 'open Settings first', 'bad'); return; }

      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); }, 2000);
      chrome.storage.local.get('sbPairSecret').then(function (sec) {
        return S.relayFetch(sec.sbPairSecret, S.trimUrl(cfg.relayUrl) + '/status?id=' + encodeURIComponent(cfg.overlayId) + '&ext=' + encodeURIComponent(chrome.runtime.getManifest().version), { signal: ctrl.signal });
      })
        .then(function (r) { if (r.status === 401) { var e = new Error('unpaired'); e.unpaired = true; throw e; } return r.json(); })
        .then(function (d) {
          paint($('relay'), 'running', 'good');
          obsListeners = d.listeners;
        })
        .catch(function (e) {
          paint($('relay'), e && e.unpaired ? 'not paired' : 'not running', 'bad');
          obsListeners = null;
        })
        .then(function () { clearTimeout(timer); });
    });
    chrome.storage.local.get(['soundbites', 'rumbleEmotes']).then(function (res) {
      var n = ((res.soundbites && res.soundbites.names) || []).length;
      var e = Object.keys(res.rumbleEmotes || {}).length;
      $('emClear').hidden = !e;
      $('sbinfo').textContent = n + ' clip' + (n === 1 ? '' : 's') + (e ? ', ' + e + ' Rumble emote' + (e === 1 ? '' : 's') + ' known' : '');
    });
    chrome.storage.session.get('stats').then(function (res) {
      var st = res.stats || {};
      $('sent').textContent = String(st.sent || 0);
      $('err').textContent = st.lastError || '';
    });
  }

  // Firefox lets the user switch off site access per extension; the chat readers then never run.
  function sitesAllowed() {
    var origins = [];
    (chrome.runtime.getManifest().content_scripts || []).forEach(function (cs) {
      cs.matches.forEach(function (m) {
        var host = (m.match(/^(https:\/\/[^/]+)\//) || [])[1];
        if (host && origins.indexOf(host + '/*') === -1) origins.push(host + '/*');
      });
    });
    try {
      return chrome.permissions.contains({ origins: origins }).then(function (ok) { return !!ok; }, function () { return true; });
    } catch (e) {
      return Promise.resolve(true);
    }
  }

  // Which chat pages the extension is listening to right now.
  function refreshChat() {
    chrome.storage.session.get('chatTabs').then(function (res) {
      var map = res.chatTabs || {};
      var now = Date.now();
      var names = { twitch: 'Twitch', youtube: 'YouTube', rumble: 'Rumble', kick: 'Kick' };
      var all = Object.keys(map).map(function (k) { return map[k]; })
        .filter(function (t) { return now - t.at < 45000; });
      // One tab can have several pages inside it (Rumble's chat is inside the stream page). A page
      // without the chat list must not hide the one that has it: per tab, listening pages win.
      var tabs = all.filter(function (t) {
        return t.listening || !all.some(function (o) { return o.tab === t.tab && o.listening; });
      });
      if (!tabs.length) {
        paint($('chat'), 'not detected', 'bad');
        $('chatHint').textContent = 'Open your chat page. If it is already open and still not detected, refresh it (F5).';
        sitesAllowed().then(function (ok) {
          if (!ok) $('chatHint').textContent = 'The browser has not allowed this extension on all chat sites. Open the add-ons page (about:addons), click this extension, then Permissions, and switch the chat sites on. Then refresh your chat page (F5).';
        });
        return;
      }
      var allListening = tabs.every(function (t) { return t.listening; });
      paint($('chat'), tabs.map(function (t) {
        return (names[t.platform] || t.platform) + (t.listening ? ' listening' : ' chat list not found') + ' · ' + t.seen + ' seen';
      }).join('; '), allListening ? 'good' : 'bad');
      var last = tabs.map(function (t) { return t.last; }).filter(Boolean).pop();
      $('chatHint').textContent = allListening
        ? (last ? 'Last command seen: ' + last : 'Waiting for a message that starts with a command.')
        : 'The chat page was found, but not its message list.';
    });
  }

  // The chat bot writes only in the chats switched on here (or on its tabs in the settings).
  var botSig = '';
  function refreshBot() {
    chrome.runtime.sendMessage({ type: 'botstatus' }, function (res) {
      if (chrome.runtime.lastError || !res || !res.ok) return;
      var show = res.used && res.chats.length > 0;
      $('botBox').hidden = !show;
      var sig = JSON.stringify(res.chats);
      if (!show || sig === botSig) return;
      botSig = sig;
      var box = $('botChats');
      box.textContent = '';
      res.chats.forEach(function (c) {
        var l = document.createElement('label'), cb = document.createElement('input');
        l.className = 'inline';
        cb.type = 'checkbox'; cb.checked = c.armed;
        cb.addEventListener('change', function () {
          chrome.runtime.sendMessage({ type: 'botarm', key: c.key, on: cb.checked }, function () { void chrome.runtime.lastError; botSig = ''; refreshBot(); });
        });
        l.append(cb, document.createTextNode(window.VSBot.PLATFORM_NAMES[c.platform] + ': ' + c.room));
        box.appendChild(l);
      });
    });
  }

  $('enabled').addEventListener('change', function () {
    chrome.storage.local.get('config').then(function (res) {
      var c = Object.assign({}, S.DEFAULTS, res.config || {});
      c.enabled = $('enabled').checked;
      return chrome.storage.local.set({ config: c });
    });
  });
  // "Clear" clears nothing here: it opens the list in Settings
  $('emClear').addEventListener('click', function () { chrome.tabs.create({ url: chrome.runtime.getURL('options.html#behavior/loader') }); window.close(); });
  $('settings').addEventListener('click', function () { chrome.runtime.openOptionsPage(); window.close(); });
  // ---- the five OBS address buttons: copy the address; a small chain shows whether an OBS page is connected ----
  var CHAIN_ON = '<svg viewBox="0 0 16 16" fill="none" stroke="#2e9e4f" stroke-width="2" stroke-linecap="round"><rect x="1.5" y="5.5" width="8" height="5" rx="2.5"/><rect x="6.5" y="5.5" width="8" height="5" rx="2.5"/></svg>';
  var CHAIN_OFF = '<svg viewBox="0 0 16 16" fill="none" stroke="#c0392b" stroke-width="2" stroke-linecap="round"><rect x="0.8" y="5.5" width="6" height="5" rx="2.5"/><rect x="9.2" y="5.5" width="6" height="5" rx="2.5"/><path d="M3 14 13 2"/></svg>';
  var WHICH = ['global', 'rumble', 'youtube', 'twitch', 'kick'];

  function urlOf(which) {
    if (!urls) return null;
    return which === 'global' ? urls.global : (urls.platforms || {})[which] || null;
  }

  function paintUrls() {
    var sv = cfg && S.isSimpleVoice(cfg);
    WHICH.forEach(function (w) {
      var b = document.querySelector('.urlBtn[data-which="' + w + '"]');
      var chain = b.querySelector('.chain');
      var u = urlOf(w);
      var connected = u && typeof u.connected === 'number' ? u.connected : (w === 'global' ? obsListeners : null);
      b.disabled = !u || !u.url;
      if (w !== 'global' && !sv) b.title = 'Needs SimpleVoice OBS (the relay of VoiceStudio has one address)';
      chain.hidden = connected === null || connected === undefined;
      if (!chain.hidden) { chain.innerHTML = connected > 0 ? CHAIN_ON : CHAIN_OFF; b.setAttribute('aria-label', (w) + (connected > 0 ? ': OBS page connected' : ': no OBS page connected')); }
    });
  }

  function refreshUrls(force) {
    chrome.runtime.sendMessage({ type: 'obsurls', force: !!force }, function (res) {
      void chrome.runtime.lastError;
      if (res && res.urls) urls = res.urls;
      if (res && !res.ok && res.urls) { // cached list: the addresses can still be copied, the chains say "not connected" only when known
        urls = JSON.parse(JSON.stringify(res.urls));
        urls.global.connected = null;
        Object.keys(urls.platforms || {}).forEach(function (k) { urls.platforms[k].connected = null; });
      }
      paintUrls();
    });
  }

  WHICH.forEach(function (w) {
    document.querySelector('.urlBtn[data-which="' + w + '"]').addEventListener('click', function () {
      var u = urlOf(w);
      if (!u || !u.url) { paint($('msg'), 'Open Settings first.', 'status bad'); return; }
      navigator.clipboard.writeText(u.url).then(function () { paint($('msg'), (w === 'global' ? 'Global' : w.charAt(0).toUpperCase() + w.slice(1)) + ' address copied.', 'status good'); });
    });
  });

  $('test').addEventListener('click', function () {
    paint($('msg'), 'Sending...', 'status muted');
    chrome.runtime.sendMessage({ type: 'test' }, function (res) {
      if (chrome.runtime.lastError || !res) { paint($('msg'), 'Could not reach the extension.', 'status bad'); return; }
      if (!res.ok) { paint($('msg'), res.error || 'Failed', 'status bad'); return; }
      paint($('msg'), res.listeners > 0 ? 'Sent. You should hear it in OBS.' : 'Sent, but no OBS page is connected.', res.listeners > 0 ? 'status good' : 'status bad');
      refresh();
    });
  });

  // ---- update notice (the check itself runs in the background, at most once a day) ----------
  function showUpdate() {
    chrome.storage.local.get(['update', 'config']).then(function (res) {
      var u = res.update;
      var on = !res.config || res.config.updateCheck !== false;
      var show = on && u && S.newerThan(u.latest, chrome.runtime.getManifest().version);
      $('updateBox').hidden = !show;
      if (show) { $('updateVer').textContent = u.latest; $('updateLink').href = S.RELEASES_PAGE; }
    });
  }
  chrome.runtime.sendMessage({ type: 'updatecheck' }, function () { void chrome.runtime.lastError; showUpdate(); });
  showUpdate();

  $('version').textContent = chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version;
  gateCheck(true);
  refreshUrls(true);
  refresh();
  refreshChat();
  refreshBot();
  setInterval(function () { refresh(); refreshChat(); refreshBot(); gateCheck(false); voiceCheck(); paintUrls(); }, 3000);
  voiceCheck();
  setInterval(function () { refreshUrls(false); }, 6000);
})();
