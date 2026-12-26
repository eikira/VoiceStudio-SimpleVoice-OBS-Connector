# Changelog

Short overview of what changed. Versions before 0.0.5 were private test versions.

## 0.5.4
The extension can now write into your chat: **command replies**, **timed messages** and **shout-outs** (the chat bot). It types into your open chat page under the account you are logged in with; no platform key, no bot account. No new relay is needed; shout-outs for follows need SimpleVoice OBS 1.3.5.

- **New: command replies** (*3. Commands and voices*, tab *Commands*): a viewer writes a command, the bot answers in the chat it came from. Up to 20 replies, each with up to three commands of up to 30 characters (spaces allowed, for example `!good morning`). *with !* unticked answers plain words, but only when the whole message is the command: "hello" gets the reply, "hello Mike" does not. Who may use it, and on which platforms.
- **New: timed messages** (tab *Timed messages*): every 5 to 60 minutes or on their own interval, only after new chat lines and a quiet moment, at most so many per hour, in turn or random.
- **New: shout-outs** (tab *Shout-outs*): your own line in the chat for a new follower, subscriber or gifter (`{count}` = how many subs were gifted). Subscriptions and gifts come from the chat (Rumble, YouTube, Twitch); follows from SimpleVoice OBS with the platform connected there. *Collect* (off to begin with) names everybody of a set number of seconds in one line. All are off until you tick them.
- **Placeholders:** `{voices}` lists your voice commands, with or without commas (a long list goes out as several chats, never cutting a command; *Hide from {voices}* keeps a voice off the list). `{user}` is the viewer as a mention, `@name`, on every platform (`@{user}` gives no second "@"). At most 190 characters per chat.
- **For each text:** keep it out of the chat overlay, speak it aloud with its own voice or the shared one of its tab (replies and timed messages each have one; each program keeps its own voices), *The voice says the @* (unticked: the voice leaves the "@" out, the chat always shows it), and **Send now** to try it.
- **Which chats:** every open chat is ticked; untick the chats that are not yours (popup, or the two tabs).
- **From a hidden tab:** the chat tab does not have to be in front. A locked send button is waited for, and a line that was not sent is tried again every second. *Keep your chat awake* on both tabs shows how to keep the chat site active in Chrome, Edge and Firefox.
- **Spam guard** (section 6 is now *Behavior + Spam guard*): cooldowns per viewer and per command, a limit per minute and a repeat pause, counted per platform. The channel owner and the names in *Never slowed down by the spam guard* skip the cooldowns and the repeat pause; the limit per minute counts for everybody, also for shout-outs (a line over it waits).
- **New:** *Read links in full* on every spoken text: the voice reads the address ("double u double u double u dot example dot org slash shop") instead of saying "link"; *Also read "https://"* adds the start.
- **Changed:** the tab *Commands* is now *Voices*. The tabs are Voices, Add a voice, Commands, Timed messages, Shout-outs.
- **Changed: 6. Behavior + Spamguard** holds every limit against spam, in tabs: General, Voices + Read all chat, Chat bot, Soundbites + Emojis, Names + words, Chat loader. Moved there: the cooldown and the waiting lines of Read all chat, the ignored names and blocked words, the soundbite waiting times, the emoji limits per message and per viewer, the Chatmaker's "Hide messages containing".
- **Changed:** one list of **ignored names** for both programs and the whole extension; settings from before bring each program's list and the Chatmaker's "Hide these names" into it.
- **Changed:** one **Chat loader** (6, with a link in section 3) checks the chat rows and lists the emotes of a stream at once; the two address boxes in sections 3 and 4 are gone.
- **Changed:** sections 7 and 8 are **7. Updates + Backups**, with the tabs Backup export and Recovery import.

**Tested by the owner:** replies on real YouTube and Rumble chats. **Not verified:** shout-outs on a real chat (a subscription, gift or follow on any platform); the chat bot on Twitch and Kick; the channel owner recognised through the relay on Twitch, YouTube and Kick; a hidden chat tab on a real chat (tried in Chrome, Edge and Firefox against a stand-in chat page: about half a second from command to reply; shout-outs and follows in Chrome only).

## 0.5.3
- **Changed back:** the settings pages scroll as in 0.5.1. Version 0.5.2 had moved them into a fixed frame; the pages with a preview are unchanged.

## 0.5.2
- **Fixed:** the update check could be blocked by the browser (CORS); the extension now has permission for `api.github.com`.
- **Fixed:** the settings pages stay on the screen; the menu and the Save bar stay, and only a page that does not fit scrolls between them.

## 0.5.1
Adds the report of Rumble raids. Needs SimpleVoice OBS 1.3.1 for the raid alert.

- **New:** a raid in the Rumble chat is passed to SimpleVoice OBS, which shows its Raid alert. With the donation voice on, voice and alert take turns as for gifts. Names on your ignore list are dropped here too.

**Not verified:** a real raid on Rumble.

## 0.5.0
Adds the credits roll and the emoji overlay. Needs SimpleVoice OBS 1.3.0 or relay 0.3.0 for them and for the new OBS pages; speech works with older relays as before.

- **New: credits roll** (tab *Credits* in *2. Chatmaker + Credits*): the names of everyone who took part, rants, gifts and subscribers on top, on an OBS address of its own that starts when its scene goes live. Colours and fonts per text part, 1 to 4 columns, several rounds or a set total time, a test roll with made-up names; at the end only the closing line stays.
- **New: emoji overlay** (tab *Emojis* in *4. Soundbites + Emojis*): the chat's emojis and emotes on their own OBS address (optionally also on the global one), 16 movements, masks drawn on the preview, emote groups, own pictures, limits, combos and event bursts.
- **New:** *Donations* tab: with an alert for the same donation, the voice speaks **after** (to begin with) or **before** it. SimpleVoice OBS only.
- **Changed:** one look on every settings page, in two columns where a page splits naturally.
- **Changed:** a Rumble rant or gift tells SimpleVoice OBS the name the chat shows, for its alerts.
- **Fixed:** a Rumble message made only of emotes without a soundbite never reached the chat overlay.
- **Fixed:** a chat line whose words or amount appear a moment late is waited for (up to 3 seconds) instead of being skipped.
- **Fixed:** *1. OBS addresses*, Info: set the source to your full canvas size (the text wrongly said no size was needed).

**Not verified:** a real live chat on every platform, the extension installed in Firefox, the Mozilla add-on page.

## 0.4.5
Adds the chat overlay. Needs relay 0.2.5 or SimpleVoice OBS 1.2.5 (relay protocol 6) for it; speech works with older relays as before. Numbered 0.4.5 (0.4.2 rounded up).

**New: 2. Chatmaker** (the settings sections after it moved down by one)
- **Chat overlay for OBS:** the chat of Twitch, YouTube, Rumble and Kick as a Browser Source. One address for all platforms, one per platform, and optionally also on the global address. The relay keeps the look, so a changed look needs no new address.
- **48 presets in six groups** (classic lists, retro and tech, cards and bubbles, moving chat, broadcast and focus, corner and minimal). **Save preset as…** keeps your own (up to 20; rename, delete; part of the backup). A preset never changes your filters, your notification sound or who may post links.
- **8 layouts** (list, spotlight, grid, card deck, rain, danmaku, ticker, floating bubbles), 15 themes, 16 enter and 10 leave animations, a live preview, and *Remove after* to give a message a lifetime.
- **Lines:** every line of a message has a **left, a center and a right section**; put any piece in any of them and order them there (for example the amount left and the time right). Every piece can sit at the top, middle or bottom of its line. Avatar, badges (pictures, drawn icons, text, letters, dots), name, platform, time and message.
- **Look:** sizes, fonts, colours, avatar, badges, time and names; size, font, weight, colour and an **outline around the letters** for name, message, time, badges and donation amount.
- **Donations stand out:** Rumble rants, Super Chats, stickers, memberships, gifted subscriptions, subscriptions, raids, bits and Twitch notices. Four amount ranges, each with box colour, opacity, glow, pin time and *May post links*. A donation is pinned for its time, then **joins the chat**. Optional extra sound; optional **donation voice** ("Name donated five dollars: message") on the global address, with amounts said in words.
- **Chat controls:** a page to **pin, unpin and delete** messages, as an OBS dock or a browser tab, on any PC in the relay's network. Its address holds a control key; **New key** replaces it. The overlay itself shows no controls.
- **Links** (http://, https://, www.) show as **[Link]**, except from mods and the channel owner (default), a donation range that may, or everyone; *No links from anybody* beats all. The voice says "link".
- **Filters and notification sound:** hide bots, words, roles, platforms and !commands; a beep for new messages that only you hear (OBS *Monitor Only*); *Max characters per message* limits everything shown and spoken.
- Messages a moderator deletes leave the overlay; **Clear overlay**; **Send test line** and **Send test donation** with changing made-up chat; **Forget emotes** in *6. Behavior*.

**Other changes**
- With no voice program behind the standalone relay, or with SimpleVoice OBS's engine set to **None**, everything that needs a voice is gray, and a box above it says why (and suggests SimpleVoice OBS). Nothing is sent to be spoken.
- The role check text now says what it does: the relay is asked only when the chat badges are not enough, and it can only add rights.
- The settings page has a large preview on the left and the settings on the right.

**Tested:** 140 tests pass (Node, Linux), the overlay and the chat controls against a real relay in a browser on Windows, the new settings page with a stand-in for the extension API.
**Not verified:** a real live chat on any platform (Rumble was built from its chat page's own source and tried with made-up rows; Twitch and YouTube element names come from public sources and were not tried; Kick has no donation or deletion support yet), OBS's own browser and dock, the chat controls from a second PC, the extension installed in Chrome and Firefox.

## 0.4.2
Needs the same relays as 0.4.1 (relay 0.2.0 or SimpleVoice OBS 1.2.0 for the role check; 0.2.1 and 1.2.2 recommended). Small fix release; no change in what the extension sends.

- **Settings, Debug:** the two address-bar texts (`chrome://extensions`, `about:debugging#/runtime/this-firefox`) now have a **Copy** button, like every other text you have to type; the debug message no longer asks you to "paste it to Claude".
- **Text:** the Settings page said "Sections 2, 4 and 5"; it now says "Sections 2 and 4" (the sections that exist). Comments in `lib/shared.js` and `background.js` name the right protocol and the files that use them.
- **Cleanup:** the unused relay hint in the popup (markup and code) is gone.
- **Tests:** the end-to-end test and the relay harness run on Windows (program name, profile folders, temporary folders removed afterwards); test addresses are neutral (`192.168.50.x`, `10.0.0.x`).
- **Repository:** three per-system workflows became two (self-hosted runner and GitHub-hosted runner), each builds the Chrome and Firefox zips and makes a draft release. Licence text: GPL-3.0-or-later.
- **Tested:** the 112 tests (including the end-to-end test against both real relays) pass on Linux (Ubuntu) and macOS (Apple Silicon); `node --check` of every script; `package.sh` ran on Linux in a scratch copy and made both zips. **Not verified:** a real chat of any platform, real Firefox, the Mozilla add-on page, the new workflows on GitHub (read and parsed only).

## 0.4.1
Needs the same relays as 0.4.0 (relay 0.2.0 or SimpleVoice OBS 1.2.0 for the role check; older ones keep speaking). No relay change.

- **Fixed: "Subscribers and above" let every Rumble whale through.** The whale (supporter) level ranked above subscribers, so a blue whale who does not pay the channel could use a subscribers-only voice (seen with `!Adolf`). The order is now: everyone, Rumble supporters (any whale, sitewide), subscribers (paid: channel subscription or Locals supporter, the diamond), moderators, channel owner. A whale is never a subscriber. Soundbite levels use the same order.
- **"Admins and above" and "Only the channel owner" are one level, "Only the channel owner (admin)"**, the highest; the admin badge (crown) reaches it. Voices and soundbites saved with the old admin level read as owner.
- **Commands and voices, "Chat structure loader"** (was "Chat address loader"): checks that the chat page still shows the name, the message and the roles where the extension reads them, and whether a time is on the rows. *Load* reads the page source (Rumble only); *Open in a tab* checks real chat rows on Rumble, YouTube, Twitch and Kick and closes the tab. One status line shows the result. It never changes permissions: the roles stay as the code knows them.
- **Soundbites, Add a soundbite:** the emote loader moved here, to the top. An emote that is for subscribers only is added as "Subscribers and above", every other one as "Everyone" (as before).
- **Debug, new tab "Structure logger"** (the page is now called *Debug*, with the tabs *Timing* and *Structure logger*): when ticked, the chat pages write down per platform where name, message, roles and time are found, every badge they see, and anything that goes against what the extension expects (marked `!` in the export). A finding seen again only counts up. "Only the last 30 days" (on by default) drops entries not seen for 30 days; *Export* saves a text file, *Clear* empties the log. No chat names are kept.
- **Tested:** 112 tests (74 shared code incl. the row probes of all four readers on a small fake page, 30 background, 8 end-to-end against both real relays), mutation checks of the new level order and the logger's safeguards, and the Settings pages in headless Chrome. **Not verified:** real chat pages on Rumble, YouTube, Twitch and Kick (the probes follow the row layout from Rumble's own page script; the YouTube, Twitch and Kick badge layouts are not seen live), Firefox, the export download in a real browser.

## 0.4.0
Needs the VoiceStudio OBS Connector Relay 0.1.5 or newer, or SimpleVoice OBS 1.1.0 or newer (relay protocol 4). The new features need relay 0.2.0 or SimpleVoice OBS 1.2.0 (protocol 5); an older relay keeps speaking, the new parts stay inactive.

- **Removed: the Rumble Live Stream API in the extension** (key box, "Save and test key", the 0.75-second polling, the "Rumble API" line in the popup, the API marks of Debug timing). The key never belongs in a browser: it now lives in the relay (SimpleVoice OBS page *Rumble*, or the standalone relay's settings page). The chat is read from the chat page only. A key saved by an older version is ignored and removed with the next save.
- **New: role check through the relay, for Rumble, YouTube, Twitch and Kick.** For a level above "everyone" the badges of the chat page come first; if they are not enough, the extension asks the relay with a signed call (`POST /v1/roles/check`) whether the name is a subscriber or the channel's own account (cached 30 seconds per name). An old relay, no key in the relay, or an error counts as "not verified"; then the badges alone decide.
- **New: Settings look.** Dark by default with a light/dark switch (also in the popup). A left menu lists the pages; every numbered section is its own page, and sections with several parts have tabs at the top (for example Commands | Add a voice | Chat address loader). The section numbers stay. Save stays at the bottom of every page. "Add a voice" is no longer called beta.
- **New: section 1 "OBS addresses":** the global address and one per platform (SimpleVoice OBS), each with Copy, *New ID* (the relay makes the new ID; a short confirm says the OBS sources must be pasted again) and a connected mark; a *Refresh* button; the last list is kept and shown when the relay is not reachable. The first extension that connects keeps the OBS ID it already had (`POST /v1/alerts/adopt`); after that the relay owns the ID. With VoiceStudio there is one address and the platform rows are grey.
- **New popup:** the OBS-page row and the Rumble API row are gone. One row of five buttons (global, Rumble, YouTube, Twitch, Kick; 30 px logos) copies the addresses; a tiny green chain shows an OBS page is connected to that address, a crossed chain that none is. *Send test* and *Settings* sit below. The duplicated version line (two elements with the same id) is fixed.
- **Soundbites are no longer called beta.**
- **7 Dec:** the three Rumble whale levels (supporter, supporter+, supporter++) are one level, *Rumble supporters and above (any whale, sitewide)*; voices and soundbites saved with the old yellow or blue levels read as supporter. The Add a voice tab is shown with VoiceStudio too, but gray and unusable with a short note (adding voices to VoiceStudio is not built). Dropdown lists get the page's colors, so names stay readable in dark mode (checked in the CSS, not on every browser).
- **Selected text stays selected:** the popup and the settings page refreshed their status lines every few seconds with the same text, which dropped a selection so it could not be copied. Writes that change nothing are now skipped (`lib/keepsel.js`).
- **Build:** `package.sh` now also works on macOS (it used a `sed` form only GNU has) and uses 7-Zip where there is no `zip`. New in the repository: three GitHub Actions workflows (`.github/workflows/build-linux.yml`, `-macos.yml`, `-windows.yml`), started by hand only, each building the Chrome and Firefox zips from source and ending by making (or filling) a draft release with this entry as its text. They were run on GitHub on 8 December and the owner reported all builds green.
- **Documentation:** the 0.3.5 entry said "protocol 3"; the relays have required protocol 4 (signed calls) since 0.1.5 and 1.1.0. Corrected.
- **Tested:** 91 unit tests (background script in a fake browser, shared code), the extension's real signing code against both real relays (`e2e.test.js`, including the role check and the address calls), and a real headless Chrome with this extension against the real SimpleVoice OBS relay (popup, settings page, green and crossed chain). **Not verified:** Firefox (the manifest is checked only); real streams on Twitch, YouTube, Rumble and Kick; the role check against a real Rumble channel (the relays are tested against fake servers); the platform logos on a high-resolution screen.

## 0.3.5
Needs the VoiceStudio OBS Connector Relay 0.1.5 or newer, or SimpleVoice OBS 1.1.0 or newer (relay protocol 4: signed calls).

- **Mandatory pairing.** New top section "Pairing with Speechrelay": relay address, secret or pairing code, Connect, Forget secret, program select with Detect. Everything below stays locked and nothing is spoken until the relay accepts the secret. The relay owns the secret; the extension can never pull or reset it. The secret is stored apart from the settings, never exported, and sent only to the relay address. The OBS URL holds only the ID.
- **Settings renumbered:** 1 OBS browser source, 2 Commands and voices, 3 Soundbites, 4 Read all chat, 5 Behavior, 6 Updates, 7 Backup. The Loader block and Debug timing are unnumbered.
- **Removed:** speed, the format selector, the address and VoiceStudio info boxes. Old settings and backups that contain them still import; those values are ignored. The default model dropdown with Load (VoiceStudio) and the per-command model override stay.
- **With VoiceStudio:** Soundbites are folded and locked, the Loader and Add a voice are hidden.
- **Detection:** one read of the relay's `/info`; the program the relay names wins over the select.
- **Rumble:** the page reader now triggers soundbites and commands; the Rumble API only refreshes subscriber and owner data. The same `user|text` within 3 seconds is handled once. An unknown emote picture makes the reader relearn the emotes. Debug timing shows when the API first listed a message.
- **Locals supporter counts as Sub** (badge level and the chat reader).
- Version without a beta label.
- **Tested:** 87 unit tests, mutation checks of the new logic, and a real headless Chrome with this extension against both real relays (16 steps: lock states, wrong and right secret, pairing code, Forget secret, program switch, old backup import, a real message through the relay). **Not verified:** Firefox (the manifest is checked only); real streams on Twitch, YouTube, Rumble and Kick; Locals supporter badges on a live Rumble chat; the Rumble API first-listing mark on a live stream.

## 0.3.2 beta 10 (test version, Chrome only, not released)

Debug timing: the relay's steps are corrected by the relay's clock difference (the log header shows it), and a new step shows when the voice engine finished the speech (needs SimpleVoice OBS 1.0.11). Otherwise as beta 9.

## 0.3.2 beta 9 (test version, Chrome only, not released)

Debug timing: when the log is empty, *Copy log* now says why (switch state in the background script, how many chat messages it got, how many had an emote or command). Otherwise as beta 8.

## 0.3.2 beta 8 (test version, Chrome only, not released)

Everything of beta 7, plus **Settings section 9, "Debug timing"**, to find out why a soundbite can start seconds late. Switched on, every message with an emote or a command gets the time of each step (chat page, background script, relay, OBS page, sound really started). *Copy log* puts the steps together as text to paste to Claude. Needs SimpleVoice OBS 1.0.10 for the steps after the extension; without it only the extension steps are logged. Off by default, takes effect without Save.

- **Not verified:** a real stream; the steps on OBS's own browser; the Rumble API times (Rumble's clock has 1 second steps); the clipboard copy in Chrome beyond the page's own fallback text field.

## 0.3.2 beta 7 (test version, Chrome only, not released)

Needs SimpleVoice OBS 1.0.9 (test build) for pairing, soundbite management and adding voices; works with VoiceStudio relay 0.1.1 or newer as before.

- **Pairing** (own section at the top of Settings): one input line for the secret or the whole pairing code from the SimpleVoice OBS panel. A code sets the relay address, selects SimpleVoice OBS, saves and tests the secret and loads voices and soundbites. *Forget secret* removes only the secret. Everything that changes something on the relay stays gray until the secret is saved.
- **Soundbites have their own section (4)**: add (a typed emote name works on every site), play test, rename, remove (click twice), level per clip, sound files up to 50 MB. **Spam protection:** the same clip plays at most once every 20 seconds for everybody, a different clip waits 10 seconds after any clip; both can be changed or turned off (not recommended). With VoiceStudio the section is folded and nothing in it can be used.
- **Stream/Chat address Loader** (own block between 3 and 4): lists a stream's emotes from its address for Rumble and YouTube; *Open in a tab* gets past Rumble's security check (403). Rumble also shows the channel name and subscriber-only emotes. Shown with SimpleVoice OBS only.
- **Add a voice** (section 3, graphics card engine only): recording up to 50 MB, one at a time, the written-down words are checked before saving. The block stays folded until the engine is ready.
- **Permission levels** for voices and soundbites: everyone, subscribers, Rumble supporter (gray), supporter+ (yellow), supporter++ (blue; sitewide), moderators, admins, only the channel owner. Badges first, the Rumble key adds the subscriber list and the owner; the key is strongly recommended. With a key the chat is read from Rumble's Live Stream API (every 0.75 s; fallback: the page reader). Rumble's `recurring_subscription` counts as Sub.
- **Info texts** are short lines behind a closed "Info" arrow; crucial lines stay visible.
- **Removed:** *Detect relay in my network* (the pairing code sets the address; the engine *Detect* stays). A text in the Firefox note named the wrong section; fixed.
- Fixed in the final check: the chat reader filtered out Rumble's own `r+` emotes when no Rumble key was set; two stale info texts; the docs said the Chrome and Firefox manifests differ in two keys (they differ in four).
- Fixed before release: Chrome refused a build because `lib/shared.js` held a raw non-ASCII character; files injected into pages are now ASCII only (a test checks it).
- **Not verified:** everything on a real stream and a real Windows PC; the pairing code from a second computer and Chrome's permission question for a non-local address; adding a voice with the real graphics card engine; the YouTube reader on a real YouTube page (checked with a stand-in page); whether a typed `:name:` is recognised in Twitch, Kick and YouTube chat (those readers were not changed); the spam limits in a real flood; Firefox and the page with VoiceStudio selected (checked in Chrome only).

## 0.3.1

Works with VoiceStudio relay 0.1.1 or newer (VoiceStudio), or SimpleVoice OBS 1.0.0 or newer. **Soundbites need SimpleVoice OBS 1.0.4.**

- **Soundbites (SimpleVoice OBS 1.0.4 or newer only):** play a sound clip for an emote. Add the clips in the SimpleVoice OBS control panel (section "Soundbites"), for example `choppa` for `:choppa:`. A chat message that is only such emotes plays the clips, also when "Read all chat" is off. In a command or a read-all line the clips are played in the place where the emote stands: `!voice hello :choppa: friend` speaks "hello", plays the clip, speaks "friend". The extension asks the relay for the list of clip names about once a minute (`/v1/soundbites`); with the VoiceStudio relay there is no list and nothing changes.
- **Rumble emotes:** Rumble shows a chat emote as a picture without a name in it. The name is only on the page's emote buttons (`data-js-emote=":bbc:"`). The extension learns picture -> name from every such button it sees and keeps that list; a picture in a message is turned into `:bbc:` when that name has a clip. An emote is known after its button was seen once (the stream's popout chat shows the top 3; the full emote list may add more). Other platforms are unchanged.
- **Voices for subscribers only (Rumble), simpler:** the name shown in the chat must be the channel's own account (the admin) or be in the subscriber list from the Rumble Live Stream API (names compared without upper/lower case; the answer is kept for 30 seconds). The 0.3.0 matching of each command to a message in Rumble's chat list is removed. It never worked reliably: Rumble cuts stored chat text at 200 characters, and no cause was found for the silent failures.
- **The popup says why a command was not read** (red line): not a subscriber, key missing, Rumble not answering, not on Rumble.
- **Popup:** the first line now reads `Relay (SV)` (SimpleVoice OBS) or `Relay (VS)` (VoiceStudio relay) with `running` or `not running`. The red box for a missing or old relay is now one short sentence with the download link; the long text stays in Settings. The popup also shows `Soundbites: N clips, M Rumble emotes known`.
- **Probably fixed: "chat list not found"** in the popup on Rumble (seen once; cause deduced from the code, not reproduced): the chat can be a page inside the stream page, and the outer page, which has no chat list, overwrote the status of the chat page. A page without a chat list no longer hides the one that has it.
- **Not verified:** the whole thing on a real Rumble stream with a real subscriber account (the subscriber check was tried against a mock Rumble answer only; whether someone can use the same display name as a subscriber on Rumble was never checked; Rumble's list is called "recent subscribers", so very old subscribers may be missing from it); soundbites with real voices in OBS; the full Rumble emote list; Twitch, Kick and YouTube emotes.

## 0.3.0

Needs VoiceStudio relay 0.1.1 or newer (for VoiceStudio) or SimpleVoice OBS 1.0.0 or newer. The newest relay and Setup versions (relay 0.1.1, SimpleVoice OBS 1.0.3) add the listening address and are needed for the new display and Detect names.

- **Voices for subscribers only (Rumble):** every voice in Settings -> 3 has "Who may use it": Everyone, or Only subscribers (+ admin). It uses the Rumble Live Stream API with your own key (paste it under the list, "Save and test key"). Without a key the choice is grayed out; a voice already set to subscribers stays set and is simply not read until a key is saved. The name shown in the chat is never trusted: each command is matched to a message in Rumble's own list (same text, written just now), the real account behind it is taken from the API and compared with the subscribers list and the channel's own account (the admin). No match, or two accounts with the same text at the same moment: refused. On other platforms (Twitch, YouTube, Kick) a subscribers-only voice is not read, because there is no check there yet. The key stays in this browser: it is not exported, not sent to the relay, only to rumble.com.
- **Detect relay** (Settings -> 1): finds a relay running on another computer. Quick: this PC and the usual home networks (192.168.0/1/2/10/50/100/178, 10.0.0/1/2, 10.10.10, 10.1.1, 172.16.0/1). Own network: type the first three numbers. Wider: every network of 192.168.x.x, then 10.0.x.x and 172.16.x.x, with progress and a Cancel button. Only private ranges are searched. The port is the one in the Relay address, so it must match the relay's port; two red notices say this. A found relay has a "Use this" button.
- **Shows where the relay listens** (this PC only, or the network address with the adapter name) when the relay is 0.0.9 / SimpleVoice OBS 1.0.2 or newer (relay 0.1.1 / SimpleVoice OBS 1.0.3 recommended).
- **Separate packages for Chrome and Firefox** (`package.sh`): the Chrome zip has `background.service_worker` only, the Firefox zip has `background.scripts` only, which removes the Chrome warning about unsupported keys. Firefox add-on ID unchanged. The Firefox changes of the earlier port (help texts, popup hint when site access is off) are now part of the main source.
- **Clearer "NOT WORKING" messages:** they now name the address that was tried and both programs. If SimpleVoice OBS is selected but the program at the relay address is the standalone VoiceStudio relay, the message says exactly that and to choose VoiceStudio in Settings -> 2.
- Export files carry the new "who may use it" setting; the Rumble key is never in an export, and an import keeps the key of the browser it is loaded in.
- **Not verified:** the Rumble check against the real Rumble API and a real chat (tested with answers made up in the same shape; the real answer format is the one seen earlier in this project); Detect on a real home network with other computers (tested against a relay on this PC and with fake answers); Firefox (not run here); Twitch, YouTube and Kick behave as before.

## 0.2.0

The extension now works with **VoiceStudio or SimpleVoice OBS**. Renamed from "VoiceStudio OBS Connector" to **VoiceStudio+SimpleVoice OBS Connector**.

- **Speech engine choice** (Settings -> 2): VoiceStudio or SimpleVoice OBS. SimpleVoice OBS needs no extra address (it runs on the relay address), no model and no format. Voices load from the chosen engine. Texts and download links name the engine.
- **Detect** button: finds which of the two is running and selects it. VoiceStudio is asked at its quick `/health` address, SimpleVoice OBS at `/v1/models`. When nothing is found it says what happened at each address. It never changes your choice when both or neither answer. On the very first start the extension does this once by itself.
- **Each program keeps its own setup.** Sections 2 (speech defaults), 3 (commands and voices) and 4 (read all chat) are saved separately for VoiceStudio and for SimpleVoice OBS. Switching the engine switches between the two setups; chat commands use the setup of the selected program. A small green line under each of these titles says which program you are looking at. Chatter voices ("a random voice per chatter") are remembered per program.
- **VoiceStudio: only voices that exist in VoiceStudio are loaded.** The 13 fixed names VoiceStudio lists (alloy, ash, nova ...) are not voices: each only points to the engine's default voice. They are left out of the command rows, the fixed voice, the random pools and "Add all loaded voices as commands". For more random voices, create them in VoiceStudio. Pool entries that VoiceStudio does not list are removed after Load voices (click Save).
- The Voice rows show only Command, Voice and Speed for both programs. The per-command model column is gone (a model set for a command in an older version is kept as it was, but cannot be edited any more).
- **Import saves by itself.** An import used to only fill in the page; the extension works from the saved settings, so nothing worked until Save was clicked.
- Export files hold both setups (file format 2). Files exported by older versions still import, into the program that is selected.
- **Needs:** for VoiceStudio the [relay](https://github.com/eikira/VoiceStudio-OBS-Connector-Relay) 0.0.7 or newer, as before. For SimpleVoice OBS version 1.0.0 or newer.
- **Folder, zip and repository renamed:** the folder inside the zip is now `VoiceStudio-SimpleVoice-OBS-Connector`, the zip is `VoiceStudio-SimpleVoice-OBS-Connector-<version>.zip`, the repository is `VoiceStudio-SimpleVoice-OBS-Connector`. **Moving from 0.1.1 is a one-time step:** a new folder name counts as a new extension to Chrome, so settings do not come along by themselves. Export your settings in 0.1.1 (Settings -> 7. Backup), remove 0.1.1, load the new folder, then Import. Updates from 0.2.0 on keep the same folder, so they keep your settings.

## 0.1.1
- **Read all chat (optional):** Settings -> 4. Read all chat. Every line is read, not only commands. One fixed voice, a random voice per message, or a random voice per chatter kept for the session; you choose which voices the randomizer may use.
- **"Paul says: ..."** option, with an optional separate voice for the "Paul says" part and an option to skip the name when the same chatter writes again.
- Not read: links, emote-only and emoji-only lines, `!` lines that are not commands, ignored names (bots) and blocked words. Cooldown per chatter and a limit for waiting chat lines.
- **Needs relay 0.0.7 or newer.** With a missing or older relay the extension refuses to speak (also the test buttons), shows a red notice in the popup and settings, and a red "!" on the icon.

## 0.1.0
- **Backup:** Settings -> 7. Backup. "Export settings to a file" saves all your settings (commands, voices, speed, models, addresses, options and your OBS URL ID) in one small file; "Import settings from a file" loads it back (check, then Save). Useful when the extension folder was deleted, or on a new computer.
- The zip now unpacks to a folder called `VoiceStudio-OBS-Connector` (no version number), so an update can simply replace the old folder.

## 0.0.9
- **Update check:** once a day (and when Chrome starts) the extension asks GitHub which version is the newest and shows
  "Update available" in the popup and in Settings. Nothing is installed automatically; Settings has a step-by-step "How to update".
  The check can be switched off (Settings -> 6. Updates).
- **Settings -> "Show where this extension is installed":** opens Chrome's details page of the extension, where the folder is listed as "Source".
- **Settings -> "Open relay folder"** (needs relay 0.0.6) and the relay's version, with a notice when a newer relay exists.
- Popup: "Copy OBS URL" is now "Copy URL".

## 0.0.8
- Settings and popup link to the relay download.
- (0.0.6 and 0.0.7 are included; they were not released separately.)

## 0.0.7
- Settings: empty command field with a gray hint "command/name"; notes that VoiceStudio must be running to load voices and models; note and link about VoiceStudio models.
- Popup: "Commands/Voices".

## 0.0.6
- Chat tabs that are already open are picked up automatically (no refresh after installing or reloading).
- A message is never sent twice if two copies of the chat reader briefly overlap.

## 0.0.5
- First public release.
- Adds the free and open source notice (GPL-3.0).
- Lighter on the browser (less polling), and quick messages are sent to OBS in the order they were written.

## 0.0.4
- Relay renamed "VoiceStudio OBS Connector Relay" in messages.

## 0.0.3
- New icon. The relay became a separate download.

## 0.0.2
- Test buttons send to OBS. Rumble and Kick chat added. Popup shows what chat it is listening to.

## 0.0.1
- First test version: per-voice speed and model, voices shown by name, commands up to 8 characters with automatic `!`, default 190 characters, optional cooldown.

