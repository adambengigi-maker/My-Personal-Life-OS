/* Life OS: "My Day" planning (evening proposal, morning approval, safe auto-move). */
const dayKinds = {p: 'מוגן', f: 'קבוע', g: 'גמיש'};
let dayView = '', dayAsk = null, dayEdit = '';
/* Ordinary tasks start as flexible without a question; the tag can be tapped to change it. */
const TASK_KIND = 'g';

function dayNormalize() {
  const d = db.day && typeof db.day === 'object' && !Array.isArray(db.day) ? db.day : {};
  if (!/^\d{2}:\d{2}$/.test(d.eveningTime || '')) d.eveningTime = '21:00';
  if (!d.kinds || typeof d.kinds !== 'object') d.kinds = {};
  if (!d.plans || typeof d.plans !== 'object') d.plans = {};
  if (!d.agentPlans || typeof d.agentPlans !== 'object' || Array.isArray(d.agentPlans)) d.agentPlans = {};
  for (const k of Object.keys(d.agentPlans)) if (k < plusDays(day(), -1)) delete d.agentPlans[k];
  db.day = d;
}

const dayKey = text => String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
const dayMin = t => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + m; };
const dayTime = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const tomorrow = () => plusDays(day(), 1);
const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };

function kindOf(text, fallback) { return db.day.kinds[dayKey(text)] || fallback || ''; }

/* Free slot search inside 08:00-22:00 that overlaps no busy block. */
function freeSlot(busy, length, from = 8 * 60, skip = null) {
  for (let s = Math.ceil(from / 30) * 30; s + length <= 22 * 60; s += 30) {
    if (busy.every(b => b === skip || !b.time || s >= dayMin(b.end) || s + length <= dayMin(b.time))) return s;
  }
  return -1;
}

/* Build the proposal for a date from calendar events and open tasks. */
function dayProposal(date) {
  const blocks = eventsOn(date).filter(x => x.time).map(x => ({
    id: 'e:' + (x.id || x.i) , text: x.text, time: x.time,
    end: x.end || dayTime(Math.min(dayMin(x.time) + 60, 24 * 60 - 1)),
    kind: x.kind === 'block' ? kindOf(x.text) : 'f', src: 'event', ext: x.kind !== 'block'
  }));
  const open = db.tasks.filter(t => !t.done && t.date && t.date <= date);
  const start = date === day() ? Math.max(8 * 60, nowMin()) : 8 * 60;
  // Times the agent suggested for this date (evening plan) come first; a time that now collides falls back to the first free slot.
  const suggested = db.day.agentPlans?.[date]?.times || {};
  const fits = (at, length) => at >= start && at + length <= 24 * 60 && blocks.every(b => !b.time || at >= dayMin(b.end) || at + length <= dayMin(b.time));
  for (const t of open) {
    const length = 60;
    const kind = kindOf(t.text, TASK_KIND);
    const hint = /^\d{2}:\d{2}$/.test(suggested[t.id] || '') ? dayMin(suggested[t.id]) : -1;
    const at = t.time && /^\d{2}:\d{2}$/.test(t.time) ? dayMin(t.time) : hint >= 0 && fits(hint, length) ? hint : freeSlot(blocks, length, start);
    blocks.push({id: 't:' + t.id, text: t.text, time: at < 0 ? '' : dayTime(at),
      end: at < 0 ? '' : dayTime(at + length), kind, src: 'task', carried: t.date < date,
      postponed: t.postponed || 0});
  }
  return blocks.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
}

const daySig = date => JSON.stringify(eventsOn(date).map(x => [x.id, x.time, x.end]));
const dayNeedsKind = blocks => blocks.find(b => !b.kind);

function approveDay(date) {
  const blocks = dayProposal(date);
  if (dayNeedsKind(blocks)) { dayView = 'kind'; render(); return; }
  for (const b of blocks) if (b.src === 'task' && b.carried) {
    const t = db.tasks.find(x => 't:' + x.id === b.id);
    if (t) { t.date = date; t.postponed = (t.postponed || 0) + 1; }
  }
  db.day.plans[date] = {status: 'approved', at: Date.now(), sig: daySig(date), blocks: dayProposal(date)};
  dayView = ''; dayEdit = ''; save(); render();
  if (date !== day() && typeof setVaultStatus === 'function') setVaultStatus('התוכנית למחר אושרה. בבוקר תראה רק מה שהשתנה.');
}

function setKind(text, kind) {
  if (!dayKinds[kind]) return;
  db.day.kinds[dayKey(text)] = kind;
  // Keep approved plans in step, except calendar meetings, which always stay fixed.
  for (const plan of Object.values(db.day.plans)) for (const b of plan.blocks || [])
    if (dayKey(b.text) === dayKey(text) && !b.ext) b.kind = kind;
  save(); render();
}

/* After approval: if the calendar changed and exactly one flexible block now collides,
   move only that block to a free slot the same day. Never touches protected or fixed blocks. */
function dayReconcile(date) {
  const plan = db.day.plans[date];
  if (!plan || plan.status !== 'approved' || plan.sig === daySig(date)) return null;
  const events = dayProposal(date).filter(b => b.src === 'event');
  const keep = plan.blocks.filter(b => b.src === 'task');
  const hit = keep.filter(b => b.time && events.some(e => dayMin(b.time) < dayMin(e.end) && dayMin(e.time) < dayMin(b.end)));
  const result = {date, from: plan.sig, events, blocks: [...events, ...keep]};
  if (hit.length === 1 && hit[0].kind === 'g') {
    const b = hit[0], length = dayMin(b.end) - dayMin(b.time);
    const at = freeSlot(result.blocks, length, 8 * 60, b);
    if (at >= 0) {
      result.moved = {id: b.id, text: b.text, from: b.time, to: dayTime(at)};
      b.time = dayTime(at); b.end = dayTime(at + length);
    } else result.conflict = b;
  } else if (hit.length) result.conflict = hit[0];
  plan.blocks = result.blocks.sort((a, z) => (a.time || '99').localeCompare(z.time || '99'));
  plan.sig = daySig(date);
  if (result.moved) plan.moved = result.moved;
  if (result.conflict) plan.conflict = result.conflict.id;
  save();
  return result;
}

function undoMove(date) {
  const plan = db.day.plans[date], m = plan?.moved;
  if (!m) return;
  const b = plan.blocks.find(x => x.id === m.id);
  if (b) { const len = dayMin(b.end) - dayMin(b.time); b.time = m.from; b.end = dayTime(dayMin(m.from) + len); }
  plan.conflict = m.id; delete plan.moved; save(); render();
}

function moveTomorrow(date, id) {
  const t = db.tasks.find(x => 't:' + x.id === id), plan = db.day.plans[date];
  if (t) { t.date = plusDays(date, 1); t.postponed = (t.postponed || 0) + 1; }
  if (plan) { plan.blocks = plan.blocks.filter(b => b.id !== id); delete plan.conflict; }
  save(); render();
}

const dayTask = id => db.tasks.find(x => 't:' + x.id === id);

/* "I want to change": open the plan for editing. An approved plan goes back to a proposal. */
function dayChange(date) {
  if (db.day.plans[date]) { delete db.day.plans[date]; save(); }
  dayEdit = date; render();
}

function dayTaskTime(id, value) {
  const t = dayTask(id);
  if (!t || (value && !/^\d{2}:\d{2}$/.test(value))) return;
  t.time = value || ''; save(); render();
}

/* The person moves a task off this day: it goes to the next day and counts as a postponement. */
function dayPostpone(date, id) {
  const t = dayTask(id);
  if (!t) return;
  t.date = plusDays(date, 1); t.postponed = (t.postponed || 0) + 1; save(); render();
}

/* After a conflict (or an undo), the person can send the block to the first free slot that day. */
function moveToFree(date, id) {
  const plan = db.day.plans[date], b = plan?.blocks.find(x => x.id === id);
  if (!b || !b.time) return;
  const length = dayMin(b.end) - dayMin(b.time);
  const at = freeSlot(plan.blocks, length, date === day() ? Math.max(8 * 60, nowMin()) : 8 * 60, b);
  if (at < 0) { if (typeof setVaultStatus === 'function') setVaultStatus('לא מצאתי חלון פנוי היום. אפשר להעביר למחר.'); return; }
  b.time = dayTime(at); b.end = dayTime(at + length);
  plan.blocks.sort((a, z) => (a.time || '99').localeCompare(z.time || '99'));
  delete plan.conflict; save(); render();
}

function stuckAnswer(id, how) {
  const t = db.tasks.find(x => x.id === id);
  if (!t) return;
  if (how === 'time') { t.time = dayTime(Math.max(freeSlot(dayProposal(t.date || day()), 60), 9 * 60)); t.postponed = 0; }
  if (how === 'step') {
    const step = prompt('מה הצעד הקטן הראשון?', '');
    if (!step?.trim()) return;
    db.tasks.push({id: uid(), text: step.trim(), date: t.date || day(), subtasks: [], parentTask: t.id});
    t.postponed = 0;
  }
  if (how === 'drop') { if (!confirm('למחוק את המשימה?')) return; db.tasks.splice(db.tasks.indexOf(t), 1); }
  save(); render();
}

const dayDone = b => b.src === 'task' && !!dayTask(b.id)?.done;

function dayRows(blocks, edit = '') {
  return blocks.map(b => {
    const task = b.src === 'task', kind = b.kind ? `<span class="daytag day-${b.kind}">${dayKinds[b.kind]}</span>` : '<span class="daytag">?</span>';
    if (!edit) return `<div class="line dayrow${dayDone(b) ? ' done' : ''}"><span class="daytime">${esc(b.time || '—')}</span>
      <span>${esc(b.text)}${b.carried ? '<small>לא הספקת, עבר לכאן</small>' : ''}</span>${kind}</div>`;
    const pick = b.ext ? kind : `<select class="daykind" aria-label="סוג" data-text="${esc(b.text)}" onchange="setKind(this.dataset.text,this.value)">
      ${b.kind ? '' : '<option value="">?</option>'}${Object.entries(dayKinds).map(([k, v]) => `<option value="${k}"${k === b.kind ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
    return `<div class="dayedit"><div class="line dayrow">${task
      ? `<input class="daytimein" type="time" aria-label="שעה" value="${esc(dayTask(b.id)?.time || '')}" onchange="dayTaskTime('${esc(b.id)}',this.value)">`
      : `<span class="daytime">${esc(b.time || '—')}</span>`}
      <span>${esc(b.text)}${b.ext ? '<small>מהיומן</small>' : ''}</span>${pick}</div>
      ${task ? `<button type="button" onclick="dayPostpone('${esc(edit)}','${esc(b.id)}')">לא ביום הזה</button>` : ''}</div>`;
  }).join('') || '<p class="muted">אין כלום בתוכנית. יום פתוח.</p>';
}

/* One proposal card (tonight for tomorrow, or this morning for today), with its edit mode. */
function dayProposalCard(date, title, note) {
  const blocks = dayProposal(date), edit = dayEdit === date;
  return `<section class="daycard dayhero"><h2>${title}</h2>${note}${kindQuestion(blocks)}
    ${edit ? '<p class="muted">אפשר לשנות שעה, סוג, או להוציא משימה מהיום. פגישות מהיומן משנים ביומן עצמו.</p>' : ''}${dayRows(blocks, edit ? date : '')}
    <div class="toolbar"><button class="primary" onclick="approveDay('${date}')">${edit ? 'סיימתי, מאשר' : 'מאשר'}</button>
    ${edit ? `<button onclick="dayEdit='';render()">ביטול</button>` : `<button onclick="dayChange('${date}')">רוצה לשנות</button>`}</div></section>`;
}

function kindQuestion(blocks) {
  const b = dayNeedsKind(blocks);
  if (!b) return '';
  return `<section class="daycard"><b>סוג חדש: "${esc(b.text)}"</b><p class="muted">פעם ראשונה שזה מופיע. איך להתייחס לזה מעכשיו?</p>
    <div class="toolbar">${Object.entries(dayKinds).map(([k, v]) => `<button type="button" data-kind="${k}" data-text="${esc(b.text)}" onclick="setKind(this.dataset.text,this.dataset.kind)">${v}</button>`).join('')}</div></section>`;
}

function stuckQuestion() {
  const t = db.tasks.find(x => !x.done && (x.postponed || 0) >= 3);
  if (!t) return '';
  return `<section class="daycard"><b>"${esc(t.text)}" נדחתה כבר ${t.postponed} פעמים.</b><p class="muted">מה יעזור?</p>
    <div class="daycol"><button type="button" onclick="stuckAnswer('${esc(t.id)}','time')">לקבוע לה שעה קבועה</button>
    <button type="button" onclick="stuckAnswer('${esc(t.id)}','step')">לפרק לצעד קטן</button>
    <button type="button" onclick="stuckAnswer('${esc(t.id)}','drop')">כבר לא רלוונטי</button></div></section>`;
}

function myDay() {
  dayNormalize();
  const today = day(), next = tomorrow(), plan = db.day.plans[today];
  let h = stuckQuestion();
  const evening = nowMin() >= dayMin(db.day.eveningTime);
  if (evening && db.day.plans[next]?.status !== 'approved') {
    if (typeof agentEveningPlan === 'function') agentEveningPlan(next);
    h += dayProposalCard(next, 'התוכנית למחר מוכנה', typeof agentPlanNote === 'function' ? agentPlanNote(next) : '');
  }
  if (!plan || plan.status !== 'approved') {
    return h + dayProposalCard(today, 'התוכנית להיום', '<p class="muted">עוד לא אישרת אותה.</p>');
  }
  dayReconcile(today);
  const m = plan.moved, c = plan.conflict && plan.blocks.find(b => b.id === plan.conflict);
  const live = plan.blocks.filter(b => b.time && !dayDone(b));
  const nowB = live.find(b => dayMin(b.time) <= nowMin() && nowMin() < dayMin(b.end));
  const nextB = live.find(b => dayMin(b.time) > nowMin());
  h += `<section class="daycard dayhero">${m ? `<div class="daytoast"><span>הזזתי את "${esc(m.text)}" מ־${esc(m.from)} ל־${esc(m.to)}, לחלון פנוי. שום דבר אחר לא זז.</span><button onclick="undoMove('${today}')">בטל</button></div>` : ''}
    ${c ? `<div class="daytoast"><span>"${esc(c.text)}" מתנגש עם היומן. מה לעשות?</span><button onclick="moveToFree('${today}','${esc(c.id)}')">לחלון פנוי</button><button onclick="moveTomorrow('${today}','${esc(c.id)}')">למחר</button></div>` : ''}
    <small>עכשיו</small><h2>${esc(nowB?.text || 'זמן פנוי')}</h2>${nextB ? `<small>אחר כך: ${esc(nextB.text)}, ${esc(nextB.time)}</small>` : ''}
    <details><summary>כל התוכנית</summary>${dayRows(plan.blocks)}<button type="button" onclick="dayChange('${today}')">רוצה לשנות</button></details></section>`;
  return h;
}

function daySettings() {
  dayNormalize();
  return `<section><h2>היום שלי</h2><label for="day-evening">שעת התוכנית למחר</label>
    <input id="day-evening" type="time" value="${esc(db.day.eveningTime)}" onchange="if(/^\\d{2}:\\d{2}$/.test(this.value)){db.day.eveningTime=this.value;save();if(typeof pushRefresh==='function')pushRefresh()}">
    <p class="muted">בשעה הזו תופיע במסך הבית ההצעה למחר.</p>
    <h3>סוגי פעילות שזכרתי</h3>${Object.entries(db.day.kinds).map(([text, k]) => `<div class="line dayrow"><span>${esc(text)}</span>
      <select class="daykind" aria-label="סוג" data-text="${esc(text)}" onchange="setKind(this.dataset.text,this.value)">${Object.entries(dayKinds).map(([v, n]) => `<option value="${v}"${v === k ? ' selected' : ''}>${n}</option>`).join('')}</select></div>`).join('')
      || '<p class="muted">עוד לא סימנת סוגים. פגישות מהיומן תמיד קבועות, ומשימות רגילות גמישות.</p>'}</section>`;
}

document.head?.insertAdjacentHTML('beforeend', `<style>
.dayhero{border-radius:22px}.daycard .toolbar{display:flex;gap:8px;flex-wrap:wrap}
.dayrow{gap:10px}.daytime{width:48px;font-variant-numeric:tabular-nums;color:var(--muted);flex:none}
.daytag{font-size:12px;border-radius:999px;padding:2px 9px;background:var(--soft);white-space:nowrap}
.day-p{background:#c2456b;color:#fff}.day-f{background:#b7791f;color:#fff}.day-g{background:#2a8f86;color:#fff}
.daytoast{display:flex;gap:10px;align-items:center;background:var(--ink);color:var(--bg);border-radius:14px;padding:10px 12px;margin-bottom:10px}
.daytoast span{flex:1}.daytoast button{min-height:44px}.daycol{display:grid;gap:8px}
.dayedit{border-bottom:1px solid var(--line);padding-bottom:8px}.dayedit .line{border:0}.daytimein{width:118px!important;flex:none;margin:0}
.daykind{width:auto!important;flex:none;margin:0;padding:6px 10px}.dayrow.done span:not(.daytag){text-decoration:line-through;color:var(--muted)}
</style>`);
