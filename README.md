# Manifest

A whiteboard on this Mac that tracks your Claude Code sessions and draws what you ask for. You can type to it, or talk to it with Skydive.

## Open it

Double-click **Start Manifest.command**. The board opens at http://localhost:4848. Keep the window it runs in open while you use the board; close it to stop.

It needs Node.js 22 or newer, and the `claude` command signed in. Without `claude`, everything works except drawing.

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
| Add and join things | add a note next to 3 saying call Sam; connect 3 to 5 |
| Move around | show everything; zoom to 3; find billing |
| Keep a view | save this view as Launch; go to Launch |
| Tidy or take back | tidy up; undo |

Simple commands run at once. Everything else goes to Claude and counts towards your Claude plan.

## From a terminal or another Claude session

    node bin/manifest.mjs note "Tests pass" --color green --near 3
    node bin/manifest.mjs draw "a flowchart of the release" --wait
    node bin/manifest.mjs list

## Where things are kept

- Your board, drawings and pictures: `data/`. Delete that folder to start again.
- Claude's session logs in `~/.claude` are read and never changed.
- The board answers only to this Mac. Drawings run sealed off, with no network access.

`npm test` runs the tests. `docs/CONTRACT.md` explains how the parts fit together.
