# AGENTS.md: VoiceStudio+SimpleVoice OBS Connector (browser extension)

For AI coding assistants and new contributors. Read this before changing code. User docs: README.md. Version history: CHANGELOG.md.

## What this is

A Manifest V3 extension for Chrome and Firefox. It watches live chat on Twitch, YouTube, Rumble and Kick (normal page or popout), takes messages that start with a configured command (`!voice hello`), maps each command to a voice, and has the text spoken in OBS. It can also read every chat line, and it plays soundbites (a sound clip per `:emote:`).

Speech is not made here. Two local programs make it, both with an OpenAI-compatible API (`POST /v1/audio/speech`): **VoiceStudio** (default `http://127.0.0.1:3900`, reached through the standalone VoiceStudio OBS Connector Relay) and **SimpleVoice OBS** (`https://github.com/eikira/SimpleVoice-OBS`; relay and voice engine in one program, default `http://127.0.0.1:8787`). The user chooses in Settings -> 2 (`config.engine`).

```
chat page --content script--> background.js (service worker) --POST /send--> relay --SSE--> OBS Browser Source
                                                                                                  |
                                              plays audio <-- relay <-- VoiceStudio or SimpleVoice OBS engine
```

The OBS Browser Source URL is `<relay>/overlay.html?id=<ID>` (the global address; SimpleVoice OBS 1.2.0 also has `<relay>/alerts?id=<ID>` per platform). Since 0.4.0 the **relay owns the IDs**: the first extension that connects keeps the ID it made (`POST /v1/alerts/adopt`, once), later the relay's global ID is followed (`obsUrls()` writes it to `config.overlayId`); the ID (8-64 chars `[A-Za-z0-9_-]`) is a secret per user.

## Names (exactly these)

| Thing | Name |
|---|---|
| Extension | VoiceStudio+SimpleVoice OBS Connector (before 0.2.0: "VoiceStudio OBS Connector") |
| Repository | `eikira/VoiceStudio-SimpleVoice-OBS-Connector` |
| Folder inside the release zip | `VoiceStudio-SimpleVoice-OBS-Connector`. **Never rename it**: Chrome ties the extension ID, and so the saved settings, to the folder path. |
| Release zip | `VoiceStudio-SimpleVoice-OBS-Connector-<version>-Chrome.zip` and `...-Firefox.zip` |
| Relay for VoiceStudio | VoiceStudio OBS Connector Relay (`eikira/VoiceStudio-OBS-Connector-Relay`) |
| Voice side | SimpleVoice OBS (product, `eikira/SimpleVoice-OBS`), SimpleVoice OBS Relay (its background program) |

## Files

| Path | Role |
|---|---|
| `extension/manifest.json` | MV3 manifest, must equal `manifests/chrome.json`. Permissions: `storage`, `scripting`; hosts: the chat sites, `127.0.0.1`, `localhost`; other hosts only as optional permissions asked on a click. |
| `manifests/chrome.json`, `firefox.json` | Differ only in `background`, `content_security_policy` and `browser_specific_settings` (Firefox only) (no `version_name` any more). `package.sh` builds both zips and refuses if the manifests disagree. |
| `extension/background.js` | Service worker: config, command to voice mapping, level checks (badges, then the relay's role check), soundbite limits, queue, relay gate, update check, the OBS address calls (`obsUrls`, `obsNewId`). |
| `extension/content/common.js` + `twitch.js` `youtube.js` `rumble.js` `kick.js` | `VSCapture` (shared capture) and one file per site with only its selectors. **Content scripts must be plain ASCII** (a test checks it; use `\uXXXX`), else Chrome refuses the file. |
| `extension/lib/shared.js` | All pure logic (parsing, validation, levels, `roleGroup`, export/import, emote parsing, pairing code, spam limits, signed calls). Unit tested. |
| `extension/options.html/js`, `popup.html/js`, `ui.css` | Settings page and toolbar popup. |
| `tests/` | `shared.test.js`, `background.test.js` (background.js in a fake browser, with a fake relay incl. the role check and address calls), `e2e.test.js` (the real signing code against the real relays: set `RELAY_BIN_VS` and `RELAY_BIN_SV`; skipped without). Run `node --test tests/*.test.js` (list the files; do not pass a directory). |
| `extension/icons/url-*.webp` | The five logos of the popup and the address rows (30 px high WebP). |

## Settings page (sections)

"Pairing with Speechrelay" (top, unnumbered: relay address, secret/code, Connect, Forget secret, program select, Detect) - everything below sits in `<fieldset id="lockBox">` and is disabled until paired - 1 OBS addresses (global + per platform) - 2 Commands and voices (tabs Commands, Add a voice, Chat structure loader) - 3 Soundbites (tabs Add a soundbite with the emote loader at the top, Who may use a soundbite, Spam protection) - 4 Read all chat - 5 Behavior - 6 Updates - 7 Backup - Debug (unnumbered; tabs Timing and Structure logger). Each section is its own page (`section.page`, shown by the address hash: `#commands`, `#commands/loader`; `options.js` "left menu and tabs"); a sticky left menu (`nav.side`) links the pages; pages with several parts have a tab row (`.tabs a[data-tab]` and `[data-pane]`; the tabs are links because a disabled fieldset would freeze buttons). Dark is the default, `lib/theme.js` switches to light (`html[data-theme]`, kept in `localStorage` as `vs-theme`; also used by the popup). The Save bar (`#savebar`) sticks to the bottom of every page but Pairing. Texts are short lines; notes sit behind a closed "Info" arrow, crucial lines stay visible. Elements with class `vsOnly` / `svOnly` show only for that engine (`body.sv`, set in `applyEngine`). The Add a voice tab is shown for both engines; with VoiceStudio its controls (`data-svonly`) stay disabled and gray with a short message (adding voices to VoiceStudio is only an idea). With VoiceStudio, section 3 (Soundbites) is disabled (`#sbSet`, note `#sbWhy`) and the Chat structure loader tab is hidden.

## Config, storage and engines

- `config` (local storage) is sanitised by `sanitizeConfig`. A new key goes into `DEFAULTS`, `sanitizeConfig`, `fillForm`/`collect` in `options.js` and the export; older files without it must still import. `EXPORT_FORMAT` (now 2) rises only for an incompatible change; older formats keep importing. Import is untrusted input; it fills the page and then calls `save()` itself (the background reads only saved settings).
- Sections 2, 3 and 4 are kept per program: `config.profiles = {voicestudio, simplevoice}` (`PROFILE_KEYS`); the flat fields mirror the program in use, so `background.js` reads only flat fields.
- Engine specifics (0.3.5): the extension sends no speed, format or endpoint; `speechBody` is `{model, input, voice}` (SimpleVoice OBS gets model `omnivoice`). Old settings and backups with speed/format/`voiceStudioUrl` still import; those values are ignored. VoiceStudio is reached through the relay at `/vs`. `S.realVoices()` drops VoiceStudio's `openai_alias` entries.
- **Detection (0.3.5):** one read of `GET <relay>/info`; its `kind` (`voicestudio`|`simplevoice`) wins over the select (`adoptKind` in `options.js`). No probing of `/v1/models` or `/vs/health`.
- Other storage. Local: `sbPairSecret` (never exported, sent only to the relay address), `sbLevels` (clip name -> level; `sbSubsOnly` is the old list, migrated), `sbLimits` (spam limits), `soundbites` (clip names from the relay), `rumbleEmotes`, `emoteList` (loader result, read through `onChanged`), `structCheck` (structure loader result), `structOn`, `struct30`, `structLog` (structure logger), `update`. Session: `stats`, `chatTabs`, `relayGate`, `cooldowns`, `clipState`, `chatterVoices_<engine>`, `lastSpeaker`. Local also: `obsUrls` (the last list of OBS addresses from the relay). There is no Rumble key in the extension (removed in 0.4.0).

## Relay gate (hard requirement)

`relayReady()` reads `GET /info` (open; cached about 15 s, 3 s when blocked) and accepts only `protocol >= RELAY_MIN_PROTOCOL` (4; `RELAY_ALERTS_PROTOCOL` = 5 is needed for the role check and the address calls) and a version at least `RELAY_MIN_VERSIONS[kind]` (voicestudio 0.1.5, simplevoice 1.1.0); then `GET /status?id=` with `Authorization: Bearer <sbPairSecret>` is the secret check. `checkRelayInfo` gives the reasons `down`, `old`, `other`, `nosecret`, `badsecret`; `S.pairingState(...)` maps them for the settings page. Without a paired secret everything is dropped, the badge shows a red "!", and popup and settings say why. A 401 on `/send` resets the gate. The secret is stored only under `sbPairSecret`, never in `config`, never exported, and sent only to the relay address. **The extension never pulls or resets the secret; the relay owns it.**

## Permission levels (who may use a voice or a clip)

`LEVELS` in `lib/shared.js`: everyone, supporter (every whale rank, sitewide; saved `supporter-plus*` read as `supporter`), subs (paid: `recurring_subscription` or `locals_supporter`), moderator, owner (admin badge; saved `admin` reads as `owner`) (ranks 0..4); a higher level includes all below. **A whale never reaches subs** (0.4.1 fix: before, the whale rank sat above subs, so a blue whale passed "Subscribers and above"; tests with the real API badge lists guard it). `chatterReaches()` in `background.js` checks every platform: badges first, then the relay (`relayRole(cfg, platform, user)`, cache key `platform|name`, 30 seconds in the extension, 5 minutes in the relay). Relay side: Rumble and Twitch know owner and subscribers, YouTube and Kick only the owner. First the badges of the message (`S.chatterRank`; API names `admin`, `moderator`, `whale-gray/yellow/blue`, `recurring_subscription` = Sub (`locals_supporter`, a Locals supporter, counts as Sub: fixed in 0.3.5, `badgeLevel` and `rowBadges` in `content/rumble.js` test for it before the supporter words), page titles Sub, Moderator, Supporter, Supporter+, Supporter++), then, if they are not enough, the relay's role check (`relayRole`, see "Rumble trigger and role check"). `refuse(why)` writes `Not read: ...` into `stats.lastError` (red line in the popup).

## Soundbites

- The relay (SimpleVoice OBS) keeps the clips. `refreshSoundbites()` asks `GET <relay>/v1/soundbites` (at most once a minute, again when an unknown `:name:` appears) and stores the names. A message that is only known emotes (`S.soundbiteOnly`) is sent even when read-all is off, as a chat payload with the first command voice; the relay joins text and clips in written order. With VoiceStudio the list is empty.
- **Spam limits** (`limitClips` in `background.js`, `S.applyClipLimits`): per message, in order, a clip is dropped from the text when the same clip played less than `clip` seconds ago (default 20, everybody together) or a different clip played less than `gap` seconds ago (default 10); 0 turns a limit off. State in `session.clipState`. The tests set both to 0 except the test for the limits.
- **Remote management** (all are signed with `sbPairSecret`, `Authorization: SV4 ...`): `/v1/soundbites/add|play|rename|delete`, `/v1/voices/upload|draft|draft/state|save|discard`. Upload limit 50 MB (`MAX_UPLOAD_BYTES`); the voice draft is polled and times out after 2 minutes. Buttons are gray until the secret is saved (`data-secret`, `gate()`), and "Add a voice" stays folded until `GET /v1/voices/upload` says the graphics card engine is ready.
- **Pairing code** (`S.parsePairCode`): `SVOBS1-<base64url JSON {a: address, s: secret}>-<4 check characters>`; the check is CRC-32 over the middle part, 5 bits per character from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. The relay builds it (`pairCode` in `soundbites_http.go`); a shared test vector sits in both test suites. Encoding only, no encryption. One input accepts a secret or a code; a code sets the relay address, selects SimpleVoice OBS, saves and tests the secret, then loads voices and soundbites. *Forget secret* removes only the secret.
- **Emote loader** (`parseEmoteGroups` for Rumble's `RumbleChat(...)` page data, `parseYouTubeEmoji` for `ytInitialData`): a plain request to Rumble stream pages gets 403, so *Open in a tab* reads the page inside a real tab. Twitch and Kick give no list without a login, so the emote name is typed. Rumble chat emotes are pictures; `content/rumble.js` learns picture -> name from the emote buttons (`data-js-emote`).

## Chat structure loader and structure logger (0.4.1)

Each reader in `content/` has an optional `probe(el)` that describes a row as `[{part, detail, odd}]` (part: name, message, roles, time, row; `odd` = against what the code expects). It **never decides anything**: roles stay fixed in the code (owner's order). `content/common.js` probes each row once (`structRow`, also the history that loads during the start grace period), sends one `structreport` per page after 5 rows (or after 20 s), and while `structOn` is set counts findings and sends `structlog` every 30 s. `background.js` stores the report as `structCheck` (with the sender's tab id; only from a tab) and adds the log through `S.structLogAdd` in one write chain (`structChain`). The Settings loader (`structLoad`, `structOpen`) checks the Rumble page source with `S.structSourceCheck` (Rumble's chat script is in the page and names the row classes) or opens a tab and waits for `structCheck`. Rumble rows (from Rumble's page script, 2026-12): `li.chat-history--row` with `data-message-user-id`, `data-entity-type` user/channel, class `chat-history--subscribed` for a paid subscriber or Locals supporter; `.chat-history--username`, `.chat-history--badges-wrapper img` (title, src), `.chat-history--message`; no time. `badgeWord(img)` in `content/rumble.js` is shared by `rowBadges` and the probe. Findings hold no names (Kick: only a badge's own label, never a parent's title).

## Rumble trigger and role check (0.4.0)

The **page reader** triggers soundbites and commands. There is **no Rumble API in the extension any more** (removed in 0.4.0 by the owner's order: a key does not belong in a browser). `chatterReaches()` looks at the badges of the message first; if they are not enough it calls `relayRole()`, a signed `POST <relay>/v1/roles/check` `{platform:'rumble', user}` (needs protocol >= 5; cached 30 s per name in `roleCache`), whose answer `{known, subscriber, owner}` becomes a group through `S.roleGroup`. An old relay, `known:false`, a 404 or an error means "not verified": the badges alone decide. The relay (SimpleVoice OBS or the standalone relay) holds the key and **never hands it to the extension**. The same `user|text` is handled once within 3 s (`isDuplicate`). `content/rumble.js` `rowBadges` counts a Locals supporter as Sub; `relearnNow()` (at most once per 2 s) relearns Rumble's emote pictures when an unknown one appears. `onInstalled` removes a `rumbleKey` that an older version saved.

## OBS addresses (0.4.0)

`background.js` `obsUrls({force})` (message `obsurls`) asks `GET /v1/alerts/urls` (signed), adopts once, follows the relay's global ID, and keeps the last answer in `local.obsUrls`; `obsNewId(which)` (message `obsnewid`) posts `/v1/alerts/newid`. The popup shows five buttons (`.urlBtn`: global, Rumble, YouTube, Twitch, Kick) with a green chain (an OBS page is connected, `connected > 0`) or a crossed chain; the settings page section 1 has the same five rows (`.urlLine`) with Copy, New ID (a `confirm()` says the OBS sources must be pasted again) and a Refresh button. With VoiceStudio only the global row works (`S.overlayUrl`); the platform rows are grey and *New ID* stays the old local one (click Save). The settings page has a left menu (`nav.side`, marks the section in view).

## Debug timing (Settings, Debug -> Timing)

Measures where the time goes from the chat line to the first sound; added for the soundbite delay investigation (0.3.2 beta 8 to 10). It stays in the public release (the owner has not asked for it to go); it is off until ticked.
- Switch `dbgOn` and the log `dbgLog` (up to 200 entries) are in `chrome.storage.local`. Only messages that start with `!` or hold a `:name:` are measured; dropped ones are logged with the reason. `background.js`: `dbgStart/dbgMark/dbgEnd/dbgSave` around `handleChat`, `postToRelay` adds `payload.dbg = {n, t{key: ms}}` (keys: chat page `cs cw hv`, Rumble API `ra rc rn`, extension `sw ba bh bc bl bq bm bn br bs bd be`). The runtime message `dbgstate` lets Settings explain an empty log.
- Needs SimpleVoice OBS 1.0.10 or newer for the relay and OBS-page steps (`GET <relay>/dbg?id=`, `POST /dbg/clear?id=`). `S.debugMerge(local, remote, offset)` in `lib/shared.js` merges them; the relay's clock is corrected by the offset measured from the answer time (relay and browser clocks differed by 660 to 680 ms). `S.formatDebugLog` makes the text that Copy log gives. Times are comparable only when OBS and the browser run on one computer.
- Result so far: an emote alone through the page reader takes about 0.4 to 0.5 s; a voice line with an emote is slow because of the speech engine (see `handover/handover.md` of the project, not in this repository).
- **(historical, 0.3.5 and the Rumble key, now removed)** With a Rumble key the wait was before the extension: the log's last line ("message created N ms before the answer arrived") showed 6.4 s and 8.7 s on 2 December, while "chat to sound" counts only from the API answer. The owner decided (not built) that the page reader should trigger Rumble messages and the key's poll only refresh the subscriber and owner data (`rumbleCache`) for the levels. Today `chrome.runtime.onMessage` drops page messages of Rumble while `rp.okAt` is less than 4 s old. Catch: the page reader knows an emote picture only after learning its name. Add a Debug timing mark for the moment the chat page first showed the message.

## Capture logic you must not break

Fixed after real bugs; test again after any change in `content/`.

- **History grace:** messages present when the page loads (first ~3 s) are ignored.
- **De-duplication:** by message id, and by `user|text` within 3 s (also in the background worker).
- **Kick reuses chat rows**; each row keeps a signature (`elSig`) so a changed row counts as new.
- **One capture per page:** a newer injected copy takes over from an older one (`data-vs-capture` token).
- **Order:** messages are handled one after another (`chatQueue`). Parallel handling reordered them once.
- **YouTube** chat runs only in the `/live_chat` frame. **Status heartbeat:** every 20 s each chat tab reports to `session.chatTabs`; the popup treats entries younger than 45 s as live.

## Updates (manual on purpose)

`checkForUpdate()` asks `api.github.com/repos/eikira/VoiceStudio-SimpleVoice-OBS-Connector/releases/latest` (at start, install, popup or Settings open; at most once per 24 h; switchable by `config.updateCheck`). It never downloads or installs anything. If GitHub stops sending a CORS header, add `https://api.github.com/*` to `host_permissions`. An extension cannot read its own folder or replace its files, so Settings explains the manual steps and opens `chrome://extensions/?id=<id>` ("Source" shows the folder). Replacing the files in the same folder keeps the ID and the settings; another folder is a new extension. We do not handle updating a hand-made copy in any other way (no second zip, no fixed key). The Open relay folder button calls the relay's `POST /open-folder` with the header `X-Relay-Open: 1`; do not weaken that.

## Design rules

- Small and fast: plain JavaScript, no libraries, no build step, no new dependencies, minimal permissions.
- Network only to the relay address the user set and paired, the chat pages the user opens, and the once-a-day GitHub check. **Never a platform API and never a platform key** (0.4.0).
- Commands are at most 8 characters (the `!` is added). The extension sends no speed (the speed setting was removed in 0.3.5).
- GPL-3.0-or-later; keep the license, the copyright line (eikira) and the credit to Social Stream Ninja (inspiration only, no code copied).
- Keep user-facing texts short and plain.

## Adding a chat site

1. Add `content/<site>.js` that finds the chat container and rows and calls `VSCapture.start(...)` (see `kick.js`, `twitch.js`), with a `probe(el)` for the structure loader and logger (plain ASCII, no names).
2. Add the site to `manifest.json` (`host_permissions`, `content_scripts`, `all_frames` if the chat is in an iframe), in both manifests.
3. Nothing in `background.js`: `injectIntoOpenTabs()` reads the content scripts from the manifest.
4. Test with a real live chat (normal tab and popout): a normal message, a command, a repeated message, a page reload, two tabs.
5. Update README.md, CHANGELOG.md and the version.

## Testing and releasing

- Unit tests: `node --test tests/*.test.js`. Real behavior must be checked in Chrome (*Load unpacked*, reload after edits).
- Versions go up in steps of one (0.3.1, 0.3.2 ...; 0.4.1 to 0.4.2). Raise the version in `manifests/chrome.json`, `manifests/firefox.json` and `extension/manifest.json` (the last must equal chrome.json, `package.sh` checks it with `cmp`) (no `version_name`; published versions carry no beta; soundbites are not beta either), add a CHANGELOG entry, run `sh package.sh` (output in `dist/`, not committed). Inside the Chrome zip the folder is always `VoiceStudio-SimpleVoice-OBS-Connector`. Attach the zips to a GitHub release with a matching tag. The changelog starts at 0.0.5, the first public version.

## GitHub Actions
Two workflows, both by hand only (`workflow_dispatch`; never add a push, tag or schedule trigger, and never pre-select a runner, job or tick box): `.github/workflows/build-self-hosted.yml` (`runs-on: [self-hosted]`, the default label; the owner's own machines are the runners) and `build-github-hosted.yml` (`ubuntu-latest`). They are generated from one template, so they differ only in the runner and a tool check. One run builds the Chrome and Firefox zips with `sh package.sh`, uploads them as one artifact and makes or fills a DRAFT release `v<version>` titled `VoiceStudio+SimpleVoice OBS Connector <version>` whose text is the CHANGELOG entry of the version (the `awk` step); the draft is looked up by title and created through the REST API (`POST /releases`, id from the answer), each zip uploaded to it, a zip of the same name replaced. `run_tests` (off by default) runs `node --test tests/shared.test.js tests/background.test.js tests/e2e.test.js`; the e2e test needs `RELAY_BIN_VS` and `RELAY_BIN_SV` (built relays) and is skipped without them, so it does not run in these workflows. Before 0.4.2 there were three per-OS workflows. When the owner reports a log, read the failed step first.
