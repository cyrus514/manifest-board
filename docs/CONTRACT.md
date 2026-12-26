# How Manifest fits together

A local whiteboard (http://localhost:4848) that tracks every Claude Code session on this Mac and draws whatever the user asks for, driven by mouse, keyboard, or voice through OpenAI Skydive. Named after the manifest board at a skydiving drop zone. Zero runtime dependencies: Node, browser ES modules, no build step. The Mac app is one Swift file around the same page.

**The look (the user's choice, it replaces the first design): Liquid Glass controls over a calm full-window canvas, after macOS, Freeform and Excalidraw.** Controls float as clear glass (`.glass` in app.css, refraction from `shared/glass.js`). What sits on the board is solid: white rounded cards, flat pastel sticky notes, and hand-drawn shapes, arrows and text in `--font-hand`.

**The signature: every item has a number capsule** (`.num-plate`, item.n) that people say out loud: "connect 3 to 5". Always visible, never hover-only.

## Design floor (binding)
- Colours, fonts, corners and shadows only through tokens in `web/tokens.css`. Day and night both work through the tokens; never branch on theme.
- System type (`--font-body`), weights 400, 500, 600. No mono, no 2px ink borders, no square boxes. Corners nest: panel 28, card 22, control 14, notes 6, buttons and capsules fully round.
- `backdrop-filter` only on floating controls, never on board items.
- Sentence case, no letterspacing, no emoji, no glows, no card inside a card (a soft fill is fine), no middle-dot strings, no italics, no exclamation marks.
- One accent blue for selection, what is live and the primary action. Amber only means "waiting on you" or a problem.
- Never `transition: all`; animate only transform, opacity and colour. Nothing loops except the live mark on a working session. Honour reduced motion and reduced transparency.
- Controls 40px high or more. Visible words, except undo, redo and zoom, which have accessible names. `:focus-visible` always visible. `type="button"` on every button. Icons only from `shared/icons.js`.
- Never under 12px. Every region has loading, empty, error and full states with plain copy.
- Never invent a number: "not recorded" or left out. Escape all session text.

## Skydive (what the research found)
It watches the screen as live video, moves the real pointer, clicks, types. It **cannot pinch or zoom**, drag is undocumented, Escape pressed twice stops it, Control+Space and Command+D are its own shortcuts, moving the mouse pauses it. So: everything has a big labelled button and a typed command; nothing needs hover, drag, pinch, right-click or Escape; Escape never destroys typed text; every result is stated in visible words; every change can be undone. Never bind Control+Space or Command+D.

## Files
| Area | Files |
|---|---|
| Core | `server/main.mjs` `server/store.mjs` `web/index.html` `web/app.css` `web/tokens.css` `web/js/app.js` `web/js/theme.js` `web/js/shared/*` |
| Tracker | `server/sessions.mjs` `test/sessions.test.mjs` `test/fixtures/*` |
| What sessions did | `server/work.mjs` `web/js/command/work.js` `test/work.test.mjs` |
| Tables from pasted cells | `web/js/shared/rows.js` |
| Artist | `server/ai.mjs` `server/visuals.mjs` `server/prompt.mjs` `server/map.mjs` (the board in words) `web/js/visual-runtime.js` `test/ai.test.mjs` `test/ai-actions.test.mjs` `test/ai-check.test.mjs` `test/map.test.mjs` |
| Where things go | `web/js/shared/place.js` (the page and the server both use it) `test/place.test.mjs` |
| Canvas | `web/js/board/*` `web/board.css` `test/board.test.mjs` |
| Session cards | `web/js/sessions/*` `web/sessions.css` |
| Data from other apps | `server/feeds.mjs` `server/live.mjs` `server/screen.mjs` `app/Reader.swift` `server/twitch.mjs` `server/ready.mjs` `web/js/apps.js` `web/js/command/apps.js` `test/feeds.test.mjs` `test/screen.test.mjs` |
| Videos | `server/video.mjs` `web/js/command/video.js` `web/js/board/video.js` `web/video.css` `test/video.test.mjs` |
| Apps in cards | `app/Apps.swift` `server/apps.mjs` `web/js/shared/sites.js` `web/js/command/open.js` `web/js/board/apps.js` `web/apps.css` `test/open.test.mjs` |
| Memory | `server/memory.mjs` `web/js/command/memory.js` `test/memory.test.mjs` |
| Talking | `app/Voice.swift` `app/Second.swift` `app/Ear.c` `server/ear.mjs` `test/ear.test.mjs` `web/js/voice.js` `web/voice.css` `test/voice.test.mjs` |
| Settings and pop-ups | `server/settings.mjs` `server/setup.mjs` `server/update.mjs` `server/share.mjs` `web/js/settings.js` `web/js/setup.js` `web/js/popup.js` `web/js/sessions/open.js` `web/js/command/settings.js` `web/settings.css` `web/popup.css` `test/settings.test.mjs` `test/setup.test.mjs` `test/update.test.mjs` `test/share.test.mjs` `test/popup.test.mjs` |
| Mac app | `app/Manifest.swift` `app/Voice.swift` `app/Apps.swift` (built together) `app/Manifest.icns` `scripts/make-app.sh`, `scripts/install.sh` (try, test, then put in place), `scripts/get-node.sh` `test/get-node.test.mjs` |
| Command | `web/js/command/*` `web/command.css` `bin/manifest.mjs` `docs/skydive-instructions.txt` `test/command.test.mjs` `test/actions.test.mjs` `test/clear.test.mjs` `test/numbers.test.mjs` `test/understand.test.mjs` (what a sentence means) |

Start with `web/js/shared/ops.js` and `client.js`: they are the data model.

## Item fields (see ops.js)
`id type x y w h n? by createdAt` plus: session `sessionId` · agent `sessionId agentId title` · note `text color` · text `text size color` · shape `shape text color` · arrow `from to label style color` (from/to = `{id}` or `{x,y}`) · ink `points color width` (points relative to x,y) · visual `visualId title prompt live feeds saved` (`saved` = what a table or a mini-app keeps: plain JSON, 200 KB at most) · image `assetId title` · video `title video` (`video` = `{state:'looking'|'ready'|'missing'|'closed'|'offline', from:'youtube'|'vimeo'|'twitch'|'twitch-video'|'file'|'page', id or url, start?, by?, length?, picture?, live?, others?, ask?}`: an id at a site or a plain https address, never HTML) · frame `title color` · scene `title` (a saved view: a named box, never drawn, never numbered, left out of selection, bounds and findSpace; read them with `scenesOf(board)`, and skip types where `isDrawn(type)` is false).

## HTTP
`GET /api/state` `{board, sessions, stats, jobs, ai, feeds, sources, settings, setup, update, memory, macApps}` · `GET /api/events` SSE `board` `sessions` `job` `feed` `sources` `settings` `setup` `update` `memory` · `POST /api/memory {do: add|forget|remove|clear|on|off, text|id}` · `POST /api/apps/open {name}` starts an app of this Mac, only by a name in `macApps` · `POST /api/feeds/refresh {ids}` (none means all) → `{count, names}` · `POST /api/sources/look` · `POST /api/feeds/ask {id, name, values}` fills the gaps of a feed (a city typed in a drawing) and reads it · `POST /api/saved {id, saved}` keeps what a mini-app holds, not an undo step · `POST /api/ready {name, at, of?, saved?, title?}` adds a ready-made drawing (`session-steps` needs `of`, `table` needs `saved`) · `POST /api/visual-height {id, visualId, h}` · `POST /api/visual-problem {id, visualId, message, blank}` a drawing stopped on a mistake or shows nothing · `POST /api/ops {ops,label,origin,said?}` → `{rev,applied}` (`said` = the words of a quick command, for the conversation) · `POST /api/undo|redo` → `{ok,say}` (undo while Claude is drawing stops that drawing and takes it back, unless the person changed something since it began) · `GET /api/sessions/:id` SessionDetail · `POST /api/ai {prompt, targets?:[itemId], selection?:[itemId], viewport?:{x,y,w,h,scale,clear:{x,y,w,h}}, unclear?, heard?:[text], model?}` → Job (`heard` = it was spoken, and this is what else it could have been; `clear` = the part no panel or bar covers; `unclear` = the page took it for a command and got only half of it, so the short instruction is tried first) · `POST /api/ai/:id/cancel` · `GET /visual/:visualId?theme=day|night` · `POST /api/video {url|find|newest|screen, at?}` puts a video card on the board and looks for the video behind it, `POST /api/video/again {id}` looks once more · `GET /video/:itemId/player` the page its player is on, `/file` `/part` `/picture` the bytes of a public one · `POST /api/assets` (raw image) → `{assetId}` · `GET /api/skydive` `{instructions}` · `GET|POST /api/settings {asksPerHour}` · `POST /api/setup {id, do, text?}`, `POST /api/update {do}`, `POST /api/sessions/open {id?}`, `POST /api/share {}` (below).

## A. `createSessions({claudeDir, cacheDir})`
Returns `{ start(): Promise, stop(), list(): SessionSummary[], detail(id): Promise<SessionDetail|null>, stats(): Stats, on('change', fn) }`.

SessionSummary: `{ id, title, project, cwd, branch|null, state:'working'|'waiting'|'idle'|'ended', live, entrypoint, startedAt, updatedAt, model|null, lastPrompt|null, lastReply|null, now:{tool, detail, since}|null, prompts, toolCalls, topTools:[{name,count}] (max 5), filesTouched, tokens:{input,output,cacheRead,cacheWrite}, contextTokens|null, compactions, costUSD|null, linesAdded|null, linesRemoved|null, subagents:{total,running}, prs:[{number,url,repo}], errors, activity:number[60], activityEndsAt }`. Times are epoch ms. `activity` is tool calls plus messages per minute over the last 60 minutes, oldest first, relative to `activityEndsAt`. `waiting` means Claude is blocked on the person (a question or a permission).

SessionDetail = summary plus `{ agents:[{id,title,type,model|null,state:'working'|'done',startedAt,updatedAt,toolCalls,outputTokens}], timeline:[{at, kind:'prompt'|'reply'|'tool'|'agent'|'compact'|'error', text, tool?}] (latest 80, oldest first), files:[{path,edits}] (max 30), resumeCommand }`.

Stats: `{ today:{sessions,prompts,toolCalls,outputTokens}, days:[{date:'YYYY-MM-DD',sessions,prompts,toolCalls,outputTokens}] (last 14 local days, zero-filled), projects:[{project,cwd,sessions,prompts,toolCalls,outputTokens,costUSD|null}] , models:[{model,messages,outputTokens}], tools:[{name,count}] (max 12) }`.

## B. `createAI({store, sessions, dataDir, broadcast, port})`
Returns `{ start(request): Job, cancel(id), jobs(): Job[], info(): {available, reason?, models:[{id,label}], defaultModel}, serveVisual(visualId, searchParams, res), stop() }`.
Job: `{ id, prompt, state:'thinking'|'drawing'|'done'|'failed'|'cancelled', say, error?, at:{x,y,w,h}|null, startedAt, endedAt?, items:[itemId], written:number, changed?, rev? }`, broadcast as SSE `job` on each change (at most 5 a second). `changed` says that something on the board changed, also when nothing was drawn; `rev` is the change that Undo takes back.
**It checks its own work.** When a feed fails, stays empty or has gaps, the script stops, or the drawing shows nothing, Claude gets at most two more turns to repair that drawing in place, in the same undo step, and never once the person has gone on about it. What cannot be had is said; "Done" is only for what is done.
**It remembers** the last six exchanges, in memory only: the person's own words and what was done, never what a window or a page said. One Claude waits ahead, and costs nothing until it is asked.
Runs the local `claude` CLI headless: `claude -p --output-format stream-json --include-partial-messages --verbose --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --system-prompt ... --model ...`, prompt on stdin, cwd = an empty folder in dataDir.

## Data from other apps: `createFeeds({store, dataDir, broadcast, watched, cleanEnv})`
A drawing asks with `<feed name="inbox" from="gmail">what to get, then a JSON shape</feed>` and reads it with `manifest.onFeed('inbox', (data, {at}) => {})`. The server keeps the answer in `feeds.json` (mode 600) under a key made of the source, the question and the shape, so equal questions share one answer. Value: `{state:'loading'|'ready'|'failed', data, at, error, name}`; the last good data stays when a later read fails.

Rules that must hold:
- **The model that draws never sees the data**, and the model that reads never sees the board. Words in an email can reach neither the board's tools nor other apps.
- **Reading only.** A reader gets one app's reading tools (`APPS`, or `reads()` for an app nobody has looked at yet). Every other tool is passed to `--disallowedTools`.
- **A drawing gets only the feeds it named**, inside a frame with no network.
- `LOCAL` sources cost nothing and are read again on their own while a page is open. The rest use the person's Claude plan: only when made, on refresh, or at an interval they asked for (15 minutes or more).
- **Two sources are the board's own.** `from="session" session="2"` is the record of what sessions did (below). `from="board" item="8"` is what a table or a mini-app keeps, live and free.
- **A gap** such as `{city}` in the question is filled by `manifest.ask(name, {city})`. A drawing with a gap in a web feed gets no session data and no app data (`asksOut` in ops.js), because what is typed there leaves the Mac. Twitch names count the same.
- **`from="screen"`** is what another app shows: `<feed name="orders" from="screen" app="Helium" open="https://…">question and shape</feed>`. `app/Reader.swift` (Manifest Reader, its own small app, so the permission stays valid when the board changes) opens the app, walks its window with the Accessibility API and hands over a tree. `server/screen.mjs` turns it into lines, takes out secrets and numbers what can be pressed. A Claude with no tools answers, or names one step (`stepIn`: press, type in a search box, scroll, wait), at most `STEPS` times; `lookUp` in feeds.mjs runs the loop, remembers the way and goes back. It is off until the person presses Turn on (`screen.json`), and macOS then asks them; nothing may work around that. **What may be pressed is decided in the reader** (`mayPress`, `mayType`), never by the model: anything that sends, buys, changes, joins or deletes, links to another site, tick boxes and nameless buttons are not even offered. A button needs a leading word from `leads`; a word that does something goes in `acts` or `both`, and a control nobody knows is refused. It moves no mouse and sends no keys, and has no gaps and no interval. Unless it is live (below), it is read only when made or refreshed, and never when a board opens. `pageOf` decides which addresses may be opened. Password boxes, password managers and private windows are left out in the reader itself. Change `app/Reader.swift` only when you must: a new build has to be allowed again. macOS keeps the fingerprint of the first build it sees under an id, so never open a test build of the reader under `local.manifest.reader`: the switch in System Settings then belongs to that build, looks on, and does nothing for the real one until it is removed with the minus button.
- **Live** (`live="true"` on a feed from `screen` or `web`): learn once, then check for free. Claude finds the way and answers once, and writes a recipe: plain data that gets the same answer out of the same text. `server/live.mjs` keeps a recipe only when it gives Claude's answer again, and code from Claude is never run. After that the board reads the text itself, about every second for an app (`watch` in the reader, one process for each app, ended by its lease) and about every half minute for a public web page, and asks Claude again only when the recipe no longer fits. How often the board asks Claude by itself is the person's choice in Settings (`asksPerHour`, none by default; `held` and `spend` in feeds.mjs). With a limit the first half goes as it comes and the rest is spread over the hour, longest waiting first, so one drawing cannot take it all; a drawing that waits says why. What the person asks for or refreshes never waits and is not counted. Without a limit there is only a pace (`RESTS` in live.mjs, `LOOKS_AGAIN` in feeds.mjs): never for a page that did not change, a minute between two questions about one drawing, and up to 5 minutes, or 15 for a web search, while nothing new comes of it. When the plan is used up nothing is asked until it starts again (`usedUp`), except what the person asks for or refreshes. The value carries `live: {state:'on'|'away'|'slow'|'off', every, note}`. The card always says which it is and has a Stop button. Never say "live" when it is not. While it is live the app stays on that page; when the person moves it elsewhere the state is `away`, and the board goes back only after that app has not been in front for a minute, or a minute after it began to look again.
- `POST /api/screen/on|off|check|settings`, and `POST /api/twitch/pins {said, at}`, which puts the channels pinned in the browser into the Twitch list. That goes through the server, because a drawing that asks Twitch may not hold private data.
- No passwords, tokens or keychain items are read. Plan usage comes from `claude -p /usage` and from `codex app-server`.

## Nobody types a command: Settings and pop-ups
The person's rule: whatever Manifest or its user needs is a button, a pop-up or a setting. Words on screen never name a command to type.
- `server/setup.mjs` knows what this Mac still needs (`claude`, `github`) and gets it. State: `{list:[{id, name, about, needed, state, say, actions:[{do, name, main?, ask?}], code, paste}], pop:{id, at}|null}`. When something the person asked for fails for want of one of them, the server calls `needs(id)` and the page opens the pop-up on it.
- `server/update.mjs` works from its own clone in `<DATA> tools/source`, never in a folder of the person's. State: `{state:'off'|'current'|'checking'|'ready'|'working'|'failed'|'done', say, version, news, step, steps, details, checkedAt}`. It starts `scripts/install.sh`, which goes on when the app closes.
- `server/share.mjs` makes Manifest.zip to give to somebody: the app only.
- The page only names what to do. Every command, address and path is written in the board's own code. Downloads come over https from the maker's own address, are checked against the maker's checksum where there is one, and are put in place with one rename. Nothing is installed, signed in or out, or replaced unless the person pressed a button for exactly that. No token, code or email address is kept, printed or broadcast beyond its use.
- `<DATA> tools/bin` and `<DATA> tools/node/bin` are on the PATH of the server and of the app.

## What sessions did: `server/work.mjs`
`sessions.work(of)` reads the session's own log into requests: what was asked, the actions in plain words, the last reply, and how it ended. `of` is a session id, several, `today`, `yesterday` or `week`. Without Claude that is already shown, in the person's own words. With Claude the record is worded into steps, and these rules hold:
- A step names the requests it rests on. Times and proof come from the record, never from the model, and a step that rests on nothing is dropped.
- `hide()` takes out keys, tokens and passwords before anything is sent.
- The answer is kept until the session changes. It is read again only when it is made or refreshed.

## Visual runtime (inside each visual's iframe, `sandbox="allow-scripts"`)
`window.manifest = { sessions, stats, theme, onData(fn) /* called now and on every update */, onFeed(name, fn), ask(name, values), saved, onSaved(fn), save(value), sheet(el, {start, onChange}), steps(el, {rows}), openSession(id), fmt:{number, tokens, money, ago, duration} }`. The page posts `{type:'manifest:data', sessions, stats, now, feeds}` after the frame posts `{type:'manifest:ready'}`, then on every sessions event. The frame may post `manifest:open-session` `{id}`, `manifest:save` `{value}` and `manifest:ask` `{name, values}`. The page checks `event.source` is one of its own visual frames and ignores anything else. CSS custom properties from tokens.css are available in the visual.

## C. `createBoard({ root, client, renderers, onOpen, onStatus })`
`renderers` maps an item type to `{ mount(el, item), update(el, item), unmount?(el) }` for session and agent; the board draws the rest. Returns `{ setTool(name), tool, zoomIn(), zoomOut(), zoomTo(scale), fit(ids?), reveal(ids), select(ids), selection:string[], viewport():{x,y,w,h,scale,clear}, on('selection'|'viewport'|'tool', fn), refresh(type) /* re-run update on items of a type */, duplicate(), removeSelected(), editText(id) }`.
Tools: `select hand note text box ellipse diamond arrow pen frame`.
`onOpen(item)` fires when a session or agent card is opened. `onStatus(text)` shows a line above the command bar.

## D. `createSessionViews({ client, onOpen, onStatus })`
Returns `{ renderers:{session, agent}, renderDetail(panel, sessionId), renderList(panel, { onReveal(sessionId), filter? }), tally(root, onPick(state)), refresh() }`.

## E. `createCommand({ root, client, board, openSession, openPanel, onStatus })`
Returns `{ focus(), run(text), status(text, tone?:'info'|'problem') }`. `parse(text, { board, selection, sessions, viewport })` is pure and exported from `web/js/command/parse.js`. `renderSkydive(panel)` is exported from `web/js/command/skydive.js`.

## Videos: `server/video.mjs`
Finds the one somebody means (a link, words to search for, a channel's newest, what is open in the browser) without Claude. The site's own player runs on `/video/:id/player`, a page that may frame that one site and nothing else; the board frames only that page. A file is passed along with nothing kept, and only from addresses on the public internet: every redirect and every looked-up address is checked. What a site plays only on its own pages stays there, and the card opens it in the browser. Whether something plays is a matter of one page and never saved, so nothing starts by itself. `quiet(true)` from `web/js/board/video.js` silences every player while the board listens.

## Apps in cards: `app/Apps.swift` and `web/js/board/apps.js`
"Open Gmail" adds a card with `app: {mac: 'Helium', url}`: a small window of the person's own browser, without tabs and address bar, that lies over the card and closes with it (`app/Windows.swift`, `app/Neighbours.swift`). Where no such browser is known, or the setting `sites` is `'board'`, it is a page with sign-ins of its own, and the rest here is about that one: an item of type `app` with `app: {url}`, a plain https address out on the internet (`webAddress` in `sites.js`; the server checks it again, and so does the Mac app). The page runs in a web view of its own that the Mac app lays over the card: most sites let nobody frame them, and macOS lets no app show another app's window inside its own. So an app without a website opens in its own window.
- Page to app, `webkit.messageHandlers.apps`: `{do:'lay', apps:[{id, url, show, use, x, y, w, h, z, holes}]}` whenever something changed. The list is every page that is kept; one that is missing is closed. `z` is the board's zoom, `holes` `[x, y, w, h, radius]` are what lies over the page, in the page's own corner. Also `{do:'back'|'reload'|'shot', id}` and `{do:'quiet', on}` while the board listens.
- App to page, `window.manifestApps`: `{type:'page', id, title, url, back}`, `{type:'shot', id, src}` a picture for while the page is hidden (zooming, a pop-up, far away), `{type:'failed', id, why}`.
- A page takes the pointer and the keys only while it is in use. At most 8 run at a time.
- Kept apart from the board: cookies of its own, no message handlers, no address on this Mac or the home network, no other scheme than https, no camera. Pictures stay in the window and are never saved or sent to Claude, who knows only the name and the site.
- Claude may open a known name or a bare site with `<do>`, never an address with a path, a question or an unknown part in front: that could carry something out.

## Memory: `server/memory.mjs`
`memory.json` beside the board (mode 600): up to 100 facts and the last 400 requests. Facts go with every request to Claude, older requests only when they are about the same thing. Claude adds and drops facts with `<remember>` and `<forget>`. Passwords, card numbers and keys are refused. Settings shows all of it, and can switch it off or empty it.

## Talking: `app/Voice.swift` and `web/js/voice.js`
The Mac app turns sound into words and passes them on as they change; the page decides when a sentence is over (`PACE`), what it corrects, and runs it like a typed command. The first half of `voice.js` is pure and tested without a microphone. Every sentence comes with what else it could have been (`others`): `likeliest` takes the one that the board understands when the first makes no sense, never to take something off that was not asked for, and Claude gets all of them. What the person puts right with Correct is learned (`lesson`), a few words at a time, in the page's own storage on this Mac. The microphone is on only while the page shows that it is and keeps answering: hiding, covering or leaving the window turns it off. Sound leaves the Mac only when the person chose that.

**Better listening** is off until the person gets it in Settings. `server/ear.mjs` (`POST /api/ear {do: get|cancel|on|off|delete}`, SSE `ear` `{there, state: none|getting|on|off, done, mb, say}`) fetches one pinned release of whisper.cpp and its model into `<DATA> tools/ear`, each checked against its SHA-256; an empty file `off` there switches it off. `app/Second.swift` starts `Contents/Helpers/Manifest Ear` (`app/Ear.c`) when the board listens and ends it after three idle minutes. When a recognition is over, its sound goes there from memory, never over a file, and `heard` waits up to 2.5 s for it and carries it as `again`. `better` in `voice.js` chooses, and the other one stays in `others`. A new release of whisper.cpp needs its checksum, the names in `Second.swift` and the structs in `Ear.c` changed together.

## Running your own copy
`PORT=4851 DATA_DIR=<a scratch folder> node server/main.mjs` from the project root. Never test on 4848 or in `~/Library/Application Support/Manifest`: that is the person's own board.
