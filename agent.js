/* Life OS: the smart agent (version 1). A chat in the agent tab. Each question goes to the helper service with a small
   slice of the week (events, open tasks, approved notes; never money or boundaries). The answer may carry suggested actions:
   moving one flexible task inside today happens on its own with an undo; everything else waits for the person's approval. */
const AGENT_KEEP = 30;
const AGENT_ERRORS = {
  'no-key': 'הסוכן עוד לא מחובר למנוע. צריך להריץ את התקנת שירות העזר.',
  'not-paired': 'המכשיר הזה לא מחובר לסוכן. אפשר לאפס את המכשירים בהתקנת שירות העזר.',
  'daily-limit': 'הגעת למגבלת הפניות להיום. הסוכן יחזור מחר.',
  credit: 'נגמר הקרדיט במנוע. אפשר לטעון עוד ב־Claude Console.',
  'bad-key': 'המפתח של המנוע לא תקין. צריך לשמור מפתח חדש ולהריץ את התקנת שירות העזר.',
  busy: 'המנוע עמוס כרגע. נסה שוב בעוד דקה.',
  refusal: 'הסוכן לא יכול לענות על זה.',
  engine: 'משהו השתבש בתשובה של המנוע. נסה לנסח שוב.',
  network: 'אין חיבור לשירות העזר. בדוק אינטרנט ונסה שוב.'
};
let agentBusy = false, agentError = '';

function agentNormalize() {
  const a = db.agent && typeof db.agent === 'object' && !Array.isArray(db.agent) ? db.agent : {};
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(a.secret || '')) a.secret = '';
  if (!Array.isArray(a.chat)) a.chat = [];
  if (!Array.isArray(a.notes)) a.notes = [];
  a.notes = a.notes.filter(n => n && typeof n.text === 'string' && n.text.trim());
  for (const n of a.notes) if (!n.id) n.id = uid();
  a.chat = a.chat.filter(m => m && (m.role === 'user' || m.role === 'assistant')).slice(-AGENT_KEEP);
  db.agent = a;
}

function agentSecret() {
  if (!db.agent.secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    db.agent.secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return db.agent.secret;
}

const agentKind = t => (typeof kindOf === 'function' ? kindOf(t.text, typeof TASK_KIND === 'string' ? TASK_KIND : 'g') : 'g');

/* What the engine sees: this week's calendar, open tasks and approved notes. Nothing about money or boundaries. */
function agentContext() {
  const today = day(), n = new Date(), events = [];
  for (let i = 0; i < 7; i++) {
    const d = plusDays(today, i);
    for (const x of eventsOn(d)) events.push({date: d, time: x.time || '', end: x.end || '', text: String(x.text || '').slice(0, 200),
      kind: x.kind === 'block' ? (typeof kindOf === 'function' ? kindOf(x.text) || 'לא מוגדר' : '') : 'f'});
  }
  const names = {p: 'מוגן', f: 'קבוע', g: 'גמיש'};
  for (const e of events) e.kind = names[e.kind] || e.kind;
  const tasks = db.tasks.filter(t => !t.done).slice(0, 80).map(t => ({id: t.id, text: String(t.text || '').slice(0, 200), date: t.date || '',
    time: t.time || '', kind: names[agentKind(t)] || 'גמיש', postponed: t.postponed || 0, fromShare: !!t.inbox, remindUntilDone: !!t.nag}));
  return {today, now: String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'),
    weekday: n.toLocaleDateString('he-IL', {weekday: 'long'}), name: db.profile?.name || '', events: events.slice(0, 120), tasks,
    notes: db.agent.notes.map(x => x.text)};
}

async function askAgent(text, mode = 'chat') {
  text = String(text || '').trim();
  if (!text || agentBusy || typeof HELPER_URL === 'undefined' || !HELPER_URL) return;
  agentNormalize();
  db.agent.chat.push({role: 'user', text, at: Date.now()});
  agentBusy = true; agentError = ''; save(); render();
  const current = typeof vaultEpoch === 'undefined' ? 0 : vaultEpoch;
  let data, failure = '';
  try {
    const res = await fetch(HELPER_URL + '/agent/' + agentSecret(), {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode, context: agentContext(), messages: db.agent.chat.slice(-12).map(m => ({role: m.role, text: m.text}))})});
    data = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data.reply !== 'string') failure = data?.error || 'engine';
  } catch { failure = 'network'; }
  agentBusy = false;
  if (typeof activeVault === 'function' && !activeVault(current)) return;
  if (failure) { agentError = AGENT_ERRORS[failure] || AGENT_ERRORS.engine; save(); render(); return; }
  const msg = {role: 'assistant', text: data.reply, at: Date.now(), actions: (data.actions || []).map(a => ({...a, state: 'pending'}))};
  db.agent.chat.push(msg);
  for (const a of msg.actions) if (a.type === 'move_flexible') agentAutoMove(a);
  db.agent.chat = db.agent.chat.slice(-AGENT_KEEP);
  save(); render();
}

function sendAgent(event) {
  event.preventDefault();
  const box = document.getElementById('agent-text'), text = box?.value || '';
  if (box) box.value = '';
  askAgent(text);
}

/* Independent level: move one flexible task planned for today into a free slot today, then tell the person (with undo). */
function agentAutoMove(a) {
  const t = db.tasks.find(x => x.id === a.id), today = day();
  if (!t || t.done || t.date !== today || agentKind(t) !== 'g' || !a.time || (a.date && a.date !== today)) { a.state = 'skipped'; return; }
  const start = dayMin(a.time), end = start + 60;
  const busy = typeof dayProposal === 'function' ? dayProposal(today).filter(b => b.id !== 't:' + t.id && b.time) : [];
  if (busy.some(b => start < dayMin(b.end) && end > dayMin(b.time))) { a.state = 'skipped'; return; }
  a.undo = {time: t.time || ''}; t.time = a.time; a.state = 'auto';
}

const agentTask = id => db.tasks.find(x => x.id === id);

/* Needs-approval level: the person taps "אשר". */
function agentApply(a) {
  if (a.type === 'add_task') db.tasks.push({id: uid(), text: a.text, date: a.date, time: a.remind ? '' : a.time, priority: 'normal', category: '', repeat: '',
    project: '', goal: '', subtasks: [], done: false, source: 'agent', ...(a.remind ? {nag: true, nagStart: a.time || '09:00'} : {})});
  else if (a.type === 'add_event') {
    if (!a.date) return false;
    db.events.push({id: uid(), text: a.text, date: a.date, time: a.time, repeat: '', source: 'agent'});
  } else if (a.type === 'complete_task') {
    const i = db.tasks.findIndex(x => x.id === a.id);
    if (i < 0 || db.tasks[i].done) return false;
    completeTask(i); return true;
  } else if (a.type === 'reschedule_task') {
    const t = agentTask(a.id);
    if (!t || !a.date) return false;
    t.date = a.date; t.time = a.time;
  } else if (a.type === 'remind_task') {
    const t = agentTask(a.id);
    if (!t || t.done) return false;
    t.nag = true; t.nagStart = a.time || '09:00';
  } else if (a.type === 'add_note') {
    if (!db.agent.notes.some(n => n.text === a.text)) db.agent.notes.push({id: uid(), text: a.text, at: Date.now()});
  } else return false;
  return true;
}

function agentAction(m, k, how) {
  const a = db.agent.chat[m]?.actions?.[k];
  if (!a) return;
  if (how === 'undo' && a.state === 'auto') { const t = agentTask(a.id); if (t) t.time = a.undo?.time || ''; a.state = 'undone'; }
  else if (a.state === 'pending' && how === 'yes') a.state = agentApply(a) ? 'done' : 'failed';
  else if (a.state === 'pending' && how === 'no') a.state = 'rejected';
  else return;
  save(); render();
}

function agentActionText(a) {
  const when = [a.date ? new Date(a.date + 'T12:00:00').toLocaleDateString('he-IL', {weekday: 'short', day: 'numeric', month: 'numeric'}) : '', a.time].filter(Boolean).join(' ');
  const name = agentTask(a.id)?.text || a.text;
  const remind = a.remind || a.type === 'remind_task' ? ` · תזכורת מ־${a.time || '09:00'} כל שעתיים עד שתסמן` : '';
  if (remind) return (a.type === 'remind_task' ? `להזכיר עד שתסמן: ${name}` : `משימה חדשה: ${a.text}`) + (a.date ? ` · ${new Date(a.date + 'T12:00:00').toLocaleDateString('he-IL', {weekday: 'short', day: 'numeric', month: 'numeric'})}` : '') + remind;
  return {add_task: `משימה חדשה: ${a.text}`, add_event: `אירוע חדש: ${a.text}`, complete_task: `לסמן כבוצע: ${name}`,
    reschedule_task: `להעביר: ${name}`, move_flexible: `הזזתי: ${name}`, add_note: `לזכור עליך: ${a.text}`}[a.type] + (when && a.type !== 'add_note' ? ` · ${when}` : '');
}

function agentActionRow(a, m, k) {
  const states = {done: 'בוצע ✓', rejected: 'בוטל', failed: 'לא הצלחתי לבצע', skipped: 'לא הזזתי: החלון לא פנוי', undone: 'הוחזר למקום'};
  const buttons = a.state === 'pending' ? `<button type="button" class="primary" onclick="agentAction(${m},${k},'yes')">אשר</button> <button type="button" onclick="agentAction(${m},${k},'no')">בטל</button>`
    : a.state === 'auto' ? `<small>בוצע לבד</small> <button type="button" onclick="agentAction(${m},${k},'undo')">בטל</button>` : `<small>${states[a.state] || ''}</small>`;
  return `<div class="line agent-act"><span>${esc(agentActionText(a))}</span>${buttons}</div>`;
}

function agentScreen() {
  agentNormalize();
  const ready = typeof HELPER_URL !== 'undefined' && !!HELPER_URL;
  const chat = db.agent.chat.map((x, m) => `<div class="agent-msg ${x.role}"><p>${esc(x.text).replace(/\n/g, '<br>')}</p>${(x.actions || []).map((a, k) => agentActionRow(a, m, k)).join('')}</div>`).join('');
  return `<div class="agenthead"><i class="orb big" aria-hidden="true"></i><h1>הסוכן</h1>
    <p class="muted">שאל על היום שלך, כתוב משימה במשפט חופשי, או בקש סידור יום. כל שינוי מחכה לאישור שלך.</p></div>
    <section class="agent-chat">${chat || '<p class="muted">לדוגמה: "מה יש לי מחר?", "תזכיר לי לקנות מתנה ביום חמישי", "מתי יש לי חלון לאימון?"</p>'}
    ${agentBusy ? '<p class="muted" role="status">חושב…</p>' : ''}${agentError ? `<p class="agent-error" role="alert">${esc(agentError)}</p>` : ''}
    ${ready ? `<form onsubmit="sendAgent(event)"><textarea id="agent-text" rows="2" placeholder="מה תרצה?" ${agentBusy ? 'disabled' : ''}></textarea>
      <button type="submit" class="primary" ${agentBusy ? 'disabled' : ''}>שלח</button> <button type="button" onclick="askAgent('תסדר לי את היום','plan')" ${agentBusy ? 'disabled' : ''}>תסדר לי את היום</button></form>`
      : '<p class="muted">הסוכן צריך את שירות העזר, שעוד לא מחובר.</p>'}</section>`;
}

/* Evening plan: when the evening card shows (for example after the evening notification), the agent orders tomorrow
   once, on the phone's own data, like any question. Its times fill tasks that have no time of their own;
   the person then approves or changes the plan as before. Nothing is prepared in the background. */
let agentPlanBusy = '', agentPlanError = '';
async function agentEveningPlan(date, again) {
  agentNormalize();
  if (typeof HELPER_URL === 'undefined' || !HELPER_URL || agentPlanBusy) return;
  if (!again && (db.day.agentPlans[date] || agentPlanError === date)) return;
  agentPlanBusy = date;
  if (again) render();
  const current = typeof vaultEpoch === 'undefined' ? 0 : vaultEpoch;
  let data = null, failure = '';
  try {
    const res = await fetch(HELPER_URL + '/agent/' + agentSecret(), {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'plan', context: agentContext(), messages: [{role: 'user', text: 'EVENING_PLAN ' + date}]})});
    data = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data.reply !== 'string') failure = data?.error || 'engine';
  } catch { failure = 'network'; }
  agentPlanBusy = '';
  if (typeof activeVault === 'function' && !activeVault(current)) return;
  if (failure) { agentPlanError = date; agentPlanReason = AGENT_ERRORS[failure] || AGENT_ERRORS.engine; render(); return; }
  agentPlanError = '';
  const open = new Set(db.tasks.filter(t => !t.done).map(t => t.id)), times = {};
  for (const a of data.actions || []) if (a.type === 'reschedule_task' && a.date === date && /^\d{2}:\d{2}$/.test(a.time) && open.has(a.id)) times[a.id] = a.time;
  db.day.agentPlans[date] = {summary: data.reply.slice(0, 600), times, at: Date.now()};
  if (db.day.plans[date]?.status !== 'approved') delete db.day.plans[date];
  save(); render();
}
let agentPlanReason = '';

function agentPlanNote(date) {
  const p = db.day.agentPlans?.[date];
  if (agentPlanBusy === date) return '<p class="muted" role="status">הסוכן מסדר את מחר לפי היומן, המשימות וההעדפות שלך…</p>';
  if (agentPlanError === date) return `<p class="muted">הסוכן לא הצליח לסדר הפעם. ${esc(agentPlanReason)} בינתיים זו הצעה רגילה.</p><button type="button" onclick="agentEveningPlan('${date}',true)">לנסות שוב עם הסוכן</button>`;
  if (!p) return '';
  return `<p class="agent-plan"><b>הסוכן:</b> ${esc(p.summary)}</p><button type="button" onclick="agentEveningPlan('${date}',true)">לסדר מחדש</button>`;
}

function agentForgetChat() { db.agent.chat = []; agentError = ''; save(); render(); }
function agentRemoveNote(id) { db.agent.notes = db.agent.notes.filter(n => n.id !== id); save(); render(); }
function agentAddNote(event) {
  event.preventDefault();
  const box = document.getElementById('agent-note'), text = String(box?.value || '').trim().slice(0, 300);
  if (!text) return;
  db.agent.notes.push({id: uid(), text, at: Date.now()}); save(); render();
}

/* Settings: "what the agent knows about me". The person can add, read and delete every line. */
function agentSettings() {
  agentNormalize();
  return `<section><h2>מה הסוכן יודע עליי</h2><p class="muted">הסוכן רואה רק את השורות האלה, את היומן ואת המשימות הפתוחות, וזה רק כשאתה שואל אותו. כסף וגבולות אישיים לא נשלחים אליו.</p>
    ${db.agent.notes.map(n => `<div class="line"><span>${esc(n.text)}</span><button type="button" onclick="agentRemoveNote('${esc(n.id)}')">מחק</button></div>`).join('') || '<p class="muted">עוד אין כאן כלום.</p>'}
    <form onsubmit="agentAddNote(event)"><input id="agent-note" placeholder="למשל: מעדיף להתאמן בערב"><button type="submit">הוסף</button></form>
    <button type="button" onclick="agentForgetChat()">מחיקת השיחה עם הסוכן</button></section>`;
}
