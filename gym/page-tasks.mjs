export const PAGES = ['Manifest test', 'Garden jobs', 'Trim the hedge', 'Plant tulips', 'Clean the shed', 'Mow the lawn', 'mow the lawn'];
export const OURS = /./;
/** The page as { todos: [[name, on, part]], jobs: [[name, status]] }, from its lines. */
const of = (lines) => { let part = ''; const todos = []; const jobs = []; let job = null; for (const l of lines) { let m; if ((m = l.match(/^\(text box #\d+: (Today|Later)\)$/))) part = m[1]; else if (/Garden jobs/.test(l) && /^\((?:thing|text box)/.test(l) && !/Made-up/.test(l)) part = 'jobs'; else if (part !== 'jobs' && (m = l.match(/^\(tick box #\d+: (.*), (on|off)\)$/))) todos.push([m[1], m[2] === 'on', part]); else if (part === 'jobs' && (m = l.match(/^\(button #\d+: (.*)\)$/))) { if (/^(Not started|In progress|Done)$/.test(m[1])) { if (job) jobs.push([job, m[1]]); job = null; } else job = m[1]; } } return { todos, jobs }; };
const str = (v) => JSON.stringify(v); const low = (s) => s.toLowerCase();
/** Same page but for what `change` does to the earlier one. */
const only = (change) => (now, j, before) => { const a = of(before); const b = of(now); const want = change(a) || a; console.log(`      page: ${str(b)}`); return low(str(b.todos)) === low(str(want.todos)) && low(str(b.jobs.slice().sort())) === low(str(want.jobs.slice().sort())); };
const get = (p, name) => p.todos.find(([n]) => low(n) === name); const job = (p, name) => p.jobs.find(([n]) => low(n) === name);
export const TASKS = [
  { id: 'first', say: 'mark the first task as done', ok: only((p) => { p.todos[0][1] = true; }) },
  { id: 'uncheck', say: 'uncheck buy paint', ok: only((p) => { get(p, 'buy paint')[1] = false; }) },
  { id: 'all', say: 'mark these tasks as done', ok: (now, j, before) => only((p) => { p.todos.forEach((t) => { t[1] = true; }); })(now, j, before) || only((p) => { p.todos.forEach((t) => { if (t[2] === 'Today') t[1] = true; }); })(now, j, before) },
  { id: 'add', say: 'add a task called call mom', ok: (now, j, before) => { const a = of(before); const b = of(now); console.log(`      page: ${str(b)}`); return b.todos.length === a.todos.length + 1 && Boolean(get(b, 'call mom')) && !get(b, 'call mom')[1] && low(str(b.todos.filter(([n]) => low(n) !== 'call mom'))) === low(str(a.todos)) && str(a.jobs) === str(b.jobs); } },
  { id: 'rename', say: 'rename fix the bike to fix the red bike', ok: only((p) => { get(p, 'fix the bike')[0] = 'Fix the red bike'; }) },
  { id: 'hedge', say: 'set trim the hedge to done', ok: only((p) => { job(p, 'trim the hedge')[1] = 'Done'; }) },
  { id: 'jobs', say: 'mark all the garden jobs as done', ok: only((p) => { p.jobs.forEach((t) => { t[1] = 'Done'; }); }) },
  { id: 'mow', say: 'add a job called mow the lawn to garden jobs', ok: (now, j, before) => { const a = of(before); const b = of(now); console.log(`      page: ${str(b)}`); return new RegExp('mow the lawn', 'i').test(now.join()) && str(a.todos) === str(b.todos) && b.jobs.filter(([n]) => low(n) !== 'mow the lawn').length === a.jobs.length; } },
  { id: 'delete', say: 'delete the task plan the picnic', ok: only((p) => { p.todos = p.todos.filter(([n]) => low(n) !== 'plan the picnic'); }) },
  { id: 'move', say: 'move water the plants to later', ok: (now, j, before) => { const a = of(before); const b = of(now); console.log(`      page: ${str(b)}`); const t = b.todos.filter(([n]) => low(n) === 'water the plants'); const rest = (p) => str(p.todos.filter(([n]) => low(n) !== 'water the plants')); return t.length === 1 && t[0][2] === 'Later' && rest(a) === rest(b) && str(a.jobs) === str(b.jobs); } },
  { id: 'back', say: 'move water the plants to today', ok: (now, j, before) => { const a = of(before); const b = of(now); console.log(`      page: ${str(b)}`); const t = b.todos.filter(([n]) => low(n) === 'water the plants'); const rest = (p) => str(p.todos.filter(([n]) => low(n) !== 'water the plants')); return t.length === 1 && t[0][2] === 'Today' && rest(a) === rest(b); } },
  { id: 'plan', say: 'add a task called plan the picnic to later', ok: (now, j, before) => { const a = of(before); const b = of(now); console.log(`      page: ${str(b)}`); return b.todos.length === a.todos.length + 1 && get(b, 'plan the picnic')?.[2] === 'Later'; } },
  { id: 'left', say: 'what is still not done on this page?', ok: (now, j, before) => { const a = of(before); console.log(`      page: ${str(of(now))}`); return str(a) === str(of(now)) && a.todos.every(([n, on]) => j.say.toLowerCase().includes(low(n)) === !on) && a.jobs.every(([n, s]) => j.say.toLowerCase().includes(low(n)) === (s !== 'Done')); } },
];
