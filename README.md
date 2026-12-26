# VoiceStudio+SimpleVoice OBS Connector

[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)

A Chrome and Firefox extension that **reads stream chat aloud with your own voices**, through OBS. The speech is made by **[VoiceStudio](https://voicestudio.sh)** or by **[SimpleVoice OBS](https://github.com/eikira/SimpleVoice-OBS)**; you choose in Settings (the relay you pair with decides).

    chat:  !voice hello everyone      ->  the voice linked to !voice says "hello everyone"
    chat:  :choppa:                   ->  the sound clip of the emote :choppa: plays (SimpleVoice OBS)

Viewers type a command and some text. The extension picks up the messages that start with one of your commands, sends the text to VoiceStudio or SimpleVoice OBS on your own computer, and the voice plays in your stream through an OBS Browser Source. Every command has its own voice. Optionally it reads **every chat line**, and it can play **soundbites** (a sound clip per emote). By default everything else in chat is ignored. It can also **answer chat commands** and post **timed messages** (see *Chat bot*).

## What you need

| | |
|---|---|
| **Browser** | Chrome (other Chromium browsers should work, untested) or Firefox 128 or newer |
| **OBS Studio** | any recent version (Browser Source) |
| **Chat** | Twitch, YouTube, Rumble or Kick chat open in your browser (normal page or popout); for the chat bot also logged in there |
| **Speech, setup A** | **[VoiceStudio](https://voicestudio.sh)** plus the **[VoiceStudio OBS Connector Relay](https://github.com/eikira/VoiceStudio-OBS-Connector-Relay/releases/latest)**, version 0.1.5 or newer (0.2.0 for the role check, 0.2.5 recommended, needed for the chat overlay) |
| **Speech, setup B** | **[SimpleVoice OBS](https://github.com/eikira/SimpleVoice-OBS/releases/latest)** (relay and voice engine in one program). version 1.1.0 or newer (1.2.0 for the OBS addresses and the role check, 1.2.5 recommended, needed for the chat overlay; 1.3.5 for shout-outs to new followers) |

The extension refuses to work without a running relay (or SimpleVoice OBS): the popup shows a red notice and the icon a red "!".

## Install

1. Download `VoiceStudio-SimpleVoice-OBS-Connector-<version>-Chrome.zip` from the [latest release](https://github.com/eikira/VoiceStudio-SimpleVoice-OBS-Connector/releases/latest) and unzip it. Keep the folder `VoiceStudio-SimpleVoice-OBS-Connector` somewhere permanent: Chrome uses the files in it directly.
2. Chrome: `chrome://extensions` -> **Developer mode** -> **Load unpacked** -> choose that folder (the one with `manifest.json`).
3. Install and start the relay (setup A) or SimpleVoice OBS (setup B).

**Firefox** installs permanently only through the Mozilla add-on page (signed); it then updates by itself. For a test, unzip `VoiceStudio-SimpleVoice-OBS-Connector-<version>-Firefox.zip`, open `about:debugging#/runtime/this-firefox` and choose **Load Temporary Add-on...** -> `manifest.json`. A temporary add-on, and its settings, are removed when Firefox closes: export your settings first (7. Updates + Backups -> Backup export).

**Update:** download the new zip, unzip it over the old folder (or replace the old folder), then press **Reload** on the extension in `chrome://extensions`. Settings are kept as long as the folder is the same. Settings -> 7 shows when a new version exists and where the folder is. Nothing is installed automatically.

**Coming from 0.1.1:** the folder name changed, so Chrome sees a new extension. Once: export the settings in the old one, load the new folder, then *7. Updates + Backups -> Recovery import*.

## The popup

One row of five address buttons: **global**, Rumble, YouTube, Twitch, Kick. A click copies that OBS address. A tiny green chain on a button means an OBS page is connected to that address, a crossed chain means none is. With VoiceStudio only the global button is used. *Send test* and *Settings* are below. With the chat bot set up, the popup also lists the open chats with a tick box.

## Set up

1. Click the extension icon -> **Settings**.
2. **Pairing with Speechrelay** (top section, required): start the relay (VoiceStudio OBS Connector Relay for VoiceStudio, or SimpleVoice OBS). Its page shows a **secret** and a **pairing code** (the code also holds the relay's address). Paste one of them into the first line and click **Connect**. Everything below stays locked until the relay accepts the secret, and nothing is spoken before that. The extension can never read or reset the secret; *Forget secret* only removes it here. Which program makes the speech is chosen in the same section (**Detect** or the relay's own answer selects it).
3. **1. OBS addresses:** in OBS add a Browser Source with an address shown there (it holds only an ID). With SimpleVoice OBS there is a **global** address (all platforms) and one per platform (Rumble, YouTube, Twitch, Kick); with VoiceStudio there is one address. *Refresh* asks the relay again; the last list is kept. *New ID* asks the relay for a new address (the old one stops working; paste the new one into OBS again). Do not tick "Shutdown source when not visible".
4. **3. Commands and voices**, tab **Voices:** **Load voices**, press **+ Add voice command** (up to 8 characters, the `!` is added for you) and pick a voice. **Test** plays a sample in OBS. After switching program, load the voices again. Each program keeps its own commands and voices.
5. **Save**, open your chat (open tabs are picked up automatically) and use the popup's **Send test**.

The relay and SimpleVoice OBS are separate: the standalone relay serves VoiceStudio only, SimpleVoice OBS has its own relay, and both use port 8787, so only one runs at a time. The relay finds VoiceStudio itself (default `http://127.0.0.1:3900`, set on the relay). A relay on another computer: paste its pairing code (it sets the address) and allow the browser's permission question.

## Chat bot: command replies, timed messages and shout-outs

The extension can also **write into your chat**: answer commands, post messages on a timer and greet new followers, subscribers and gifters. It types into the chat box of your open chat page and presses send, so it writes under the account you are logged in with there. No platform key and no bot account.

- **The chat page must stay open** and you must be logged in there. Close it and nothing is written.
- **Every open chat is ticked:** once a reply or timed messages are set up, the popup and the two tabs list the open chats. **Untick a chat that is not yours** (a stream you only watch), or the bot answers there and posts its timed messages there, under your account. Twitch and Kick remember an untick; YouTube and Rumble give every stream a new chat.
- **The chat tab does not have to be in front.** It must stay open; while the extension reads a chat, that page is told it is visible, so it goes on showing new lines. A page with a video keeps playing it as if you were watching; a chat popout avoids that. If your browser unloads tabs to save memory, follow *Keep your chat awake* on the two tabs (Chrome, Edge, Firefox).
- **Command replies** (*3. Commands and voices -> Commands*): up to 20, each with up to three commands such as `!voices` or `!good morning` (at most 30 characters, spaces allowed, not the same as a voice command), who may use it, and on which platforms. The answer goes to the chat the command came from.
- **Without the "!":** untick *with !* and the reply answers plain words such as `hello`, but only when the whole message is that command (capitals and a "!" or "." at the end do not matter). "hello Mike" gets no answer.
- **Timed messages** (tab next to it): up to 20 texts. One shared interval (5 to 60 minutes; a message can have its own), only after some new chat lines and a quiet moment, at most so many per hour, in list order or random. They wait while the last chat line is the bot's own. Each platform gets one copy: with two ticked chats of one platform open, the one that reported last, so untick the ones that are not yours.
- **Shout-outs** (tab next to it): your own line for a new **follower**, **subscriber** and **gifted subs** (`{count}` = how many). Subscriptions and gifts are seen in the chat (Rumble, YouTube, Twitch notices) and answered in that chat. Follows never show in a chat: they come from **SimpleVoice OBS 1.3.5** with the platform connected there (Rumble API key, Twitch, Kick), asked every 3 seconds while a chat is open; the VoiceStudio relay has none. *Collect for ... seconds* (off to begin with) names everybody of that time in one line instead of one line each. All shout-outs are off until you tick *On*.
- **Text:** one chat holds at most 190 characters. `{voices}` is replaced by your voice commands (`!paul, !dwarf`), without those ticked *Hide from {voices}* on the tab *Voices*; a long list is split into several chats (at most 10) without cutting a command. `{user}` (replies and shout-outs) is the viewer as a mention, `@name`, so the chat site highlights it: Rumble names get the "@", YouTube names already have it, and `@{user}` never gives a second one. A text cannot start with `/` or `.`, so it never runs a command of the chat site.
- **Links:** a spoken text says "link" for an address. Tick *Read links in full* and the voice reads it out: `www.example.org/shop` becomes "double u double u double u dot example dot org slash shop", every sign of an address by its name; *Also read "https://"* adds the start, which is left out otherwise.
- **For each text:** keep it out of the chat overlay, speak it aloud (with its own voice, else the shared voice of its tab: replies on the Commands tab, timed messages on theirs; else the Read all chat voice, else your first command voice; each program keeps its own voices), `{voices}` with or without commas, or **Send now** to try it. The voice does not say "!" before a command, and says the "@" (as in `@{user}`) only when *The voice says the @* is ticked; the chat and the overlay always show it. A reply can also keep the viewer's command line out of the overlay and not read it.
- The bot's own lines are never taken as commands, never read by *Read all chat*, and not counted for the emoji overlay or the credits.
- **Spamguard** (*6. Behavior + Spamguard*, tab *Chat bot*): cooldown per viewer (30 s) and per command (15 s; the commands of one reply share it), at most 6 replies a minute, and the same reply to the same viewer at most twice in 5 minutes, each counted per platform. All can be changed. **The channel owner** (Rumble: by the owner badge; elsewhere only when the platform is connected in the relay) and the names in *Never slowed down by the spam guard* skip the cooldowns and the repeat pause; the limit per minute counts for everybody, shout-outs included (a shout-out over the limit waits for a free place). A listed name gets no other rights.
- It does not type over something you are writing in that box, and it waits for a locked send button: a line that could not be sent is tried again every second (a reply up to 10 times, a timed message up to 15 times). If the chat does not take a line (slow mode, followers only), the popup says why.
- No new relay or SimpleVoice OBS version is needed.

## Emoji overlay

**4. Soundbites + Emojis -> Emojis.** The emojis written in chat (normal ones and the platforms' emotes) show on your stream. Tick *Show the emojis of the chat*, click **Save**, and add the **Emoji overlay address** (at the top of the tab, also in 1. OBS addresses) as a Browser Source on top of your scene, width and height = your canvas. *Also on the global address* shows them there instead; do not use both on one scene.

- **Movement** (16): float, rain, fly in four directions, bounce, drop and pile up, gather on a side or corner, burst, fountain, swirl, orbit, zigzag, drift, pop. **Look:** size (fixed, random, growing with repeats), spin, wobble, pulse, fade, trail, shadow, border and glow. Presets: Floating, Confetti, Snow, Bouncing balls, Pile-up.
- **Areas:** draw keep-out or allowed boxes and ovals on the preview (move them, resize them at any corner or side) and save them as masks; bounce off them, pass behind or fade out; whole page or one half. `&mask=NAME` on a copy of the address uses another mask on another scene.
- **Who and how many:** who may (everyone, subscribers, mods, rant senders), allow and block lists, a chat command (`!burst`), limits per message, per viewer, on screen, a cooldown, combos.
- **Events:** follows (with a platform connected in SimpleVoice OBS), subscriptions, rants and gifted subs set off a burst.
- **Emote groups:** chosen emojis or emotes behave their own way (movement, size, speed, time, spin, glow, mask, who may). The group higher in the list wins.
- **Own pictures and GIFs:** up to 12, at most 60 KB each, written in chat as `:name:`.

Needs SimpleVoice OBS 1.3.0 or the relay 0.3.0. Not tried in OBS or with a live chat.

## Credits roll

The **Credits** tab of *2. Chatmaker + Credits* rolls the names of everyone who took part, on a scene of your own. Tick *Collect names for the credits*, click **Save**, and add the **Credits roll** address (1. OBS addresses) as a Browser Source on your credits scene, width and height = your canvas. The roll starts from the top every time you switch to that scene; no OBS plugin is needed.

Order: rants and Super Chats (biggest first), gifted subs (most first), new subscribers, new followers, then everyone who chatted; a person appears once in each group they belong to. You can switch groups off, rename headings, and set title, closing line, names to leave out, sizes, 1 to 4 columns for the chatters, colours (title and closing line have their own), a font for every text part, outline and background. The roll runs 3 times unless you choose otherwise; a total time (hh:mm:ss) for all rounds replaces the speed. The closing line stays on screen after the last round. The list empties 6 hours after the last chat message (1 to 24, your choice) or with **Reset list**; **Test roll** shows made-up names in OBS without touching your list (**Stop test** ends it); **Roll my list** rolls the collected names at once. Names are collected only while the extension reads the chats. Followers need a platform connected in SimpleVoice OBS. People who only watched cannot be listed. Needs SimpleVoice OBS 1.3.0 or the relay 0.3.0.

**Names sent to SimpleVoice OBS:** for its Rumble rant and gift alerts, the extension tells SimpleVoice OBS the name, message and amount (or number of gifts) it saw in the chat, so the alert shows the name as the chat does (for example a channel name).

## Chatmaker: the chat on stream

**2. Chatmaker** shows the chat of all four sites in OBS. Tick *Show chat lines in the chat overlay*, click **Save**, then add one of the **Chat** addresses from section 1 as its own Browser Source (size of your canvas). The relay must be 0.2.5 or SimpleVoice OBS 1.2.5 or newer (relay protocol 6).

- **Looks:** pick one of the **48 presets** (six groups: classic lists, retro and tech, cards and bubbles, moving chat, broadcast and focus, corner and minimal), then change it. *Lines* decides what is shown, in which order and where: the lines of a message, the place of the avatar, which badges, a **left, center and right section in every line** (drag pieces into L, C or R, for example the amount left and the time right on one line; a line you have not arranged follows *Chat: left, center or right*), and **top / middle / bottom for every single item** (buttons T M B on each piece), so a small time can sit level with a large name. The first row chooses where the avatar sits. Where chat comes from, the top or the bottom, is set by *Motion* alone. **Fill the whole box** (on) keeps the oldest message and cuts it off at the edge, so no empty room is left; off shows only whole messages. On *Look* each item has one section with all its options: sizes, fonts, colours, the avatar (size, shape, outline), badge style, time, names, and an **outline around the letters** of name, message, time, badges and donation amount. *Motion, Donations* and *Filters+Notification sound* cover the rest.
- **The page:** in a wide window the tabs, the switches and a large preview are on the left, the settings of the tab on the right; only they scroll. The preview fills its room and shows the size you pick.
- **No voice program:** with the standalone relay running but no VoiceStudio behind it, everything that needs a voice is gray until VoiceStudio answers, and nothing is sent to be spoken. A box above the gray settings says why and suggests SimpleVoice OBS. With SimpleVoice OBS's engine set to **None**, the voice and soundbite settings are gray the same way. The chat overlay works without a voice.
- **Presets:** **Save preset as…** (next to Save) keeps the look under a name of your own. The built-in presets are never changed, and it asks before replacing one of yours. A preset changes your notification sound only if you saved it with sound.
- **Donations** are pinned against the chat and look like every other message: same lines, same order, same *Look* settings. Only the colour of the box says how much it was. Per amount range you set: from which amount, the box colour (one solid colour), its opacity, a glow around it (the same colour, brighter, or none), how long it stays pinned and whether its sender *May post links*. When the pin ends, the donation joins the chat and stays or leaves like any message (*Motion -> Remove after*). Pins take at most half the height of the source; a long one is shortened with "…". The **amount** is its own item under *Lines* ("for $5"; *Show the type name* on the *Donations* tab makes it "Rant for $5" or "Super Chat for $5").
- **Rumble raids:** SimpleVoice OBS 1.3.1 shows a Raid alert for them; the extension reports the raid it sees in the Rumble chat, so that chat must be open. Not tried on a real raid.
- **Voice and alert (SimpleVoice OBS):** when an alert plays for the same donation, the voice speaks after it or before it (your choice), never over it. Without an alert within 20 seconds it speaks on its own. The test line always speaks at once.
- **Donation voice:** *Donations* tab, *Always read donations with this voice*. It is read through the **global** address, so viewers hear it. The voice says amounts in English words ("nineteen dollars and ninety nine cents"), because voices stumble over "$19.99"; the overlay shows the figures. Numbers inside a viewer's message are read as typed.
- **Beeps are only for you:** in OBS tick *Control audio via OBS* on the chat source and set *Audio Monitoring* to **Monitor Only**. The chat shown on the global address never beeps.
- **Chat controls (pin, unpin, delete):** copy the **Chat controls** address from section 1 into OBS under *Docks -> Custom Browser Docks*, or open it in a browser tab, on any PC in the relay's own network (also the one that runs it). The address holds a **control key**; **New key** (next to it) replaces it and the old address stops working. Copy the address again after **New ID** or **New key**, and click Save first. It lists the chat lines that arrive while it is open. A message you pin stays until you unpin it, then it is back in the chat. Delete removes it from your overlay only, not from the platform. Viewers never see the controls.
- **Links:** anything starting with http://, https:// or www. shows as **[Link]**, except from those who may post links: mods and the channel owner (default), a donation range with *May post links*, or everyone. *No links from anybody* beats all of these (*Look -> Links*). A bare address such as example.com still shows. The voice says "link" instead of the address.
- **Removed messages:** a message a moderator deletes also leaves the overlay. You delete it in the platform's own chat (on Rumble: the three dots on the message). **Clear overlay** empties the screen.
- **Test:** *Send test line* and *Send test donation* send made-up, always different lines. They follow the rules under *6. Behavior + Spamguard*: nothing is sent while the extension is switched off, and they are cut to *Max characters per message*.
- **Length:** *6. Behavior + Spamguard -> General -> Max characters per message* (default 190) is the longest a message is ever shown or spoken, donations and test lines included. A cut message on the overlay ends in "…"; an emote counts with the length of its name. The name, the amount and the words that introduce a donation are not counted. The field also works without a voice program.

## Spamguard: limits and names in one place

*6. Behavior + Spamguard* holds everything that protects your stream, in tabs that say which section they belong to: **General** (extension on, max characters, the voice command not read), **Voices + Read all chat** (cooldown per viewer for voice commands, cooldown per chatter and most waiting lines of Read all chat), **Chat bot** (see above), **Soundbites + Emojis** (the clip waiting times, most emojis per message and per viewer, how long a viewer waits), **Names + words** (one list of **ignored names** for the whole extension and both programs, the blocked words, and the chat overlay's "Hide messages containing") and **Chat loader**. Settings saved by an older version bring their name lists (each program's and the Chatmaker's) into the one list.

## Who may use a voice or a soundbite

Each voice and each soundbite has a **level**: everyone, Rumble supporters (any whale: gray, yellow or blue), subscribers, moderators, or only the channel owner (admin, crown badge). Reaching a level also reaches every level below. The supporter level is sitewide: it shows what a person gave to Rumble in total, so a whale is **not** a subscriber. Subscribers pay the channel: a channel subscription or a Locals supporter (diamond). (Old saved levels: yellow or blue whale read "supporters", admin reads "channel owner".)

Levels above "everyone" are checked on Rumble, YouTube, Twitch and Kick. The chat page's badges are used first. If they are not enough, the extension asks the relay (signed call), which knows more than the page does: on **Rumble** and **Twitch** whether a name is a subscriber or the channel's owner (connect the platform in the relay: SimpleVoice OBS has a page per platform, the standalone relay has its settings page); on **YouTube** and **Kick** only whether a name is the channel's owner (neither platform offers a public list of members or subscribers). Everything else stays "everyone". The keys and logins stay in the relay; this extension has no key box and never sees a key. (Versions before 0.4.0 kept the Rumble key in the browser and read the chat from Rumble's API every 0.75 seconds; that is gone, the chat is always read from the chat page.) If a command is not read, the popup says why.

## Soundbites (SimpleVoice OBS)

A soundbite is a short sound clip (up to 15 seconds) for an emote written like `:choppa:`. Rumble writes its emotes this way; for the other sites type the emote name yourself.

- **Emotes to choose from:** load the stream in *6. Behavior + Spamguard -> Chat loader* (see below), then pick the emote on *Add a soundbite*. Rumble also shows the channel name and the subscriber-only emotes (added as "Subscribers and above"); YouTube custom emoji are read from the chat page (written from other tools' experience, not yet tried on a real YouTube page).
- **Add a soundbite:** pick or type the emote, choose a sound file (up to 50 MB, converted by SimpleVoice OBS), a volume, and send it. Adding an existing name replaces its sound.
- **Manage:** *Load soundbites* lists them with play test, rename, remove (click twice) and the level. Adding and managing need the pairing secret; the buttons stay gray until it is saved.
- **Limits** (*6. Behavior + Spamguard -> Soundbites + Emojis*): the same clip plays at most once every 20 seconds, no matter who writes it, and a different clip waits 10 seconds after any clip. A clip that has to wait is skipped, the rest of the message stays. Both numbers can be changed or set to 0, which is not recommended.
- A message with several clips and text plays in the written order as one piece (at most 6 clips, 30 seconds).
- With VoiceStudio there are no soundbites: section 4 is folded and unusable.

## Known emotes

On Rumble the extension learns which picture belongs to which emote name, so it can read emotes in chat. Only names are kept, no pictures. The popup shows how many are known; **Clear** there clears nothing but opens *6. Behavior + Spamguard -> Chat loader*, where they are listed by the channel that owns them ("Rumble, for every channel" for the site-wide ones). Tick channels (**Select all** / **Unselect all**) and press **Forget selected**, or press **Forget all emotes**, which asks first. Emotes learned by an earlier version show as "Channel unknown" until you load their stream again. A forgotten emote is learned again the next time you load a stream that has it; until then its soundbite does not play. Your soundbites are not touched.

## Chat loader and structure logger

*6. Behavior + Spamguard -> Chat loader* (section 3 has a link to it) takes one stream or chat address and does both checks: it lists the **emotes** of that channel for the soundbites (Rumble and YouTube) and checks that the chat page still shows the name, the message and the roles where the extension reads them. *Load* reads the page source (emotes of Rumble and YouTube, chat rows of Rumble only), *Open in a tab* looks at the real chat rows and reads the emotes there (all four sites; the tab closes by itself). *Debug -> Structure logger* (tick box) writes down the rows per platform over time, with anything unexpected marked; *Export* saves it as a text file, *Clear* empties it, and "Only the last 30 days" keeps it short. Neither changes who may use what, and no chat names are kept.

## Add a voice (SimpleVoice OBS, graphics card engine)

In section 3: send a recording of one clear speaker (3 to 10 seconds work best, up to 20 are accepted; at most 50 MB). SimpleVoice OBS writes down the words, you check them, then save the voice. One at a time; the block stays folded until the graphics card engine runs and the relay is paired.

## Read all chat (optional)

Section 5. Every chat line is read, not only commands; lines starting with `!` stay commands. Choose one fixed voice, a random voice per message, or a random voice per chatter (kept for the session). Optionally say the chatter's name first ("Paul says: ...") with its own voice. Not read: links, lines of only emotes, unknown `!` lines (switchable here), ignored names (bots) and lines with a blocked word. Protection: a cooldown per chatter and a limit of waiting lines. The ignored names, blocked words, cooldown and limit are in *6. Behavior + Spamguard*. Everything typed in chat is spoken on your stream, so use the block lists and keep your platform's rules.

## Backup

Chrome keeps the settings together with the extension: deleting the folder loses them. *7. Updates + Backups -> Backup export* saves everything (commands, voices, chat bot texts, options, addresses and the OBS ID) to one file; *Recovery import* loads it again (files of older versions too). The pairing secret is never exported, and neither is the list of ticked chats. The relays have their own backup (SimpleVoice OBS: page *Backup & restore*; the standalone relay: its settings page). Keep the file private.

## Privacy

- Chat, commands and settings go only to your relay, VoiceStudio or SimpleVoice OBS, never to a server of mine.
- **Update check:** at most once a day the extension asks `api.github.com` which release is newest (a public page; GitHub sees your IP address). Switch it off in *7. Updates + Backups*.
- Only messages starting with `!` (or holding a soundbite emote) are looked at, unless *Read all chat* is on.
- The chat bot is the only part that writes into a chat: your own texts, in the open chats you have not unticked. For its spam guard, the names of viewers who used a command are kept until the browser closes.
- Access: the four chat sites and `127.0.0.1` / `localhost`. A relay on another computer is contacted only after you allow that address. The pairing secret goes only to your relay.

## Troubleshooting

- **Red "NOT WORKING" in the popup:** the relay or SimpleVoice OBS is missing, not running or too old. Start it; the notice goes away by itself.
- **Relay "not reachable":** the address in Settings must match the relay's port (default 8787).
- **Voices missing with SimpleVoice OBS:** the list depends on the running engine (own voices: graphics card engine; built-in voices: processor engine). Click *Load voices* again.
- **Chat "not detected":** open your chat page; if it is open already, refresh it (F5).
- **The chat bot does not write:** the chat page must be open with you logged in, the chat still ticked (popup or the Commands tab) and the extension enabled. After an update of the extension, reload the chat page. A refused line shows as the red line in the popup.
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
