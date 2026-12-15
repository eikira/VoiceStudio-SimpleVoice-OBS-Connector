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
| **Speech, setup A** | **[VoiceStudio](https://voicestudio.sh)** plus the **[VoiceStudio OBS Connector Relay](https://github.com/eikira/VoiceStudio-OBS-Connector-Relay/releases/latest)**, version 0.1.5 or newer (0.2.0 for the role check, 0.2.1 recommended) |
| **Speech, setup B** | **[SimpleVoice OBS](https://github.com/eikira/SimpleVoice-OBS/releases/latest)** (relay and voice engine in one program). version 1.1.0 or newer (1.2.0 for the OBS addresses and the role check, 1.2.2 recommended) |

The extension refuses to work without a running relay (or SimpleVoice OBS): the popup shows a red notice and the icon a red "!".

## Install

1. Download `VoiceStudio-SimpleVoice-OBS-Connector-<version>-Chrome.zip` from the [latest release](https://github.com/eikira/VoiceStudio-SimpleVoice-OBS-Connector/releases/latest) and unzip it. Keep the folder `VoiceStudio-SimpleVoice-OBS-Connector` somewhere permanent: Chrome uses the files in it directly.
2. Chrome: `chrome://extensions` -> **Developer mode** -> **Load unpacked** -> choose that folder (the one with `manifest.json`).
3. Install and start the relay (setup A) or SimpleVoice OBS (setup B).

**Firefox** installs permanently only through the Mozilla add-on page (signed); it then updates by itself. For a test, unzip `VoiceStudio-SimpleVoice-OBS-Connector-<version>-Firefox.zip`, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on...** -> `manifest.json`. A temporary add-on, and its settings, are removed when Firefox closes: export your settings first (Settings -> 7).

**Update:** download the new zip, unzip it over the old folder (or replace the old folder), then press **Reload** on the extension in `chrome://extensions`. Settings are kept as long as the folder is the same. Settings -> 6 shows when a new version exists and where the folder is. Nothing is installed automatically.

**Coming from 0.1.1:** the folder name changed, so Chrome sees a new extension. Once: Settings -> Backup -> Export in the old one, load the new folder, then Import.

## The popup

One row of five address buttons: **global**, Rumble, YouTube, Twitch, Kick. A click copies that OBS address. A tiny green chain on a button means an OBS page is connected to that address, a crossed chain means none is. With VoiceStudio only the global button is used. *Send test* and *Settings* are below.

## Set up

1. Click the extension icon -> **Settings**.
2. **Pairing with Speechrelay** (top section, required): start the relay (VoiceStudio OBS Connector Relay for VoiceStudio, or SimpleVoice OBS). Its page shows a **secret** and a **pairing code** (the code also holds the relay's address). Paste one of them into the first line and click **Connect**. Everything below stays locked until the relay accepts the secret, and nothing is spoken before that. The extension can never read or reset the secret; *Forget secret* only removes it here. Which program makes the speech is chosen in the same section (**Detect** or the relay's own answer selects it).
3. **1. OBS addresses:** in OBS add a Browser Source with an address shown there (it holds only an ID). With SimpleVoice OBS there is a **global** address (all platforms) and one per platform (Rumble, YouTube, Twitch, Kick); with VoiceStudio there is one address. *Refresh* asks the relay again; the last list is kept. *New ID* asks the relay for a new address (the old one stops working; paste the new one into OBS again). Do not tick "Shutdown source when not visible".
4. **2. Commands and voices:** **Load voices**, add a command (up to 8 characters, the `!` is added for you) and pick a voice. **Test** plays a sample in OBS. After switching program, load the voices again. Each program keeps its own commands and voices.
5. **Save**, open your chat (open tabs are picked up automatically) and use the popup's **Send test**.

The relay and SimpleVoice OBS are separate: the standalone relay serves VoiceStudio only, SimpleVoice OBS has its own relay, and both use port 8787, so only one runs at a time. The relay finds VoiceStudio itself (default `http://127.0.0.1:3900`, set on the relay). A relay on another computer: paste its pairing code (it sets the address) and allow the browser's permission question.

## Who may use a voice or a soundbite

Each voice and each soundbite has a **level**: everyone, Rumble supporters (any whale: gray, yellow or blue), subscribers, moderators, or only the channel owner (admin, crown badge). Reaching a level also reaches every level below. The supporter level is sitewide: it shows what a person gave to Rumble in total, so a whale is **not** a subscriber. Subscribers pay the channel: a channel subscription or a Locals supporter (diamond). (Old saved levels: yellow or blue whale read "supporters", admin reads "channel owner".)

Levels above "everyone" are checked on Rumble, YouTube, Twitch and Kick. The chat page's badges are used first. If they are not enough, the extension asks the relay (signed call), which knows more than the page does: on **Rumble** and **Twitch** whether a name is a subscriber or the channel's owner (connect the platform in the relay: SimpleVoice OBS has a page per platform, the standalone relay has its settings page); on **YouTube** and **Kick** only whether a name is the channel's owner (neither platform offers a public list of members or subscribers). Everything else stays "everyone". The keys and logins stay in the relay; this extension has no key box and never sees a key. (Versions before 0.4.0 kept the Rumble key in the browser and read the chat from Rumble's API every 0.75 seconds; that is gone, the chat is always read from the chat page.) If a command is not read, the popup says why.

## Soundbites (SimpleVoice OBS)

A soundbite is a short sound clip (up to 15 seconds) for an emote written like `:choppa:`. Rumble writes its emotes this way; for the other sites type the emote name yourself.

- **Emote loader (optional, top of *Add a soundbite*):** paste the address of a stream or its chat popout and click *Load emotes* (or *Open in a tab* when the site shows a security check) to list the emotes. Rumble also shows the channel name and the subscriber-only emotes (added as "Subscribers and above"); YouTube custom emoji are read from the chat page (written from other tools' experience, not yet tried on a real YouTube page).
- **Add a soundbite:** pick or type the emote, choose a sound file (up to 50 MB, converted by SimpleVoice OBS), a volume, and send it. Adding an existing name replaces its sound.
- **Manage:** *Load soundbites* lists them with play test, rename, remove (click twice) and the level. Adding and managing need the pairing secret; the buttons stay gray until it is saved.
- **Spam protection:** the same clip plays at most once every 20 seconds, no matter who writes it, and a different clip waits 10 seconds after any clip. A clip that has to wait is skipped, the rest of the message stays. Both numbers can be changed or set to 0, which is not recommended.
- A message with several clips and text plays in the written order as one piece (at most 6 clips, 30 seconds).
- With VoiceStudio there are no soundbites: section 3 is folded and unusable.

## Chat structure loader and structure logger

*2. Commands and voices -> Chat structure loader* checks that a chat page still shows the name, the message and the roles where the extension reads them: *Load* reads the page source (Rumble only), *Open in a tab* looks at real chat rows (all four sites; the tab closes by itself). *Debug -> Structure logger* (tick box) writes down the same per platform over time, with anything unexpected marked; *Export* saves it as a text file, *Clear* empties it, and "Only the last 30 days" keeps it short. Neither changes who may use what, and no chat names are kept.

## Add a voice (SimpleVoice OBS, graphics card engine)

In section 2: send a recording of one clear speaker (3 to 10 seconds work best, up to 20 are accepted; at most 50 MB). SimpleVoice OBS writes down the words, you check them, then save the voice. One at a time; the block stays folded until the graphics card engine runs and the relay is paired.

## Read all chat (optional)

Section 4. Every chat line is read, not only commands; lines starting with `!` stay commands. Choose one fixed voice, a random voice per message, or a random voice per chatter (kept for the session). Optionally say the chatter's name first ("Paul says: ...") with its own voice. Not read: links, lines of only emotes, unknown `!` lines (switchable), ignored names (bots) and lines with a blocked word. Protection: a cooldown per chatter and a limit of waiting lines. Everything typed in chat is spoken on your stream, so use the block lists and keep your platform's rules.

## Backup

Chrome keeps the settings together with the extension: deleting the folder loses them. **Settings -> 7** exports everything (commands, voices, options, addresses and the OBS ID) to one file and imports it again. The pairing secret is never exported. The relays have their own backup (SimpleVoice OBS: page *Backup & restore*; the standalone relay: its settings page). Keep the file private.

## Privacy

- Chat, commands and settings go only to your relay, VoiceStudio or SimpleVoice OBS, never to a server of mine.
- **Update check:** at most once a day the extension asks `api.github.com` which release is newest (a public page; GitHub sees your IP address). Switch it off in Settings -> 6.
- Only messages starting with `!` (or holding a soundbite emote) are looked at, unless *Read all chat* is on.
- Access: the four chat sites and `127.0.0.1` / `localhost`. A relay on another computer is contacted only after you allow that address. The pairing secret goes only to your relay.

## Troubleshooting

- **Red "NOT WORKING" in the popup:** the relay or SimpleVoice OBS is missing, not running or too old. Start it; the notice goes away by itself.
- **Relay "not reachable":** the address in Settings must match the relay's port (default 8787).
- **Voices missing with SimpleVoice OBS:** the list depends on the running engine (own voices: graphics card engine; built-in voices: processor engine). Click *Load voices* again.
- **Chat "not detected":** open your chat page; if it is open already, refresh it (F5).
- **Silence in OBS:** the Browser Source must be connected: in the popup the address button of the global address shows a green chain (crossed chain: no OBS page is connected to that address).
- **A chat site changed its layout:** open an [issue](https://github.com/eikira/VoiceStudio-SimpleVoice-OBS-Connector/issues) and say which site.

## Develop

Plain JavaScript, no build step, no libraries. Load the `extension/` folder with *Load unpacked*. Tests: `node --test tests/*.test.js` (Node 18+, no installs). The end-to-end test starts the real relays and is skipped unless the environment variables `RELAY_BIN_VS` and `RELAY_BIN_SV` name the two built relay programs (VoiceStudio OBS Connector Relay and SimpleVoice OBS's relay). Packages: `sh package.sh` (needs `zip` or 7-Zip). Details for contributors and AI assistants: [AGENTS.md](AGENTS.md).

### Build on GitHub (Actions)

Under *Actions* in the repository there are two workflows: `VoiceStudio+SimpleVoice OBS Connector build (self-hosted runner)` (a machine of your own registered as a runner with the default label) and `... (GitHub-hosted runner)`. **Neither starts by itself** (no push, tag or schedule starts anything, and nothing is pre-selected); open one in the left list and press *Run workflow*. One run builds the Chrome and Firefox zips from the source in the repository (they are the same on every system) and attaches them to the run (*Artifacts*). Then a **draft** release `v<version>` appears on the *Releases* page (or is filled, if a draft of that version exists; a zip of the same name is replaced) with the matching entry of `CHANGELOG.md` as its description; nothing is published until you press *Publish release*. The tick box *Run the tests before building* is off until you tick it; the end-to-end test is then skipped (the relays are not part of this repository). If a run fails, the log of the failed step says why.

## Support the project

Free and always will be. If it is useful, follow the channel, or donate via [Ko-fi](https://ko-fi.com/V7V6175QA3), [Streamlabs](https://switzerlandplayit.com/tips) or [PayPal](https://www.paypal.com/donate?business=switzerland.playit@gmail.com&currency_code=USD), or send something from the [Amazon](https://www.amazon.de/hz/wishlist/ls/3HC3NSU1P8V0Q?ref_=wl_share) or [Steam](https://store.steampowered.com/wishlist/id/eikira/) wishlist. Donations are optional and unlock nothing.

## Free and open source

GNU General Public License v3.0 or any later version (GPL-3.0-or-later, see [LICENSE](LICENSE)), no warranty. Copyright (C) 2026 eikira. Inspired by [Social Stream Ninja](https://github.com/steveseguin/social_stream) (also GPL-3.0); the chat-page selectors were worked out by studying how it reads chat, no SSN code is included. Not affiliated with or endorsed by VoiceStudio, OBS Project, Social Stream Ninja, Twitch, YouTube, Rumble or Kick; those names belong to their owners.
