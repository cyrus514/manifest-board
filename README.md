# Manifest

A whiteboard for Mac that tracks your Claude Code sessions, reads your other apps, and draws what you ask for. You can type to it, or talk to it with Skydive.

## Open it

Open **Manifest** from your Applications folder. Closing the window hides it; quitting the app stops the board.

To build the app from this folder, run `scripts/make-app.sh`. It goes to `~/Applications`. Run it again after changing the code. It needs Apple's developer tools (`xcode-select --install`).

You can also use the board in a browser: double-click **Start Manifest.command**, or go to http://localhost:4848 while the app is open.

It needs Node.js 22 or newer, and the `claude` command signed in. Without `claude`, everything works except drawing and reading most apps.

## Talk to it with Skydive

Press **Skydive** on the board, copy the instructions, and paste them into Skydive's Custom instructions (ChatGPT app, Settings, Skydive). Then press Control+Space and talk.

Every item on the board has a number. Use the numbers: "connect 3 to 5", "zoom to 4", "turn 7 into a table".

## What to say or type

| To do this | Say |
|---|---|
| See who needs you | show waiting sessions |
| Look at a session | open 2 |
| See its subagents | show the swarm of 2 |
| Draw anything | draw a chart of tool calls per day this week |
| Change a drawing | turn 7 into a table |
| See how much AI you have left | show my AI usage |
| See data from an app | show my calendar for this week; show my unread email from today |
| Read it again | refresh 7; refresh everything |
| See which apps it can read | show my apps |
| Add and join things | add a note next to 3 saying call Sam; connect 3 to 5 |
| Move around | show everything; zoom to 3; find billing |
| Keep a view | save this view as Launch; go to Launch |
| Tidy or take back | tidy up; undo |

Simple commands run at once. Everything else goes to Claude and counts towards your Claude plan.

## Data from your other apps

Say what you want and name the app. The board reads it and draws it. It only reads: it never sends, changes or deletes anything.

| Source | How it is read | Cost |
|---|---|---|
| AI plan usage (Claude and ChatGPT) | from `claude` and `codex` on this Mac, every 5 minutes | none |
| GitHub | with the `gh` command, every 10 minutes | none |
| This Mac (battery, storage, memory, apps) | directly, every minute | none |
| The web (weather, prices, scores, news) | by Claude, with web search only | a little of your Claude plan |
| Apps connected to Claude, such as Gmail, Notion and Spotify | by Claude, with that app's reading tools only | a little of your Claude plan |

Press **Apps** on the board to see what is connected. To add an app, connect it at https://claude.ai/settings/connectors and press Check again. Drawings that Claude reads for are read once, and again when you refresh. To keep one up to date, say how often: "show my calendar for today, every 30 minutes".

Cursor, GitHub Copilot and Gemini do not share how much of their plan is used.

## From a terminal or another Claude session

    node bin/manifest.mjs note "Tests pass" --color green --near 3
    node bin/manifest.mjs draw "a flowchart of the release" --wait
    node bin/manifest.mjs refresh 7
    node bin/manifest.mjs apps
    node bin/manifest.mjs list

## Where things are kept

- Your board, drawings, pictures and the last data read from your apps: `~/Library/Application Support/Manifest`. Delete that folder to start again.
- Claude's session logs in `~/.claude` are read and never changed.
- The board answers only to this Mac. Drawings run sealed off, with no network access.

`npm test` runs the tests. `docs/CONTRACT.md` explains how the parts fit together.
