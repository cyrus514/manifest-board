// "Show what 2 did", "what did I do today", "make a table with columns item and cost": drawings the board makes by itself. Pure, no DOM.
import { listed, oneOff, refs, seen } from './words.js';

const view = (action, args = {}, say = '') => ({ kind: 'view', action, args, say });

/* ---- What sessions did ---- */
const SHOW = '(?:(?:show|draw|give|tell|see|list|get|read|retrieve|fetch|display|visuali[sz]e|map out|map|lay out|break down|put up|bring up|pull up|walk|take|explain|summari[sz]e|recap)(?: me)?(?: up| through)?)';
const TRULY = '(?:(?:really|actually|even|exactly) )?';
const DID = `(?:did|done|do|get done|got done|gotten done|work(?:ed)? on|been working on|working on|been doing|doing|been up to|up to|accomplish(?:ed)?|achieved?|finish(?:ed)?|buil[dt]|made|make|produced?|completed?|happened|happen)`;
const WORK = '(?:steps?|work|history|progress|story|transcript|record|log|activity|actions)';
const LATER = '(?:,? (?:so far|step by step|in steps|as steps|in order|as a (?:timeline|list|diagram|step by step diagram|flow)|on (?:the|my) board|here|until now|up to now|in detail))*';
const WHEN = "(?:today|yesterday|this week|(?:in |over )?(?:the |my )?(?:last|past) (?:7|seven) days|(?:in |over )?(?:the )?past week)";
const WHOLE = "(?:i|we|you|claude(?: code)?|everyone|everything|(?:all )?(?:of )?(?:my|the|our|all)(?: claude(?: code)?)? sessions|they)";

const FORMS = [
  `(?:${SHOW} )?what (?:has |have |had )?(?<who>.+?) (?:has |have |had |was |is |were |are )?${TRULY}${DID}(?<when> ${WHEN})?${LATER}`,
  `what (?:did|has|have|was|is|were|are) (?<who>.+?) ${TRULY}${DID}(?<when> ${WHEN})?${LATER}`,
  `(?:${SHOW} )?(?:the |all (?:of )?(?:the )?)?(?:real |actual |full )?${WORK} (?:of|from|for|in|by|that|which) (?<who>.+?)(?: (?:did|took|made))?(?<when> ${WHEN})?${LATER}`,
  `(?:${SHOW} )?(?<who>.+?)(?:'s|s') (?:real |actual |full )?${WORK}(?<when> ${WHEN})?${LATER}`,
].map((f) => new RegExp(`^${f}$`, 'i'));
const TIME = new RegExp(`^(?:${SHOW} )?(?:what (?:(?:has|was) )?(?:happened|got done|gotten done|been done|been happening|done)|(?:(?:my|the|all my|our) )?(?:${WORK}|day|week)(?: (?:of|from|for))?)(?<when> ${WHEN})${LATER}$`, 'i');

const timeOf = (text) => { const t = String(text || '').trim().toLowerCase(); return !t ? null : t === 'today' || t === 'yesterday' ? t : 'week'; };
const TITLE = { today: 'What got done today', yesterday: 'What got done yesterday', week: 'What got done in the last 7 days' };

function show(of, title, ctx, near = null, about = title.replace(/^W/, 'w')) {
  const old = seen(ctx.board).find((i) => i.type === 'visual' && i.by === 'board' && i.feeds?.some((f) => f.from === 'session' && !f.ask && f.of === of));
  if (old) return view('refresh', { ids: [old.id], show: true }, `Number ${old.n} shows ${about}`);
  return view('ready', { name: 'session-steps', of, title, near, added: `Added ${about}` }, `Added ${about}`);
}

function steps(cmd, ctx) {
  if (/\byou just\b/i.test(ctx.raw || cmd)) return null; // what the board itself did a moment ago, which Claude is told
  const day = cmd.match(TIME); if (day) { const when = timeOf(day.groups.when); return show(when, TITLE[when], ctx); }
  for (const form of FORMS) {
    const m = cmd.match(form); if (!m) continue;
    const who = m.groups.who.trim().replace(/^(?:the )?(?:session |card )(?:number |#)/i, 'session '); const when = timeOf(m.groups.when);
    if (new RegExp(`^${WHOLE}$`, 'i').test(who)) { const of = when || 'today'; return show(of, TITLE[of], ctx); }
    if (when) continue; // one session on one day: Claude can pick those steps out
    const found = refs(who, ctx, { everything: false }); if (!found) continue;
    const cards = found.ids.map((id) => ctx.board.items[id]);
    if (!cards.length || !cards.every((i) => i.type === 'session')) return null;
    if (cards.length > 8) return null;
    // The title stays when numbers close up, so it goes by name.
    const ids = [...new Set(cards.map((i) => i.sessionId))]; const name = ctx.sessions.find((s) => s.id === ids[0])?.title;
    return show(ids.join(','), ids.length > 1 ? `What ${ids.length} sessions did` : name ? `What ${name.length > 60 ? `${name.slice(0, 59)}…` : name} did` : 'What the session did', ctx, cards[0].id, `what ${cards.length > 1 ? 'sessions' : 'session'} ${listed(cards.map((i) => i.n))} did`);
  }
  return null;
}

/* ---- A table to type in ---- */
const MONEY = /\b(?:price|cost|amount|spent|spending|budget|salary|fee|rent|income|balance|money|bill)s?\b/i;
const COUNT = /\b(?:qty|quantity|count|how many|hours|minutes|score|points|reps|sets|weight|km|miles|calories)\b/i;
const CHECK = /^(?:done|paid|ready|bought|sent|finished|complete|completed|checked|read|packed)\??$/i;
const DATE = /\b(?:date|due|deadline|when|renews?|renewal|birthday)\b/i;
const kindOf = (name) => (CHECK.test(name) ? 'check' : DATE.test(name) ? 'date' : MONEY.test(name) ? 'money' : COUNT.test(name) ? 'number' : 'text');
const upper = (text) => text.replace(/^./, (c) => c.toUpperCase());
const TABLE = /^(?:(?:add|make|create|start|draw|insert|build|give me|put(?: up)?|new)(?: me)?(?: (?:a|an))?(?: (?:new|empty|blank|simple|editable))* |(?:empty|blank|new) )(?:table|spread ?sheet|sheet)(?: on (?:the|my) board)?(?: (?:called|named|titled) (?<title>.+?))?(?: (?:with|that has|having)(?: the)?(?: (?<count>\d+|two|three|four|five|six) columns?(?:(?: and|,) (?<rows>\d+) rows?)?| (?:columns?|headings?|headers?)(?: (?:for|called|named|of))?:? (?<names>.+)))?$/i;
const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6 };

function table(cmd) {
  const m = cmd.match(TABLE); if (!m) return null; const { title, count, rows, names } = m.groups;
  let columns = [{ name: 'Name' }, { name: 'Amount' }];
  if (count) { const n = Number(count) || WORDS[count.toLowerCase()]; if (!(n > 0 && n <= 20)) return null; columns = Array.from({ length: n }, () => ({ name: '' })); }
  if (names) {
    const list = names.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map((s) => s.trim().replace(/^(?:a|an|the) /i, '')).filter(Boolean);
    // A longer wish, such as "and fill it with my projects", is for Claude.
    if (!list.length || list.length > 20 || list.some((s) => s.length > 30 || s.split(' ').length > 4 || /^(?:fill|then|show|put|sort|chart|add)\b/i.test(s))) return null;
    columns = list.map((name) => { const kind = kindOf(name); return { name: upper(name), ...(kind !== 'text' && { kind }) }; });
  }
  const blank = () => columns.map((c) => (c.kind === 'check' ? false : null));
  const called = title ? upper(title) : 'Table'; const added = title ? `Added the table ${called}` : 'Added a table';
  return view('ready', { name: 'table', title: called, added, saved: { columns, rows: Array.from({ length: Math.min(50, Number(rows) || 3) }, blank) } }, added);
}

export const working = [steps, table];

/* ---- Letters that got lost ---- */
// Some dictation apps drop one of two equal letters: "conect sesion 3 to 5". These are the board's own words in that form.
const DOUBLED = `add all across app apps arrow arrows been bottom call called cell collapse connect connected connection connections connector connectors connectors' cross
eighteen fifteen fill fourteen free full green happened keep label labelled middle need needs needed nineteen progress pull roll running see session sessions seventeen
sheet sixteen small spreadsheet still summary swarm tall tell thirteen three wall week weekly will yellow zoom zoomed chatgpt planning stopped agree bigger`.split(/\s+/);
const collapse = (word) => word.replace(/([a-z])\1/g, '$1');
const MEND = new Map(DOUBLED.map((w) => [collapse(w), w]).filter(([bad, good]) => bad !== good));
// A slip of the finger in the words that change the board: "clear evrything", "delte 3", "conect". Real words that look like them stay.
const SPELLED = 'everything except delete remove connect disconnect duplicate rename refresh select arrange organize between beside bigger smaller number usage whiteboard background together another column resize align swap group'.split(' ');
const REAL = new Set('excepts expect accept accepts deleted deletes removed removes remover remote connects connected renamed renames refreshed selects selected arranged arranges organized organizes organizer beside besides numbers numbered bigger biggest smaller usages duplicated duplicates whiteboards backgrounds columns columnist resized resizes aligned aligns malign groups grouped grope croup swamp swaps'.split(' '));
const SLIPS = { teh: 'the', hte: 'the', adn: 'and', nad: 'and', tdy: 'tidy', undoo: 'undo', otu: 'out', rezise: 'resize', rezize: 'resize', darkmode: 'dark mode', lightmode: 'light mode', nightmode: 'night mode', lineup: 'line up', scooch: 'scoot', claer: 'clear', cler: 'clear', clera: 'clear', celar: 'clear', clar: 'clear', clearr: 'clear', evything: 'everything', evrthing: 'everything', everyhting: 'everything', everthing: 'everything', eveyrthing: 'everything', evreything: 'everything', bord: 'board', baord: 'board', borad: 'board', unod: 'undo', udno: 'undo', zoon: 'zoom', moev: 'move', delet: 'delete', delte: 'delete', remov: 'remove', nxt: 'next', nex: 'next', neext: 'next', tidey: 'tidy', backround: 'background', colum: 'column', colums: 'columns', togther: 'together', togeather: 'together', eachother: 'each other', udo: 'undo', redoo: 'redo', reame: 'rename', mov: 'move', moove: 'move', mve: 'move', mak: 'make', mke: 'make', swich: 'switch', swith: 'switch', themselfs: 'themselves' };
// Short words are only read through two letters that changed places: "mvoe", "sawp". One letter off would often be another word.
const SWAPPED = 'move make undo redo zoom swap copy tidy next show dark find link side size left down group more'.split(' ');
const turned = (a, b) => a.length === b.length && a !== b && oneOff(a, b) && [...a].sort().join('') === [...b].sort().join('');
const spelled = (w) => SLIPS[w] || (w.length > 4 && !REAL.has(w) && !SPELLED.includes(w) ? SPELLED.find((good) => oneOff(w, good)) : null) || (REAL.has(w) || SWAPPED.includes(w) ? null : SWAPPED.find((good) => turned(w, good)));
const OWN_WORDS = /\b(?:saying|says?|cal+ed|named|titled|label+ed)\b|:|"/i;

/** The same sentence with the board's own words spelled out. What a note should say, or a name, is left exactly as it is. */
export function mend(text) {
  const at = text.search(OWN_WORDS); const head = at < 0 ? text : text.slice(0, at); const tail = at < 0 ? '' : text.slice(at).replace(/^(?:caled|labeled)\b/i, (w) => (/^c/i.test(w) ? 'called' : 'labelled'));
  // "Move1 next to 2", "put 1and 2 side by side".
  const apart = head.replace(/\b(move|put|place|make|zoom|next|to|and|with|connect|select|swap|resize|card|number|under|above|below|beside)(?=\d)/gi, '$1 ').replace(/(\d)(?=(?:and|to|with|next|under|above|below|beside)\b)/gi, '$1 ').replace(/\bzoom o[tu]t?$/i, 'zoom out');
  return apart.replace(/[a-z]+/gi, (w) => { const good = MEND.get(w.toLowerCase()) || spelled(w.toLowerCase()); return good ? (/^[A-Z]/.test(w) ? upper(good) : good) : w; }) + tail;
}
