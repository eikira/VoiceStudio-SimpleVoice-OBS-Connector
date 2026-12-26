'use strict';
// The extension's real signing code against the real relay programs over HTTP.
// Needs the compiled relays: RELAY_BIN_VS (VoiceStudio relay) and RELAY_BIN_SV (SimpleVoice OBS relay).
// Without them these tests are skipped.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const TMP_DIRS = []; // every temporary folder this file makes; removed when the test process ends
process.on('exit', () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* a temp folder; the OS cleans it later */ } } });
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const S = require('../extension/lib/shared.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ID = 'e2etest1234567890';

async function start(bin, secretRel) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-'));
  TMP_DIRS.push(dir);
  const exe = path.join(dir, process.platform === 'win32' ? 'relay.exe' : 'relay');
  fs.copyFileSync(bin, exe);
  fs.chmodSync(exe, 0o755);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = Object.assign({}, process.env, { RELAY_UPDATE_URL: 'http://127.0.0.1:9/none', XDG_CONFIG_HOME: dir, HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir });
  const proc = spawn(exe, ['--port', String(port)], { stdio: 'ignore', env });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; ; i++) {
    try { const r = await fetch(base + '/info'); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (i > 60) throw new Error('relay did not start');
    await wait(100);
  }
  // the relay keeps the secret in the config folder of the platform: dir/<rel> (Linux, Windows) or dir/Library/Application Support/<rel> (macOS)
  const secretFile = [path.join(dir, secretRel), path.join(dir, 'Library', 'Application Support', secretRel)].find((p) => fs.existsSync(p));
  if (!secretFile) throw new Error('the relay made no pairing secret');
  const secret = fs.readFileSync(secretFile, 'utf8').trim();
  return { base, secret, stop: () => { proc.kill(); setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* a temp folder */ } }, 500).unref(); } };
}

function listen(base) {
  return new Promise((resolve) => {
    const events = [];
    const req = http.get(base + '/events?id=' + ID, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const m = /^data: (.*)$/m.exec(buf.slice(0, i)); buf = buf.slice(i + 2); if (m) events.push(JSON.parse(m[1])); } });
      resolve({ events, close: () => req.destroy() });
    });
  });
}

function wav() {
  const n = 1600, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

for (const [label, envName, secretRel] of [['VoiceStudio relay', 'RELAY_BIN_VS', 'pairing-secret.txt'], ['SimpleVoice OBS relay', 'RELAY_BIN_SV', path.join('SimpleVoiceOBS', 'pairing-secret.txt')]]) {
  const bin = process.env[envName];
  const opts = { skip: bin ? false : envName + ' is not set' };

  test(label + ': signed status and a message that reaches the OBS page', opts, async () => {
    const R = await start(bin, secretRel);
    try {
      const l = await listen(R.base);
      await wait(100);
      const st = await S.relayFetch(R.secret, R.base + '/status?id=' + ID + '&ext=0.3.5');
      assert.strictEqual(st.status, 200);
      assert.strictEqual((await st.json()).listeners, 1);
      const payload = S.buildChatPayload({ engine: 'voicestudio', maxQueue: 5 }, 'hello world', 'v', { user: 'u', platform: 'test' }, false);
      const r = await S.relayFetch(R.secret, R.base + '/send?id=' + ID, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      assert.strictEqual(r.status, 200, await r.clone().text());
      await wait(200);
      assert.ok(l.events.length >= 1 && l.events[0].text === 'hello world', JSON.stringify(l.events));
      // a wrong secret is refused
      const bad = await S.relayFetch('x'.repeat(24), R.base + '/status?id=' + ID);
      assert.strictEqual(bad.status, 401);
      // /info needs nothing and names protocol 5
      const info = await (await fetch(R.base + '/info')).json();
      assert.strictEqual(info.protocol, S.RELAY_CHAT_PROTOCOL);
      assert.ok(info.protocol >= S.RELAY_MIN_PROTOCOL);
      l.close();
    } finally { R.stop(); }
  });

  test(label + ': the clock of this computer being wrong is corrected once', opts, async () => {
    const R = await start(bin, secretRel);
    try {
      S.resetClock();
      const realNow = Date.now;
      Date.now = () => realNow() - 10 * 60 * 1000; // this computer is ten minutes behind
      try {
        const st = await S.relayFetch(R.secret, R.base + '/status?id=' + ID);
        assert.strictEqual(st.status, 200, 'refused once, corrected, accepted');
      } finally { Date.now = realNow; S.resetClock(); }
    } finally { R.stop(); }
  });

  test(label + ': the signed role check says "not known" without a Rumble API key, and refuses an unsigned call', opts, async () => {
    const R = await start(bin, secretRel);
    try {
      const body = JSON.stringify({ platform: 'rumble', user: 'SomeChatter' });
      const r = await S.relayFetch(R.secret, R.base + '/v1/roles/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      assert.strictEqual(r.status, 200);
      const a = await r.json();
      assert.strictEqual(a.known, false);
      assert.strictEqual(S.roleGroup(a), '');
      const bad = await fetch(R.base + '/v1/roles/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      assert.strictEqual(bad.status, 401);
    } finally { R.stop(); }
  });
}

test('SimpleVoice OBS relay: the first extension keeps its OBS address, New ID changes it, a platform ID leaves it alone', { skip: process.env.RELAY_BIN_SV ? false : 'RELAY_BIN_SV is not set' }, async () => {
  const R = await start(process.env.RELAY_BIN_SV, path.join('SimpleVoiceOBS', 'pairing-secret.txt'));
  const call = async (method, p, obj) => {
    const r = await S.relayFetch(R.secret, R.base + p, Object.assign({ method }, obj ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) } : {}));
    assert.strictEqual(r.status, 200, p);
    return r.json();
  };
  try {
    const first = await call('GET', '/v1/alerts/urls');
    assert.deepStrictEqual(Object.keys(first.platforms).sort(), ['kick', 'rumble', 'twitch', 'youtube']);
    const mine = 'myoldextensionid1234';
    const ad = await call('POST', '/v1/alerts/adopt', { id: mine });
    assert.strictEqual(ad.global.id, mine);
    assert.ok(ad.global.url.endsWith('/overlay.html?id=' + mine));
    const again = await call('POST', '/v1/alerts/adopt', { id: 'someotherextension99' });
    assert.strictEqual(again.global.id, mine, 'only the first one is adopted');
    const k = await call('POST', '/v1/alerts/newid', { which: 'kick' });
    assert.notStrictEqual(k.platforms.kick.id, first.platforms.kick.id);
    assert.strictEqual(k.global.id, mine);
    const g = await call('POST', '/v1/alerts/newid', { which: 'global' });
    assert.notStrictEqual(g.global.id, mine);
    const unsigned = await fetch(R.base + '/v1/alerts/urls');
    assert.strictEqual(unsigned.status, 401);
  } finally { R.stop(); }
});

test('SimpleVoice OBS relay: the follows for the shout-outs are asked with a signed address that carries a query', { skip: process.env.RELAY_BIN_SV ? false : 'RELAY_BIN_SV is not set' }, async () => {
  const R = await start(process.env.RELAY_BIN_SV, path.join('SimpleVoiceOBS', 'pairing-secret.txt'));
  try {
    const r = await S.relayFetch(R.secret, R.base + '/v1/follows?since=0');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await r.json(), { ok: true, seq: 0, items: [] }, 'no platform connected: no follows yet');
    assert.strictEqual((await fetch(R.base + '/v1/follows?since=0')).status, 401);
  } finally { R.stop(); }
});

const noFfmpeg = require('node:child_process').spawnSync('ffmpeg', ['-version']).status !== 0;
test('SimpleVoice OBS relay: a signed upload with a body hash, then the clip is listed', { skip: !process.env.RELAY_BIN_SV ? 'RELAY_BIN_SV is not set' : noFfmpeg ? 'ffmpeg is not installed' : false }, async () => {
  const R = await start(process.env.RELAY_BIN_SV, path.join('SimpleVoiceOBS', 'pairing-secret.txt'));
  try {
    const fd = new FormData();
    fd.append('name', 'clapper');
    fd.append('volume', '100');
    fd.append('audio', new Blob([wav()]), 'clapper.wav');
    const up = await S.relayFetch(R.secret, R.base + '/v1/soundbites/add', { method: 'POST', body: fd });
    const d = await up.json();
    assert.ok(up.status === 200 && d.ok, JSON.stringify(d));
    const list = await (await S.relayFetch(R.secret, R.base + '/v1/soundbites')).json();
    assert.ok(list.soundbites.some((c) => c.name === 'clapper'), JSON.stringify(list));
    // the play test of the settings page: a message with just :clapper: goes through /send
    const l = await listen(R.base);
    await wait(100);
    const r = await S.relayFetch(R.secret, R.base + '/send?id=' + ID, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(S.buildChatPayload({ engine: 'simplevoice', maxQueue: 5 }, ':clapper:', 'default', { user: 'settings', platform: 'settings' }, false)) });
    assert.strictEqual(r.status, 200);
    await wait(300);
    assert.ok(l.events.length >= 1, 'the OBS page got the clip message');
    l.close();
  } finally { R.stop(); }
});
