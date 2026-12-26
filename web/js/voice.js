// Talking to the board. The Mac app listens (app/Voice.swift) and sends the words as they come. Here it is decided when a sentence is over, what it
// corrects and when its turn is. Then it goes the same way as a typed command. The first half is pure, no DOM.
import { icon } from './shared/icons.js';
import { numbered, scenesOf } from './shared/ops.js';
import { yesOrNo } from './command/hands.js';
import { BOARD_COLOR, numbersIn, straighten, stripLead, stripTail, wordToNumber } from './command/words.js';

/** Every time that decides how talking feels, in milliseconds. A pause counts from the last new word on screen, which is about 200 after it was said. */
export const PACE = {
  quick: 600, // a short command that is complete: "zoom out", "connect 3 to 5"
  usual: 900, // a longer one, and one that takes something away
  careful: 1300, // a note, a name, a drawing, clearing a lot: often there is more to come
  unsure: 2400, // it stops in the middle: "connect 3 to"
  give: 9000, // after this an unfinished sentence is put aside
  ahead: 280, // so long before the end the Mac is asked for its last word, which is better than its first guess
  grace: 200, // and so long after the end it is still waited for
  second: 2000, // or so long when the Mac listens to the sentence a second time, with more care
  hush: 300, // the room has to be quiet at least this long
  most: 2, // but a noisy room can stretch a pause only this many times
  last: 1200, // how long the last words may take after Stop
  lastSecond: 2700, // and with a second look
  again: 700, // new words that do not follow on the old ones, after a pause this long, are the next words and not a second guess
  recent: 30000, // "no, I meant 4" is about a sentence no older than this
  breath: 2500, // words this soon after the end still belong to the sentence, when Claude is only just working on it
  regret: 12000, // and "never mind" takes back one no older than this
};

/** How much longer than that it waits, as chosen in Settings. A pause to think is longer than one between two commands. */
export const PAUSES = { short: 1, normal: 1.6, long: 2.6 };

/* ---- What was heard ---- */
export const wordsIn = (text) => String(text || '').trim().split(/\s+/).filter(Boolean);
/** The words as they count when two hearings are compared: no capitals or commas, "twenty three" is "23". `upto` is where the next one starts. */
function keys(text) {
  const all = wordsIn(text); const out = [];
  for (let i = 0; i < all.length; i += 1) {
    const pair = all[i + 1] && wordToNumber(`${all[i]} ${all[i + 1]}`); const one = wordToNumber(all[i]);
    if (Number.isInteger(pair)) { out.push({ key: String(pair), upto: i + 2 }); i += 1; } else { const key = one === null ? all[i].toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') : String(one); if (key) out.push({ key, upto: i + 1 }); }
  }
  return out;
}
const sameWords = (a, b) => keys(a).map((k) => k.key).join(' ') === keys(b).map((k) => k.key).join(' ');
/** What comes after the words that were used already. A second look can have changed one of them. Null when the text does not begin with them at all. */
export function restOf(text, used) {
  const have = keys(text); const had = keys(used); if (!had.length) return wordsIn(text).join(' ');
  let row = [0, ...have.map((_, i) => i + 1)];
  for (const [a, { key }] of had.entries()) { const next = [a + 1]; have.forEach((h, b) => next.push(Math.min(row[b + 1] + 1, next[b] + 1, row[b] + (h.key === key ? 0 : 1)))); row = next; }
  let at = 0; row.forEach((off, i) => { if (off <= row[at]) at = i; }); // as many words as possible count as used: nothing may run twice
  return row[at] > had.length * 0.34 ? null : wordsIn(text).slice(at ? have[at - 1].upto : 0).join(' ');
}

// In silence and noise the larger model writes down what it knows from the end of films.
const MADE_UP = /^(?:(?:thank you|thanks)(?: (?:very|so) much)?(?: for (?:watching|listening))?|you|bye(?:[ -]bye)?|please subscribe|subtitles? by .*|the end)[\s.!]*$/i;
/** The same sound, heard by macOS (`text`) and by the larger model (`again`): the larger one counts, unless it has nothing, made
 * something up, went round in circles, or only says one of the `names` it was given, which is what it does when it hears next to nothing. */
export function better(text, again, others = [], names = []) {
  const words = String(again || '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]/g, ' ').trim().replace(/\s+/g, ' '); const first = String(text || '').trim();
  const said = keys(first).map((k) => k.key); const echo = names.some((name) => !USED.includes(name) && sameWords(name, words)) && !keys(words).some((k) => said.includes(k.key));
  if (!words || !first || echo || sameWords(words, first) || MADE_UP.test(words) || wordsIn(words).length > wordsIn(first).length * 3 + 6) return { text: first, others };
  return { text: words, others: [first, ...others] };
}

/**
 * The Mac recognises in runs: one after the other, each with its own number, whose text grows and changes until it is final. A sentence can lie in more
 * than one run, and a run can go on arriving after its sentence was carried out.
 */
export const silence = (past = 0) => ({ runs: [], past });
const whole = (r) => [r.kept, r.text].filter(Boolean).join(' ');
const unsaid = (r) => restOf(whole(r), r.used) ?? '';
export const sentenceOf = (ear) => ear.runs.map(unsaid).filter(Boolean).join(' ');
/** What the sentence could have been as well, likeliest first. One run at a time is read another way: two at once would only be guessing. */
export function othersOf(ear) {
  const now = sentenceOf(ear); const all = [];
  ear.runs.forEach((run, at) => { for (const text of run.others || []) { const said = ear.runs.map((r, i) => unsaid(i === at ? { ...r, text } : r)).filter(Boolean).join(' '); if (unsaid({ ...run, text }) && ![now, ...all].some((t) => sameWords(t, said))) all.push(said); } });
  return all.slice(0, 5);
}
/** `gap` is how long ago the words last changed. */
export function hear(ear, { run, text, others = [], final = false, gap = 0 }) {
  if (run <= ear.past) return ear;
  const runs = ear.runs.some((r) => r.id === run) ? ear.runs : [...ear.runs, { id: run, kept: '', text: '', used: '', closed: false, final: false }].sort((a, b) => a.id - b.id);
  const next = wordsIn(text).join(' ');
  return { ...ear, runs: runs.map((r) => {
    if (r.id !== run || r.final) return r;
    if (!next) return { ...r, final }; // it can end without a word more, and what it had stands
    // After a pause macOS may begin its text anew, with only the new words. What was there before is kept.
    if (!r.closed && !final && r.text && gap > PACE.again && restOf(next, r.text) === null && restOf(r.text, next) === null) return { ...r, kept: whole(r), text: next, others };
    const repeats = r.kept && restOf(next, r.kept) !== null && keys(next).length >= keys(r.kept).length;
    return { ...r, kept: repeats ? '' : r.kept, text: next, others, final };
  }) };
}
/** The sentence is over: these words are used, also when they come again. */
export function close(ear) {
  const runs = ear.runs.filter((r) => !r.final).slice(-3).map((r) => ({ ...r, used: whole(r), closed: true }));
  return { past: Math.max(ear.past, ...ear.runs.filter((r) => !runs.some((k) => k.id === r.id)).map((r) => r.id)), runs };
}
/** Tells talking from the hum of a room, whose loudness it learns. */
export function listenTo(room, level) { const floor = Math.min(0.6, room.floor + (level - room.floor) * (level < room.floor ? 0.4 : 0.01)); return { floor, loud: level > floor + 0.14 }; }

/* ---- When a sentence is over ---- */
const done = (step) => step.kind === 'ops' || step.kind === 'view' || step.tone === 'info';
const FREE = /\b(?:saying|says?|called|named|titled|labell?ed|reads?|rename|call it|note down)\b|:/i;
const ASKS = /^(?:what|who|which|where|when|why|how|is|are|does|did|was|were)(?:'s|'re)?\b/i;
const HANGS = /(?:^|[\s,.])(?:the|a|an|my|your|our|and|or|but|then|because|if|plus|except|except for|saying|called|named|titled|labell?ed|numbers?|u+h*m+|u+h+|er+m*|hm+|wait|sorry|i mean|i meant|make that|no)[\s,.]*$/i;
const LEANS = /\s(?:to|of|with|from|into|onto|between|than|next|as|near|behind|above|below|under|beside)[\s,.]*$/i;
const HALF = /^(?:make|turn|change|move|put|connect|link|join|rename|resize|colou?r|bring)(?: (?:the|note|box|number|item))* (\S+)$/i;
/** Whether it clearly stops in the middle: "connect 3 to", "make 1". "What is this connected to" does not. */
export const isOpen = (text) => { const words = stripLead(straighten(text)); return HANGS.test(text) || (LEANS.test(text) && !ASKS.test(words)) || wordToNumber(words.replace(/[\s,.]+$/, '').match(HALF)?.[1] || '') !== null; };
const ALIKE = { to: 2, too: 2, for: 4, fore: 4, won: 1, ate: 8, tree: 3, free: 3 };
/** The Mac may write "remove to" for "remove two". Behind these words only a number makes sense. */
export const alike = (text, read) => { const m = text.match(/^(.*\b(?:remove|delete|erase|select|duplicate|copy|refresh)) (to|too|for|fore|won|ate|tree|free)[\s,.!?]*$/i); return !m || FREE.test(text) || read(text).every(done) ? text : `${m[1]} ${ALIKE[m[2].toLowerCase()]}`; };
const taken = (steps) => steps.reduce((n, s) => n + (s.ops || []).reduce((m, o) => m + (o.op === 'remove' ? (o.ids || [o.id]).length : 0), 0), 0);
/** `read` says what the board makes of the words: the steps of parseAll. */
export function pauseFor(text, read) {
  if (ending(text)) return PACE.quick;
  if (isOpen(text)) return PACE.unsure;
  const steps = read(text); const count = wordsIn(text).length;
  if (!steps.every(done)) return count < 3 ? PACE.unsure : PACE.careful;
  const blank = steps.some((s) => s.ops?.some((o) => o.op === 'add' && o.item.type === 'note' && !o.item.text)); // "add a note", and then what it says
  if (FREE.test(text) || blank || taken(steps) > 2 || (count < 2 && steps[0].ops)) return PACE.careful; // only "Notion" may be the beginning of a longer one
  return count > 8 || taken(steps) ? PACE.usual : PACE.quick;
}
/** `still` is how long the words have not changed, `quiet` how long nobody was loud. */
export const isOver = ({ wait, still, quiet }) => still >= wait && (quiet >= Math.min(wait, PACE.hush) || still >= wait * PACE.most);

/* ---- Words about the talking itself ---- */
const bare = (text) => stripTail(stripLead(straighten(text)));
const STOP = "(?:(?:stop|quit|end|pause|turn off|switch off|mute) (?:the |your )?(?:listening|mic|microphone|recording|dictation|talking)|(?:turn|switch) (?:the )?(?:mic|microphone|listening) off|(?:mic|microphone) off|go to sleep|that(?:'?s| is| will be| would be) (?:all|it)(?: for now)?|i'?m (?:all )?done(?: talking| for now)?)";
const LEAVE = '(?:never ?mind(?: (?:that|it))?|forget (?:it|that|about (?:it|that))|cancel(?: (?:that|it|this))?|scratch that|ignore that|disregard(?: that)?|leave it)';
const last = (words) => new RegExp(`^(?:(.*?)[\\s,.]+)?(?:(?:and|then|and then|now|okay|ok|oh|no|wait|actually)[\\s,.]+)*${words}$`, 'i');
const [STOPS, LEAVES] = [last(STOP), last(LEAVE)];
/** "Stop listening" and "never mind", alone or behind a command: { what: 'off' | 'drop', before }. In a note they are only words. */
export function ending(text) {
  const words = bare(text);
  for (const [what, form] of [['off', STOPS], ['drop', LEAVES]]) { const m = words.match(form); const before = (m?.[1] || '').replace(/[\s,.]+$/, ''); if (m && !/(?:\b(?:saying|says?|called|named|titled|labell?ed)|:)$/i.test(before)) return { what, before: isNoise(before) ? '' : before }; }
  return null;
}
const NOISE = /^(?:(?:ok(?:ay)?|yeah|yes|yep|no|nope|thanks?|thank you|great|cool|nice|good|perfect|right|alright|well|so|oh|ah|wow|hmm+|u+m+|u+h+|er+m*|wait|sorry|please|and|the|a|i|you|very much|a lot|there we go|there you go|got it|i see|sure|fine|lovely|awesome|hello|hi|hey|bye)[\s,.!?]*)+$/i;
/** Nothing the board could do anything with. */
export const isNoise = (text) => NOISE.test(straighten(text));

/* ---- Which hearing is right ---- */
const REMOVES = /^(?:remove|delete|erase|clear|get rid of|take (?:off|away)|throw (?:out|away)|kill|close)\b/i;
/**
 * The Mac hands in what it heard and what it could have been as well. When the board can do nothing with the first, but knows exactly what to do with another,
 * that one was meant. What takes something off counts only when the first one did so too, and all that fit take off the same.
 */
export function likeliest(text, others, read) {
  if (!others.length || ending(text) || isNoise(text) || isOpen(text)) return text; const works = (steps) => steps.every(done) && steps.some((s) => s.kind !== 'problem');
  if (works(read(text)) || FREE.test(text)) return text;
  const fit = others.filter((t) => !FREE.test(t) && !ending(t) && !isNoise(t)).map((t) => ({ t, steps: read(t) })).filter(({ steps }) => works(steps)); if (!fit.length) return text;
  if (!taken(fit[0].steps)) return fit[0].t; if (!REMOVES.test(stripLead(straighten(text)))) return fit.find(({ steps }) => !taken(steps))?.t || text;
  const gone = ({ steps }) => JSON.stringify(steps.flatMap((s) => s.ops || [])); return fit.every((f) => gone(f) === gone(fit[0])) ? fit[0].t : text;
}
/** What a person put right by hand: the few words that changed, as { from, to }. Null when they said something else, or only changed their mind about a number or a colour. */
export function lesson(was, now) {
  const a = keys(was); const b = keys(now); let head = 0; let tail = 0;
  while (head < Math.min(a.length, b.length) && a[head].key === b[head].key) head += 1;
  while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail).key === b.at(-1 - tail).key) tail += 1;
  const [from, to] = [a, b].map((all) => all.slice(head, all.length - tail).map((k) => k.key)); if (!from.length || !to.length || from.length > 4 || to.length > 4 || head + tail < Math.min(2, a.length - 1)) return null;
  if (KINDS.some((kind) => from.length === to.length && [...from, ...to].every((w) => kind.test(w)))) return null;
  return { from: from.join(' '), to: to.join(' ') };
}
/** The sentence with what was learned put in, or null when there is nothing to put in. */
export function relearned(text, lessons) {
  let words = ` ${keys(text).map((k) => k.key).join(' ')} `; const was = words; for (const { from, to } of lessons) words = words.replaceAll(` ${from} `, ` ${to} `); return words === was ? null : words.trim();
}

/* ---- Corrections ---- */
const SORRY = [[/^(?:(?:oh|ah|uh+|um+|er+|okay|ok|well|so)(?=[\s,.]|$)[\s,.]*)+/i, ''], [/^(?:(?:oops|whoops|wait|hang on|hold on|sorry|actually)(?=[\s,.]|$)[\s,.]*)+/i, 'sorry'], [/^(?:(?:no|nope|wrong(?: one)?|not that(?: one)?|that(?:'s| is|'s| was) (?:wrong|not (?:right|it|what i (?:said|meant))))(?=[\s,.]|$)[\s,.]*)+/i, 'no'], [/^(?:i (?:meant?|said)(?: to say)?|make that|(?:it |that )?(?:should|was supposed to) (?:be|say|have been)|(?:or )?rather|it's)(?=[\s,.]|$)[\s,.]*/i, 'meant']];
/** "No, I meant 4", "sorry, the blue one", "I said 4, not 5": { words, not, sure }. Null when it corrects nothing. */
export function correctionIn(text) {
  let words = straighten(text).replace(/[\s,.!?]+$/, ''); const found = new Set();
  for (let more = true; more;) { more = false; for (const [form, what] of SORRY) { const left = words.replace(form, ''); if (left !== words) { words = left; if (what) found.add(what); more = true; } } }
  if (!found.size) return null;
  let not = ''; const m = words.match(/^(.+?),? not (.+)$/i) || (/^not /i.test(words) && words.match(/^not (.+?),? (?:but )?(\S+)$/i)?.map((part, i, all) => (i ? all[3 - i] : part)));
  if (m) [, words, not] = m;
  const sure = found.has('no') || found.has('meant'); return sure || wordsIn(words).length < 4 ? { words, not, sure } : null;
}
const BEGINS = /^(?:draw|make|show|add|create|chart|put|place|write|give|get|turn|change|list|tell|find|go|open|close|move|connect|link|join|remove|delete|clear|keep|zoom|undo|redo|tidy|clean|refresh|update|resize|swap|bring|rename|call|save|select|group|align|line up|duplicate|copy|summari[sz]e|explain|compare)\b/i;
/** Something new that is asked for, whatever stands before it. */
export const isRequest = (text) => { const words = stripLead(straighten(text).replace(/^(?:and|but)\s/i, '')); return ASKS.test(words) || (BEGINS.test(words) && wordsIn(words).length > 1); };
const KINDS = [/^\d+$/, new RegExp(`^${BOARD_COLOR}$`, 'i'), /^(?:left|right|up|down|above|below|top|bottom)$/i, /^(?:bigger|smaller|larger|wider|narrower|taller|shorter)$/i, /^(?:notes?|box|circle|diamond|frame|arrow|table|chart)$/i];
const keyOf = (word) => keys(word)[0]?.key || '';
/** The sentence as it was meant: a number takes the place of a number, a colour of a colour, a name of a name. Null when nothing fits. */
export function corrected(before, { words, not = '' }, read) {
  const old = wordsIn(before.replace(/[\s,.]+$/, '')); const now = wordsIn(words); if (!now.length || now.length > 8) return null;
  const put = (at, n) => [...old.slice(0, at), ...now, ...old.slice(at + n)].join(' '); const works = (text) => read(text).every(done); const free = FREE.test(before);
  if (not) { const n = wordsIn(not).length; for (let at = old.length - n; at > 0; at -= 1) if (sameWords(old.slice(at, at + n).join(' '), not)) return put(at, n); }
  const plain = numbersIn(words, { ranges: false })?.map(String) || now.filter((w) => !/^(?:the|a|an|to|and)$/i.test(w));
  for (const kind of KINDS) {
    if (!plain.length || !plain.every((w) => kind.test(w))) continue;
    const at = old.map((w, i) => (i && kind.test(keyOf(w)) ? i : 0)).filter(Boolean).slice(-plain.length); if (at.length < plain.length) continue;
    return old.map((w, i) => (at.includes(i) ? plain[at.indexOf(i)] : w)).join(' ');
  }
  // "Call Tom" for "add a note saying call Sam": the word they share says where it goes.
  for (const back of now.length > 1 ? [0, now.length - 1] : []) { const at = old.findLastIndex((w) => keyOf(w) === keyOf(now[back])) - back; if (at > 0 && (free || works(put(at, now.length)))) return put(at, now.length); }
  if (free) return old.length - now.length > old.findIndex((w) => FREE.test(w)) ? put(old.length - now.length, now.length) : null;
  for (let n = 1; n < 4; n += 1) for (let at = old.length - n; at > 0; at -= 1) if (works(put(at, n))) return put(at, n);
  return null;
}
const MIND = /^(.*\S)[\s,.]+(?:no,? wait|wait,? no|no,? no|oh no|actually no|no|scratch that|i meant?|sorry|make that|or rather)[\s,.]+(?:(?:i meant?|make (?:it|that)|sorry|to)[\s,.]+)*(\S.*)$/i;
const SURELY = /\b(?:no,? wait|wait,? no|scratch that|i meant)\b/i;
/** The sentence as it should run: "make 3 red, no, blue" is "make 3 blue". */
export function meant(text, read) {
  const words = wordsIn(text).join(' '); const works = (t) => read(t).every(done); const m = words.match(MIND); const right = works(words);
  if (m && (!right || (FREE.test(m[1]) && SURELY.test(words)))) { if (!FREE.test(m[1]) && BEGINS.test(m[2]) && works(m[2])) return m[2]; const better = corrected(m[1], { words: m[2] }, read); if (better && works(better)) return better; }
  // A small word can be left over from the sentence before.
  if (!right && /^(?:on|in|to|the|a|of|it|at|is)\s/i.test(words)) { const less = wordsIn(words).slice(1).join(' '); if (wordsIn(less).length > 1 && works(less)) return less; }
  return words;
}
const JOINS = /^(?:and|or|but|except|apart from|besides|with|without|to|in|on|at|of|for|from|by|as|like|next|near|under|above|below|beside|between|into|saying|says|that says|called|named|labell?ed|which)\b/i;
/** "Clear everything", a pause too long, "except my usage": the two are one sentence. Null when they are not. With `drawing`, the first one is still being drawn. */
export function continued(before, text, read, drawing = false) {
  const words = straighten(text); if (!JOINS.test(words) || (!/^(?:but|except)\b/i.test(words) && (isRequest(words) || BEGINS.test(words.replace(/^and /i, ''))))) return null;
  const both = `${before.replace(/[\s,.]+$/, '')} ${words}`; return drawing || read(both).every(done) ? both : null;
}
/** Whether it speaks of the thing that is being drawn, and so has to wait for it. */
export const needsDrawing = (text) => /\b(?:it|this|that|its|the (?:new|last|latest)(?: one| drawing| chart| table)?|the drawing|the chart)\b/i.test(straighten(text).replace(/\b(?:undo|stop|cancel) (?:it|that|this)\b/i, ''));

/* ---- Words worth knowing beforehand ---- */
const USED = ['Claude', 'Twitch', 'undo that', 'redo', 'tidy up', 'zoom in', 'zoom out', 'show everything', 'clear everything', 'connect', 'sticky note', 'subagents', 'never mind', 'stop listening', 'I meant'];
/** Names on the board and in the apps it reads, so that they are heard right. When the sound goes to Apple, the names stay here. */
export function vocabulary({ board, sessions = [], sources = [], learned = [], macApps = [], away = false }) {
  if (away) return USED;
  const short = (text) => wordsIn(String(text || '').replace(/[^\p{L}\p{N}' -]+/gu, ' ')).slice(0, 5).join(' '); const byId = new Map(sessions.map((s) => [s.id, s]));
  const names = numbered(board).reverse().flatMap((i) => (i.type === 'session' ? [byId.get(i.sessionId)?.title, byId.get(i.sessionId)?.project] : [i.title || i.text]));
  return [...new Set([...USED, ...learned.map((l) => l.to), ...scenesOf(board).map((s) => s.title), ...sources.map((s) => s.name), ...names.slice(0, 40), ...macApps, ...names.slice(40)].map(short).filter((t) => t.length > 2))].slice(0, 100);
}

/* ---- Sentences ---- */
/**
 * Cuts what the Mac hears into sentences. `lead` is what already stands in the bar, "Change 3:". The clock comes from outside, so a test can play a
 * conversation. `look(at)` returns what to do now: { cut: run } asks the Mac for its last word, { over: text } is a sentence to carry out, { aside: text }
 * one that never got finished, { waits: true } one that clearly goes on. `others` is what an { over } could have been as well.
 */
export function createSentences({ read, lead = () => '', twice = () => false, stretch = () => 1 }) {
  let began = 0; let ear = silence(); let newest = 0; let said = ''; let others = []; let wait = 0; let cut = 0; let changedAt = 0; let loudAt = 0; let room = { floor: 0.2 };
  const with_ = (words) => alike([lead(), words].filter(Boolean).join(' '), read); const full = () => with_(said); const open = () => isOpen(full()) && !read(full()).every(done);
  return {
    get said() { return said; }, get full() { return full(); }, get open() { return Boolean(said) && open(); }, get newest() { return newest; }, get began() { return began; }, get others() { return others.map(with_); },
    begin(at) { ear = silence(newest); said = ''; others = []; cut = 0; changedAt = loudAt = at; room = { floor: 0.2 }; },
    heard({ run, text, others: more, final }, at) {
      const old = said; const size = wordsIn(old).length; newest = Math.max(newest, run); ear = hear(ear, { run, text, others: more, final, gap: at - changedAt }); said = sentenceOf(ear); others = othersOf(ear);
      const answer = final && run === cut; if (answer) cut = -1; if (!said || sameWords(said, old)) return; if (!old) began = at;
      wait = Math.min(PACE.give, pauseFor(likeliest(full(), others.map(with_), read), read) * stretch()); if (answer && twice()) return; // the pause was over when it was asked for
      if (!final || wordsIn(said).length > size) { changedAt = at; if (cut !== -1 || !final) cut = 0; } // a better look at the same words is no new word
    },
    /** Returns how loud it is above the hum, 0 to 1. */
    level(level, at) { room = listenTo(room, level); if (room.loud) loudAt = at; return Math.max(0, Math.min(1, (level - room.floor) * 2)); },
    look(at) {
      if (!said) return null; const still = at - changedAt; const quiet = at - loudAt; const text = full();
      if (!cut && !isOpen(text) && isOver({ wait, still: still + PACE.ahead, quiet })) { cut = newest; return { cut }; }
      if (!isOver({ wait, still, quiet }) || (cut > 0 && still < wait + (twice() ? PACE.second : PACE.grace))) return null;
      return open() ? (still > PACE.give ? { aside: text } : { waits: true }) : { over: text, ...(others.length && { others: others.map(with_) }) };
    },
    /** These words are used now. Says whether the Mac still has to be told to start anew. */
    take() { const ask = !cut; ear = close(ear); said = ''; others = []; cut = 0; return ask; },
  };
}

/* ==== The page ==== */
const SETTINGS = 'Open System Settings';
/** What to say when it does not work, and the page of System Settings that helps. */
const TROUBLE = {
  speech: ['Manifest may not turn speech into words yet. In System Settings, under Privacy & Security, open Speech Recognition and switch Manifest on. Then press Talk again.', 'speech'],
  microphone: ['Manifest may not use the microphone yet. In System Settings, under Privacy & Security, open Microphone and switch Manifest on. Then press Talk again.', 'microphone'],
  restricted: ['This Mac does not let apps listen. The person who looks after it can change that. Typing works as always.'],
  'no-microphone': ['No microphone was found. Connect one, or choose one in System Settings, under Sound, Input. Then press Talk again.', 'sound'],
  busy: ['The microphone did not start. Another app may be using it. Close that app, then press Talk again.', 'sound'],
  silent: ['No sound comes from the microphone. Choose another one in System Settings, under Sound, Input, then press Talk again.', 'sound'],
  dictation: ['macOS needs Dictation to be on before it can turn speech into words. Switch it on in System Settings, under Keyboard, then press Talk again.', 'dictation'],
  away: ['This Mac needs Dictation. Switch it on in System Settings, under Keyboard. Or let Apple do it: the sound of your voice then goes to Apple.', 'dictation'],
  stopped: ['macOS stopped turning speech into words. Press Talk to try again.'],
  answer: ['The microphone did not answer. Quit Manifest, open it again, then press Talk.'],
};
TROUBLE['not-ready'] = TROUBLE.busy; TROUBLE.language = TROUBLE.away;
const WHY = { hidden: 'the board was out of sight', left: 'you went to another app', sleep: 'the Mac went to sleep', unseen: 'the board was out of sight', video: 'a video fills the screen' };
const UNFINISHED = 'That stopped in the middle, so nothing was done. Say it again, or press Correct.';
const QUOTE = (text) => `“${text}”`;

function make(tag, className, text) { const el = document.createElement(tag); el.className = className; if (text) el.textContent = text; if (tag === 'button') el.type = 'button'; return el; }

/** `command` is what createCommand returns. `onListen(on)` is told before the microphone goes on, and says whether a video became silent for it. And when it is off. Returns null without the Mac app: a browser would send the sound away. */
export function createVoice({ root, client, board, command, onListen }) {
  const mac = window.webkit?.messageHandlers?.voice; if (!mac) return null;
  const [dock, bar, field, input, answer] = ['.cmd', '.cmd-bar', '.cmd-field', '.cmd-input', '.cmd-answer'].map((name) => root.querySelector(name));
  const send = (message) => { try { mac.postMessage(message); } catch (error) { console.error(error); } };

  /* ---- Parts ---- */
  const talk = make('button', 'voice-talk'); const mark = make('span', 'voice-mark'); mark.innerHTML = `${icon('mic', 18)}<i></i><i></i><i></i><i></i>`; const name = make('span', '', 'Talk'); talk.append(mark, name);
  const state = make('span', 'voice-state'); const words = make('span', 'voice-words'); field.append(state, words);
  const fix = make('button', 'btn voice-fix'); fix.innerHTML = icon('pencil', 16); fix.append(make('span', '', 'Correct')); fix.setAttribute('aria-label', 'Correct what was heard');
  const next = make('p', 'voice-next glass glass--thick'); const nextWords = make('span', ''); const skip = make('button', 'cmd-action'); skip.innerHTML = icon('x', 16); skip.append(make('span', '', 'Leave it')); next.append(nextWords, skip);
  const edge = make('div', 'voice-edge'); (root.closest('.stage') || document.body).append(edge);
  bar.prepend(talk); field.after(fix); dock.insertBefore(next, answer);

  /* ---- What is going on ---- */
  let typing = false; // what is heard meanwhile does not count
  let mode = 'off'; // 'asking' and 'starting' before the microphone is on, 'on', 'ending' while the last words come in
  let held = false; let away = false; let moving = false; let about = ''; let hushed = false;
  let heard = null; // the last sentence: { text, done, of, others }
  let second = false; // the Mac listens to every sentence twice
  let fixing = ''; // what was heard, while the person puts it right in the bar
  let learned = []; try { const all = JSON.parse(localStorage.getItem('manifest.learned')); if (Array.isArray(all)) learned = all.filter((l) => typeof l?.from === 'string' && typeof l?.to === 'string').slice(-60); } catch { /* nothing learned yet */ }
  let before = null; // what it did: { text, at, changes, job, mark }
  const line = []; let pumping = false; let busy = false; let wake = null; const timers = {};
  const read = command.read; const now = () => performance.now(); const talking = createSentences({ read, lead: () => input.value.trim(), twice: () => second, stretch: () => PAUSES[client.settings.pause] || PAUSES.normal });
  const drawing = (id) => client.jobs.some((j) => j.id === id && (j.state === 'thinking' || j.state === 'drawing'));

  function draw({ more = false } = {}) {
    if (typing && !input.value) typing = false;
    const on = mode !== 'off'; const live = Boolean(talking.said); const old = !live && heard && !input.value ? heard : null;
    // The bar shows the words, unless the person is typing in it.
    const showing = live || (on && !input.value) || (old && document.activeElement !== input);
    bar.toggleAttribute('data-listening', on); bar.toggleAttribute('data-live', live); edge.toggleAttribute('data-listening', mode === 'on'); field.toggleAttribute('data-voice', Boolean(showing));
    talk.setAttribute('aria-pressed', String(on)); name.textContent = on ? 'Stop' : 'Talk'; talk.title = on ? 'Stop listening' : 'Talk to the board. Or hold the right Option key while you talk';
    words.textContent = live ? talking.full : old ? old.text : input.placeholder; words.dataset.kind = live ? 'live' : old ? 'heard' : 'hint'; words.scrollTop = words.scrollHeight;
    fix.hidden = !old || !showing;
    state.textContent = mode === 'asking' ? `macOS asks about ${about}. Answer it first` : mode === 'starting' ? 'Getting the microphone ready' : mode === 'ending' ? 'Finishing'
      : on ? `${live && more ? 'Go on, or say “never mind”' : live ? 'Hearing you' : moving ? 'Changing to another microphone' : typing && input.value ? 'Waiting while you type' : held ? 'Listening until you let go' : 'Listening'}${away ? '. Apple turns your voice into words' : ''}${old ? '. You said' : ''}` : old && !old.done ? 'You said, not done yet' : 'You said';
    next.hidden = !line.length; if (line.length) nextWords.textContent = `${busy ? 'Next' : 'After this drawing'}: ${line.map(QUOTE).join(', then ')}`;
  }

  const known = () => vocabulary({ board: client.board, sessions: client.sessions, sources: client.sources.list, macApps: client.macApps, learned, away });
  /** All that a sentence could have been, with what this person taught it in front. */
  const readings = (text, others = []) => [...new Set([text, ...others].map((t) => relearned(t, learned)).filter(Boolean).concat(others))].filter((t) => t !== text).slice(0, 5);

  /* ---- On and off ---- */
  function start(hold = false) {
    if (mode !== 'off') return;
    mode = 'starting'; held = hold; typing = false; fixing = ''; talking.begin(now()); hushed = Boolean(onListen?.(true)); if (document.activeElement === input) input.blur();
    send({ do: 'start', away, words: known() });
    patience(); draw();
  }
  function patience() { clearTimeout(timers.late); timers.late = setTimeout(() => { if (mode === 'starting') { send({ do: 'stop' }); trouble({ why: 'answer' }); } }, 6000); }
  function begin(foreign) {
    mode = 'on'; clearTimeout(timers.late); clearInterval(timers.here); clearInterval(timers.look); talking.begin(now());
    // The Mac switches the microphone off when the page no longer says that the listening can be seen.
    timers.here = setInterval(() => { if (document.visibilityState === 'visible' && edge.getClientRects().length) send({ do: 'here' }); }, 2000); timers.look = setInterval(look, 50);
    let times = 3; try { times = Number(localStorage.getItem('manifest.talked')) || 0; localStorage.setItem('manifest.talked', String(times + 1)); } catch { /* then it is told once more another time */ }
    const more = [foreign && 'The board understands English, so talk to it in English.', hushed && 'Videos are silent while the board listens.', times < 3 && 'Say what to do. To end, press Stop or say “stop listening”. You can also hold the right Option key while you talk.'].filter(Boolean);
    if (more.length) command.show(['Listening.', ...more].join(' '));
  }
  function off() {
    const was = mode; mode = 'off'; held = moving = false; talking.take(); for (const id of ['late', 'last']) clearTimeout(timers[id]); for (const id of ['here', 'look']) clearInterval(timers[id]);
    talk.style.setProperty('--level', 0); if (was !== 'off') onListen?.(false);
  }
  /** Stop: what was said until now still counts. The last words take a moment. */
  function finish() {
    if (mode === 'on') { mode = 'ending'; clearInterval(timers.look); send({ do: 'stop' }); timers.last = setTimeout(settle, second ? PACE.lastSecond : PACE.last); draw(); } else if (mode !== 'ending' && mode !== 'off') { send({ do: 'stop' }); off(); draw(); }
  }
  function settle() { const { said, full: text, others, open } = talking; off(); if (!said) { draw(); return; } if (open) aside(text, UNFINISHED); else over(text, others); }
  /** Heard, but not carried out. It stays in the bar. */
  function aside(text, why) { talking.take(); command.clear(); heard = { text, done: false }; if (why) command.show(why); draw(); }
  function trouble({ why, detail }) {
    const { said, full: text } = talking; off(); if (said) aside(text);
    const [say, page] = TROUBLE[why] || TROUBLE.stopped; if (detail) console.warn(`Voice: ${why}: ${detail}`);
    const help = page ? [[SETTINGS, 'external-link', () => send({ do: 'settings', page })]] : [];
    command.show(say, { tone: 'problem', buttons: why === 'away' || why === 'language' ? [...help, ['Let Apple do it', 'send', () => { away = true; start(); }]] : help }); draw();
  }

  /* ---- What the Mac says ---- */
  const TOLD = {
    asking({ what }) { if (mode === 'off') return; mode = 'asking'; clearTimeout(timers.late); about = what === 'speech' ? 'speech recognition' : 'the microphone'; command.show('macOS asks two things: speech recognition and the microphone. Allow both. The board turns your voice into words on this Mac and does not send it away.'); draw(); },
    listening({ away: sent, language, second: twice }) {
      if (mode === 'off') { send({ do: 'stop' }); return; } // it came too late, and nothing here shows that it is on
      if (mode === 'ending') return; const first = mode !== 'on'; away = Boolean(sent); second = Boolean(twice); if (first) begin(Boolean(language) && !/^en\b/i.test(language)); moving = false;
      if (first && held && !press) { finish(); command.show('Hold the key until the bar says “Listening”, then talk.'); }
      draw();
    },
    level({ level }) { if (mode === 'on') talk.style.setProperty('--level', talking.level(level, now()).toFixed(2)); },
    heard(message) {
      if (mode === 'off') return; talking.heard(message.again ? { ...message, ...better(message.text, message.again, message.others, known()) } : message, now()); if (typing && input.value) { talking.take(); return; }
      draw(); if (mode === 'ending' && message.final && message.run === talking.newest) settle();
    },
    switching() { moving = true; draw(); },
    mute({ microphone }) { if (mode === 'on') command.show(`No sound comes from ${microphone || 'the microphone'}. It may be muted. You can choose another one in System Settings, under Sound, Input.`, { tone: 'problem', buttons: [[SETTINGS, 'external-link', () => send({ do: 'settings', page: 'sound' })]] }); },
    unmute() { if (mode === 'on') command.show('The microphone works again'); },
    stopped({ why }) {
      if (why === 'asked' || mode === 'off') return; const { said, full: text } = talking; off(); if (said) aside(text);
      if (WHY[why]) command.show(`Stopped listening, because ${WHY[why]}. Press Talk to go on.`); draw();
    },
    problem(message) { if (mode !== 'off') trouble(message); },
  };
  TOLD.fetching = ({ done: share }) => { if (mode !== 'off') command.show(share < 1 ? `Getting Apple’s better listening for this Mac, ${Math.round(share * 100)}%. You can talk already.` : 'The better listening is here, from the next time you press Talk.'); };
  // Called by the Mac app in the board's own page. Drawings live in frames without an origin, so they can neither call nor read this.
  window.manifestVoice = (message) => { TOLD[message?.type]?.(message); };

  /** Twenty times a second: is the sentence over? */
  function look() {
    if (typing && !input.value) draw(); // a typed command has just run
    if (held) return; const what = talking.look(now()); if (!what) return;
    if ('cut' in what) send({ do: 'cut', run: what.cut }); else if (what.over) over(what.over, what.others); else if (what.aside) aside(what.aside, UNFINISHED); else draw({ more: true });
  }
  function over(first, others = []) {
    const at = { began: talking.began, over: now() };
    const all = readings(first, others); const text = likeliest(first, all, read); const rest = all.map((t) => (t === text ? first : t));
    if (talking.take() && mode !== 'off') send({ do: 'cut', run: talking.newest }); command.clear();
    // The board has just asked whether it may send, delete or pay.
    const asked = client.working.some((w) => w.state === 'asking') ? yesOrNo(text) : null; if (asked !== null) { heard = { text, done: true }; command.reply(asked); draw(); return; }
    const end = ending(text);
    if (end?.what === 'off') { if (mode !== 'off') { send({ do: 'stop' }); off(); } if (end.before) turn(end.before); else command.show('Stopped listening'); draw(); return; }
    if (end) { if (end.before) { heard = { text, done: false }; command.show('Left as it was'); } else drop(); draw(); return; }
    const steps = read(text); const drawn = before?.job && drawing(before.job);
    if (steps.length === 1 && (steps[0].action === 'stop' || (drawn && steps[0].action === 'undo'))) { halt(text); return; }
    if (isNoise(text)) { if (/^no\b/i.test(text) && before && Date.now() - before.at < PACE.regret && before.changes.length) command.show('Say “undo” to take that back, or “no, I meant” and then what you meant.', { buttons: [undoOf(before.changes)] }); draw(); return; }
    turn(text, rest, at);
  }

  /* ---- One after the other ---- */
  const hearings = new Map(); // a sentence in the line, what it could have been as well, and when it began and ended
  function turn(text, others = [], at = null) { heard = { text, done: false, others }; hearings.set(text, { others, at }); line.push(text); pump(); draw(); }
  async function pump() {
    if (pumping) return; pumping = true;
    while (line.length) {
      if (before?.job && drawing(before.job) && needsDrawing(line[0]) && !board.selection.length && !correctionIn(line[0])) { draw(); await new Promise((ok) => { wake = ok; }); continue; }
      busy = true; const text = line.shift(); draw();
      try { await act(text); } catch (error) { console.error(error); command.show(`That did not work: ${error.message}`, { tone: 'problem' }); } finally { busy = false; hearings.delete(text); }
    }
    pumping = false; draw();
  }
  /** Lets the first in line look again whether its turn is there. */
  function call() { const go = wake; wake = null; go?.(); }
  client.on('jobs', () => { if (wake && !(before?.job && drawing(before.job))) setTimeout(call, 120); draw(); }); // the line first says what was drawn
  const undoOf = (changes) => ['Undo', 'undo-2', () => command.takeBack(changes), changes];
  /** The sentence before, when nothing else was done since. */
  const lately = () => (before && Date.now() - before.at < PACE.recent && client.last === before.mark ? before : null);

  /** What is being typed meanwhile stays. */
  const run = (text, heard = []) => command.run(text, { keep: Boolean(input.value), heard });
  async function act(raw) {
    const { others = [], at = null } = hearings.get(raw) || {}; const text = meant(raw, read); const prev = lately(); const going = Boolean(prev?.job && drawing(prev.job)); const steps = read(text); const works = steps.every(done);
    if (steps.some((s) => s.fixes)) { note(text, await run(text), [], at); return; }
    // They only took a breath: words this soon go on with the sentence that Claude has just begun with, unless they ask for something of their own.
    const breath = going && at && prev.over && at.began - prev.over < PACE.breath && !works && !isRequest(text) && !correctionIn(text) ? `${prev.text.replace(/[\s,.]+$/, '')} ${text}` : null;
    const both = breath || (prev && continued(prev.text, text, read, going && Date.now() - prev.at < PACE.recent)); if (both) { await instead(prev, both, going, at); return; }
    const fixed = prev && correctionIn(text);
    // "No, delete it" is about what is there now. Taking back first what was done would leave nothing to delete.
    if (fixed?.words && needsDrawing(fixed.words)) { const own = read(fixed.words); if (own.every(done) && taken(own)) { note(fixed.words, await run(fixed.words), [], at); return; } }
    if (fixed?.sure && !fixed.words) { // "that's not what I meant"
      if (going) await command.run('stop', { keep: true }); else if (prev.changes.length) await command.takeBack(prev.changes);
      heard = { text: raw, done: true }; before = null; command.show(`${going ? 'Stopped' : prev.changes.length ? 'Took that back' : 'Nothing to take back'}. Say it again the way you meant it.`); return;
    }
    if (fixed && (fixed.sure || !works)) {
      const own = read(fixed.words); const clear = own.every(done); const back = own.some((s) => ['undo', 'redo'].includes(s.action));
      const better = !isRequest(fixed.words) && !going && corrected(prev.text, fixed, read); const right = clear && isRequest(fixed.words) ? fixed.words : better && !read(better).some((s) => s.kind === 'ai') ? better : clear ? fixed.words : '';
      if (right && !back) { await instead(prev, right, going); return; }
      if (going) { await instead(prev, `${prev.text}. ${text}`, going); return; }
      if (!clear && isRequest(fixed.words)) { note(fixed.words, await run(fixed.words)); return; }
      if (!clear && fixed.sure) {
        if (prev.job) { note(text, await run(`change it: ${fixed.words}`)); return; }
        heard = { text: raw, done: false }; command.show(`Nothing was changed, because it is not clear what ${QUOTE(fixed.words)} is for. Say the whole sentence again.`, { buttons: prev.changes.length ? [undoOf(prev.changes)] : [] }); return;
      }
    }
    if (!works && steps.some((s) => s.kind === 'ai') && wordsIn(stripTail(stripLead(text))).length < 2) { heard = { text: raw, done: false }; command.show(`Heard only ${QUOTE(raw)}. Say what the board should do with it.`); return; }
    note(text, await run(text, others), others, at);
  }
  function note(text, { ok = true, changes = [], job = null } = {}, others = [], at = null) { before = { text, at: Date.now(), over: at?.over, changes, job, mark: client.last }; heard = { text, done: ok, of: before, others }; }
  /** What was carried out was not what they meant: takes it back and does the right thing. */
  async function instead(prev, text, going, at = null) {
    if (going) { await client.cancel(prev.job); await new Promise((ok) => setTimeout(ok, 200)); note(text, await run(text), [], at); return; } // the bar first says that it stopped
    const back = prev.changes.length || prev.job; const result = await command.instead(prev.job ? jobChange(prev.job) : prev.changes, text); note(text, result);
    if (back && !result.job) command.show(`Took back ${QUOTE(prev.text)}. ${result.say}`, { tone: result.ok ? 'info' : 'problem', buttons: result.changes?.length ? [undoOf(result.changes)] : [] });
  }
  const jobChange = (id) => { const job = client.jobs.find((j) => j.id === id); return job?.rev ? [{ rev: job.rev }] : []; };

  /** "Stop": the drawing, and what waits for it. */
  async function halt(text) { line.length = 0; call(); const result = await command.run('stop', { keep: true }); heard = { text, done: true }; if (result.ok) before = null; draw(); }
  /** "Never mind": whatever waits is left, a drawing stops, and what was just done is taken back. */
  async function drop() {
    if (line.length) { const n = line.length; line.length = 0; call(); command.show(n > 1 ? 'Left those as they were' : 'Left it as it was'); draw(); return; }
    if (busy) { command.show('That is already being done. Say “undo” when it is there.'); return; }
    const prev = lately(); const jobs = client.jobs.some((j) => drawing(j.id));
    if (jobs) { await command.run('stop'); before = null; } else if (prev && Date.now() - prev.at < PACE.regret && prev.changes.length) { before = null; await command.takeBack(prev.changes); } else command.show('There is nothing to cancel. To take back the last change, say “undo”.');
    draw();
  }

  /** One press to put a wrong word right: what the sentence did is taken back, and the words are in the bar to change. */
  async function correct() {
    if (!heard) return; const { text, of, others = [] } = heard; heard = null; if (mode !== 'off') { send({ do: 'stop' }); off(); } line.length = 0; call();
    const going = of?.job && drawing(of.job); const changes = of?.job ? jobChange(of.job) : of?.changes || []; const latest = of && of === before && client.last === of.mark; before = null; draw();
    if (going) { await client.cancel(of.job); await new Promise((ok) => setTimeout(ok, 200)); } else if (latest && changes.length) await command.takeBack(changes);
    command.show(`${going ? 'Stopped the drawing. ' : latest && changes.length ? 'Took that back. ' : ''}Change the words, then press Do it. The board remembers what you put right.`, { buttons: others.slice(0, 3).map((t) => [t, 'mic', () => { teach(text, t); fixing = ''; command.run(t); }]) }); command.prefill(text); fixing = text; draw();
  }
  /** What was put right by hand helps the next time these words are heard. Only the few words that changed are kept, on this Mac. */
  function teach(was, now) {
    const one = lesson(was, now); if (!one) return; learned = [...learned.filter((l) => l.from !== one.from), one].slice(-60);
    try { localStorage.setItem('manifest.learned', JSON.stringify(learned)); } catch { /* it lasts until the page is closed */ }
  }
  const taught = (event) => { if (!fixing || (event.type === 'keydown' && (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.target !== input))) return; if (input.value.trim()) teach(fixing, input.value); fixing = ''; };

  /* ---- Buttons and the key ---- */
  talk.addEventListener('click', () => { if (mode === 'off') start(); else finish(); });
  fix.addEventListener('click', correct); skip.addEventListener('click', drop);
  // "Do it" and Return end the sentence at once.
  const hurry = (event) => { if (!talking.said || (event.type === 'keydown' && (event.key !== 'Enter' || event.isComposing || event.target !== input))) return; event.preventDefault(); event.stopPropagation(); if (mode === 'ending') settle(); else over(talking.full, talking.others); };
  dock.addEventListener('submit', hurry, true); dock.addEventListener('keydown', hurry, true); dock.addEventListener('submit', taught, true); dock.addEventListener('keydown', taught, true);
  input.addEventListener('focus', () => { if (mode === 'off') heard = null; draw(); }); input.addEventListener('blur', draw); input.addEventListener('input', () => { heard = null; if (mode !== 'off') typing = Boolean(input.value); draw(); });

  // The right Option key types nothing by itself, so it also works in the middle of a text. Hold it to talk, tap it to keep listening. With any other key it is that shortcut.
  let press = null;
  const spoil = (event) => {
    if (!press) return; clearTimeout(press.timer);
    if (event.type === 'blur' && mode === 'asking') held = false; else if (press.spoke) { send({ do: 'stop' }); off(); draw(); } // the question of macOS lies on top
    press = null;
  };
  addEventListener('keydown', (event) => {
    if (event.code !== 'AltRight' || event.ctrlKey || event.metaKey || event.shiftKey) { spoil(event); return; }
    if (event.repeat || press) return;
    press = { spoke: false }; if (mode === 'off') press.timer = setTimeout(() => { if (press) { press.spoke = true; start(true); } }, 220);
  }, true);
  addEventListener('keyup', (event) => {
    if (event.code !== 'AltRight' || !press) return; const { spoke, timer } = press; clearTimeout(timer); press = null; if (mode === 'asking') { held = false; return; }
    if (!spoke) { if (mode === 'off') start(); else finish(); } else if (mode === 'on') finish(); // when it is not ready yet, it finishes once it is
  }, true);
  addEventListener('pointerdown', spoil, true); addEventListener('blur', spoil);
  // While a video fills the screen nobody can see that the board listens.
  for (const event of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(event, () => { if (mode !== 'off' && (document.fullscreenElement || document.webkitFullscreenElement)) { send({ do: 'stop' }); TOLD.stopped({ why: 'video' }); } });

  let naming = null; const learn = () => { if (mode !== 'on') return; clearTimeout(naming); naming = setTimeout(() => send({ do: 'words', words: known() }), 800); };
  client.on('board', learn); client.on('sources', learn); client.on('board', () => { if (mode !== 'off') draw(); });
  draw();
  return { start, stop: finish, get on() { return mode !== 'off'; } };
}
