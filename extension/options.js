(function () {
  'use strict';
  var S = window.VSShared;
  // Firefox or Chrome: a few help texts differ (see .ffOnly / .crOnly in ui.css).
  if (location.protocol === 'moz-extension:') document.documentElement.classList.add('ff');
  var isEdge = /\bEdg\//.test(navigator.userAgent);
  if (isEdge) document.documentElement.classList.add('edge');
  var $ = function (id) { return document.getElementById(id); };
  // The relay address as typed in the pairing section (or the default).
  function relayUrlValue() { return S.trimUrl($('relayUrl').value) || S.DEFAULTS.relayUrl; }
  var overlayId = '';
  var voices = []; // [{ id, name }] loaded from the chosen engine (VoiceStudio or SimpleVoice OBS)
  var knownModels = [{ id: 'tts-1-hd', name: 'tts-1-hd' }, { id: 'tts-1', name: 'tts-1' }];
  var pickers = []; // every dropdown, so all of them can be refreshed after loading voices/models
  var CUSTOM = '__custom__';
  var modelPicker = null;

  /*
   * A real dropdown that always lists every entry. (A text box with a type-ahead list only shows
   * entries matching what is already typed, which hides the rest.) "Custom..." lets you type a
   * value that is not listed.
   * opts: { value, fallbackName, placeholder, blankLabel (adds an empty choice), source() -> [{ id, name }] }
   */
  function Picker(opts) {
    var wrap = document.createElement('div');
    wrap.className = 'picker';
    var select = document.createElement('select');
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = opts.placeholder || '';
    var value = opts.value || '';
    var current = []; // the items shown by the last render
    var self = { el: wrap };

    function addOption(val, label, title) {
      var o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      if (title) o.title = title;
      select.appendChild(o);
    }

    function render() {
      var list = opts.source().slice();
      // A saved voice whose name we know but that is not in the loaded list (yet) still shows by name.
      if (value && opts.fallbackName && !list.some(function (it) { return it.id === value; })) {
        list.push({ id: value, name: opts.fallbackName });
      }
      current = list;
      var plain = !list.length && !opts.blankLabel; // nothing to choose from: just a text field
      var nameCount = {};
      list.forEach(function (it) { var n = it.name || it.id; nameCount[n] = (nameCount[n] || 0) + 1; });
      select.textContent = '';
      if (opts.blankLabel) addOption('', opts.blankLabel);
      list.forEach(function (it) {
        var n = it.name || it.id;
        addOption(it.id, nameCount[n] > 1 && n !== it.id ? n + ' (' + it.id + ')' : n, it.id);
      });
      addOption(CUSTOM, 'Custom...');
      var known = list.some(function (it) { return it.id === value; });
      if (value === '' && opts.blankLabel) select.value = '';
      else if (known) select.value = value;
      else select.value = CUSTOM;
      select.style.display = plain ? 'none' : '';
      input.value = select.value === CUSTOM ? value : '';
      input.style.display = plain || select.value === CUSTOM ? '' : 'none';
    }

    self.get = function () {
      if (select.style.display === 'none' || select.value === CUSTOM) return input.value.trim();
      return select.value;
    };
    // The display name of the selected entry ('' when it has none, or is a custom value).
    self.getName = function () {
      var v = self.get();
      for (var i = 0; i < current.length; i++) {
        if (current[i].id === v) return current[i].name && current[i].name !== v ? current[i].name : '';
      }
      return '';
    };
    self.refresh = function () { value = self.get(); render(); };
    select.addEventListener('change', function () {
      if (select.value === CUSTOM) { input.style.display = ''; input.focus(); }
      else input.style.display = 'none';
    });
    wrap.append(select, input);
    render();
    pickers.push(self);
    return self;
  }

  function refreshPickers() {
    pickers = pickers.filter(function (p) { return p.el.isConnected; });
    pickers.forEach(function (p) { p.refresh(); });
    renderPool();
  }

  function setStatus(el, text, cls) {
    el.textContent = text || '';
    el.className = 'status' + (cls ? ' ' + cls : '');
  }

  // ---- permissions for hosts other than this PC -------------------------------------------
  // Must be the first async call in a click handler so the browser treats it as user-initiated.
  function ensurePermissions(urls) {
    var patterns = [];
    urls.forEach(function (u) {
      var p = S.permissionPattern(u);
      if (p && patterns.indexOf(p) === -1) patterns.push(p);
    });
    if (!patterns.length) return Promise.resolve(true);
    return chrome.permissions.request({ origins: patterns });
  }

  // ---- mapping rows -----------------------------------------------------------------------
  function addRow(m) {
    m = m || {};
    var row = document.createElement('div');
    row.className = 'row';

    var st = document.createElement('div');
    st.className = 'rowStatus muted';

    // Command: the "!" is fixed and added automatically; the user types only what follows it.
    var cmdWrap = document.createElement('div');
    cmdWrap.className = 'cmd';
    var bang = document.createElement('span');
    bang.className = 'bang'; bang.textContent = '!';
    var cmd = document.createElement('input');
    cmd.type = 'text'; cmd.className = 'command'; cmd.placeholder = 'command/name';
    cmd.value = m.command ? S.normalizeCommand(m.command) : '';
    cmdWrap.append(bang, cmd);

    function checkLength() {
      var c = S.normalizeCommand(cmd.value);
      var tooLong = Array.from(c).length > S.MAX_COMMAND_CHARS;
      cmd.classList.toggle('over', tooLong);
      if (tooLong) {
        st.className = 'rowStatus bad';
        st.textContent = 'Too long. Maximum is ' + S.MAX_COMMAND_CHARS + ' characters.';
      } else if (st.className.indexOf('bad') !== -1) {
        st.className = 'rowStatus muted'; st.textContent = '';
      }
    }
    cmd.addEventListener('input', checkLength);
    cmd.addEventListener('blur', function () { cmd.value = S.normalizeCommand(cmd.value); checkLength(); });

    var voice = Picker({
      value: m.voice || '', fallbackName: m.voiceName || '', placeholder: 'voice name / profile ID',
      blankLabel: '- choose a voice -', source: function () { return voices; }
    });
    // Who may use it: a level (everyone, supporters, subscribers, moderators, channel owner), see LEVELS in lib/shared.js.
    var who = document.createElement('select');
    who.className = 'who';
    S.LEVELS.forEach(function (l) {
      var op = document.createElement('option'); op.value = l.id; op.textContent = l.label; who.appendChild(op);
    });
    who.value = S.normalizeLevel(m.access);
    who.addEventListener('change', function () { syncWho(); });
    row._voice = voice;
    row._model = m.model || ''; // a model typed for this command in an older version is kept as it was (it is not edited here any more)

    var actions = document.createElement('div');
    actions.className = 'actions';
    var test = document.createElement('button');
    test.className = 'small'; test.textContent = 'Test'; test.title = 'Play a test sentence with this voice (through your OBS page)';
    var del = document.createElement('button');
    del.className = 'small'; del.textContent = '×'; del.title = 'Remove';
    actions.append(test, del);

    del.addEventListener('click', function () { row.remove(); });
    test.addEventListener('click', function () { testRow(row, st); });

    // ticked: {voices} in the chat bot's texts leaves this voice out; the voice itself works as before
    var skip = document.createElement('label'), skipBox = document.createElement('input');
    skip.className = 'unlist'; skip.title = 'Ticked: this voice is left out of {voices} (chat replies and timed messages). It still works.';
    skipBox.type = 'checkbox'; skipBox.className = 'unlisted'; skipBox.checked = m.unlisted === true;
    var skipText = document.createElement('span');
    skipText.textContent = 'Hide from {voices}';
    skip.append(skipBox, skipText);

    row.append(cmdWrap, voice.el, who, skip, actions, st);
    $('mappings').appendChild(row);
    checkLength();
    return row;
  }

  // A level other than "Everyone" works from the badges in the chat; the relay's role check is asked when they are not enough.
  var WHO_NOTE = 'Uses the badges in the chat. If they are not enough, the relay is asked (platform connection, if set up).';
  function syncWho() {
    document.querySelectorAll('#mappings .row').forEach(function (r) {
      var sel = r.querySelector('select.who');
      var st = r.querySelector('.rowStatus');
      if (sel.value !== 'everyone') {
        if (st.className.indexOf('bad') === -1) { st.className = 'rowStatus muted'; st.textContent = WHO_NOTE; }
      } else if (st.textContent === WHO_NOTE) { st.className = 'rowStatus muted'; st.textContent = ''; }
    });
  }

  function readRow(row) {
    return {
      command: S.normalizeCommand(row.querySelector('.command').value),
      voice: row._voice.get(),
      voiceName: row._voice.getName(),
      model: row._model,
      access: S.normalizeLevel(row.querySelector('select.who').value),
      unlisted: row.querySelector('.unlisted').checked
    };
  }

  // ---- section 5: read all chat ------------------------------------------------------------
  var allVoicePicker = null, allNamePicker = null, poolSel = {}, poolNames = {};
  var botPicker = null, botTimedPicker = null; // the shared voices of spoken chat replies, and of timed messages
  // The setups of both programs (sections 3 and 5). The one on the page is `shownEngine`; its values are read from the page.
  var profiles = {}, shownEngine = 'voicestudio';

  function renderPool() {
    var box = $('pool');
    box.textContent = '';
    var list = voices.slice();
    Object.keys(poolSel).forEach(function (id) {
      if (!list.some(function (v) { return v.id === id; })) list.push({ id: id, name: poolNames[id] || id });
    });
    if (!list.length) { box.textContent = 'No voices loaded yet.'; return; }
    list.forEach(function (v) {
      var l = document.createElement('label');
      l.className = 'inline';
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = !!poolSel[v.id];
      cb.addEventListener('change', function () { if (cb.checked) { poolSel[v.id] = true; poolNames[v.id] = v.name || ''; } else delete poolSel[v.id]; });
      l.append(cb, document.createTextNode(v.name || v.id));
      box.appendChild(l);
    });
  }
  function setAllPool(on) {
    poolSel = {};
    if (on) voices.forEach(function (v) { poolSel[v.id] = true; poolNames[v.id] = v.name || ''; });
    renderPool();
  }
  function allMode() {
    var r = document.querySelector('input[name=allMode]:checked');
    return r ? r.value : 'fixed';
  }
  function syncAllUi() {
    var m = allMode();
    $('allVoiceBox').hidden = m !== 'fixed';
    $('allPoolBox').hidden = m === 'fixed';
    $('nameBox').hidden = !$('allSayName').checked;
  }
  function fillReadAll(cfg) {
    $('readAll').checked = !!cfg.readAll;
    var r = document.querySelector('input[name=allMode][value=' + cfg.allVoiceMode + ']');
    (r || document.querySelector('input[name=allMode][value=fixed]')).checked = true;
    $('allVoicePicker').textContent = '';
    allVoicePicker = Picker({ value: cfg.allVoice, fallbackName: cfg.allVoiceName, placeholder: 'voice name / profile ID', blankLabel: '- choose a voice -', source: function () { return voices; } });
    $('allVoicePicker').appendChild(allVoicePicker.el);
    $('allNameVoicePicker').textContent = '';
    allNamePicker = Picker({ value: cfg.allNameVoice, fallbackName: cfg.allNameVoiceName, placeholder: 'voice name / profile ID', blankLabel: 'same as the line', source: function () { return voices; } });
    $('allNameVoicePicker').appendChild(allNamePicker.el);
    poolSel = {}; poolNames = {};
    (cfg.allVoices || []).forEach(function (v) { poolSel[v.id] = true; poolNames[v.id] = v.name || ''; });
    renderPool();
    $('allSayName').checked = !!cfg.allSayName;
    $('allSkipRepeatName').checked = cfg.allSkipRepeatName !== false;
    $('allIgnoreLinks').checked = cfg.allIgnoreLinks !== false;
    $('allIgnoreBang').checked = cfg.allIgnoreBang !== false;
    $('blockedWords').value = cfg.blockedWords || '';
    $('allCooldown').value = cfg.allCooldownSec;
    $('maxQueue').value = cfg.maxQueue;
    syncAllUi();
  }
  function collectReadAll() {
    var pool = Object.keys(poolSel).map(function (id) { return { id: id, name: poolNames[id] || '' }; });
    return {
      readAll: $('readAll').checked,
      allVoiceMode: allMode(),
      allVoice: allVoicePicker.get(),
      allVoiceName: allVoicePicker.getName(),
      allVoices: pool,
      allSayName: $('allSayName').checked,
      allNameVoice: allNamePicker.get(),
      allNameVoiceName: allNamePicker.getName(),
      allSkipRepeatName: $('allSkipRepeatName').checked,
      allIgnoreLinks: $('allIgnoreLinks').checked,
      allIgnoreBang: $('allIgnoreBang').checked,
      blockedWords: $('blockedWords').value,
      allCooldownSec: Math.max(0, Math.min(3600, parseInt($('allCooldown').value, 10) || 0)),
      maxQueue: Math.max(1, Math.min(100, parseInt($('maxQueue').value, 10) || S.DEFAULTS.maxQueue))
    };
  }

  // ---- the speech engine: VoiceStudio or SimpleVoice OBS ------------------------------------
  function curEngine() { return $('engine').value === 'simplevoice' ? 'simplevoice' : 'voicestudio'; }
  function engName() { return S.ENGINE_NAMES[curEngine()]; }
  function relayTextAddress() {
    return curEngine() === 'simplevoice' ? 'github.com/eikira/SimpleVoice-OBS' : 'github.com/eikira/VoiceStudio-OBS-Connector-Relay';
  }

  // Shows only what the chosen engine needs. `changedByUser`: the voice list belongs to the other program now.
  function applyEngine(changedByUser, skipCheck) {
    var sv = curEngine() === 'simplevoice';
    document.body.classList.toggle('sv', sv);
    document.dispatchEvent(new Event('vs-engine'));
    checkVoiceUpload();
    // Soundbites only exist in SimpleVoice OBS: with VoiceStudio nothing in the section can be used.
    $('sbSet').disabled = $('sbLimitSet').disabled = !sv;
    $('sbWhy').hidden = sv;
    document.querySelectorAll('.engName').forEach(function (el) { el.textContent = engName(); });
    if (changedByUser) {
      // Each program keeps its own sections 3 and 5: keep what is on the page for the old one, show the other one's.
      profiles[shownEngine] = S.profileOf(collect());
      shownEngine = curEngine();
      fillProfile(profiles[shownEngine]);
      voices = [];
      refreshPickers();
      setStatus($('voiceStatus'), 'Showing the ' + engName() + ' setup. Click "Load voices".', 'muted');
      setStatus($('vsStatus'), '', 'muted');
      if (!skipCheck) checkPairing();
    }
  }

  function collect() {
    var cfg = Object.assign({
      enabled: $('enabled').checked,
      engine: curEngine(),
      relayUrl: S.trimUrl($('relayUrl').value) || S.DEFAULTS.relayUrl,
      overlayId: overlayId,
      model: modelPicker.get() || S.DEFAULTS.model,
      mappings: Array.prototype.map.call(document.querySelectorAll('#mappings .row'), readRow)
        .filter(function (m) { return m.command || m.voice; }),
      removeCommand: $('removeCommand').checked,
      maxChars: Math.max(10, Math.min(2000, parseInt($('maxChars').value, 10) || S.DEFAULTS.maxChars)),
      cooldownSec: Math.max(0, Math.min(3600, parseInt($('cooldown').value, 10) || 0)),
      ignoredNames: $('ignoredNames').value,
      namesV2: true, // the Chatmaker's own name list is merged into this one (S.withDefaults)
      updateCheck: $('updateCheck').checked
    }, collectReadAll());
    cfg.bot = window.BotUI.collect();
    cfg.botVoice = botPicker.get();
    cfg.botVoiceName = botPicker.getName();
    cfg.botTimedVoice = botTimedPicker.get();
    cfg.botTimedVoiceName = botTimedPicker.getName();
    cfg.chat = window.ChatmakerUI.collect();
    cfg.chat.s.ignore = ''; // merged into ignoredNames; the extension drops those names before the overlay sees them
    if (dvPicker) cfg.chat.dv = { on: $('dvOn').checked, voice: dvPicker.get(), voiceName: dvPicker.getName(), vol: parseFloat($('dvVol').value) || 1, order: $('dvOrder').value };
    cfg.profiles = {};
    S.ENGINES.forEach(function (e) { cfg.profiles[e] = e === cfg.engine ? S.profileOf(cfg) : profiles[e] || S.defaultProfile(); });
    S.ENGINES.forEach(function (e) { delete cfg.profiles[e].ignoredNames; }); // one list for both programs now (6. Behavior + Spamguard)
    return cfg;
  }

  function validate(cfg) {
    if (!S.isValidHttpUrl(cfg.relayUrl)) return 'The relay address must start with http:// or https://';
    var seen = {};
    for (var i = 0; i < cfg.mappings.length; i++) {
      var m = cfg.mappings[i];
      if (!m.command) return 'Row ' + (i + 1) + ' has a voice but no command.';
      var problem = S.commandProblem(m.command);
      if (problem) return problem;
      if (!m.voice) return 'Command !' + m.command + ' has no voice.';
      if (seen[m.command]) return 'Command !' + m.command + ' is listed twice.';
      seen[m.command] = true;
    }
    var botProblem = window.VSBot.problem(cfg.bot, cfg.mappings.map(function (x) { return x.command; }));
    if (botProblem) return botProblem + ' (3. Commands and voices)';
    if (cfg.readAll) {
      if (cfg.allVoiceMode === 'fixed' && !cfg.allVoice) return 'Read all chat: choose the fixed voice (section 5).';
      if (cfg.allVoiceMode !== 'fixed' && !cfg.allVoices.length) return 'Read all chat: tick at least one voice for the randomizer (section 5).';
    }
    return '';
  }

  // ---- OBS addresses --------------------------------------------------------------------------
  // SimpleVoice OBS owns them (global + one per platform); the extension asks with signed calls (background.js) and
  // keeps the last list. VoiceStudio has one address, made here from the ID.
  var CHAIN_ON = '<svg viewBox="0 0 16 16" fill="none" stroke="#2e9e4f" stroke-width="2" stroke-linecap="round"><title>An OBS page is connected</title><rect x="1.5" y="5.5" width="8" height="5" rx="2.5"/><rect x="6.5" y="5.5" width="8" height="5" rx="2.5"/></svg>';
  var CHAIN_OFF = '<svg viewBox="0 0 16 16" fill="none" stroke="#c0392b" stroke-width="2" stroke-linecap="round"><title>No OBS page is connected</title><rect x="0.8" y="5.5" width="6" height="5" rx="2.5"/><rect x="9.2" y="5.5" width="6" height="5" rx="2.5"/><path d="M3 14 13 2"/></svg>';
  var URL_WHICH = ['global', 'rumble', 'youtube', 'twitch', 'kick'];
  var urlsData = null;

  function refreshObsUrl() {
    var sv = curEngine() === 'simplevoice';
    URL_WHICH.forEach(function (w) {
      var line = document.querySelector('.urlLine[data-which="' + w + '"]');
      var u = null;
      if (w === 'global') u = sv ? (urlsData && urlsData.global) : { url: S.overlayUrl({ relayUrl: S.trimUrl($('relayUrl').value) || S.DEFAULTS.relayUrl, overlayId: overlayId }) };
      else if (sv) u = urlsData && (urlsData.platforms || {})[w];
      var off = w !== 'global' && !sv;
      line.classList.toggle('off', off);
      line.querySelector('input').value = u && u.url ? u.url : '';
      line.querySelector('.ucopy').disabled = !(u && u.url);
      line.querySelector('.unew').disabled = off || (sv && !urlsData);
      var conn = line.querySelector('.uconn');
      conn.innerHTML = u && typeof u.connected === 'number' ? (u.connected > 0 ? CHAIN_ON : CHAIN_OFF) : '';
    });
  }

  function loadObsUrls(force) {
    if (curEngine() !== 'simplevoice') { refreshObsUrl(); return Promise.resolve(); }
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: 'obsurls', force: !!force }, function (res) {
        void chrome.runtime.lastError;
        if (res && res.urls) {
          urlsData = JSON.parse(JSON.stringify(res.urls));
          if (!res.ok) { // the last list, not live: no connection marks
            urlsData.global.connected = null;
            Object.keys(urlsData.platforms || {}).forEach(function (k) { urlsData.platforms[k].connected = null; });
          }
          if (res.ok && urlsData.global && urlsData.global.id) overlayId = urlsData.global.id;
        }
        refreshObsUrl();
        if (res && res.ok) setStatus($('urlStatus'), 'Addresses from SimpleVoice OBS, ' + new Date().toLocaleTimeString() + '.', 'muted');
        else setStatus($('urlStatus'), (res && res.error ? res.error + ' ' : '') + (urlsData ? 'Showing the last list.' : 'No list yet.'), 'bad');
        resolve();
      });
    });
  }

  // ---- relay status and pairing -----------------------------------------------------------
  // The secret lives in this browser only. Every call to the relay (except /info) carries it.
  function relayFetch(url, opts) {
    return chrome.storage.local.get('sbPairSecret').then(function (r) { return S.relayFetch(r.sbPairSecret, url, opts); });
  }

  var hasSecret = false;   // true only while the relay accepts the secret: everything below the pairing section is locked otherwise
  var lastState = '';
  var checkSeq = 0;

  // What /info says (version, update, listening address), shown under the pairing section.
  function showRelayInfo(d) {
    var el = $('relayVersion');
    var sv = curEngine() === 'simplevoice';
    if (!d || !d.version || !(d.protocol >= S.RELAY_MIN_PROTOCOL)) {
      setStatus(el, '', 'muted');
    } else if (d.updateAvailable) {
      el.className = 'status bad';
      el.textContent = 'Connected: ' + (sv ? 'SimpleVoice OBS ' : 'VoiceStudio OBS Connector Relay ') + d.version + '. A newer one is available: ' + d.latest + '. ';
      var a = document.createElement('a');
      a.href = S.relayPage(curEngine()); a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Download';
      el.appendChild(a);
    } else {
      setStatus(el, 'Connected: ' + (sv ? 'SimpleVoice OBS ' : 'VoiceStudio OBS Connector Relay ') + d.version, 'muted');
    }
    var lt = S.listeningText(d);
    setStatus($('relayListening'), lt ? 'The relay listens on: ' + lt + '. Change it in the relay (tray menu "Listening address (network)..." on Windows).' : '', 'muted');
  }

  function openRelayFolder() {
    var relay = relayUrlValue();
    var el = $('relayFolderStatus');
    fetch(relay + '/open-folder', { method: 'POST', headers: { 'X-Relay-Open': '1' } })
      .then(function (r) {
        return r.json().then(function (d) {
          if (r.ok && d.ok) setStatus(el, 'Opened the relay folder on the computer where the relay runs: ' + d.path, 'good');
          else setStatus(el, 'The relay could not open its folder (' + (d.error || r.status) + ').', 'bad');
        });
      })
      .catch(function () { setStatus(el, 'The relay is not reachable. Start it first, or open the folder you unzipped it to.', 'bad'); });
  }

  // The relay decides which program is used. When the select says something else, the select follows and the
  // setup of that program is saved as the one in use.
  function adoptKind(kind) {
    if ((kind !== 'voicestudio' && kind !== 'simplevoice') || kind === curEngine()) return false;
    $('engine').value = kind;
    applyEngine(true, true);
    setStatus($('engineStatus'), 'The relay serves ' + S.ENGINE_NAMES[kind] + ', so it was selected here.', 'muted');
    save();
    return true;
  }

  function paintPairing(gate, info, listeners) {
    var state = gate.state;
    hasSecret = state === 'ready';
    $('lockBox').disabled = !hasSecret;
    $('lockBox').classList.toggle('locked', !hasSecret);
    if (hasSecret) setStatus($('pairStatus'), 'Paired. The relay accepts the secret.', 'good');
    else setStatus($('pairStatus'), S.relayGateMessage(gate), 'bad');
    showRelayInfo(info);
    if (hasSecret) {
      setStatus($('relayStatus'), listeners > 0 ? 'Relay running. OBS page connected.' : 'Relay running. OBS page not connected yet (add the URL from section 1 as a Browser Source).', listeners > 0 ? 'good' : 'muted');
    } else {
      setStatus($('relayStatus'), state === 'down' ? '' : '', 'muted');
    }
    gateLocks();
    checkVoice();
    if (hasSecret && lastState !== 'ready') { checkVoiceUpload(); }
    lastState = state;
  }

  // Everything that needs a voice is gray while no voice program is connected. SimpleVoice OBS is its own relay; the
  // standalone relay only passes calls on to VoiceStudio. (Without a pairing the whole page is locked already.)
  // engineOff: SimpleVoice OBS with its engine set to None, so no voice and no soundbites.
  function voiceLocks(voice, engineOff) {
    document.body.classList.toggle('novoice', !voice);
    document.querySelectorAll('.needsVoice').forEach(function (f) { f.disabled = !voice; });
    $('sbSet').disabled = $('sbLimitSet').disabled = curEngine() !== 'simplevoice' || !!engineOff;
    if (!voice) paintNoVoice(!!engineOff);
  }
  // The box above the gray settings: why they are gray and what to do about it.
  function paintNoVoice(engineOff) {
    document.querySelectorAll('.noVoice').forEach(function (box) {
      var title = document.createElement('b'), text = document.createElement('div'), link = document.createElement('a');
      title.textContent = engineOff ? 'SimpleVoice OBS: the engine is set to None.' : 'No voice program is connected.';
      text.textContent = engineOff ? 'No voice and no soundbites are active. Choose another engine in its control panel (Settings), then these settings work again.'
        : 'VoiceStudio does not answer the relay. Suggestion: SimpleVoice OBS, a small program with ready-made voices that are generated fast on the processor (about 0.26 GB download).';
      link.target = '_blank'; link.rel = 'noreferrer';
      link.href = engineOff ? relayUrlValue() + '/' : S.relayPage('simplevoice');
      link.textContent = engineOff ? 'Open the control panel' : 'Get SimpleVoice OBS';
      box.textContent = '';
      box.append(title, text, link);
    });
  }
  function checkVoice() {
    if (!hasSecret) { voiceLocks(true); return; }
    if (curEngine() === 'simplevoice') {
      relayCall('/info').then(function (r) { return r.json(); }).then(function (j) { var off = j.engine === 'off'; voiceLocks(!off, off); }, function () { voiceLocks(true); });
      return;
    }
    relayCall('/vs/health').then(function (r) { voiceLocks(r.ok); }, function () { voiceLocks(false); });
  }

  // Asks /info (open), then, with a secret saved, one call that needs the secret. Resolves to { state, ... }.
  function checkPairing() {
    var seq = ++checkSeq;
    var relay = relayUrlValue();
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 3000);
    var down = '';
    return fetch(relay + '/info', { cache: 'no-store', signal: ctrl.signal })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function (e) { down = e && e.name === 'AbortError' ? 'no answer' : 'connection refused'; return null; })
      .then(function (info) {
        if (seq !== checkSeq) return null;
        var gate;
        if (!info && down) gate = { ok: false, reason: 'down', error: down };
        else {
          if (info && info.protocol >= S.RELAY_MIN_PROTOCOL && adoptKind(info.kind)) return checkPairing();
          gate = S.checkRelayInfo(info, curEngine());
        }
        gate.url = relay;
        gate.engine = curEngine();
        if (!gate.ok) { gate.state = S.pairingState(gate, true, 0); paintPairing(gate, info, 0); return gate; }
        return chrome.storage.local.get('sbPairSecret').then(function (r) {
          if (!r.sbPairSecret) { gate.state = 'nosecret'; gate.ok = false; gate.reason = 'nosecret'; paintPairing(gate, info, 0); return gate; }
          return S.relayFetch(r.sbPairSecret, relay + '/status?id=' + encodeURIComponent(overlayId || 'x') + '&ext=' + encodeURIComponent(chrome.runtime.getManifest().version), { cache: 'no-store', signal: ctrl.signal })
            .then(function (st) {
              return st.json().catch(function () { return {}; }).then(function (d) {
                if (seq !== checkSeq) return null;
                gate.state = S.pairingState(gate, true, st.status);
                if (gate.state !== 'ready') { gate.ok = false; gate.reason = gate.state === 'badsecret' ? 'badsecret' : 'down'; gate.error = 'HTTP ' + st.status; }
                paintPairing(gate, info, d && d.listeners);
                return gate;
              });
            }, function (e) {
              if (seq !== checkSeq) return null;
              gate.ok = false; gate.reason = 'down'; gate.state = 'down'; gate.error = e && e.name === 'AbortError' ? 'no answer' : 'connection refused';
              paintPairing(gate, info, 0);
              return gate;
            });
        });
      })
      .then(function (g) {
        clearTimeout(timer);
        if (g && g.state === 'ready') loadObsUrls(false); else refreshObsUrl();
        return g;
      });
  }

  // ---- talking to the engine (VoiceStudio, or SimpleVoice OBS on the relay address) -------------
  function vsBase() {
    return curEngine() === 'simplevoice'
      ? (S.trimUrl($('relayUrl').value) || S.DEFAULTS.relayUrl)
      : (S.trimUrl($('relayUrl').value) || S.DEFAULTS.relayUrl) + '/vs';
  }

  function listFrom(data, keys) {
    if (Array.isArray(data)) return data;
    for (var i = 0; i < keys.length; i++) if (data && Array.isArray(data[keys[i]])) return data[keys[i]];
    return [];
  }

  function pick(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
    }
    return '';
  }

  // Fetch the voice list. Resolves to [{ id, name }]; rejects with an Error.
  function fetchVoices() {
    return relayFetch(vsBase() + '/v1/audio/voices').then(function (r) {
      if (r.status === 401) throw new Error('the relay does not accept the pairing secret');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      return S.realVoices(listFrom(data, ['voices', 'data', 'profiles'])).map(function (v) {
        if (typeof v === 'string') return { id: v, name: v };
        var vid = pick(v, ['id', 'voice_id', 'profile_id', 'slug', 'name']);
        var name = pick(v, ['name', 'display_name', 'voice_name', 'profile_name', 'label', 'title']) || vid;
        return { id: vid, name: name };
      }).filter(function (v) { return v.id; });
    });
  }

  // A freshly loaded VoiceStudio list is the truth: pool entries saved earlier that VoiceStudio no longer lists
  // (the fixed names alloy/ash/nova ..., deleted voices) are dropped. SimpleVoice OBS is left alone, because
  // its list depends on which of its engines is running.
  function setVoices(list) {
    voices = list;
    if (curEngine() === 'voicestudio' && list.length) {
      Object.keys(poolSel).forEach(function (id) {
        if (!list.some(function (v) { return v.id === id; })) { delete poolSel[id]; delete poolNames[id]; }
      });
    }
  }

  function loadVoices() {
    var p = ensurePermissions([vsBase()]);
    setStatus($('voiceStatus'), 'Loading...', 'muted');
    p.then(function (granted) {
      if (!granted) throw new Error('Permission to contact ' + vsBase() + ' was not granted.');
      return fetchVoices();
    }).then(function (list) {
      setVoices(list);
      refreshPickers();
      setStatus($('voiceStatus'), voices.length
        ? voices.length + (voices.length === 1 ? ' voice' : ' voices') + ' loaded. Choose one in the Voice dropdown of each row.'
        : engName() + ' answered but no voices were found in the response. Choose "Custom..." in a Voice dropdown to type a name.', voices.length ? 'good' : 'muted');
    }).catch(function (e) {
      setStatus($('voiceStatus'), 'Could not load voices: ' + e.message + '. You can still choose "Custom..." in a Voice dropdown and type a name.', 'bad');
    });
  }

  function loadModels() {
    var p = ensurePermissions([vsBase()]);
    setStatus($('vsStatus'), 'Loading models...', 'muted');
    p.then(function (granted) {
      if (!granted) throw new Error('Permission to contact ' + vsBase() + ' was not granted.');
      return relayFetch(vsBase() + '/v1/models');
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      var arr = listFrom(data, ['data', 'models']);
      var models = arr.map(function (m) {
        var mid = typeof m === 'string' ? m : pick(m, ['id', 'name']);
        return { id: mid, name: mid };
      }).filter(function (m) { return m.id; });
      if (models.length) {
        knownModels = models;
        refreshPickers();
        setStatus($('vsStatus'), models.length + ' models loaded. Choose one in the Default model dropdown.', 'good');
      } else {
        setStatus($('vsStatus'), 'No models listed. Choose "Custom..." to type the model name.', 'muted');
      }
    }).catch(function (e) {
      setStatus($('vsStatus'), 'Could not load models: ' + e.message + '. Choose "Custom..." to type the model name (for example tts-1-hd).', 'bad');
    });
  }

  // A short unique command (max 8 characters) for a voice name.
  function uniqueCommand(name, used) {
    var base = S.normalizeCommand(name).replace(/[^a-z0-9_-]+/g, '').slice(0, S.MAX_COMMAND_CHARS) || 'voice';
    if (!used[base]) return base;
    for (var n = 2; n < 1000; n++) {
      var suffix = String(n);
      var cand = base.slice(0, S.MAX_COMMAND_CHARS - suffix.length) + suffix;
      if (!used[cand]) return cand;
    }
    return base;
  }

  function addAllVoices() {
    if (!voices.length) {
      setStatus($('voiceStatus'), 'Load the voices first.', 'bad');
      return;
    }
    var used = {};
    var usedVoices = {};
    document.querySelectorAll('#mappings .row').forEach(function (r) {
      var m = readRow(r);
      used[m.command] = true;
      usedVoices[m.voice] = true;
    });
    var added = 0;
    voices.forEach(function (v) {
      if (usedVoices[v.id]) return;
      var cmd = uniqueCommand(v.name, used);
      used[cmd] = true;
      addRow({ command: cmd, voice: v.id, voiceName: v.name });
      added++;
    });
    setStatus($('voiceStatus'), added ? added + ' commands added. Rename any command you like, then Save.' : 'All loaded voices already have a command.', added ? 'good' : 'muted');
  }

  // Test sends a sample to OBS, exactly like a chat message would (nothing plays in this page).
  // It uses the values currently shown in the row, saved or not.
  function testRow(row, st) {
    var cfg = collect();
    var m = readRow(row);
    function say(text, cls) { st.className = 'rowStatus ' + (cls || 'muted'); st.textContent = text; }
    if (!m.voice) return say('Choose a voice first.', 'bad');
    var result = {
      mapping: m,
      command: m.command || 'test',
      spoken: Array.from('This is a test' + (m.command ? ' of the command !' + m.command : '') + '.').slice(0, cfg.maxChars).join('')
    };
    say('Sending...');
    sendTest(cfg, S.buildPayload(cfg, result, { user: 'settings', platform: 'settings' })).then(function (n) {
      say(n > 0 ? 'Sent to OBS.' : 'Sent, but no OBS page is connected.', n > 0 ? 'good' : 'bad');
    }).catch(function (e) { say('Failed: ' + e.message, 'bad'); });
  }

  // A test to the OBS page. The extension refuses to speak with a missing or too old relay: the test is refused too.
  // Resolves to the number of OBS pages that got it; rejects with a reason a person can act on.
  function sendTest(cfg, payload) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: 'relaycheck', force: true }, function (res) { void chrome.runtime.lastError; resolve(res && res.gate); });
    }).then(function (gate) {
      if (gate && gate.ok === false) throw new Error(S.relayGateMessage(gate));
      return relayFetch(S.trimUrl(cfg.relayUrl) + '/send?id=' + encodeURIComponent(cfg.overlayId), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }).catch(function () {
        throw new Error((curEngine() === 'simplevoice' ? 'SimpleVoice OBS is not reachable. Start it first' : 'The relay is not reachable. Start it first') + ' (download: ' + relayTextAddress() + ').');
      });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || !d.ok) throw new Error(d.error || 'The relay refused the test (HTTP ' + r.status + ').');
        return d.listeners || 0;
      });
    });
  }

  // ---- save -------------------------------------------------------------------------------
  function save() {
    var cfg = collect();
    var problem = validate(cfg);
    if (problem) { setStatus($('saveStatus'), problem, 'bad'); return Promise.resolve(false); }
    cfg.bot = window.VSBot.sanitizeBot(cfg.bot, S.normalizeLevel);
    var patterns = [cfg.relayUrl];
    return ensurePermissions(patterns).then(function (granted) {
      if (!granted) {
        setStatus($('saveStatus'), 'Saved, but the browser did not allow access to the non-local address. It will not work until you allow it.', 'bad');
      }
      return chrome.storage.local.set({ config: cfg }).then(function () {
        if (granted) setStatus($('saveStatus'), 'Saved.', 'good');
        return checkPairing().then(function () { return true; });
      });
    }).catch(function (e) {
      setStatus($('saveStatus'), 'Could not save: ' + e.message, 'bad');
      return false;
    });
  }

  // The part of the page each program keeps for itself: section 3 (default model and commands) and section 5 (read all chat).
  function fillProfile(cfg) {
    $('modelPicker').textContent = '';
    modelPicker = Picker({ value: cfg.model, placeholder: 'model name', source: function () { return knownModels; } });
    $('modelPicker').appendChild(modelPicker.el);
    document.querySelectorAll('#mappings .row').forEach(function (r) { r.remove(); });
    (cfg.mappings.length ? cfg.mappings : [{ command: '', voice: '' }]).forEach(addRow);
    fillReadAll(cfg);
    $('botVoice').textContent = '';
    botPicker = Picker({ value: cfg.botVoice || '', fallbackName: cfg.botVoiceName || '', placeholder: 'voice name / profile ID', blankLabel: '- automatic -', source: function () { return voices; } });
    $('botVoice').appendChild(botPicker.el);
    $('botTimedVoice').textContent = '';
    botTimedPicker = Picker({ value: cfg.botTimedVoice || '', fallbackName: cfg.botTimedVoiceName || '', placeholder: 'voice name / profile ID', blankLabel: '- automatic -', source: function () { return voices; } });
    $('botTimedVoice').appendChild(botTimedPicker.el);
    if (window.BotUI && window.BotUI.engineChanged) window.BotUI.engineChanged();
    syncWho();
  }

  // ---- fill the page from a config (used at startup and by "Import") ---------------------
  function fillForm(cfg) {
    cfg = S.completeProfiles(cfg);
    profiles = cfg.profiles;
    shownEngine = cfg.engine === 'simplevoice' ? 'simplevoice' : 'voicestudio';
    overlayId = cfg.overlayId;
    $('enabled').checked = cfg.enabled;
    $('relayUrl').value = cfg.relayUrl;
    $('engine').value = cfg.engine === 'simplevoice' ? 'simplevoice' : 'voicestudio';
    $('removeCommand').checked = cfg.removeCommand;
    $('maxChars').value = cfg.maxChars;
    $('cooldown').value = cfg.cooldownSec;
    $('ignoredNames').value = cfg.ignoredNames || '';
    $('updateCheck').checked = cfg.updateCheck !== false;
    fillProfile(cfg);
    window.BotUI.fill(cfg.bot);
    window.ChatmakerUI.fill(cfg.chat);
    fillDonationVoice(cfg.chat && cfg.chat.dv);
    applyEngine(false);
    refreshObsUrl();
    refreshPickers();
  }

  // ---- Chatmaker: the donation voice --------------------------------------------------------
  var dvPicker = null;
  function fillDonationVoice(dv) {
    dv = dv || {};
    $('dvOn').checked = !!dv.on;
    $('dvVol').value = dv.vol || 1;
    $('dvOrder').value = dv.order === 'before' ? 'before' : 'after';
    $('dvVolOut').textContent = $('dvVol').value + 'x';
    $('dvVoice').textContent = '';
    dvPicker = Picker({ value: dv.voice || '', fallbackName: dv.voiceName || '', placeholder: 'voice name / profile ID', blankLabel: '- choose a voice -', source: function () { return voices; } });
    $('dvVoice').appendChild(dvPicker.el);
  }

  // ---- backup: export / import ------------------------------------------------------------
  function exportSettings() {
    chrome.storage.local.get('config').then(function (res) {
      var cfg = S.withDefaults(res.config);
      if (!cfg.overlayId) cfg.overlayId = overlayId;
      var doc = S.buildExport(cfg, chrome.runtime.getManifest().version);
      var blob = new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var d = new Date();
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      var a = document.createElement('a');
      a.href = url;
      a.download = 'voicestudio-simplevoice-obs-connector-settings-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      setStatus($('backupStatus'), 'Exported ' + (doc.settings.profiles.voicestudio.mappings.length + doc.settings.profiles.simplevoice.mappings.length) + ' command(s) (both programs). The browser saved the file in your Downloads folder (or asked where). Keep it private: it contains your OBS ID.', 'good');
    }).catch(function (e) {
      setStatus($('backupStatus'), 'Could not export: ' + e.message, 'bad');
    });
  }

  function importSettings(file) {
    if (!file) return;
    if (file.size > S.MAX_IMPORT_BYTES) { setStatus($('importStatus'), 'The file is too big to be a settings file.', 'bad'); return; }
    file.text().then(function (text) {
      var r = S.parseImport(text, overlayId);
      if (!r.ok) { setStatus($('importStatus'), r.error, 'bad'); return; }
      fillForm(r.config);
      var n = r.config.profiles.voicestudio.mappings.length + r.config.profiles.simplevoice.mappings.length;
      var notes = r.warnings.length ? ' Notes: ' + r.warnings.join(' ') : '';
      // An import is a restore: it is saved right away (a settings page that is only filled in does nothing, because
      // the extension reads the saved settings). If something in the file is not valid, it stays on the page unsaved.
      return save().then(function (saved) {
        if (saved) setStatus($('importStatus'), 'Imported and saved: ' + n + ' command(s) (both programs). Click "Load voices" in section 3 to refresh the voice lists.' + notes, r.warnings.length ? 'muted' : 'good');
        else setStatus($('importStatus'), 'Loaded ' + n + ' command(s) from the file, but they are NOT saved yet: see the message at the bottom, fix it and click Save.' + notes, 'bad');
      });
    }, function () {
      setStatus($('importStatus'), 'The file could not be read.', 'bad');
    });
  }



  // ---- who may use a soundbite (saved at once, in its own place) ------------------------------
  function loadClips() {
    var relay = relayUrlValue();
    setStatus($('clipStatus'), 'Asking the relay...', 'muted');
    chrome.storage.local.get(['sbSubsOnly', 'sbLevels']).then(function (r) {
      var levels = S.soundbiteLevels(r.sbSubsOnly, r.sbLevels);
      return relayFetch(relay + '/v1/soundbites', { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('The relay answered ' + res.status + '.');
        return res.json();
      }).then(function (d) {
        var names = (d.soundbites || []).map(function (e) { return String(e.name || ''); }).filter(Boolean);
        var box = $('clipList');
        box.textContent = '';
        names.forEach(function (n) { box.appendChild(clipRow(n, levels)); });
        gateLocks();
        setStatus($('clipStatus'), names.length ? names.length + ' soundbite(s) loaded.' : 'The relay has no soundbites yet. Add them in its control panel.', names.length ? 'good' : 'muted');
      });
    }).catch(function (e) { setStatus($('clipStatus'), 'Could not load: ' + (e && e.message ? e.message : 'no answer'), 'bad'); });
  }
  $('loadClips').addEventListener('click', function () {
    var relay = relayUrlValue();
    ensurePermissions([relay]).then(function (ok) {
      if (!ok) { setStatus($('clipStatus'), 'Permission for the relay address was not given.', 'bad'); return; }
      loadClips();
    });
  });


  // ---- the pairing secret gates everything that adds, plays, renames or removes something on the relay --------
  function lock(el, locked) { el.dataset.locked = locked ? '1' : ''; gateLocks(); }
  function gateLocks() {
    var sv = document.body.classList.contains('sv');
    document.querySelectorAll('[data-secret]').forEach(function (el) { el.disabled = !hasSecret || el.dataset.locked === '1' || (el.hasAttribute('data-svonly') && !sv); });
  }

  // A call to the relay with the pairing secret. Fails with a readable message.
  function relayCall(path, opts) {
    return chrome.storage.local.get('sbPairSecret').then(function (r) {
      if (!r.sbPairSecret) throw new Error('Paste the pairing secret first (Pairing with Speechrelay, at the top).');
      opts = opts || {};
      opts.cache = 'no-store';
      return S.relayFetch(r.sbPairSecret, relayUrlValue() + path, opts);
    });
  }
  function relayJson(path, opts) {
    return relayCall(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.status === 404 && !d.error) throw new Error('This needs a newer SimpleVoice OBS (1.1.0 or newer).');
        if (res.status === 401) throw new Error('The relay does not accept the pairing secret. Copy it again from the relay.');
        if (!res.ok || d.ok === false) throw new Error(d.error || ('The relay answered ' + res.status + '.'));
        return d;
      });
    });
  }
  function postJson(path, body) {
    return relayJson(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  function withRelay(fn, st) {
    return ensurePermissions([relayUrlValue()]).then(function (ok) {
      if (!ok) throw new Error('Permission for the relay address was not given.');
      return fn();
    }).catch(function (e) { setStatus(st, (e && e.message) ? e.message : 'no answer', 'bad'); });
  }
  function errText(e) { return e && e.message ? e.message : 'no answer'; }

  // ---- one soundbite in the list: level, play test, rename, remove ---------------------------------
  function clipRow(n, levels) {
    var row = document.createElement('div');
    row.className = 'row-line';
    row.style.margin = '4px 0';
    var name = document.createElement('span');
    name.textContent = ':' + n + ':';
    name.style.minWidth = '12em';
    var sel = document.createElement('select');
    sel.style.width = 'auto';
    S.LEVELS.forEach(function (l) {
      var op = document.createElement('option'); op.value = l.id; op.textContent = l.label; sel.appendChild(op);
    });
    sel.value = levels[n.toLowerCase()] || 'everyone';
    sel.addEventListener('change', function () {
      chrome.storage.local.get(['sbSubsOnly', 'sbLevels']).then(function (cur) {
        var all = S.soundbiteLevels(cur.sbSubsOnly, cur.sbLevels);
        all[n.toLowerCase()] = sel.value;
        // saved as one map; "everyone" is written down too, so it also cancels the old subscriber list
        return chrome.storage.local.set({ sbLevels: all, sbSubsOnly: [] });
      }).then(function () { setStatus($('clipStatus'), 'Saved.', 'good'); });
    });
    var play = button('Play test', 'Sends the clip to your OBS page through the relay, like a chat message with :' + n + ':');
    play.addEventListener('click', function () {
      var st = $('clipStatus');
      setStatus(st, 'Sending...', 'muted');
      withRelay(function () {
        var cfg = collect();
        var first = (cfg.mappings || []).find(function (m) { return m.voice; });
        var voice = cfg.allVoice || (first && first.voice) || 'default';
        return sendTest(cfg, S.buildChatPayload(cfg, ':' + n + ':', voice, { user: 'settings', platform: 'settings' }, false)).then(function (k) {
          setStatus(st, k > 0 ? 'Sent to OBS.' : 'Sent, but no OBS page is connected.', k > 0 ? 'good' : 'bad');
        });
      }, st);
    });
    var rename = button('Rename');
    rename.addEventListener('click', function () {
      var inp = document.createElement('input');
      inp.type = 'text'; inp.value = n; inp.maxLength = 44; inp.spellcheck = false; inp.style.width = '12em';
      var ok = button('Save'), cancel = button('Cancel');
      row.textContent = '';
      row.append(inp, ok, cancel);
      inp.focus();
      cancel.addEventListener('click', function () { loadClips(); });
      ok.addEventListener('click', function () {
        var nn = inp.value.trim().replace(/^:|:$/g, '');
        if (!S.soundbiteNameOk(nn)) { setStatus($('clipStatus'), 'The name may only have letters, digits, - and _ (1 to 40 characters).', 'bad'); return; }
        withRelay(function () {
          return postJson('/v1/soundbites/rename', { name: n, newName: nn }).then(function () {
            return chrome.storage.local.get('sbLevels');
          }).then(function (cur) {
            return chrome.storage.local.set({ sbLevels: S.moveSoundbiteLevel(cur.sbLevels, n, nn) });
          }).then(function () { setStatus($('clipStatus'), ':' + n + ': is now :' + nn + ':.', 'good'); return loadClips(); });
        }, $('clipStatus')).then(function () { gateLocks(); });
      });
    });
    var del = button('Remove');
    var armed = null;
    del.addEventListener('click', function () {
      if (!armed) {
        del.textContent = 'Click again to remove';
        armed = setTimeout(function () { armed = null; del.textContent = 'Remove'; }, 4000);
        return;
      }
      clearTimeout(armed);
      withRelay(function () {
        return postJson('/v1/soundbites/delete', { name: n }).then(function () {
          return chrome.storage.local.get('sbLevels');
        }).then(function (cur) {
          return chrome.storage.local.set({ sbLevels: S.moveSoundbiteLevel(cur.sbLevels, n, '') });
        }).then(function () { setStatus($('clipStatus'), ':' + n + ': was removed.', 'good'); return loadClips(); });
      }, $('clipStatus'));
    });
    [play, rename, del].forEach(function (b) { b.dataset.secret = ''; b.classList.add('small'); });
    row.append(name, sel, play, rename, del);
    return row;
  }
  function button(text, title) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (title) b.title = title;
    return b;
  }

  // ---- add a voice from a recording (graphics card engine only) -------------------------------------
  var VOICE_WAIT_MS = 120000;   // the relay has two minutes to write down the words
  var draftTimer = null;
  // The whole "Add a voice" tab stays unusable until the graphics card engine is ready (and the secret is saved).
  function vcBox(usable) {
    $('vcBox').classList.toggle('nogo', !usable);
  }
  function checkVoiceUpload() {
    var info = $('vcInfo');
    // Adding a voice works with SimpleVoice OBS only: with VoiceStudio the whole tab stays gray and cannot be used.
    if (curEngine() !== 'simplevoice') { setStatus(info, 'Adding voices to VoiceStudio is not available yet. Choose SimpleVoice OBS as the engine to add a voice.', 'muted'); vcBox(false); gateLocks(); return Promise.resolve(); }
    if (!hasSecret) { setStatus(info, '', ''); lock($('vcUpload'), false); vcBox(false); return Promise.resolve(); }
    return relayJson('/v1/voices/upload').then(function (d) {
      if (!d.available) setStatus(info, d.why || 'Voices cannot be added now.', 'muted');
      else if (d.busy) setStatus(info, 'SimpleVoice OBS is still writing down the last recording.', 'muted');
      else setStatus(info, 'The graphics card engine is ready.', 'good');
      lock($('vcUpload'), !d.available || d.busy);
      vcBox(!!d.available);
    }).catch(function (e) {
      vcBox(false);
      setStatus(info, 'Could not ask the relay (' + errText(e) + ').', 'bad');
      lock($('vcUpload'), true);
    });
  }
  function showDraftResult(id, d) {
    $('vcText').value = d.transcript || '';
    $('vcReview').hidden = false;
    $('vcReview').dataset.draft = id;
    setStatus($('vcStatus'), d.note || 'The words were written down. Check them, then save the voice.', d.note ? 'muted' : 'good');
  }
  function endUpload() {
    clearTimeout(draftTimer);
    lock($('vcUpload'), false);
    checkVoiceUpload();
  }
  function pollDraft(id, started) {
    var st = $('vcStatus');
    relayJson('/v1/voices/draft/state?draft=' + id).then(function (d) {
      if (d.state === 'done') { showDraftResult(id, d); endUpload(); return; }
      if (Date.now() - started > VOICE_WAIT_MS) {
        setStatus(st, 'Timeout: SimpleVoice OBS did not finish within 2 minutes. If it is still working, wait and try again later.', 'bad');
        endUpload();
        return;
      }
      draftTimer = setTimeout(function () { pollDraft(id, started); }, 1500);
    }).catch(function (e) { setStatus(st, 'Could not follow the recording: ' + errText(e), 'bad'); endUpload(); });
  }
  $('vcUpload').addEventListener('click', function () {
    var st = $('vcStatus');
    var file = $('vcFile').files[0];
    var name = $('vcName').value.trim();
    if (!file) { setStatus(st, 'Choose a recording.', 'bad'); return; }
    if (file.size > S.MAX_UPLOAD_BYTES) { setStatus(st, 'The recording is larger than 50 MB.', 'bad'); return; }
    if (!name) { setStatus(st, 'Type a name for the voice.', 'bad'); return; }
    $('vcReview').hidden = true;
    withRelay(function () {
      lock($('vcUpload'), true);
      var fd = new FormData();
      fd.append('audio', file);
      setStatus(st, 'Sending...', 'muted');
      return relayJson('/v1/voices/draft', { method: 'POST', body: fd }).then(function (d) {
        setStatus(st, 'Sent. SimpleVoice OBS is writing down the words (up to 2 minutes)...', 'muted');
        pollDraft(d.draft, Date.now());
      }).catch(function (e) { setStatus(st, 'Could not send it: ' + errText(e), 'bad'); endUpload(); });
    }, st);
  });
  $('vcSave').addEventListener('click', function () {
    var st = $('vcStatus');
    var id = $('vcReview').dataset.draft;
    var name = $('vcName').value.trim();
    if (!name) { setStatus(st, 'Type a name for the voice.', 'bad'); return; }
    withRelay(function () {
      return postJson('/v1/voices/save', { draft: id, name: name, transcript: $('vcText').value.trim() }).then(function () {
        setStatus(st, 'Voice "' + name + '" saved. Click "Load voices" in section 3 to use it.', 'good');
        $('vcReview').hidden = true;
        $('vcFile').value = '';
        $('vcName').value = '';
      });
    }, st);
  });
  $('vcDiscard').addEventListener('click', function () {
    var id = $('vcReview').dataset.draft;
    $('vcReview').hidden = true;
    setStatus($('vcStatus'), 'Discarded.', 'muted');
    withRelay(function () { return postJson('/v1/voices/discard', { draft: id }); }, $('vcStatus'));
  });

  // ---- add a soundbite from the emotes of a Rumble chat ---------------------------------------
  var SUB_BADGE = 'https://rumble.com/i/badges/locals_48.png';
  var chosenEmote = null;

  function showEmotes(groups) {
    var list = $('emoteList');
    list.textContent = '';
    groups.forEach(function (g) {
      var head = document.createElement('div');
      head.className = 'grp';
      head.textContent = g.sitewide ? 'Rumble emotes (on every channel)' : g.channel + ': channel emotes';
      list.appendChild(head);
      g.emotes.forEach(function (e) {
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'option');
        var img = document.createElement('img');
        img.className = 'em';
        img.alt = '';
        img.src = e.file;
        b.appendChild(img);
        b.appendChild(document.createTextNode(e.name));
        if (e.subsOnly) {
          var badge = document.createElement('img');
          badge.className = 'sub';
          badge.alt = 'subscribers only';
          badge.title = 'Subscribers only';
          badge.src = SUB_BADGE;
          b.appendChild(badge);
        }
        if (!S.soundbiteNameOk(e.name)) {
          b.disabled = true;
          b.title = 'This name has characters a soundbite cannot have.';
        }
        b.addEventListener('click', function () {
          chosenEmote = e;
          $('emoteTyped').value = e.name;
          $('emoteBtn').textContent = ':' + e.name + ':' + (e.subsOnly ? '  (subscribers only)' : '');
          list.hidden = true;
          $('emoteBtn').setAttribute('aria-expanded', 'false');
        });
        list.appendChild(b);
      });
    });
  }

  $('emoteBtn').addEventListener('click', function () {
    var list = $('emoteList');
    list.hidden = !list.hidden;
    $('emoteBtn').setAttribute('aria-expanded', String(!list.hidden));
  });

  function parseFor(platform, html) { return platform === 'youtube' ? S.parseYouTubeEmoji(html) : S.parseEmoteGroups(html); }

  // The emote picker of 4. Soundbites + Emojis, filled by the chat loader. Says how many there are.
  function emotesFromGroups(groups) {
    chosenEmote = null;
    $('emoteBtn').textContent = 'Choose an emote';
    var named = groups.filter(function (g) { return !g.sitewide; }).map(function (g) { return g.channel; });
    var channel = named.length ? named.join(', ') : '(no channel name on this page)';
    $('emoteChannel').textContent = channel;
    showEmotes(groups);
    $('emotePick').hidden = false;
    var n = groups.reduce(function (sum, g) { return sum + g.emotes.length; }, 0);
    setStatus($('emoteStatus'), n + ' emotes of ' + channel + ' to choose from.', 'good');
    setStatus($('loaderEmotes'), 'Emotes: ' + n + ' of ' + channel + '. Check that it is the channel you meant; pick them in 4. Soundbites + Emojis.', 'good');
  }

  // ---- the chat loader (6. Behavior + Spamguard, tab Chat loader): one address for both checks ----
  // How the chat rows are built (for every chat reader; it never changes permissions) and the emotes of the channel
  // (for the soundbites). "Load" reads the page source: emotes of Rumble and YouTube, rows of Rumble only (its page
  // script names the row parts). "Open in a tab" opens the page; its chat reader sends both back and the tab closes.
  var PART_NAMES = { name: 'name', message: 'message', roles: 'roles', time: 'time', row: 'rows' };
  var NO_EMOTES = {
    twitch: 'Emotes: Twitch only gives its emote list to apps with a Twitch login. Type the emote name in section 4.',
    kick: 'Emotes: Kick gives no emote list that the extension can read. Type the emote name in section 4.'
  };
  var loaderWait = null;
  function loaderSource() {
    var src = S.chatSource($('loaderUrl').value);
    ['loaderStatus', 'structStatus', 'loaderEmotes'].forEach(function (id) { setStatus($(id), ''); });
    if (!src.url) setStatus($('loaderStatus'), 'Paste the full address of the stream or of its chat popout (Rumble, YouTube, Twitch or Kick).', 'bad');
    return src.url ? src : null;
  }
  function failText(e) { return e && e.message ? e.message : 'no answer'; }
  function structFromSource(html) {
    var r = S.structSourceCheck('rumble', html);
    if (!r.found.length) return setStatus($('structStatus'), 'Chat rows: no chat on this page. Click "Open in a tab".', 'bad');
    if (!r.missing.length) setStatus($('structStatus'), 'Chat rows: the page still builds them with the name, the message and the roles where the extension reads them. For the real rows, click "Open in a tab".', 'good');
    else setStatus($('structStatus'), 'Chat rows: not found in the page: ' + r.missing.map(function (m) { return m.mark; }).join(', ') + '. Rumble may have changed its chat. Click "Open in a tab" to check the real rows.', 'bad');
  }
  function structSummary(c) {
    var by = {};
    c.items.forEach(function (it) { (by[it.part] = by[it.part] || []).push(it); });
    var odd = c.items.filter(function (it) { return it.odd; });
    var parts = ['name', 'message', 'roles', 'time'].map(function (p) {
      var list = by[p] || [];
      return PART_NAMES[p] + (!list.length ? ' not checked' : list.some(function (it) { return it.odd; }) ? ' UNEXPECTED' : ' ok');
    });
    var text = 'Chat rows: ' + c.platform + ', ' + c.rows + ' rows: ' + parts.join(', ') + '.';
    if (odd.length) text += ' Unexpected: ' + odd.slice(0, 3).map(function (it) { return it.detail; }).join('; ') + (odd.length > 3 ? ' (and ' + (odd.length - 3) + ' more; switch on the structure logger in Debug to keep them all).' : '.');
    else text += ' Everything is where the extension expects it.';
    setStatus($('structStatus'), text, odd.length ? 'bad' : 'good');
  }
  $('loaderLoad').addEventListener('click', function () {
    var src = loaderSource();
    if (!src) return;
    if (NO_EMOTES[src.platform]) {
      setStatus($('loaderEmotes'), NO_EMOTES[src.platform], 'muted');
      setStatus($('structStatus'), 'Chat rows: the page source of ' + src.platform + ' does not show them. Click "Open in a tab".', 'muted');
      return;
    }
    setStatus($('loaderStatus'), 'Reading the chat page...', 'muted');
    fetch(src.url, { credentials: 'include', cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('The site answered ' + res.status);
      return res.text();
    }).then(function (html) {
      setStatus($('loaderStatus'), '');
      var r = parseFor(src.platform, html);
      if (r.error) setStatus($('loaderEmotes'), 'Emotes: ' + r.error, 'bad'); else emotesFromGroups(r.groups);
      if (src.platform === 'rumble') structFromSource(html);
      else setStatus($('structStatus'), 'Chat rows: the page source of YouTube does not show them. Click "Open in a tab".', 'muted');
    }).catch(function (e) {
      setStatus($('loaderStatus'), 'Could not read the chat page (' + failText(e) + '). Make sure it is the full, correct address of the stream or of its chat popout. If the site refuses (a security check), click "Open in a tab". You can always type an emote name in section 4.', 'bad');
    });
  });
  $('loaderOpen').addEventListener('click', function () {
    var src = loaderSource();
    if (!src) return;
    if (loaderWait) clearTimeout(loaderWait.timer);
    if (NO_EMOTES[src.platform]) setStatus($('loaderEmotes'), NO_EMOTES[src.platform], 'muted');
    var started = Date.now();
    chrome.tabs.create({ url: src.url, active: true }).then(function (tab) {
      setStatus($('loaderStatus'), 'A tab was opened. If the site asks you to confirm that you are human, do it there. The rows are checked once the chat has shown some messages (about 20 seconds); the tab closes by itself then.', 'muted');
      loaderWait = { tab: tab.id, started: started, platform: src.platform, emotes: !NO_EMOTES[src.platform], rows: true, timer: setTimeout(function () {
        loaderWait = null;
        setStatus($('loaderStatus'), 'Not everything arrived. The chat needs to show some messages, so the stream must be live or have a chat replay; on YouTube, members-only emoji only show when you are signed in. Finish any check in the tab, then click "Open in a tab" again.', 'bad');
      }, 180000) };
    }).catch(function (e) { setStatus($('loaderStatus'), 'Could not open a tab: ' + failText(e), 'bad'); });
  });
  function loaderDone(w) {
    clearTimeout(w.timer);
    loaderWait = null;
    if (w.emotes) setStatus($('loaderEmotes'), 'Emotes: the page sent no emote list' + (w.platform === 'youtube' ? ' (on YouTube only channels with their own emoji have one).' : '.'), 'muted');
    setStatus($('loaderStatus'), 'Done; the tab was closed.', 'good');
    chrome.tabs.remove(w.tab).catch(function () {});
  }
  // what the opened tab sends back: the emote list and the rows. The tab closes once both are there, or 10 s after
  // the rows when no emote list came (a page without emotes sends none)
  chrome.storage.onChanged.addListener(function (changes, area) {
    var w = loaderWait;
    if (area !== 'local' || !w) return;
    var list = changes.emoteList && changes.emoteList.newValue, rows = changes.structCheck && changes.structCheck.newValue;
    if (list && list.tab === w.tab && list.at >= w.started) { w.emotes = false; emotesFromGroups(list.groups); }
    if (rows && rows.tab === w.tab && rows.at >= w.started && w.rows) {
      w.rows = false; structSummary(rows);
      if (w.emotes) { clearTimeout(w.timer); w.timer = setTimeout(function () { if (loaderWait === w) loaderDone(w); }, 10000); }
    }
    if (!w.emotes && !w.rows) loaderDone(w);
  });

  $('sbAdd').addEventListener('click', function () {
    var relay = relayUrlValue();
    var file = $('sbFile').files[0];
    var st = $('sbAddStatus');
    var typed = $('emoteTyped').value.trim().replace(/^:|:$/g, '');
    if (!typed) { setStatus(st, 'Choose an emote or type its name.', 'bad'); return; }
    if (!S.soundbiteNameOk(typed)) { setStatus(st, 'The name may only have letters, digits, - and _ (1 to 40 characters).', 'bad'); return; }
    if (!file) { setStatus(st, 'Choose a sound file.', 'bad'); return; }
    if (file.size > S.MAX_UPLOAD_BYTES) { setStatus(st, 'The sound file is larger than 50 MB.', 'bad'); return; }
    var emote = { name: typed, subsOnly: !!(chosenEmote && chosenEmote.subsOnly && chosenEmote.name.toLowerCase() === typed.toLowerCase()) };
    ensurePermissions([relay]).then(function (ok) {
      if (!ok) { setStatus(st, 'Permission for the relay address was not given.', 'bad'); return; }
      return chrome.storage.local.get('sbPairSecret').then(function (r) {
        if (!r.sbPairSecret) { setStatus(st, 'Paste the pairing secret first (Pairing with Speechrelay, at the top).', 'bad'); return; }
        var fd = new FormData();
        fd.append('name', emote.name);
        fd.append('volume', $('sbVol').value);
        fd.append('audio', file);
        setStatus(st, 'Sending...', 'muted');
        return S.relayFetch(r.sbPairSecret, relay + '/v1/soundbites/add', { method: 'POST', body: fd }).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (d) {
            if (!res.ok || !d.ok) throw new Error(d.error || ('The relay answered ' + res.status + '.'));
            return emote.subsOnly ? chrome.storage.local.get(['sbSubsOnly', 'sbLevels']).then(function (cur) {
              var all = S.soundbiteLevels(cur.sbSubsOnly, cur.sbLevels);
              all[emote.name.toLowerCase()] = 'subs';
              return chrome.storage.local.set({ sbLevels: all, sbSubsOnly: [] });
            }) : null;
          });
        }).then(function () {
          setStatus(st, ':' + emote.name + ': added' + (emote.subsOnly ? ' (set to subscribers only)' : '') + '.', 'good');
          $('sbFile').value = '';
          loadClips();
        });
      });
    }).catch(function (e) { setStatus(st, 'Could not add it: ' + (e && e.message ? e.message : 'no answer'), 'bad'); });
  });

  // Connect: the pairing code (address and secret) or the plain secret. The address is saved on its own, so that
  // the check below asks the right relay even when something else on the page is not saved yet.
  $('savePair').addEventListener('click', function () {
    var typed = $('pairSecret').value.trim();
    var st = $('pairStatus');
    var code = S.parsePairCode(typed);
    if (/^SVOBS1-/.test(typed) && !code) { setStatus(st, 'This pairing code is damaged. Copy it again from the relay.', 'bad'); return; }
    var secret = code ? code.secret : typed;
    if (!secret) { setStatus(st, 'Enter the secret or the pairing code first.', 'bad'); return; }
    if (code) { $('relayUrl').value = code.address; refreshObsUrl(); }
    var relay = code ? code.address : relayUrlValue();
    ensurePermissions([relay]).then(function (ok) {
      if (!ok) { setStatus(st, 'Permission for the relay address was not given.', 'bad'); return; }
      setStatus(st, 'Connecting...', 'muted');
      return chrome.storage.local.set({ sbPairSecret: secret }).then(function () {
        if (code) $('pairSecret').value = secret;
        return chrome.storage.local.get('config');
      }).then(function (r) {
        var c = Object.assign({}, S.DEFAULTS, r.config || {});
        c.relayUrl = relayUrlValue();
        if (!c.overlayId) c.overlayId = overlayId;
        return chrome.storage.local.set({ config: c });
      }).then(function () { return checkPairing(); }).then(function (g) {
        if (g && g.state === 'ready') { loadVoices(); if (curEngine() === 'simplevoice') loadClips(); }
      });
    }).catch(function (e) { setStatus(st, 'Could not connect: ' + (e && e.message ? e.message : 'no answer'), 'bad'); });
  });
  $('forgetPair').addEventListener('click', function () {
    chrome.storage.local.remove('sbPairSecret').then(function () {
      $('pairSecret').value = '';
      return checkPairing();
    });
  });
  // spam limits of the soundbites: saved as soon as a number changes
  chrome.storage.local.get('sbLimits').then(function (r) {
    var l = S.soundbiteLimits(r.sbLimits);
    $('sbClip').value = l.clip; $('sbGap').value = l.gap;
  });
  ['sbClip', 'sbGap'].forEach(function (id) {
    $(id).addEventListener('change', function () {
      var l = S.soundbiteLimits({ clip: $('sbClip').value, gap: $('sbGap').value });
      $('sbClip').value = l.clip; $('sbGap').value = l.gap;
      chrome.storage.local.set({ sbLimits: l }).then(function () {
        setStatus($('limStatus'), 'Saved.' + (l.clip === 20 && l.gap === 10 ? '' : ' Not the recommended values (20 and 10).'), l.clip === 20 && l.gap === 10 ? 'good' : 'muted');
      });
    });
  });
  chrome.storage.local.get('sbPairSecret').then(function (r) {
    if (r.sbPairSecret) $('pairSecret').value = r.sbPairSecret;
  });

  // ---- known emotes (6. Behavior): listed by channel, forgotten on request ---------------------------------
  (function () {
    var store = ['rumbleEmotes', 'rumbleEmoteFrom'], groups = [], picked = {};
    function paint(res) {
      var names = res.rumbleEmotes || {}, from = res.rumbleEmoteFrom || {}, by = {};
      Object.keys(names).forEach(function (k) { var c = from[k] || ''; (by[c] = by[c] || []).push(k); });
      groups = Object.keys(by).sort(function (a, b) { return (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b); }).map(function (c) { return { channel: c, keys: by[c] }; });
      var list = $('emList'); list.textContent = '';
      groups.forEach(function (g) {
        var lab = document.createElement('label'), box = document.createElement('input'), small = document.createElement('span');
        lab.className = 'inline'; box.type = 'checkbox'; box.checked = !!picked[g.channel]; box.dataset.channel = g.channel;
        box.addEventListener('change', function () { picked[g.channel] = box.checked; buttons(); });
        small.className = 'muted';
        small.textContent = 'Rumble, ' + g.keys.length + ' emote' + (g.keys.length === 1 ? '' : 's');
        lab.appendChild(box); lab.appendChild(document.createTextNode(g.channel || 'Channel unknown (learned before this version, or from a button on the page)')); lab.appendChild(small);
        list.appendChild(lab);
      });
      if (!groups.length) list.textContent = 'No emotes known.';
      buttons();
    }
    function buttons() {
      var none = !groups.length;
      $('emForgetAll').disabled = $('emAll').disabled = $('emNone').disabled = none;
      $('emForget').disabled = !groups.some(function (g) { return picked[g.channel]; });
    }
    function load() { return chrome.storage.local.get(store).then(paint); }
    function tick(on) { groups.forEach(function (g) { picked[g.channel] = on; }); Array.prototype.forEach.call($('emList').querySelectorAll('input'), function (b) { b.checked = on; }); buttons(); }
    // chosen(channel) says which groups go; what is learned meanwhile is read first, so nothing is written back over it
    function forget(chosen) {
      chrome.storage.local.get(store).then(function (res) {
        var names = res.rumbleEmotes || {}, from = res.rumbleEmoteFrom || {}, gone = Object.keys(names).filter(function (k) { return chosen(from[k] || ''); });
        gone.forEach(function (k) { delete names[k]; delete from[k]; });
        picked = {};
        return chrome.storage.local.set({ rumbleForgot: { at: Date.now(), keys: gone }, rumbleEmotes: names, rumbleEmoteFrom: from })
          .then(load).then(function () { setStatus($('emStatus'), 'Forgot ' + gone.length + ' emote' + (gone.length === 1 ? '' : 's') + '.', 'good'); });
      });
    }
    $('emAll').addEventListener('click', function () { tick(true); });
    $('emNone').addEventListener('click', function () { tick(false); });
    $('emForget').addEventListener('click', function () { var want = picked; forget(function (c) { return !!want[c]; }); });
    $('emForgetAll').addEventListener('click', function () {
      if (confirm('Do you really want to forget all emotes? They are learned again only when you load the streams again.')) forget(function () { return true; });
    });
    chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && (ch.rumbleEmotes || ch.rumbleEmoteFrom)) load(); });
    load();
  })();

  // ---- left menu and tabs: one page per section, the address (#commands, #behavior/loader) says where we are ----
  (function () {
    var pages = Array.prototype.slice.call(document.querySelectorAll('section.page'));
    var links = Array.prototype.slice.call(document.querySelectorAll('#side a.nav'));
    function show(pageId, tab) {
      var page = document.getElementById(pageId) || pages[0];
      pages.forEach(function (p) { p.hidden = p !== page; });
      links.forEach(function (a) { a.classList.toggle('cur', a.dataset.page === page.id); });
      var tabs = Array.prototype.slice.call(page.querySelectorAll(':scope > .tabs a[data-tab], :scope .cmLeft > .tabs a[data-tab]'));
      var panes = Array.prototype.slice.call(page.querySelectorAll('[data-pane]'));
      var want = tabs.filter(function (a) { return a.dataset.tab === tab && a.offsetParent !== null; })[0]
        || tabs.filter(function (a) { return a.classList.contains('on') && a.offsetParent !== null; })[0]
        || tabs.filter(function (a) { return a.offsetParent !== null; })[0];
      tabs.forEach(function (a) { a.classList.toggle('on', a === want); });
      var key = want ? want.dataset.tab : 'all';
      panes.forEach(function (p) { p.hidden = !!want && p.dataset.pane !== key; });
      // the Save bar belongs to the settings pages, not to the pairing page
      $('savebar').hidden = page.id === 'pairing';
      // the Chatmaker uses the whole window, with the Save bar under its settings
      // pages with a preview use the whole window: preview left, settings right with their own scrolling
      var split = page.id === 'chatmaker' ? page.querySelector('.cmRight') : page.querySelector('[data-pane]:not([hidden]) > .cmRight');
      document.body.classList.toggle('maker', !!split);
      var bar = $('savebar'), home = $('lockBox');
      if (split) split.appendChild(bar); else if (bar.parentNode !== home) home.appendChild(bar);
      window.scrollTo(0, 0);
    }
    function fromHash() {
      var h = location.hash.replace(/^#/, '').split('/');
      show(h[0] || 'pairing', h[1] || '');
    }
    document.querySelectorAll('.tabs a[data-tab]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        location.hash = a.closest('section.page').id + '/' + a.dataset.tab;
      });
    });
    window.addEventListener('hashchange', fromHash);
    // The engine choice shows or hides tabs: look again when it changes.
    document.addEventListener('vs-engine', fromHash);
    fromHash();
  })();

  // ---- startup ----------------------------------------------------------------------------
  function load() {
    chrome.storage.local.get('config').then(function (res) {
      var cfg = S.withDefaults(res.config);
      var fresh = !cfg.overlayId;
      if (fresh) cfg.overlayId = S.randomId();
      chrome.storage.local.get('obsUrls').then(function (o) {
        if (o.obsUrls && !urlsData) { urlsData = o.obsUrls; if (urlsData.global) urlsData.global.connected = null; Object.keys(urlsData.platforms || {}).forEach(function (k) { urlsData.platforms[k].connected = null; }); refreshObsUrl(); }
      });
      fillForm(cfg);
      if (fresh) chrome.storage.local.set({ config: cfg });
      // The relay says which program it serves and whether it accepts the secret; the voice names load when it does.
      checkPairing().then(function (g) {
        if (g && g.state === 'ready') {
          fetchVoices().then(function (list) { setVoices(list); refreshPickers(); }, function () { /* the Load button explains why */ });
        }
      });
    });
  }

  $('version').textContent = chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version;
  window.CreditsUI.init({ relayUrl: relayUrlValue });
  window.BotUI.init({
    mappings: function () { return Array.prototype.map.call(document.querySelectorAll('#mappings .row'), readRow); },
    engine: function () { return shownEngine; },
    picker: function (o) { return Picker(Object.assign({ source: function () { return voices; } }, o)); }
  });
  window.EmojiUI.init({ relayUrl: relayUrlValue, status: function (t, kind) { setStatus($('urlStatus'), t, kind); } });
  window.ChatmakerUI.init({ relayUrl: relayUrlValue, status: function (t, kind) { setStatus($('urlStatus'), t, kind); }, save: function () { return save(); }, saveStatus: function (t, kind) { setStatus($('saveStatus'), t, kind); } });
  $('dvVol').addEventListener('input', function () { $('dvVolOut').textContent = $('dvVol').value + 'x'; });
  $('relayUrl').addEventListener('input', function () { refreshObsUrl(); window.ChatmakerUI.repaintAddress(); window.EmojiUI.repaintAddress(); window.CreditsUI.repaintAddress(); });
  $('relayUrl').addEventListener('change', function () { checkPairing(); });
  URL_WHICH.forEach(function (w) {
    var line = document.querySelector('.urlLine[data-which="' + w + '"]');
    line.querySelector('.ucopy').addEventListener('click', function () {
      navigator.clipboard.writeText(line.querySelector('input').value).then(function () { setStatus($('urlStatus'), 'Address copied.', 'good'); });
    });
    line.querySelector('.unew').addEventListener('click', function () {
      if (!confirm('Make a new address? The old one stops working. You must paste the new address into every OBS source that used the old one.')) return;
      if (curEngine() !== 'simplevoice') {
        overlayId = S.randomId();
        refreshObsUrl();
        setStatus($('urlStatus'), 'New ID made. Click Save, then paste the new address into OBS.', 'muted');
        return;
      }
      setStatus($('urlStatus'), 'Asking SimpleVoice OBS...', 'muted');
      chrome.runtime.sendMessage({ type: 'obsnewid', which: w }, function (res) {
        void chrome.runtime.lastError;
        if (!res || !res.ok) { setStatus($('urlStatus'), (res && res.error) || 'The extension did not answer.', 'bad'); return; }
        urlsData = res.urls;
        if (w === 'global') overlayId = res.urls.global.id;
        refreshObsUrl();
        setStatus($('urlStatus'), 'New address made. Paste it into your OBS source again.', 'good');
      });
    });
  });
  $('refreshUrls').addEventListener('click', function () { loadObsUrls(true); });
  // Detect: reads /info on the relay address. The relay decides which program is used (see adoptKind).
  $('engine').addEventListener('change', function () { applyEngine(true); setStatus($('engineStatus'), 'Not saved yet. Click Save.', 'muted'); });
  $('detectEngine').addEventListener('click', function () {
    var el = $('engineStatus');
    setStatus(el, 'Looking...', 'muted');
    ensurePermissions([$('relayUrl').value]).then(function () { return checkPairing(); }).then(function (g) {
      if (!g) return;
      if (g.reason === 'down') setStatus(el, 'Nothing answered at ' + relayUrlValue() + ' (' + (g.error || 'no answer') + '). Start the relay or SimpleVoice OBS, or check the address.', 'bad');
      else if (g.reason === 'old' && !g.kind) setStatus(el, 'The program at ' + relayUrlValue() + ' is not a relay this extension can use (too old, or another program).', 'bad');
      else setStatus(el, S.ENGINE_NAMES[g.kind || curEngine()] + ' found at ' + relayUrlValue() + ' (version ' + (g.version || '?') + ').', 'good');
    });
  });
  $('checkRelay').addEventListener('click', function () { checkPairing(); });

  // ---- Debug > Structure logger: takes effect at once (no Save) ----------------------------------------------
  chrome.storage.local.get(['structOn', 'struct30']).then(function (r) {
    $('structOn').checked = !!r.structOn;
    $('struct30').checked = r.struct30 !== false;
  });
  $('structOn').addEventListener('change', function () {
    chrome.storage.local.set({ structOn: $('structOn').checked });
    setStatus($('structLogStatus'), $('structOn').checked ? 'On. Open a chat; the findings are written down every 30 seconds.' : 'Off. What was written down stays until Clear.', 'muted');
  });
  $('struct30').addEventListener('change', function () {
    chrome.storage.local.set({ struct30: $('struct30').checked });
    setStatus($('structLogStatus'), $('struct30').checked ? 'Entries not seen for 30 days are dropped.' : 'Entries are kept until Clear (at most ' + S.STRUCT_MAX + ').', 'muted');
  });
  $('structExport').addEventListener('click', function () {
    chrome.storage.local.get(['structLog', 'struct30']).then(function (r) {
      var list = r.structLog || [];
      if (r.struct30 !== false) list = list.filter(function (x) { return Date.now() - (x.last || 0) <= S.STRUCT_KEEP_MS; });
      var text = S.structLogText({ 'Extension': chrome.runtime.getManifest().version, 'Exported at': new Date().toISOString(),
        'Kept': r.struct30 !== false ? 'last 30 days' : 'until cleared' }, list);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }));
      a.download = 'chat-structure-log-' + new Date().toISOString().slice(0, 10) + '.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
      setStatus($('structLogStatus'), list.length ? 'Exported ' + list.length + ' entries.' : 'Exported (the log is empty).', 'good');
    });
  });
  $('structClear').addEventListener('click', function () {
    chrome.storage.local.remove('structLog').then(function () { setStatus($('structLogStatus'), 'Structure log cleared.', 'muted'); });
  });

  // ---- Debug timing ------------------------------------------------------------
  chrome.storage.local.get('dbgOn').then(function (r) { $('dbgOn').checked = !!r.dbgOn; });
  $('dbgOn').addEventListener('change', function () {
    chrome.storage.local.set({ dbgOn: $('dbgOn').checked });
    setStatus($('dbgStatus'), $('dbgOn').checked ? 'On. Play some emotes, then click Copy log.' : 'Off.', 'muted');
  });
  $('dbgClear').addEventListener('click', function () {
    var cfg = collect();
    chrome.storage.local.remove('dbgLog');
    $('dbgText').value = '';
    relayFetch(S.trimUrl(cfg.relayUrl) + '/dbg/clear?id=' + encodeURIComponent(cfg.overlayId), { method: 'POST' }).catch(function () {});
    setStatus($('dbgStatus'), 'Log cleared.', 'muted');
  });
  function dbgClock(ms) { return new Date(ms).toTimeString().slice(0, 8); }
  $('dbgCopy').addEventListener('click', function () {
    var cfg = collect();
    var relay = S.trimUrl(cfg.relayUrl);
    var head = { 'Extension': chrome.runtime.getManifest().version, 'Relay address': relay,
      'Engine': S.engineName ? S.engineName(cfg) : cfg.engine, 'Browser': navigator.userAgent, 'Copied at': new Date().toString() };
    var note = '';
    var clockOff = 0;
    Promise.all([
      chrome.storage.local.get('dbgLog'),
      fetch(relay + '/info', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
      relayFetch(relay + '/dbg?id=' + encodeURIComponent(cfg.overlayId), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    ]).then(function (res) {
      var local = res[0].dbgLog || [];
      if (res[1]) head['Relay version'] = String(res[1].version || '?');
      else head['Relay version'] = 'no answer';
      if (res[2]) {
        clockOff = res[2].now - Date.now();
        head['Relay clock is ahead of this computer by'] = clockOff + ' ms (the relay steps below are corrected by it)';
      } else note = 'The relay gave no timing (not running, or not paired): only the extension steps are in the log.';
      if (!local.length) {
        // Say why it is empty: ask the background script what it has seen.
        return chrome.runtime.sendMessage({ type: 'dbgstate' }).then(function (st) {
          var lines = ['Nothing is in the log. The background script says:'];
          if (!st) lines.push('- no answer');
          else {
            lines.push('- extension version: ' + st.version);
            lines.push('- measuring switched on there: ' + (st.on ? 'yes' : 'NO'));
            lines.push('- chat messages it got since ' + dbgClock(st.stat.since) + ': ' + st.stat.seen + (st.stat.lastAt ? ' (last at ' + dbgClock(st.stat.lastAt) + ')' : ''));
            lines.push('- of those with an emote or a command: ' + st.stat.matched);
          }
          lines.push('- relay: ' + head['Relay version']);
          $('dbgText').value = lines.join('\n');
          navigator.clipboard.writeText($('dbgText').value).catch(function () {});
          setStatus($('dbgStatus'), 'Nothing logged yet. The reason is shown below (also copied).', 'bad');
        }, function () { setStatus($('dbgStatus'), 'The background script did not answer.', 'bad'); });
      }
      var text = S.formatDebugLog(head, S.debugMerge(local, res[2] ? res[2].records : [], clockOff));
      if (note) text = note + '\n' + text;
      $('dbgText').value = text;
      return navigator.clipboard.writeText(text).then(function () {
        setStatus($('dbgStatus'), local.length + ' messages copied.', 'good');
      }, function () {
        $('dbgText').select();
        setStatus($('dbgStatus'), 'Could not copy by itself: the text is shown below, select and copy it.', 'bad');
      });
    });
  });
  $('openRelayFolder').addEventListener('click', openRelayFolder);

  // ---- updates (the check itself runs in the background script, at most once a day) --------
  function showUpdateStatus() {
    chrome.storage.local.get('update').then(function (res) {
      var u = res.update;
      var cur = chrome.runtime.getManifest().version;
      var el = $('updateStatus');
      $('updatePage').href = S.RELEASES_PAGE;
      if (!u || !u.latest) {
        setStatus(el, (u && u.error ? 'Could not check: ' + u.error + '. ' : 'Not checked yet. ') + 'You have version ' + cur + '.', u && u.error ? 'bad' : 'muted');
      } else if (S.newerThan(u.latest, cur)) {
        setStatus(el, 'Update available: ' + u.latest + ' (you have ' + cur + '). See "How to update" below.', 'bad');
      } else {
        setStatus(el, 'You have the newest version (' + cur + ').', 'good');
      }
    });
  }
  $('checkUpdate').addEventListener('click', function () {
    setStatus($('updateStatus'), 'Checking...', 'muted');
    chrome.runtime.sendMessage({ type: 'updatecheck', force: true }, function () { void chrome.runtime.lastError; showUpdateStatus(); });
  });
  $('showWhere').addEventListener('click', function () {
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }).then(function () {
      setStatus($('whereStatus'), 'Opened. Look for "Source" on that page.', 'good');
    }, function () {
      setStatus($('whereStatus'), 'Chrome did not open it. Type chrome://extensions in the address bar and click Details on this extension.', 'bad');
    });
  });
  // the browser's own page with the list of sites that stay active (Chrome and Edge name it differently)
  document.querySelectorAll('.openPerf').forEach(function (b) {
    var url = isEdge ? 'edge://settings/system' : 'chrome://settings/performance';
    b.addEventListener('click', function () {
      chrome.tabs.create({ url: url }).catch(function () { b.textContent = 'Not opened. Type ' + url + ' in the address bar.'; });
    });
  });
  $('extId').textContent = chrome.runtime.id;
  $('extIdFf').textContent = chrome.runtime.id;
  chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && ch.update) showUpdateStatus(); });
  chrome.runtime.sendMessage({ type: 'updatecheck' }, function () { void chrome.runtime.lastError; showUpdateStatus(); });
  showUpdateStatus();
  $('addRow').addEventListener('click', function () { addRow(); });
  $('exportSettings').addEventListener('click', exportSettings);
  $('importSettings').addEventListener('click', function () { $('importFile').click(); });
  $('importFile').addEventListener('change', function () {
    var f = $('importFile').files[0];
    $('importFile').value = '';
    importSettings(f);
  });
  $('loadVoices').addEventListener('click', loadVoices);
  $('loadModels').addEventListener('click', loadModels);
  $('addAllVoices').addEventListener('click', addAllVoices);
  $('save').addEventListener('click', save);
  document.querySelectorAll('input[name=allMode]').forEach(function (r) { r.addEventListener('change', syncAllUi); });
  $('allSayName').addEventListener('change', syncAllUi);
  $('poolAll').addEventListener('click', function () { setAllPool(true); });
  $('poolNone').addEventListener('click', function () { setAllPool(false); });
  $('resetChatterVoices').addEventListener('click', function () {
    chrome.runtime.sendMessage({ type: 'resetvoices' }, function () { void chrome.runtime.lastError; setStatus($('saveStatus'), 'Chatter voices reset.', 'good'); });
  });
  function showGate() {
    chrome.storage.session.get('relayGate').then(function (r) {
      var g = r.relayGate, bad = g && g.ok === false;
      $('gate').hidden = !bad;
      if (bad) { $('gateText').textContent = 'NOT WORKING. ' + S.relayGateMessage(g); $('gateLink').href = S.relayPage(g.engine); $('gateLink').textContent = g.engine === 'simplevoice' ? 'Download SimpleVoice OBS' : 'Download the relay'; }
    });
  }
  // Text the user has to type into the address bar (chrome://extensions, about:debugging) cannot be a link:
  // each such <code class="cp"> gets a Copy button, so nothing has to be typed.
  document.querySelectorAll('code.cp').forEach(function (code) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Copy';
    b.style.marginLeft = '6px';
    b.style.padding = '1px 8px';
    b.addEventListener('click', function () {
      navigator.clipboard.writeText(code.textContent).then(function () {
        b.textContent = 'Copied';
        setTimeout(function () { b.textContent = 'Copy'; }, 1500);
      }, function () { b.textContent = 'Not copied'; });
    });
    code.insertAdjacentElement('afterend', b);
  });
  chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'session' && ch.relayGate) showGate(); });
  showGate();
  chrome.runtime.sendMessage({ type: 'relaycheck', force: true }, function () { void chrome.runtime.lastError; });
  setInterval(function () { chrome.runtime.sendMessage({ type: 'relaycheck' }, function () { void chrome.runtime.lastError; }); }, 8000);
  setInterval(checkPairing, 8000);
  load();
})();
