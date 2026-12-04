# VoiceStudio+SimpleVoice OBS Connector

[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)

A Chrome and Firefox extension that **reads stream chat aloud with your own voices**, through OBS. The speech is made by **[VoiceStudio](https://voicestudio.sh)** or by **[SimpleVoice OBS](https://github.com/eikira/SimpleVoice-OBS)**; you choose in Settings (the relay you pair with decides).

    chat:  !voice hello everyone      ->  the voice linked to !voice says "hello everyone"
    chat:  :choppa:                   ->  the sound clip of the emote :choppa: plays (SimpleVoice OBS)

Viewers type a command and some text. The extension picks up the messages that start with one of your commands, sends the text to VoiceStudio or SimpleVoice OBS on your own computer, and the voice plays in your stream through an OBS Browser Source. Every command has its own voice and speed. Optionally it reads **every chat line**, and it can play **soundbites** (a sound clip per emote). By default everything else in chat is ignored.

## What you need

| | |
|---|---|
| **Browser** | Chrome (other Chromium browsers should work, untested) or Firefox 128 or newer |
| **OBS Studio** | any recent version (Browser Source) |
| **Chat** | Twitch, YouTube, Rumble or Kick chat open in your browser (normal page or popout) |
| **Speech, setup A** | **[VoiceStudio](https://voicestudio.sh)** plus the **[VoiceStudio OBS Connector Relay](https://github.com/eikira/VoiceStudio-OBS-Connector-Relay/releases/latest)**, version 0.1.5 or newer |
| **Speech, setup B** | **[SimpleVoice OBS](https://github.com/eikira/SimpleVoice-OBS/releases/latest)** (relay and voice engine in one program). version 1.1.0 or newer |

The extension refuses to work without a running relay (or SimpleVoice OBS): the popup shows a red notice and the icon a red "!".

## Install

1. Download `VoiceStudio-SimpleVoice-OBS-Connector-<version>.zip` from the [latest release](https://github.com/eikira/VoiceStudio-SimpleVoice-OBS-Connector/releases/latest) and unzip it. Keep the folder `VoiceStudio-SimpleVoice-OBS-Connector` somewhere permanent: Chrome uses the files in it directly.
2. Chrome: `chrome://extensions` -> **Developer mode** -> **Load unpacked** -> choose that folder (the one with `manifest.json`).
3. Install and start the relay (setup A) or SimpleVoice OBS (setup B).

**Firefox** installs permanently only through the Mozilla add-on page (signed); it then updates by itself. For a test, unzip the Firefox zip, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on...** -> `manifest.json`. A temporary add-on, and its settings, are removed when Firefox closes: export your settings first (Settings -> 7).

**Update:** download the new zip, unzip it over the old folder (or replace the old folder), then press **Reload** on the extension in `chrome://extensions`. Settings are kept as long as the folder is the same. Settings -> 6 shows when a new version exists and where the folder is. Nothing is installed automatically.

**Coming from 0.1.1:** the folder name changed, so Chrome sees a new extension. Once: Settings -> Backup -> Export in the old one, load the new folder, then Import.

## Set up

1. Click the extension icon -> **Settings**.
2. **Pairing with Speechrelay** (top section, required): start the relay (VoiceStudio OBS Connector Relay for VoiceStudio, or SimpleVoice OBS). Its page shows a **secret** and a **pairing code** (the code also holds the relay's address). Paste one of them into the first line and click **Connect**. Everything below stays locked until the relay accepts the secret, and nothing is spoken before that. The extension can never read or reset the secret; *Forget secret* only removes it here. Which program makes the speech is chosen in the same section (**Detect** or the relay's own answer selects it).
3. **1. OBS browser source:** in OBS add a Browser Source with the URL shown there (it holds only the ID). Do not tick "Shutdown source when not visible".
4. **2. Commands and voices:** **Load voices**, add a command (up to 8 characters, the `!` is added for you) and pick a voice. **Test** plays a sample in OBS. After switching program, load the voices again. Each program keeps its own commands and voices.
5. **Save**, open your chat (open tabs are picked up automatically) and use the popup's **Send test**.

The relay and SimpleVoice OBS are separate: the standalone relay serves VoiceStudio only, SimpleVoice OBS has its own relay, and both use port 8787, so only one runs at a time. The relay finds VoiceStudio itself (default `http://127.0.0.1:3900`, set on the relay). A relay on another computer: paste its pairing code (it sets the address) and allow the browser's permission question.

## Who may use a voice or a soundbite

Each voice and each soundbite has a **level**: everyone, subscribers, Rumble supporter (gray whale), supporter+ (yellow), supporter++ (blue), moderators, admins or only the channel owner. Reaching a level also reaches every level below. Whale levels are sitewide: they show what a person gave to Rumble in total.

Levels are checked on **Rumble only**; on other platforms anything above "everyone" is refused. The chat page's badges are used first. For the sure answer (subscriber list, channel owner) add your **Rumble Live Stream API key** in section 3 (*Save and test key*), strongly recommended: it also lets the extension read the chat from Rumble itself. The key stays in this browser and is never exported. If a command is not read, the popup says why.

## Soundbites (SimpleVoice OBS)

A soundbite is a short sound clip (up to 15 seconds) for an emote written like `:choppa:`. Rumble writes its emotes this way; for the other sites type the emote name yourself.

- **Loader (optional):** paste the address of a stream or its chat popout and click *Load emotes* (or *Open in a tab* when the site shows a security check) to list the emotes. Rumble also shows the channel name and the subscriber-only emotes; YouTube custom emoji are read from the chat page (written from other tools' experience, not yet tried on a real YouTube page).
- **Add a soundbite:** pick or type the emote, choose a sound file (up to 50 MB, converted by SimpleVoice OBS), a volume, and send it. Adding an existing name replaces its sound.
- **Manage:** *Load soundbites* lists them with play test, rename, remove (click twice) and the level. Adding and managing need the pairing secret; the buttons stay gray until it is saved.
- **Spam protection:** the same clip plays at most once every 20 seconds, no matter who writes it, and a different clip waits 10 seconds after any clip. A clip that has to wait is skipped, the rest of the message stays. Both numbers can be changed or set to 0, which is not recommended.
- A message with several clips and text plays in the written order as one piece (at most 6 clips, 30 seconds).
- With VoiceStudio there are no soundbites: section 3 is folded and unusable.

## Add a voice (SimpleVoice OBS, graphics card engine)

In section 2: send a recording of one clear speaker (3 to 10 seconds work best, up to 20 are accepted; at most 50 MB). SimpleVoice OBS writes down the words, you check them, then save the voice. One at a time; the block stays folded until the graphics card engine runs and the relay is paired.

## Read all chat (optional)

Section 4. Every chat line is read, not only commands; lines starting with `!` stay commands. Choose one fixed voice, a random voice per message, or a random voice per chatter (kept for the session). Optionally say the chatter's name first ("Paul says: ...") with its own voice. Not read: links, lines of only emotes, unknown `!` lines (switchable), ignored names (bots) and lines with a blocked word. Protection: a cooldown per chatter and a limit of waiting lines. Everything typed in chat is spoken on your stream, so use the block lists and keep your platform's rules.

## Backup

Chrome keeps the settings together with the extension: deleting the folder loses them. **Settings -> 7** exports everything (commands, voices, options, addresses and the OBS ID) to one file and imports it again; the OBS URL keeps working. The pairing secret and the Rumble key are never exported. Keep the file private.

## Privacy

- Chat, commands and settings go only to your relay, VoiceStudio or SimpleVoice OBS, never to a server of mine.
- **Update check:** at most once a day the extension asks `api.github.com` which release is newest (a public page; GitHub sees your IP address). Switch it off in Settings -> 6.
- Only messages starting with `!` (or holding a soundbite emote) are looked at, unless *Read all chat* is on.
- Access: the four chat sites and `127.0.0.1` / `localhost`. A relay on another computer is contacted only after you allow that address. The Rumble key goes only to Rumble's own API; the pairing secret only to your relay.

## Troubleshooting

- **Red "NOT WORKING" in the popup:** the relay or SimpleVoice OBS is missing, not running or too old. Start it; the notice goes away by itself.
- **Relay "not reachable":** the address in Settings must match the relay's port (default 8787).
- **Voices missing with SimpleVoice OBS:** the list depends on the running engine (own voices: graphics card engine; built-in voices: processor engine). Click *Load voices* again.
- **Chat "not detected":** open your chat page; if it is open already, refresh it (F5).
- **Silence in OBS:** the Browser Source must show "connected" (popup: OBS page).
- **A chat site changed its layout:** open an [issue](https://github.com/eikira/VoiceStudio-SimpleVoice-OBS-Connector/issues) and say which site.

## Develop

Plain JavaScript, no build step, no libraries. Load the `extension/` folder with *Load unpacked*. Tests: `node --test tests/*.test.js` (Node 18+, no installs). Packages: `sh package.sh`. Details for contributors and AI assistants: [AGENTS.md](AGENTS.md).

## Support the project

Free and always will be. If it is useful, follow the channel, or donate via [Ko-fi](https://ko-fi.com/V7V6175QA3), [Streamlabs](https://switzerlandplayit.com/tips) or [PayPal](https://www.paypal.com/donate?business=switzerland.playit@gmail.com&currency_code=USD), or send something from the [Amazon](https://www.amazon.de/hz/wishlist/ls/3HC3NSU1P8V0Q?ref_=wl_share) or [Steam](https://store.steampowered.com/wishlist/id/eikira/) wishlist. Donations are optional and unlock nothing.

## Free and open source

GNU General Public License v3.0 (see [LICENSE](LICENSE)), no warranty. Copyright (C) 2026 eikira. Inspired by [Social Stream Ninja](https://github.com/steveseguin/social_stream) (also GPL-3.0); the chat-page selectors were worked out by studying how it reads chat, no SSN code is included. Not affiliated with or endorsed by VoiceStudio, OBS Project, Social Stream Ninja, Twitch, YouTube, Rumble or Kick; those names belong to their owners.
