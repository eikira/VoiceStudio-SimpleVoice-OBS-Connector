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

The OBS Browser Source URL is `<relay>/overlay.html?id=<ID>`; the ID (8-64 chars `[A-Za-z0-9_-]`) is a secret per user, made by the extension.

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
| `manifests/chrome.json`, `firefox.json` | Differ only in `background`, `content_security_policy` and `browser_specific_settings` (Firefox only) and `version_name` (test builds, Chrome only). `package.sh` builds both zips and refuses if the manifests disagree. |
| `extension/background.js` | Service worker: config, command to voice mapping, level checks, soundbite limits, queue, relay gate, update check, Rumble API chat. |
| `extension/content/common.js` + `twitch.js` `youtube.js` `rumble.js` `kick.js` | `VSCapture` (shared capture) and one file per site with only its selectors. **Content scripts must be plain ASCII** (a test checks it; use `\uXXXX`), else Chrome refuses the file. |
| `extension/lib/shared.js` | All pure logic (parsing, validation, levels, export/import, Rumble API reading, emote parsing, pairing code, spam limits). Unit tested. |
| `extension/options.html/js`, `popup.html/js`, `ui.css` | Settings page and toolbar popup. |
| `tests/` | `shared.test.js`, `background.test.js` (background.js in a fake browser), `rumbleapi.test.js`. Run `node --test tests/*.test.js` (list the files; do not pass a directory). |

## Settings page (sections)

Pairing (top) - 1 OBS browser source - 2 Speech engine - 3 Commands and voices (with Rumble key, Add a voice) - Stream/Chat address Loader (no number) - 4 Soundbites - 5 Read all chat - 6 Behavior - 7 Updates - 8 Backup. Texts are short lines; notes sit behind a closed "Info" arrow, crucial lines stay visible. Elements with class `vsOnly` / `svOnly` show only for that engine (`body.sv`, set in `applyEngine`). With VoiceStudio, section 4 is folded and its `<fieldset>` is disabled, and the loader block is hidden.

## Config, storage and engines

- `config` (local storage) is sanitised by `sanitizeConfig`. A new key goes into `DEFAULTS`, `sanitizeConfig`, `fillForm`/`collect` in `options.js` and the export; older files without it must still import. `EXPORT_FORMAT` (now 2) rises only for an incompatible change; older formats keep importing. Import is untrusted input; it fills the page and then calls `save()` itself (the background reads only saved settings).
- Sections 2, 3 and 5 are kept per program: `config.profiles = {voicestudio, simplevoice}` (`PROFILE_KEYS`); the flat fields mirror the program in use, so `background.js` reads only flat fields.
- Engine specifics: `speechBase/speechEndpoint/speechBody` (SimpleVoice OBS always gets model `omnivoice` and format `wav`). VoiceStudio is reached at relay address + `/vs` (relay 0.1.1+). `S.realVoices()` drops VoiceStudio's `openai_alias` entries.
- **Engine Detect** (`probeEngines`, `chooseEngine`): SimpleVoice OBS answers `GET <relay>/v1/models`; VoiceStudio answers `GET <relay>/vs/health`. Never probe VoiceStudio with `/v1/models` or `/v1/audio/voices`: they check every engine for seconds and pile up. The choice changes only when exactly one answers; it runs by itself only on the very first start.
- Other storage. Local: `sbPairSecret` (never exported, sent only to the relay address), `sbLevels` (clip name -> level; `sbSubsOnly` is the old list, migrated), `sbLimits` (spam limits), `soundbites` (clip names from the relay), `rumbleEmotes`, `emoteList` (loader result, read through `onChanged`), `update`. Session: `stats`, `chatTabs`, `relayGate`, `cooldowns`, `clipState`, `rumbleApi*`, `rumbleCheck`, `chatterVoices_<engine>`, `lastSpeaker`. The Rumble key lives in `config.rumbleKey` and is never exported.

## Relay gate (hard requirement)

`relayReady()` calls `GET /info` (cached about 15 s, 3 s when blocked) and accepts only `protocol >= 2` and a version at least `RELAY_MIN_VERSION` (`lib/shared.js`). Otherwise everything is dropped, the badge shows a red "!", and popup and settings show a red notice. Do not add a way around it. Raise the minimum whenever a feature needs a newer relay.

## Permission levels (who may use a voice or a clip)

`LEVELS` in `lib/shared.js`: everyone, subs, supporter, supporter-plus, supporter-plus-plus, moderator, admin, owner; a higher level includes all below. `chatterReaches()` in `background.js` checks Rumble only (other platforms: everyone only). First the badges of the message (`S.chatterRank`; API names `admin`, `moderator`, `whale-gray/yellow/blue`, `recurring_subscription` = Sub, page titles Sub, Moderator, Supporter, Supporter+, Supporter++), then, when a Rumble key is saved, the API's subscriber list and channel owner name (`rumbleLists`, cached 30 s). `refuse(why)` writes `Not read: ...` into `stats.lastError` (red line in the popup). Rumble API chat: `rumbleNewMessages` reads new messages once; while the API delivers the chat, the page reader's copy of a Rumble message is not used.

## Soundbites

- The relay (SimpleVoice OBS) keeps the clips. `refreshSoundbites()` asks `GET <relay>/v1/soundbites` (at most once a minute, again when an unknown `:name:` appears) and stores the names. A message that is only known emotes (`S.soundbiteOnly`) is sent even when read-all is off, as a chat payload with the first command voice; the relay joins text and clips in written order. With VoiceStudio the list is empty.
- **Spam limits** (`limitClips` in `background.js`, `S.applyClipLimits`): per message, in order, a clip is dropped from the text when the same clip played less than `clip` seconds ago (default 20, everybody together) or a different clip played less than `gap` seconds ago (default 10); 0 turns a limit off. State in `session.clipState`. The tests set both to 0 except the test for the limits.
- **Remote management** (all need `Authorization: Bearer <sbPairSecret>`): `/v1/soundbites/add|play|rename|delete`, `/v1/voices/upload|draft|draft/state|save|discard`. Upload limit 50 MB (`MAX_UPLOAD_BYTES`); the voice draft is polled and times out after 2 minutes. Buttons are gray until the secret is saved (`data-secret`, `gate()`), and "Add a voice" stays folded until `GET /v1/voices/upload` says the graphics card engine is ready.
- **Pairing code** (`S.parsePairCode`): `SVOBS1-<base64url JSON {a: address, s: secret}>-<4 check characters>`; the check is CRC-32 over the middle part, 5 bits per character from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. The relay builds it (`pairCode` in `soundbites_http.go`); a shared test vector sits in both test suites. Encoding only, no encryption. One input accepts a secret or a code; a code sets the relay address, selects SimpleVoice OBS, saves and tests the secret, then loads voices and soundbites. *Forget secret* removes only the secret.
- **Emote loader** (`parseEmoteGroups` for Rumble's `RumbleChat(...)` page data, `parseYouTubeEmoji` for `ytInitialData`): a plain request to Rumble stream pages gets 403, so *Open in a tab* reads the page inside a real tab. Twitch and Kick give no list without a login, so the emote name is typed. Rumble chat emotes are pictures; `content/rumble.js` learns picture -> name from the emote buttons (`data-js-emote`).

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
- Network only to the relay and engine addresses the user set, the pairing relay, Rumble's own API (with the user's key), the chat pages the user opens, and the once-a-day GitHub check.
- Commands are at most 8 characters (the `!` is added); speed 0.5 to 1.5.
- GPL-3.0; keep the license, the copyright line (eikira) and the credit to Social Stream Ninja (inspiration only, no code copied).
- Keep user-facing texts short and plain.

## Adding a chat site

1. Add `content/<site>.js` that finds the chat container and rows and calls `VSCapture.start(...)` (see `kick.js`, `twitch.js`).
2. Add the site to `manifest.json` (`host_permissions`, `content_scripts`, `all_frames` if the chat is in an iframe), in both manifests.
3. Nothing in `background.js`: `injectIntoOpenTabs()` reads the content scripts from the manifest.
4. Test with a real live chat (normal tab and popout): a normal message, a command, a repeated message, a page reload, two tabs.
5. Update README.md, CHANGELOG.md and the version.

## Testing and releasing

- Unit tests: `node --test tests/*.test.js`. Real behavior must be checked in Chrome (*Load unpacked*, reload after edits).
- Versions go up in steps of one (0.3.1, 0.3.2 ...). Raise the version in both manifests (a test build also gets a `version_name`, for example `0.3.2 beta 7`; releases have none), add a CHANGELOG entry, run `sh package.sh` (output in `dist/`, not committed). Inside the Chrome zip the folder is always `VoiceStudio-SimpleVoice-OBS-Connector`. Attach the zips to a GitHub release with a matching tag. The changelog starts at 0.0.5, the first public version.
