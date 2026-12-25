// Does the board do what somebody means? Sentences as people say them, checked by what is on the board afterwards and not by the words of the answer:
// what it does at once, what has to go to Claude, and what is a wish for a drawing although it sounds like a command.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, boxOf, emptyBoard, numbered } from '../web/js/shared/ops.js';
import { withContents } from '../web/js/shared/place.js';
import { boxesOf, parseAll, remember, touched } from '../web/js/command/parse.js';

const SESSIONS = [{ id: 's1', title: 'Fix the parser', project: 'manifest', branch: 'main', state: 'working', live: true, subagents: { total: 3, running: 1 } }, { id: 's2', title: 'Billing export', project: 'shop', branch: 'csv', state: 'waiting', live: true, subagents: { total: 0, running: 0 } }];
const SOURCES = [{ id: 'screen', name: 'All your apps', state: 'ready' }, { id: 'web', name: 'The web', state: 'ready' }, { id: 'twitch', name: 'Twitch', state: 'ready' }];
const VIEW = { x: 0, y: 0, w: 1440, h: 900, scale: 1 };
/** 1 usage, 2 twitch and 3 what needs me in a row; below them 4 tool calls, 5 a session, 6 a note and 7 a red note; 8 more tool calls under 4; 9 the empty frame Ideas; an arrow from 6 to 7. */
function made() {
  const b = emptyBoard(); let at = 0; const add = (item) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + (at += 1), ...item } }]);
  add({ id: 'u', type: 'visual', visualId: 'v1', title: 'AI plan usage', x: 0, y: 0, w: 560, h: 560 }); add({ id: 't', type: 'visual', visualId: 'v2', title: 'Live on Twitch', x: 640, y: 0, w: 480, h: 520 });
  add({ id: 'q', type: 'visual', visualId: 'v3', title: 'What needs me', x: 1200, y: 0, w: 520, h: 440 }); add({ id: 'k', type: 'visual', visualId: 'v4', title: 'Tool calls by day', x: 0, y: 640, w: 560, h: 420 });
  add({ id: 's', type: 'session', sessionId: 's1', x: 640, y: 640 }); add({ id: 'n1', type: 'note', text: 'Call the bank about billing', x: 1200, y: 640 }); add({ id: 'n2', type: 'note', text: 'Ship on Friday', color: 'red', x: 1500, y: 640 });
  add({ id: 'k2', type: 'visual', visualId: 'v5', title: 'Tool calls by day', x: 0, y: 1140, w: 560, h: 420 }); add({ id: 'f', type: 'frame', title: 'Ideas', x: 1160, y: 900, w: 700, h: 500 }); add({ id: 'ar', type: 'arrow', from: { id: 'n1' }, to: { id: 'n2' } });
  return b;
}
const FIRST = made(); const ID = Object.fromEntries(numbered(FIRST).map((i) => [i.n, i.id]));

/** A board somebody talks to: it keeps what the page keeps between two sentences. */
class Desk {
  constructor(pick = []) { this.b = made(); this.old = []; this.redo = []; this.recent = []; this.last = null; this.places = {}; this.selection = pick.map((n) => ID[n]); this.heard = []; }
  undo() { if (this.old.length) this.b = this.old.pop(); this.recent = []; }
  say(text) {
    const steps = parseAll(text, { board: structuredClone(this.b), selection: this.selection, recent: this.recent, last: this.last, places: this.places, sessions: SESSIONS, sources: SOURCES, viewport: VIEW }); this.heard = [];
    for (const s of steps) {
      this.heard.push(s); if (s.kind === 'ai') { this.last = { kind: 'ai', text, ids: [], changes: [] }; continue; } if (s.kind === 'problem') continue; const was = boxesOf(touched(s), this.b);
      if (s.action === 'instead') { const about = this.recent; if (this.last?.kind === 'ops') this.undo(); this.last = null; this.recent = about.filter((id) => this.b.items[id]); const kept = this.heard; this.say(s.args.text); this.heard = [...kept, ...this.heard]; continue; }
      if (s.kind === 'ops') { this.old.push(structuredClone(this.b)); Object.assign(this.places, boxesOf(s.ops.filter((o) => o.op === 'update' && (o.patch.x !== undefined || o.patch.y !== undefined)).map((o) => o.id), this.b)); applyOps(this.b, s.ops); } else if (s.action === 'undo') for (let i = 0; i < s.args.times; i += 1) this.undo(); else if (s.action === 'select') this.selection = s.args.ids || [];
      const about = touched(s); if (about.length) this.recent = about; if (s.action !== 'say') this.last = { ...remember(s, text, was, this.b), changes: [1] };
    }
    return this;
  }
  box(n) { const item = this.b.items[ID[n]]; assert.ok(item, `${n} is still there`); return boxOf(this.b, item); }
  get said() { return this.heard.map((s) => s.say).join(' '); }
  get kinds() { return this.heard.map((s) => s.kind).join(' '); }
}

/* ---- What to look for. Each takes the board as it is now, and `was`, the one before the sentence. ---- */
const was = (n) => boxOf(FIRST, FIRST.items[ID[n]]);
const EDGE = { left: (a, t) => t.x - a.x - a.w, right: (a, t) => a.x - t.x - t.w, top: (a, t) => t.y - a.y - a.h, bottom: (a, t) => a.y - t.y - t.h };
const facing = (a, t, side) => (side === 'left' || side === 'right' ? a.y < t.y + t.h && a.y + a.h > t.y : a.x < t.x + t.w && a.x + a.w > t.x);
const overlap = (a, t) => a.x < t.x + t.w && a.x + a.w > t.x && a.y < t.y + t.h && a.y + a.h > t.y;
const apart = (a, t) => Math.hypot(Math.max(0, t.x - a.x - a.w, a.x - t.x - t.w), Math.max(0, t.y - a.y - a.h, a.y - t.y - t.h));
/** a stands on that side of t (any side when none is named), this far off at most. */
const by = (a, t, side, most) => (d) => { const ok = (side ? [side] : Object.keys(EDGE)).some((s) => facing(d.box(a), d.box(t), s) && EDGE[s](d.box(a), d.box(t)) >= -0.5 && EDGE[s](d.box(a), d.box(t)) <= most); assert.ok(ok, `${a} is ${side || 'right'} by ${t}: ${JSON.stringify([d.box(a), d.box(t)])}`); };
const touches = (a, t, side) => by(a, t, side, 0.5); const near = (a, t, side) => by(a, t, side, 60);
const still = (...list) => (d) => { for (const n of list) assert.deepEqual(d.box(n), was(n), `${n} stayed where it was`); };
const over = (a, t) => (d) => assert.ok(overlap(d.box(a), d.box(t)), `${a} lies over ${t}`);
const held = (...list) => (d) => { for (const n of list) assert.ok(withContents(d.b, [ID[9]]).includes(ID[n]), `${n} is in the frame`); };
const free = (a) => (d) => { for (const i of numbered(d.b)) if (i.id !== ID[a] && i.type !== 'frame') assert.ok(!overlap(d.box(a), boxOf(d.b, i)), `${a} covers ${i.n}`); };
const size = (n, w, h) => (d) => { const [a, b] = [d.box(n), was(n)]; const good = (v, old, want) => (want === '+' ? v > old + 1 : want === '-' ? v < old - 1 : want === '=' ? Math.abs(v - old) < 1 : want === undefined || Math.abs(v - want) <= 12); assert.ok(good(a.w, b.w, w) && good(a.h, b.h, h), `${n} is ${a.w}x${a.h}, was ${b.w}x${b.h}, not ${w} ${h}`); };
const went = (n, way) => (d) => { const [a, b] = [d.box(n), was(n)]; assert.ok({ left: a.x < b.x, right: a.x > b.x, up: a.y < b.y, down: a.y > b.y }[way], `${n} went ${way}: ${JSON.stringify([b, a])}`); };
const gone = (...list) => (d) => { const left = numbered(FIRST).filter((i) => !d.b.items[i.id]).map((i) => i.n); assert.deepEqual(left, list); };
const color = (n, c) => (d) => assert.equal(d.b.items[ID[n]].color, c);
const shows = (...list) => (d) => { const s = d.heard.at(-1); assert.equal(s.kind, 'view'); assert.deepEqual([...(s.args.ids || [])].map((id) => d.b.items[id].n).sort(), list, d.said); };
const answers = (re, ...list) => (d) => { shows(...list)(d); assert.match(d.said, re); assert.equal(d.old.length, 0, 'nothing on the board changed'); };
const edge = (n, side) => (d) => { const a = d.box(n); const at = { left: a.x, right: VIEW.w - a.x - a.w, top: a.y, bottom: VIEW.h - a.y - a.h }[side]; assert.ok(at >= 0 && at <= 160, `${n} is at the ${side} of the screen: ${JSON.stringify(a)}`); };
const all = (...checks) => (d) => checks.forEach((c) => c(d));
const each = (kind, rows) => { for (const [text, check, pick] of rows) test(`${kind}: ${text}`, () => { const d = new Desk(pick); d.say(text); assert.doesNotMatch(d.kinds, /ai|problem/, `done at once: ${d.kinds} ${d.said}`); assert.doesNotMatch(d.said, /undefined|NaN|null/); check(d); }); };

each('against something', [
  ['move 8 to the border of 3', all(touches(8, 3), free(8), still(3))], ['hey, move eight to the border of three', all(touches(8, 3), still(3))], ['can you put 8 on the edge of 3', touches(8, 3)], ['move 8 to the right edge of 3', all(touches(8, 3, 'right'), still(3))], ['stick 8 to the left side of 3', all(by(8, 3, 'left', 60), still(3))],
  ['put 8 up against 3', touches(8, 3)], ['push 8 against the bottom of 3', all(touches(8, 3, 'bottom'), free(8), still(3))], ['snap 6 to 3', touches(6, 3)], ['dock 6 to the right of 3', by(6, 3, 'right', 60)], ['hang 6 below 3', by(6, 3, 'bottom', 60)],
  ['center 6 under 3', all(near(6, 3, 'bottom'), (d) => assert.ok(Math.abs(d.box(6).x + 110 - 1460) < 2))], ['put 6 halfway between 1 and 3', all((d) => assert.ok(d.box(6).x > d.box(1).x + 500 && d.box(6).x < d.box(3).x), free(6))], ['line 8 up with 3', all(still(3), (d) => assert.ok(d.box(8).y === d.box(3).y || d.box(8).x === d.box(3).x))],
  ['put 6 in the ideas frame', held(6)], ['move 8 closer to 3', all((d) => assert.ok(apart(d.box(8), d.box(3)) < apart(was(8), was(3))), still(3))], ['move 6 away from 3', (d) => assert.ok(apart(d.box(6), d.box(3)) > apart(was(6), was(3)))], ['i want 8 touching 3', touches(8, 3)], ['8 should be touching the left of 3', touches(8, 3, 'left')],
  ['bring 6 over to the boundary of 5', touches(6, 5)], ['attach 6 to the bottom of 4', touches(6, 4, 'bottom')], ['put 6 at the rim of 3', touches(6, 3)], ['move 6 to the top left corner of 3', all(still(3), (d) => assert.ok(Math.abs(d.box(6).x - 1200) <= 240 && Math.abs(d.box(6).y) <= 180))], ['put my twitch by the edge of the usage card', near(2, 1)], ['move 8 so it touches 3', touches(8, 3)],
]);
each('on the screen and the board', [
  ['move 8 to the right edge of the screen', all(edge(8, 'right'), free(8))], ['put 8 in the top left corner of the screen', all(edge(8, 'left'), edge(8, 'top'), free(8))], ['move 8 against the left wall', edge(8, 'left')], ['tuck 6 in the corner', (d) => assert.ok(['left', 'right'].some((s) => { try { edge(6, s)(d); return true; } catch { return false; } }))],
  ['move 6 to the border', free(6)], ['put 6 in the middle of the screen', (d) => assert.ok(Math.abs(d.box(6).x + 110 - 720) < 60)], ['move 8 to where there is room', free(8)], ['put 6 in an empty space', free(6)], ['put 6 somewhere free', free(6)], ['get 8 out of the way', all(free(8), (d) => assert.notDeepEqual(d.box(8), was(8)))],
  ['put 6 at the bottom of the board', (d) => assert.ok(d.box(6).y >= 1400)], ['drop 6 where i am looking', all(free(6), (d) => assert.ok(d.box(6).y < VIEW.h))],
]);
each('sized by something', [
  ['make 6 as wide as 3', size(6, 520, '=')], ['make 5 the same size as 4', size(5, 560, 420)], ['make 4 as tall as 1', size(4, '=', 560)], ['make 4 half as big as 3', size(4, '-', '-')], ['make 6 double the size of 7', size(6, 440, 320)], ['make 2 as big as the usage card', size(2, 560, 560)],
  ['stretch 5 to the edge of 3', all(touches(5, 3), size(5, undefined, '+'))], ['make 6 fill the gap between 5 and 3', free(6)], ['make 6 bigger', size(6, '+', '+')], ['make 3 wider', size(3, '+', '=')], ['make 3 a lot smaller', size(3, '-', '-')], ['make 6 fit inside 9', held(6)],
]);
each('named by where it is or what it is like', [
  ['zoom to the biggest', shows(1)], ['make the red one blue', color(7, 'cobalt')], ['move the note next to 7 up', went(6, 'up')], ['make the one below 1 smaller', all(size(4, '-', '-'), still(1))], ['make the ones on the left smaller', all(size(1, '-', '-'), size(4, '-', '-'))], ['remove the red one', gone(7)], ['remove the newest', gone(9)],
  ['move the red note next to 1', near(7, 1)], ['make the thing under 2 bigger', size(5, '+', '+')], ['make the bottom one wider', size(8, '+', '=')], ['select the notes on the right', shows(7)], ['make the biggest smaller', size(1, '-', '-')], ['make the red note bigger', all(size(7, '+', '+'), still(6))],
  ['move the note called ship on friday next to 1', near(7, 1)], ['make the second one bigger', size(2, '+', '+')], ['connect the red note to 5', (d) => assert.ok(Object.values(d.b.items).some((i) => i.type === 'arrow' && i.from.id === ID[7] && i.to.id === ID[5]))],
]);
each('several at once', [
  ['put the notes around 3', all(near(6, 3), near(7, 3), still(3))], ['surround 1 with the notes', all(near(6, 1), near(7, 1), still(1))], ['put 3 in the middle and the rest around it', all(still(3), free(3))], ['line up the notes under 3', all((d) => assert.equal(d.box(6).y, d.box(7).y), went(7, 'up'))], ['put the notes in the frame', held(6, 7)],
  ['stack the notes to the right of 3', (d) => assert.ok(d.box(6).x >= 1720 && d.box(7).x >= 1720 && d.box(6).x === d.box(7).x)], ['put all the notes together', (d) => assert.ok(apart(d.box(6), d.box(7)) <= 60)], ['spread the notes evenly along the bottom', all(edge(6, 'bottom'), edge(7, 'bottom'))], ['put a frame around the notes', (d) => assert.equal(Object.values(d.b.items).filter((i) => i.type === 'frame').length, 2)],
  ['put the drawings in a grid', all(free(1), free(8))], ['make 6 bigger and 7 smaller', all(size(6, '+', '+'), size(7, '-', '-'))], ['move 6 next to 1 and make it bigger', all(near(6, 1), size(6, '+', '+'))], ['remove 6 and move 7 next to 1', all(gone(6), near(7, 1))],
]);
each('heard as another word', [
  ['move ate to the boarder of tree', all(touches(8, 3), still(3))], ['move 8 to the boarder of 3', touches(8, 3)], ['put for next too five', near(4, 5)], ['move six two the right of won', by(6, 1, 'right', 60)], ['swap won and too', all((d) => assert.equal(d.box(2).x, 0), went(1, 'right'))], ['put ate under fore', near(8, 4, 'bottom')], ['zoom too five', shows(5)], ['move number ate to three', near(8, 3)], ['make sicks bigger', size(6, '+', '+')],
  ['connect won to for', (d) => assert.ok(Object.values(d.b.items).some((i) => i.type === 'arrow' && i.from.id === ID[1] && i.to.id === ID[4]))], ['uh make um number 6 bigger', size(6, '+', '+')], ['move 6 next to 2 no wait 1', near(6, 1)], ['MOVE 8 TO THE BORDER OF 3!!', touches(8, 3)], ['pls move 8 to teh border of 3', touches(8, 3)],
]);
each('how it looks', [
  ['make 6 green', color(6, 'green')], ['make it blue', color(6, 'cobalt'), [6]], ['put a red border around 6', (d) => assert.ok(Object.values(d.b.items).some((i) => i.type === 'frame' && i.color === 'red'))], ['highlight 7', shows(7)], ['make the notes green', all(color(6, 'green'), color(7, 'green'))],
]);
each('a question about the board', [
  ['what is next to 3', answers(/Twitch/, 2, 6, 7)], ['where is my twitch', answers(/2/, 2)], ['which one is the newest', answers(/8/, 8)], ['how many notes are there', answers(/2 notes/, 6, 7)], ['what is 4', answers(/Tool calls/, 4)], ["what's in the ideas frame", (d) => assert.match(d.said, /Nothing/)], ['which is the biggest', answers(/9/, 9)], ['where is 8', answers(/below 4/, 8)],
  ['how many things are on the board', answers(/9 things/, 1, 2, 3, 4, 5, 6, 7, 8, 9)], ['what is below 1', answers(/4/, 4, 5, 8)], ["what's selected", (d) => assert.match(d.said, /Nothing/)], ['what is selected', answers(/Ship on Friday/, 7), [7]], ['what is on the left', answers(/1.*4/, 1, 4)], ['what does 6 say', answers(/Call the bank/, 6)], ['what color is 7', answers(/red/, 7)],
  ['is 6 connected to 7', answers(/Yes/, 6, 7)], ['is 1 bigger than 6', answers(/Yes/, 1, 6)], ['is there a note about the bank', answers(/Yes/, 6)], ['how big is 3', answers(/520/, 3)],
]);

/* ---- One sentence after another ---- */
const talk = (name, lines, check) => test(`then: ${name}`, () => { const d = new Desk(); for (const line of lines) { d.say(line); assert.doesNotMatch(d.kinds, /ai|problem/, `${line}: ${d.kinds} ${d.said}`); } check(d); });
talk('it', ['move 6 next to 1', 'and make it bigger'], all(size(6, '+', '+'), still(7)));
talk('the other side', ['dock 7 to the right of 3', 'no, the other side'], all(by(7, 3, 'left', 60), still(3)));
talk('the other side of what it touches', ['move 8 to the border of 3', 'no, the other side'], all(touches(8, 3, 'bottom'), still(3), free(8)));
talk('another side by name', ['move 6 next to 1', 'no, below'], by(6, 1, 'bottom', 60));
talk('another one to go to', ['move 6 next to 1', 'no, 7'], near(6, 7));
talk('another one to move', ['move 6 next to 5', 'not that one, 7'], all(near(7, 5), still(6)));
talk('another one, by its colour', ['make 6 bigger', 'no, the red one'], all(size(7, '+', '+'), still(6)));
talk('a bit further', ['move 6 to the left', 'a bit further'], (d) => assert.ok(d.box(6).x < new Desk().say('move 6 to the left').box(6).x));
talk('too far', ['move 6 to the left', 'too far'], (d) => assert.ok(d.box(6).x < was(6).x && d.box(6).x > new Desk().say('move 6 to the left').box(6).x));
talk('too big', ['make 3 bigger', 'too big'], (d) => assert.ok(d.box(3).w < new Desk().say('make 3 bigger').box(3).w && d.box(3).w > 520));
talk('again', ['make 6 bigger', 'again'], (d) => assert.ok(d.box(6).w > new Desk().say('make 6 bigger').box(6).w));
talk('back where it was', ['move 6 next to 1', 'put it back where it was'], still(6));
talk('no', ['make 6 green', 'no'], (d) => assert.notEqual(d.b.items[ID[6]].color, 'green'));
talk('a smaller choice', ['make the notes bigger', 'only 6'], all(size(6, '+', '+'), still(7)));
talk('another colour', ['make 6 blue', 'no, green'], color(6, 'green'));
talk('one more of them', ['make 6 green', 'and 7'], all(color(6, 'green'), color(7, 'green')));
talk('the same for another', ['make 3 bigger', 'same for 5'], all(size(3, '+', '+'), size(5, '+', '+')));
talk('the opposite', ['put 6 above 3', 'the opposite'], (d) => assert.ok(d.box(6).y > d.box(3).y));
talk('closer', ['move 6 next to 7', 'further away', 'closer'], near(6, 7));
talk('in and out of a frame', ['put the notes in the frame', 'no take them out again'], (d) => assert.ok(!withContents(d.b, [ID[9]]).includes(ID[6]) && d.b.items[ID[6]]));
talk('what an answer was about', ['which is the biggest drawing', 'make it smaller'], size(1, '-', '-'));
talk('where something is, then moving it', ['where is my twitch', 'put it under the usage'], near(2, 1, 'bottom'));
talk('a longer one', ['move 6 next to 1', 'no, the other side', 'make it bigger', 'make it green', 'too big'], all(color(6, 'green'), (d) => assert.ok(d.box(6).w < 275)));
talk('the wrong one was changed', ['make 6 bigger', 'not that one, 7'], all(size(7, '+', '+'), still(6)));
test('then: the other way round, after two things at once, is not half done', () => { const d = new Desk().say('make 6 bigger and 7 smaller').say('the other way round'); assert.equal(d.kinds, 'ai'); size(6, '+', '+')(d); size(7, '-', '-')(d); });
test('then: nobody can tell what "again" would take off', () => { const d = new Desk().say('remove 6').say('again'); gone(6)(d); assert.doesNotMatch(d.kinds, /ops/); });

/* ---- Not known here: Claude gets it, with what it is about. Never "say where". ---- */
const claude = (text, plates) => test(`for Claude: ${text}`, () => { const d = new Desk().say(text); assert.equal(d.kinds, 'ai', d.said); assert.equal(d.heard[0].prompt, text); assert.equal(d.old.length, 0); if (plates) assert.deepEqual(d.heard[0].targets.map((id) => FIRST.items[id].n).sort(), plates); });
for (const [text, plates] of [
  ['what does 3 say about me'], ['summarize 4', [4]], ['which of these is the most useful'], ['make 3 about my grades instead'], ['turn 4 into a pie chart', [4]], ['compare 1 and 4', [1, 4]], ['why is 4 so high'], ['make 3 prettier', [3]], ['explain 1', [1]], ['make 4 show only this week', [4]], ['arrange everything by topic'], ['flurb the 3'], ['make 8 match the vibe of 3', [3]],
  ['organize this like a newspaper'], ['put the important stuff first'], ['move the ones about work to the left'], ['clean up 3 so i can read it'], ['put 8 where it belongs'], ['make room for a big chart on the right'], ['give 3 a border', [3]], ['make 6 stand out'], ['draw a line around 6 and 7', [6, 7]], ['make the text in 6 bigger', [6]], ['remove the border of 3', [3]], ['circle 6', [6]], ['make 6 look like 7', [6, 7]],
  ['put the notes next to each other above 5', [5]], ['put 6 and 7 on either side of 3', [3, 6, 7]], ['have 8 sit flush with the right of 3'], ['is 6 next to 7'], ['what did i just move'], ['remove everything around 5'], ['remove the one below 3'], ['zoom to the one next to 2', [2]], ['select the leftmost'], ['move the top one down'], ['make tent bigger'], ['make the biggest red', [1]],
  ['sort my notes by how urgent they are'], ['put 6 in the best place'], ['make 1 look more like a dashboard', [1]], ['merge 6 and 7 into one note'], ['split 6 into two notes', [6]], ['add the total to 4', [4]], ['translate 6 to french', [6]], ['make 2 only show who i follow'], ['make the note below 3 bigger'], ['move whatever is least important away'], ['line everything up like a calendar'], ['make 3 easier on the eyes'], ['connect the things that belong together'],
  ['rewrite 6 so it sounds nicer', [6]], ['what should i do first'], ['make 7 less angry'], ['fix 4', [4]], ['add a legend to 4', [4]], ['make 1 and 4 use the same colors'], ['what changed since yesterday'], ['make the chart in 4 go sideways'], ['turn 7 into a green note', [7]], ['turn 6 into a checklist', [6]],
]) claude(text, plates);
test('for when Claude cannot be asked there are words, and they never blame the person', () => { for (const text of ['remove the one below 3', 'zoom to the one next to 2', 'select the leftmost']) { const [step] = new Desk().say(text).heard; assert.ok(step.otherwise, text); assert.doesNotMatch(step.otherwise, /did(?:n't| not) understand|invalid|error/i); } });

/* ---- A wish for a drawing is no command, however much it sounds like one, and it is not about a card that happens to be the biggest ---- */
for (const text of [
  'draw a border around France', 'make a table with the edge cases', 'draw the edge of a cliff', 'show me the corner kick stats from last night', 'draw a circle of fifths', 'make a list of the top right wingers', 'draw a map of the left bank in Paris', 'show the space between the planets', 'make a timeline of the border wall', 'what is the biggest country', 'how many notes are in an octave', 'where is my package',
  'which one is the newest iphone', 'what is next to the sun', 'chart how wide rivers are', 'draw the middle ages', 'make a diagram of how a frame of a house stands', 'draw the biggest animals side by side', 'make a table of screen sizes', 'draw what happens at the edge of space', 'make a corner shop price list', 'show me the tallest building in the world', 'draw a house next to a river', 'make a chart of the smallest countries',
  'draw a cat on top of a car', 'show me how to move a couch around a corner', 'make a floor plan with the bed against the wall', 'draw the solar system with the sun in the middle', 'list the newest movies', 'make a seating chart with two people between the doors', 'draw a bridge between two cliffs', 'show the widest rivers', 'make a poster with a red border', 'draw a tree with a bird above it',
  'make a map of what is near me', 'draw a stack of books', 'show me the top songs right now', 'make a grid of dog breeds', 'draw a line of ants', 'make a graph of the lowest temperatures', 'show the closest stars to earth', 'draw how a car turns left',
]) test(`a wish: ${text}`, () => { const d = new Desk().say(text); assert.equal(d.kinds, 'ai', d.said); assert.deepEqual(d.heard[0].targets, [], 'it points at nothing that is here'); assert.equal(d.old.length, 0); });
test('a note keeps its words, even when they are a command', () => { const d = new Desk().say('add a note that says move 8 to the border of 3'); assert.equal(d.kinds, 'ops'); still(8)(d); assert.ok(Object.values(d.b.items).some((i) => i.text === 'move 8 to the border of 3')); });
test('nothing is ever taken off on a guess', () => { for (const text of ['remove the one below 3', 'remove everything around 5', 'remove ate', 'delete the small one', 'get rid of the thing next to 2', 'remove the boring ones', 'delete the leftmost']) { const d = new Desk().say(text); assert.equal(numbered(d.b).length, 9, `${text}: ${d.said}`); } });
test('what is not there is said, not guessed', () => { for (const text of ['move 12 to the border of 3', 'make 40 bigger', 'zoom to 15']) { const d = new Desk().say(text); assert.equal(d.kinds, 'problem', text); assert.match(d.said, /12|40|15/); } });
