/* Life OS: evening notifications and read-only calendar links, through the helper service. */
const HELPER_URL = 'https://lifeos-helper.lifeos-99db4c.workers.dev';
const helperReady = () => Boolean(HELPER_URL);
let syncBusy = false, syncNote = '';

function syncNormalize() {
  if (!Array.isArray(db.day.calendars)) db.day.calendars = [];
  db.day.calendars = db.day.calendars.filter(c => c && typeof c.url === 'string');
  for (const c of db.day.calendars) { if (!c.id) c.id = uid(); c.name = String(c.name || 'יומן'); }
}

const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

/* Each step has its own time limit, so a stuck step shows a clear message instead of nothing. */
const STEP_LIMIT = 15000;
function step(name, promise, ms = STEP_LIMIT) {
  return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(Error('לא ענה בזמן')), ms))])
    .catch(err => { throw Error(`לא הצליח בשלב "${name}": ${err?.message || err}`); });
}

async function pushRegistration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg?.active) return reg;
  return navigator.serviceWorker.ready;
}

async function sendSubscription(sub) {
  const res = await fetch(HELPER_URL + '/subscribe', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subscription: sub.toJSON(), eveningTime: db.day.eveningTime, tz: Intl.DateTimeFormat().resolvedOptions().timeZone})});
  if (!res.ok) throw Error('השירות החזיר ' + res.status);
}

let pushBusy = false;
async function enableNotifications(button) {
  if (!helperReady() || pushBusy) return;
  pushBusy = true;
  if (button) { button.disabled = true; button.textContent = 'מפעיל…'; }
  try {
    if (!('Notification' in window) || !navigator.serviceWorker || !('PushManager' in window)) throw Error('המכשיר לא תומך. פתח את Life OS מהאייקון במסך הבית.');
    const permission = await step('אישור התראות', Notification.requestPermission());
    if (permission !== 'granted') throw Error('ההתראות לא אושרו. אפשר לאשר בהגדרות האייפון > עדכונים > Life OS.');
    const reg = await step('חיבור לאפליקציה המותקנת', pushRegistration());
    const key = await step('קבלת מפתח מהשירות', fetch(HELPER_URL + '/vapid').then(r => { if (!r.ok) throw Error('השירות החזיר ' + r.status); return r.json(); }));
    const sub = await step('רישום אצל אפל', reg.pushManager.getSubscription().then(s => s || reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(key.publicKey)})), 30000);
    await step('שמירה בשירות', sendSubscription(sub));
    db.day.push = true; save();
    syncNote = 'ההתראה בערב פעילה.';
  } catch (err) { syncNote = err.message; }
  pushBusy = false;
  render();
}

async function pushRefresh(sub) {
  if (!helperReady() || !db.day?.push) return;
  try {
    sub ||= await (await pushRegistration()).pushManager.getSubscription();
    if (sub) await sendSubscription(sub);
  } catch {}
}

async function testNotification(button) {
  if (button) { button.disabled = true; button.textContent = 'שולח…'; }
  try {
    const sub = await step('חיבור לאפליקציה המותקנת', pushRegistration().then(r => r.pushManager.getSubscription()));
    if (!sub) throw Error('ההתראה לא רשומה במכשיר. כבה והפעל אותה מחדש.');
    const res = await step('שליחה', fetch(HELPER_URL + '/test', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({endpoint: sub.endpoint})}));
    const data = await res.json().catch(() => ({}));
    syncNote = res.ok ? 'נשלחה התראת בדיקה. היא אמורה להגיע תוך כמה שניות.' : res.status === 404 ? 'השירות לא מכיר את המכשיר. כבה והפעל את ההתראה מחדש.' : res.status === 429 ? 'אפשר לשלוח בדיקה פעם בדקה.' : 'השליחה נכשלה (' + (data.status || res.status) + ').';
  } catch (err) { syncNote = err.message; }
  render();
}

async function disableNotifications() {
  try {
    const sub = await step('חיבור לאפליקציה המותקנת', pushRegistration().then(r => r.pushManager.getSubscription()));
    if (sub) { await fetch(HELPER_URL + '/unsubscribe', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({endpoint: sub.endpoint})}); await sub.unsubscribe(); }
  } catch {}
  db.day.push = false; save(); syncNote = 'ההתראה בערב כבויה.'; render();
}

/* Parse simple calendar events. Complex repeats and multi-day events are skipped, like the file import. */
function icsParse(raw) {
  raw = raw.replace(/\r?\n[ \t]/g, '');
  const out = [], un = v => (v || '').replace(/\\[nN]/g, '\n').replace(/\\([,;\\])/g, '$1');
  for (const b of raw.split('BEGIN:VEVENT').slice(1)) {
    const p = {};
    for (const l of b.split('END:VEVENT')[0].split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0) p[l.slice(0, i).split(';')[0].toUpperCase()] = {key: l.slice(0, i), v: l.slice(i + 1)}; }
    try {
      const a = parseICSDate(p.DTSTART), z = parseICSDate(p.DTEND), r = p.RRULE?.v || '';
      if (!a.date || p['RECURRENCE-ID'] || p.EXDATE) continue;
      if (z.time && z.date !== a.date || !a.time && z.date && z.date !== plusDays(a.date, 1)) continue;
      if (r && !/^FREQ=(DAILY|WEEKLY|MONTHLY)(;UNTIL=\d{8}(T\d{6}Z?)?)?$/.test(r)) continue;
      if (/^CANCELLED$/i.test(p.STATUS?.v || '')) continue;
      out.push({text: un(p.SUMMARY?.v) || 'אירוע', date: a.date, time: a.time, end: z.time && z.time > a.time ? z.time : '',
        address: un(p.LOCATION?.v), repeat: r.match(/FREQ=(\w+)/)?.[1].toLowerCase() || '',
        until: (r.match(/UNTIL=(\d{8})/)?.[1] || '').replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'), icsUid: p.UID?.v || ''});
    } catch {}
  }
  return out;
}

/* Replace the events of one linked calendar with what the link returns now. */
function applyCalendar(cal, events) {
  const old = new Map(db.events.filter(x => x.calId === cal.id).map(x => [x.icsUid + '|' + x.date, x.id]));
  db.events = db.events.filter(x => x.calId !== cal.id);
  for (const x of events) db.events.push({...x, id: old.get(x.icsUid + '|' + x.date) || uid(), calId: cal.id, calName: cal.name});
  cal.synced = Date.now(); cal.count = events.length;
}

async function syncCalendars(force) {
  if (!helperReady() || syncBusy || !db.day?.calendars?.length) return;
  const due = db.day.calendars.filter(c => force || !c.synced || Date.now() - c.synced > 30 * 60 * 1000);
  if (!due.length) return;
  syncBusy = true;
  const current = typeof vaultEpoch === 'undefined' ? 0 : vaultEpoch;
  try {
    for (const cal of due) {
      try {
        const res = await fetch(HELPER_URL + '/ics?url=' + encodeURIComponent(cal.url));
        if (!res.ok) throw Error();
        const events = icsParse(await res.text());
        if (typeof activeVault === 'function' && !activeVault(current)) return;
        applyCalendar(cal, events); cal.error = '';
      } catch { cal.error = 'לא הצלחתי לקרוא את היומן'; }
    }
    save(); render();
  } finally { syncBusy = false; }
}

function addCalendar(event) {
  event.preventDefault();
  const x = Object.fromEntries(new FormData(event.target));
  const url = String(x.url || '').trim();
  if (!/^(https|webcal):\/\//i.test(url)) { alert('הדבק קישור שמתחיל ב־https או webcal'); return; }
  db.day.calendars.push({id: uid(), name: String(x.name || '').trim() || 'יומן', url});
  save(); syncCalendars(true); render();
}

function removeCalendar(id) {
  const cal = db.day.calendars.find(c => c.id === id);
  if (!cal || !confirm(`להסיר את "${cal.name}"? האירועים שלו יימחקו מ־Life OS בלבד.`)) return;
  db.events = db.events.filter(x => x.calId !== id);
  db.day.calendars.splice(db.day.calendars.indexOf(cal), 1);
  save(); render();
}

function syncSettings() {
  if (!helperReady()) return '';
  syncNormalize();
  return `<section><h2>התראות ויומנים</h2>
    <p>${db.day.push ? 'ההתראה בערב פעילה, בשעה שבחרת למעלה.' : 'קבל התראה בערב כשהתוכנית למחר מוכנה.'}</p>
    ${db.day.push ? '<button type="button" class="primary" onclick="testNotification(this)">שליחת התראת בדיקה</button> <button type="button" onclick="disableNotifications()">כיבוי ההתראה</button>' : '<button type="button" class="primary" onclick="enableNotifications(this)">הפעלת התראה בערב</button>'}
    ${syncNote ? `<p class="muted">${esc(syncNote)}</p>` : ''}
    <h3>יומנים מחוברים</h3>
    ${db.day.calendars.map(c => `<div class="line"><span>${esc(c.name)}<small>${c.error ? esc(c.error) : c.synced ? `${c.count || 0} אירועים · עודכן ${new Date(c.synced).toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'})}` : 'ממתין לסנכרון'}</small></span>
      <button type="button" onclick="removeCalendar('${esc(c.id)}')">הסרה</button></div>`).join('') || '<p class="muted">עוד לא חיברת יומן.</p>'}
    <form onsubmit="addCalendar(event)"><label for="cal-name">שם היומן</label><input id="cal-name" name="name" placeholder="למשל: עבודה">
    <label for="cal-url">קישור יומן פרטי (ICS)</label><input id="cal-url" name="url" required inputmode="url" placeholder="https://...">
    <button class="primary">חיבור יומן</button></form>
    <button type="button" onclick="syncCalendars(true)">סנכרון עכשיו</button>
    <p class="muted">היומן מחובר לקריאה בלבד. השינויים שתעשה ביומן המקורי יופיעו כאן תוך כחצי שעה.</p></section>`;
}
