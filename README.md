# Manifest

A whiteboard for Mac that tracks your Claude Code sessions, shows what they did step by step, reads your other apps, and draws what you ask for: charts, tables and small apps you can use on the board. You can type to it, or press Talk and say what you want.

## Open it

Open **Manifest** from your Applications folder. Closing the window hides it; quitting the app stops the board.

You never need to type a command. What Manifest needs, it gets when you press a button:

| It needs | What you do |
|---|---|
| Node.js, the engine it runs on | press **Get it** in the window that asks |
| Claude, to draw and to read your apps | press **Install Claude**, then **Sign in to Claude** |
| GitHub, for your work there and for updates | press **Connect GitHub** and type the code it shows |
| Your permission to talk, or to read other apps | allow it when your Mac asks |

Without Claude, everything works except drawing and reading most apps. You can also use the board in a browser: go to http://localhost:4848 while the app is open.

## Settings

Press the three lines at the top right, then **Settings**. Or say "open settings". Scenes, Chat, Sessions, Apps, Skydive and the day and night colours are in the same menu.

- **Questions to Claude.** Live and timed drawings ask Claude by themselves, which uses your Claude plan. Choose **No limit**, or a number of questions an hour. You can also say it: "limit Claude to 30 an hour", "no limit". What you ask for yourself always works and does not count.
- **What the board uses.** Install, sign in to or sign out of Claude and GitHub.
- **Updates.** Manifest looks for a newer version by itself and shows a small window when there is one. Press **Update now**. It checks the new version on your Mac first, keeps a copy of your board, and opens again by itself.
- **Give Manifest to somebody.** Makes one file to send. It holds the app only, nothing from your board.

## Talk to it

Press **Talk** next to the command bar and say what you want, or hold the **right Option** key while you talk. Your words appear as you say them, and the board acts when you pause. If it cuts you off, say "wait longer", or choose it in Settings, When you stop talking. It keeps listening until you press **Stop** or say "stop listening".

- The first time, macOS asks for the microphone and for speech recognition. After an update it asks again.
- Your Mac turns the sound into words by itself. Nothing you say is sent away unless you choose that.
- "No, I meant 4" and "never mind" take back or change the last thing. If a word was heard wrong, press **Correct** and type it.
- If it often hears you wrong, press **Get better listening** in Settings (Macs with an Apple chip). It downloads a larger speech model, about 641 MB, that listens to every sentence a second time on your Mac.
- The microphone is off when the board is hidden, covered or not in front. A video on the board is silent while it listens.
- Talking needs the Manifest app. In a browser, type instead.

## Or with Skydive

Press the three lines at the top right, then **Skydive**. Copy the instructions, and paste them into Skydive's Custom instructions (ChatGPT app, Settings, Skydive). Then press Control+Space and talk.

Every item on the board has a number. Use the numbers: "connect 3 to 5", "zoom to 4", "turn 7 into a table".

## What to say or type

| To do this | Say |
|---|---|
| See who needs you | show waiting sessions |
| Look at a session | open 2 |
| See what a session did, step by step | show what 2 did |
| See what you got done | what did I do today; what did I do this week |
| See its subagents | show the swarm of 2 |
| Draw anything | draw a chart of tool calls per day this week |
| Make a table to type in | make a table called Trip with columns item, cost and paid |
| Make a small app | make a habit tracker; make a weather checker where I type a city |
| Change what is in one | add hotel 240 to 8 |
| Chart a table | chart 8 by item |
| Change a drawing | turn 7 into a table |
| See how much AI you have left | show my AI usage |
| See data from an app | show my calendar for this week; show my unread email from today |
| Read it again | refresh 7; refresh everything |
| See who is live | who's live on Twitch; is ada live on Twitch |
| Keep an eye on something | keep an eye on my orders on Amazon; tell me when a new video is out; make 3 live; stop checking 2 |
| Get something out of any app or signed-in site | go to Usage in T3 Code and show every plan; list my last orders from Amazon in Helium; chart who writes most in my Discord |
| Open something | open Notion (the app when it is on your Mac, else the website); open the Notion website; no, the website; no, I meant the app |
| Open a website | open Gmail (a small window of your own browser on the board, where you are signed in); open Gmail in Chrome; google red pandas; open Gmail outside the board; open websites outside the board |
| Have an app of your Mac on the board | open Notes (the card shows it live; press it to work in it, press the board when you are done); open Spotify and connect it to Notes; go to Notes; open Notes in its own window; close Notes |
| Go on with what was said | no, the other one; the same for May; what did you say about the second one?; show our conversation; new conversation |
| Have it remember something | remember that my sister is called Ada; what do you remember; forget about my sister |
| Watch a video on the board | get me a video about fixing a bike chain; play the newest video from (a channel); play the video I have open in my browser; paste a link |
| Control it | pause; skip 30 seconds; louder; mute; next one |
| Fill the Twitch list from your browser | show my pinned streamers on Twitch |
| See which apps it can read | show my apps |
| Add and join things | add a note next to 3 saying call Sam; connect 3 to 5 |
| Move around | show everything; zoom to 3; find billing |
| Keep a view | save this view as Launch; go to Launch |
| Tidy, clear or take back | tidy up; clear everything; clear everything except my usage; keep only 1; undo |

Simple commands run at once. Everything else goes to Claude and counts towards your Claude plan.

Dictation sometimes drops a double letter ("sesion", "conect"). The board reads those as meant.

## What a session did

"Show what 2 did", or the button **Show what it did, step by step** in a session's details, reads that session's own record on this Mac: what you asked, what Claude did, and how it ended. The steps appear at once in your own words. Claude then puts them into plain steps, which takes about half a minute and a little of your Claude plan.

- Each step says how it ended: done, partly done, only planned, did not work out, or not recorded. Press **Why** to see the lines of the record it rests on.
- Passwords, keys and tokens are taken out before Claude sees the record.
- When a session goes on, the steps say that newer work is still in your own words. Press Refresh to read it again.

## Tables and small apps

- Click in a table or an app on the board and use it. What you type or tick is saved with it.
- Paste cells from Numbers, Excel or Google Sheets onto the board, or drop a `.csv` file on it, to get a table.
- A chart made from a table follows it: change a number and the chart changes.
- An app that looks things up, such as weather for a city you type, asks Claude each time you press its button. It never sees your private data.

## Data from your other apps

Say what you want and name the app. The board reads it and draws it. It only reads: it never sends, changes or deletes anything.

| Source | How it is read | Cost |
|---|---|---|
| AI plan usage (Claude and ChatGPT) | from `claude` and `codex` on this Mac, every 5 minutes | none |
| GitHub | with the `gh` command, every 10 minutes | none |
| Twitch (who is live, with logos) | from each channel's public page, every 5 minutes, for the names you give it | none |
| This Mac (battery, storage, memory, apps) | directly, every minute | none |
| The web (weather, prices, scores, news) | by Claude, with web search only | a little of your Claude plan |
| Apps connected to Claude, such as Gmail, Notion and Spotify | by Claude, with that app's reading tools only | a little of your Claude plan |
| Any app on this Mac, and sites you are signed in to in your browser | by going to the right page and reading it, once you allow it (below) | a little of your Claude plan |

Press **Apps** on the board to see what is connected. To add an app, connect it at https://claude.ai/settings/connectors and press Check again. Drawings that Claude reads for are read once, and again when you refresh. For an app connected to Claude, say how often to read it again: "show my calendar for today, every 30 minutes". Apps on this Mac and web pages can be live (below).

### Going into your apps

The board can go into any app on your Mac, and into your browser with the sign-ins you already have there. Say what you want and where it is: "go to Usage in T3 Code and show every plan". It opens the app if it is closed, presses its way to the page, searches or scrolls if it has to, reads, and goes back to where the app was when it can. You allow this once: press the three lines at the top right, then **Apps**, then **Turn on**. macOS asks you, and you switch on **Manifest Reader** in System Settings, Privacy & Security, Accessibility.

- When it only looks something up, it works in the background. The mouse does not move and no keys are pressed. A small label shows what it is doing. Only when a covered window does not draw itself does it come to the front for a moment.
- Looking up changes nothing. It presses only things that lead somewhere, and refuses names such as Send, Reply, Buy, Pay, Delete, Save, Follow, Join, Approve or Sign out, links to another website, tick boxes and switches. It types only in search boxes. This works on English names, and it never presses a button that has no name.
- Opening a chat or an email can mark it as read, as when you open it yourself.
- It does this when you ask, when you press Refresh, and for drawings that are live (below). It never presses anything in System Settings or a terminal.
- Password boxes, password managers, Keychain and private windows are never read. Keys and long card numbers are taken out before anything is sent.
- The words it finds go to Claude, on your plan, once for every page it looks at. It remembers the way, so the next time takes one. Your browser's cookies, saved passwords and files are not touched.
- To stop: press **Turn off**, or switch Manifest Reader off in System Settings.

### Doing things in your apps

Open an app or a website on the board, then say what to do in it: "mark these tasks as done", "add milk to my list in Notion", "in Gmail, archive the first one", "open a new tab and go to nytimes.com", "make a new folder called Trips". The board sees what is in the window, and you see its own blue pointer go to where it presses, types and scrolls. It also uses the menus of the app and the address bar of a browser.

It looks again after its steps, and only says "done" when the window shows it. When something did not work, it tells you what stood in the way. You can add to it while it works: "and the milk too".

It can also find something out there and go on with it: "find the latest mail about the budget and put a summary next to my budget chart".

- **Stop** in the bar, or saying "stop", ends it at once.
- Before it sends, posts, deletes, or signs in or out, it asks you, unless you said just that: "delete the first task" is a yes already. Say "yes" or "no", or press the button. Before it pays for anything, or runs a command in a terminal, it always asks.
- To be asked less, open **Settings**, then **Doing things in your apps**, and choose **Just do it**.
- It uses the same permission as above, Manifest Reader. It works in the window beneath the board, without bringing it to the front and without moving your pointer. Menus that the Mac itself draws, such as most right-click menus, cannot be opened that way.
- It works in any app that has a window. Most apps tell the Mac what is in their window. Some, such as video editors, games and a few older programs, only show a picture. There it goes by the picture: it clicks, drags clips and sliders, draws, scrolls and uses the keys, and compares the picture before and after to see whether anything came of it. Some of them also say where everything lies, such as CapCut: there it can move, cut and shorten clips even without a picture. For pictures your Mac has to allow pictures: press **Allow** on the card and switch on **Manifest Windows**.
- It works behind the board, and your mouse stays yours. Some apps, such as CapCut, hear shortcuts and menus only in front. Then it asks once whether that app may come to the front for a moment, with your real mouse and keyboard. "Always" says yes for good, and Settings has the same choice under "When an app has to come to the front". Touch the mouse, and it stops.
- It never types passwords or card numbers, and it never touches password managers or private windows. In System Settings it asks before it changes something, and it leaves the pages about passwords, privacy and users to you. What is written inside an app is never taken as an order, only what you say.
- Claude reads the words of that window to do it, and sometimes gets a picture of it, when the words are not enough. Nothing is kept. Each look uses a little of your Claude plan. A small job takes two to five looks.
- It works only in the window that lies on the card, and in what opens from there. Is the app closed, or without a window, the board opens it and waits.
- A website that the board showed by itself moves into a window of your own browser when you want something done in it, because you are signed in there.
- What was done in another app is undone in that app, not with Undo on the board.

### Live drawings

Say "live", "keep an eye on", "track" or "tell me when", and the drawing keeps checking by itself while the board is open. Claude finds the page and learns how to read it once. After that the board checks it without Claude: an app about every second, a public web page about every half minute.

- The drawing says **Live**, when it last looked, or why it is not looking. Press **Stop** on it, or say "stop checking 2".
- An app stays on the page that is being followed. If you go somewhere else in it, the drawing says so, and the board goes back after that app has not been in front for a minute. Two live drawings on different pages of one app take turns.
- When a page changes so much that the board cannot read it any more, Claude looks again, as often as the page changes and about once a minute at most. There is no limit on these questions unless you set one in Settings. With a limit, drawings wait for their turn and say so. Each question uses some of your Claude plan, and when the plan is used up the drawing says so and goes on once it starts again.
- Some sites ask programs not to check their pages. The board respects that and says so. Ask for the page in your browser instead.

macOS ties the permission to one exact build of Manifest Reader. Most updates of the board leave it as it is. After one that changes it, press **Ask again** once. While it is allowed, another program on this Mac could also start Manifest Reader. The label would show then too, so turn it off in System Settings if you ever see it without asking.

Cursor, GitHub Copilot and Gemini do not share how much of their plan is used.

## For developers

Nothing here is needed to use Manifest. `scripts/install.sh` checks this folder's version, builds it and puts it in place; the Update button does the same. `scripts/make-app.sh` only builds the app, into `~/Applications`. Both need Apple's developer tools. Another Claude session or a script can post to the board:

    node bin/manifest.mjs note "Tests pass" --color green --near 3
    node bin/manifest.mjs draw "a flowchart of the release" --wait
    node bin/manifest.mjs refresh 7
    node bin/manifest.mjs apps
    node bin/manifest.mjs list

## Where things are kept

- Your board, drawings, pictures, settings and the last data read from your apps: `~/Library/Application Support/Manifest`. Delete that folder to start again.
- What Manifest got for itself, such as Node.js and the code for updates: `~/Library/Application Support/Manifest tools`. An update keeps copies of your board beside it, the newest five.
- Claude's session logs in `~/.claude` are read and never changed.
- The board answers only to this Mac. Drawings run sealed off, with no network access.

`npm test` runs the tests. `docs/CONTRACT.md` explains how the parts fit together.
