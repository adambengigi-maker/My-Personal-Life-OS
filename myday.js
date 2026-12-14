/* Life OS: "My Day" planning (evening proposal, morning approval, safe auto-move). */
const dayKinds = {p: 'מוגן', f: 'קבוע', g: 'גמיש'};
let dayView = '', dayAsk = null;

function dayNormalize() {
  const d = db.day && typeof db.day === 'object' && !Array.isArray(db.day) ? db.day : {};
  if (!/^\d{2}:\d{2}$/.test(d.eveningTime || '')) d.eveningTime = '21:00';
  if (!d.kinds || typeof d.kinds !== 'object') d.kinds = {};
  if (!d.plans || typeof d.plans !== 'object') d.plans = {};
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
    kind: x.kind === 'block' ? kindOf(x.text) : 'f', src: 'event'
  }));
  const open = db.tasks.filter(t => !t.done && t.date && t.date <= date);
  const start = date === day() ? Math.max(8 * 60, nowMin()) : 8 * 60;
  for (const t of open) {
    const length = 60;
    const kind = kindOf(t.text, '');
    const at = t.time && /^\d{2}:\d{2}$/.test(t.time) ? dayMin(t.time) : freeSlot(blocks, length, start);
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
  dayView = ''; save(); render();
}

function setKind(text, kind) {
  if (!dayKinds[kind]) return;
  db.day.kinds[dayKey(text)] = kind;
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

function dayRows(blocks) {
  return blocks.map(b => `<div class="line dayrow"><span class="daytime">${esc(b.time || '—')}</span>
    <span>${esc(b.text)}${b.carried ? '<small>מאתמול</small>' : ''}</span>
    ${b.kind ? `<span class="daytag day-${b.kind}">${dayKinds[b.kind]}</span>` : '<span class="daytag">?</span>'}</div>`).join('')
    || '<p class="muted">אין כלום בתוכנית. יום פתוח.</p>';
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
    const blocks = dayProposal(next);
    h += `<section class="daycard dayhero"><h2>התוכנית למחר מוכנה</h2>${kindQuestion(blocks)}${dayRows(blocks)}
      <div class="toolbar"><button class="primary" onclick="approveDay('${next}')">מאשר</button>
      <button onclick="go('events')">רוצה לשנות</button></div></section>`;
  }
  if (!plan || plan.status !== 'approved') {
    const blocks = dayProposal(today);
    h += `<section class="daycard dayhero"><h2>התוכנית להיום</h2><p class="muted">עוד לא אישרת אותה.</p>${kindQuestion(blocks)}${dayRows(blocks)}
      <div class="toolbar"><button class="primary" onclick="approveDay('${today}')">מאשר</button>
      <button onclick="go('events')">רוצה לשנות</button></div></section>`;
    return h;
  }
  dayReconcile(today);
  const m = plan.moved, c = plan.conflict && plan.blocks.find(b => b.id === plan.conflict);
  const nowB = plan.blocks.find(b => b.time && dayMin(b.time) <= nowMin() && nowMin() < dayMin(b.end));
  const nextB = plan.blocks.find(b => b.time && dayMin(b.time) > nowMin());
  h += `<section class="daycard dayhero">${m ? `<div class="daytoast"><span>הזזתי את "${esc(m.text)}" מ־${esc(m.from)} ל־${esc(m.to)}, לחלון פנוי. שום דבר אחר לא זז.</span><button onclick="undoMove('${today}')">בטל</button></div>` : ''}
    ${c ? `<div class="daytoast"><span>"${esc(c.text)}" מתנגש עם היומן. מה לעשות?</span><button onclick="moveTomorrow('${today}','${esc(c.id)}')">למחר</button></div>` : ''}
    <small>עכשיו</small><h2>${esc(nowB?.text || 'זמן פנוי')}</h2>${nextB ? `<small>אחר כך: ${esc(nextB.text)}, ${esc(nextB.time)}</small>` : ''}
    <details><summary>כל התוכנית</summary>${dayRows(plan.blocks)}</details></section>`;
  return h;
}

function daySettings() {
  dayNormalize();
  return `<section><h2>היום שלי</h2><label for="day-evening">שעת התוכנית למחר</label>
    <input id="day-evening" type="time" value="${esc(db.day.eveningTime)}" onchange="if(/^\\d{2}:\\d{2}$/.test(this.value)){db.day.eveningTime=this.value;save();if(typeof pushRefresh==='function')pushRefresh()}">
    <p class="muted">בשעה הזו תופיע במסך הבית ההצעה למחר.</p></section>`;
}

document.head?.insertAdjacentHTML('beforeend', `<style>
.dayhero{border-radius:22px}.daycard .toolbar{display:flex;gap:8px;flex-wrap:wrap}
.dayrow{gap:10px}.daytime{width:48px;font-variant-numeric:tabular-nums;color:var(--muted);flex:none}
.daytag{font-size:12px;border-radius:999px;padding:2px 9px;background:var(--soft);white-space:nowrap}
.day-p{background:#c2456b;color:#fff}.day-f{background:#b7791f;color:#fff}.day-g{background:#2a8f86;color:#fff}
.daytoast{display:flex;gap:10px;align-items:center;background:var(--ink);color:var(--bg);border-radius:14px;padding:10px 12px;margin-bottom:10px}
.daytoast span{flex:1}.daytoast button{min-height:44px}.daycol{display:grid;gap:8px}
</style>`);
