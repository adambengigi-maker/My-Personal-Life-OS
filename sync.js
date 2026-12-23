/* Life OS: evening notifications and read-only calendar links, through the helper service. */
const HELPER_URL = 'https://lifeos-helper-lifeos-99db4c.pages.dev';
const helperReady = () => Boolean(HELPER_URL);
let syncBusy = false, syncNote = '';

function syncNormalize() {
  if (!Array.isArray(db.day.calendars)) db.day.calendars = [];
  db.day.calendars = db.day.calendars.filter(c => c && typeof c.url === 'string');
  for (const c of db.day.calendars) { if (!c.id) c.id = uid(); c.name = String(c.name || 'יומן'); }
  if (!db.day.inbox || typeof db.day.inbox !== 'object' || !/^[A-Za-z0-9_-]{32,64}$/.test(db.day.inbox.secret || '')) db.day.inbox = {secret: ''};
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
    db.day.push = true; delete db.day.nagSig; save();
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

/* Calendar links (Outlook, Google, iCloud). Repeating events are expanded into single days
   inside a window, with skipped days (EXDATE) and moved single meetings (RECURRENCE-ID). */
const WINDOWS_TZ = {'Israel Standard Time': 'Asia/Jerusalem', 'Jerusalem Standard Time': 'Asia/Jerusalem', 'UTC': 'UTC',
  'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest', 'Central European Standard Time': 'Europe/Warsaw', 'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest', 'Russian Standard Time': 'Europe/Moscow', 'Turkey Standard Time': 'Europe/Istanbul',
  'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai', 'Tokyo Standard Time': 'Asia/Tokyo',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles', 'AUS Eastern Standard Time': 'Australia/Sydney'};
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function icsZone(name) {
  if (!name) return '';
  name = name.replace(/^"|"$/g, '');
  const z = WINDOWS_TZ[name] || name.replace(/^\/[^/]+\/[^/]+\//, '');
  try { new Intl.DateTimeFormat('en', {timeZone: z}); return z; } catch { return ''; }
}

/* "20261216T080000" in zone (or UTC when z, or the phone's own zone) -> {date, time} on this phone. */
function icsLocal(date, hms, zone, utc) {
  const [y, mo, d] = date.split('-').map(Number), h = +hms.slice(0, 2), mi = +hms.slice(2, 4), sec = +hms.slice(4, 6) || 0;
  let dt;
  if (utc) dt = new Date(Date.UTC(y, mo - 1, d, h, mi, sec));
  else if (zone) {
    const fmt = new Intl.DateTimeFormat('en-GB', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
    let ms = Date.UTC(y, mo - 1, d, h, mi, sec); const target = ms;
    for (let i = 0; i < 3; i++) { const a = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value])); ms += target - Date.UTC(+a.year, +a.month - 1, +a.day, +a.hour, +a.minute, +a.second); }
    dt = new Date(ms);
  } else dt = new Date(y, mo - 1, d, h, mi, sec);
  return {date: localDate(dt), time: String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0')};
}

function icsValue(prop) {
  const m = prop.v.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{6})(Z)?)?$/);
  if (!m) return null;
  return {date: `${m[1]}-${m[2]}-${m[3]}`, hms: m[4] || '', utc: !!m[5], zone: icsZone(prop.key.match(/TZID=("[^"]+"|[^;:]+)/i)?.[1])};
}

function dayIndex(date) { const [y, m, d] = date.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); }
function fromIndex(i) { return new Date(i * 86400000).toISOString().slice(0, 10); }

/* All start days (in the event's own calendar) of a repeating rule, up to the window end. */
function ruleDays(start, rule, last, first = start) {
  const r = Object.fromEntries(rule.split(';').map(x => x.split('=')).filter(x => x.length === 2).map(([k, v]) => [k.toUpperCase(), v]));
  const every = Math.max(1, +r.INTERVAL || 1), count = +r.COUNT || 0, until = r.UNTIL ? `${r.UNTIL.slice(0, 4)}-${r.UNTIL.slice(4, 6)}-${r.UNTIL.slice(6, 8)}` : '';
  const end = until && until < last ? until : last, s0 = dayIndex(start), sd = new Date(start + 'T12:00:00Z');
  const byday = (r.BYDAY || '').split(',').filter(Boolean).map(x => ({n: +(x.match(/^[+-]?\d+/)?.[0] || 0), d: DAY_CODES.indexOf(x.slice(-2))}));
  const bymd = (r.BYMONTHDAY || '').split(',').filter(Boolean).map(Number);
  const out = [];
  const add = d => { if (d >= start && d <= end && (!count || out.length < count)) out.push(d); };
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) return [start];
  // Without COUNT, jump close to the window instead of walking from a start years ago.
  const gap = count ? 0 : Math.max(0, dayIndex(first) - s0), fd = new Date(first + 'T12:00:00Z');
  const k0 = !gap ? 0 : r.FREQ === 'DAILY' ? Math.floor(gap / every) : r.FREQ === 'WEEKLY' ? Math.max(0, Math.floor(gap / (7 * every)) - 1)
    : Math.max(0, Math.floor(((fd.getUTCFullYear() - sd.getUTCFullYear()) * 12 + fd.getUTCMonth() - sd.getUTCMonth()) / (r.FREQ === 'YEARLY' ? 12 * every : every)) - 1);
  for (let k = k0; k < k0 + 2000 && (!count || out.length < count); k++) {
    if (r.FREQ === 'DAILY') { const d = fromIndex(s0 + k * every); if (d > end) break; add(d); }
    else if (r.FREQ === 'WEEKLY') {
      const week0 = s0 - sd.getUTCDay() + k * 7 * every; if (fromIndex(week0) > end) break;
      const days = byday.length ? byday.map(x => x.d).sort((a, b) => a - b) : [sd.getUTCDay()];
      for (const wd of days) add(fromIndex(week0 + wd));
    } else {
      const months = r.FREQ === 'YEARLY' ? 12 * k * every : k * every;
      const y = sd.getUTCFullYear() + Math.floor((sd.getUTCMonth() + months) / 12), mo = (sd.getUTCMonth() + months) % 12;
      const first = `${y}-${String(mo + 1).padStart(2, '0')}-01`; if (first > end) break;
      const len = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(), cand = [];
      if (byday.length) for (const {n, d} of byday) {
        const all = []; for (let day = 1; day <= len; day++) if (new Date(Date.UTC(y, mo, day)).getUTCDay() === d) all.push(day);
        if (!n) cand.push(...all); else { const pick = n > 0 ? all[n - 1] : all[all.length + n]; if (pick) cand.push(pick); }
      } else for (const md of bymd.length ? bymd : [sd.getUTCDate()]) { const day = md < 0 ? len + md + 1 : md; if (day >= 1 && day <= len) cand.push(day); }
      for (const day of [...new Set(cand)].sort((a, b) => a - b)) add(`${y}-${String(mo + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }
  return out;
}

/* End of an event that gives a length (DURATION:PT1H30M, P2D) instead of an end time. */
function icsDurationEnd(start, text) {
  const m = String(text || '').trim().match(/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/);
  if (!m) return undefined;
  const [w, d, h, mi] = m.slice(1).map(x => +x || 0), first = dayIndex(start.date);
  if (!start.hms) return {...start, date: fromIndex(first + w * 7 + d)};
  const total = +start.hms.slice(0, 2) * 60 + +start.hms.slice(2, 4) + h * 60 + mi, left = total % 1440;
  return {...start, date: fromIndex(first + w * 7 + d + Math.floor(total / 1440)),
    hms: String(Math.floor(left / 60)).padStart(2, '0') + String(left % 60).padStart(2, '0') + start.hms.slice(4, 6)};
}

function icsParse(raw, from = plusDays(day(), -7), to = plusDays(day(), 90)) {
  raw = raw.replace(/\r?\n[ \t]/g, '');
  const un = v => (v || '').replace(/\\[nN]/g, '\n').replace(/\\([,;\\])/g, '$1');
  const items = [], moved = new Map();
  for (const b of raw.split('BEGIN:VEVENT').slice(1)) {
    const p = {}, ex = [];
    // Reminders sit inside the event with their own title and UID (Google, iCloud); they must not replace the event's.
    for (const l of b.split('END:VEVENT')[0].replace(/BEGIN:VALARM[\s\S]*?END:VALARM/g, '').split(/\r?\n/)) {
      const i = l.indexOf(':'); if (i <= 0) continue;
      const name = l.slice(0, i).split(';')[0].toUpperCase(), prop = {key: l.slice(0, i), v: l.slice(i + 1)};
      if (name === 'EXDATE') for (const v of prop.v.split(',')) ex.push({key: prop.key, v}); else p[name] = prop;
    }
    const start = p.DTSTART && icsValue(p.DTSTART);
    if (!start || /^CANCELLED$/i.test(p.STATUS?.v || '')) { if (p['RECURRENCE-ID'] && p.UID) moved.set(p.UID.v + '|' + icsValue(p['RECURRENCE-ID'])?.date, null); continue; }
    const item = {p, start, end: p.DTEND ? icsValue(p.DTEND) : icsDurationEnd(start, p.DURATION?.v), ex: new Set(ex.map(icsValue).filter(Boolean).map(x => x.date)), uid: p.UID?.v || ''};
    if (p['RECURRENCE-ID']) { const rid = icsValue(p['RECURRENCE-ID']); if (rid) moved.set(item.uid + '|' + rid.date, item); continue; }
    items.push(item);
  }
  const out = [];
  const emit = (it, dayInZone) => {
    const {start, end, p} = it;
    const put = (date, time, stop) => {
      if (date < from || date > to) return;
      out.push({text: un(p.SUMMARY?.v) || 'אירוע', date, time, end: stop, address: un(p.LOCATION?.v), repeat: '', until: '', icsUid: it.uid});
    };
    const span = end ? dayIndex(end.date) - dayIndex(start.date) : 0, first = dayIndex(dayInZone);
    if (!start.hms) { // All day: the end day itself is not included. A holiday or trip shows on each of its days.
      for (let i = Math.max(0, dayIndex(from) - first); i < Math.max(1, span) && first + i <= dayIndex(to); i++) put(fromIndex(first + i), '', '');
      return;
    }
    const a = icsLocal(dayInZone, start.hms, start.zone, start.utc);
    if (!end?.hms) { put(a.date, a.time, ''); return; }
    const b = icsLocal(fromIndex(first + span), end.hms, end.zone, end.utc);
    if (b.date <= a.date) { put(a.date, a.time, b.time > a.time ? b.time : ''); return; }
    // Past midnight: one part per day, so each day's plan keeps its own hours taken.
    const last = dayIndex(b.date);
    for (let i = Math.max(dayIndex(a.date), dayIndex(from)); i <= Math.min(last, dayIndex(to)); i++) {
      if (i === last && b.time === '00:00') break;
      put(fromIndex(i), fromIndex(i) === a.date ? a.time : '00:00', i === last ? b.time : '23:59');
    }
  };
  for (const it of items) {
    const days = it.p.RRULE ? ruleDays(it.start.date, it.p.RRULE.v, plusDays(to, 1), plusDays(from, -1)) : [it.start.date];
    for (const d of days) {
      if (it.ex.has(d)) continue;
      const key = it.uid + '|' + d;
      if (moved.has(key)) { const m = moved.get(key); if (m) { emit(m, m.start.date); moved.delete(key); } continue; }
      emit(it, d);
    }
  }
  for (const m of moved.values()) if (m) emit(m, m.start.date);
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

/* Replace the events of one linked calendar with what the link returns now. */
function applyCalendar(cal, events) {
  const old = new Map(db.events.filter(x => x.calId === cal.id).map(x => [x.icsUid + '|' + x.date, x.id]));
  db.events = db.events.filter(x => x.calId !== cal.id);
  for (const x of events) db.events.push({...x, id: old.get(x.icsUid + '|' + x.date) || uid(), calId: cal.id, calName: cal.name});
  cal.synced = Date.now(); cal.count = events.length;
}

const CAL_ERRORS = {
  'calendar address not supported': 'הקישור לא מתאים. צריך קישור יומן של Outlook, Google או iCloud',
  'calendar unavailable': 'היומן לא נפתח. כדאי להעתיק את הקישור שוב מהיומן המקורי',
  'not a calendar': 'הקישור לא מוביל ליומן. ב־Google צריך את "כתובת סודית בפורמט iCal"',
  'calendar too large': 'היומן גדול מדי לקריאה'
};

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
        if (!res.ok) throw Error((await res.json().catch(() => null))?.error || '');
        const events = icsParse(await res.text());
        if (typeof activeVault === 'function' && !activeVault(current)) return;
        applyCalendar(cal, events); cal.error = '';
      } catch (err) { cal.error = CAL_ERRORS[err?.message] || 'לא הצלחתי לקרוא את היומן'; }
    }
    save(); render();
  } finally { syncBusy = false; }
}

function addCalendar(event) {
  event.preventDefault();
  const x = Object.fromEntries(new FormData(event.target));
  const url = String(x.url || '').trim();
  if (!/^(https|webcal):\/\//i.test(url)) { alert('הדבק קישור שמתחיל ב־https או webcal'); return; }
  const same = u => u.replace(/^webcal:/i, 'https:');
  if (db.day.calendars.some(c => same(c.url) === same(url))) { alert('היומן הזה כבר מחובר'); return; }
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
    <details><summary>איפה מוצאים את הקישור?</summary>
    <p><b>Google:</b> במחשב, calendar.google.com ← הגדרות ← שם היומן ← "שילוב היומן" ← "כתובת סודית בפורמט iCal". לא הכתובת הציבורית.</p>
    <p><b>iCloud:</b> באפליקציית היומן באייפון, "יומנים" ← כפתור המידע ליד היומן ← "יומן ציבורי" ← שיתוף הקישור. שים לב: כל מי שיש לו את הקישור יכול לראות את כל היומן הזה.</p>
    <p class="muted">הקישור הוא סודי כמו סיסמה. מדביקים אותו רק כאן.</p></details>
    <button type="button" onclick="syncCalendars(true)">סנכרון עכשיו</button>
    <p class="muted">היומן מחובר לקריאה בלבד. השינויים שתעשה ביומן המקורי יופיעו כאן תוך כחצי שעה.</p></section>`;
}

/* Share inbox: an iPhone Shortcut in the share sheet ("ל־Life OS") sends text, for example a plan from WhatsApp,
   to the helper. The app collects it here and adds each text as a task without a date, marked as new. */
let inboxBusy = false, inboxAt = 0, inboxNote = '';
const inboxUrl = () => HELPER_URL + '/inbox/' + db.day.inbox.secret;

function enableInbox() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  db.day.inbox = {secret: btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')};
  inboxNote = ''; save(); render();
}

function disableInbox() {
  if (!confirm('לנתק את קיצור הדרך? הקיצור באייפון יפסיק לעבוד עד שתחבר אותו מחדש.')) return;
  db.day.inbox = {secret: ''}; inboxNote = ''; save(); render();
}

async function copyInboxUrl(button) {
  try { await navigator.clipboard.writeText(inboxUrl()); if (button) button.textContent = 'הועתק ✓'; }
  catch { prompt('העתק את הכתובת:', inboxUrl()); }
}

/* Turn collected items into tasks. An item already added (same id) is not added twice. */
function addInboxItems(items) {
  let added = 0;
  for (const x of items) {
    const text = String(x?.text || '').trim().slice(0, 2000);
    if (!x?.id || !text || db.tasks.some(t => t.inboxId === x.id)) continue;
    db.tasks.push({id: uid(), text, date: '', priority: 'normal', category: '', repeat: '', project: '', goal: '',
      subtasks: [], done: false, inbox: true, inboxId: String(x.id), source: 'share', sharedAt: Number(x.at) || Date.now()});
    added++;
  }
  return added;
}

async function pullInbox(force) {
  if (!helperReady() || inboxBusy || !db.day?.inbox?.secret) return;
  if (!force && Date.now() - inboxAt < 60 * 1000) return;
  inboxBusy = true; inboxAt = Date.now();
  const current = typeof vaultEpoch === 'undefined' ? 0 : vaultEpoch, secret = db.day.inbox.secret;
  try {
    const res = await fetch(inboxUrl(), {cache: 'no-store'});
    if (!res.ok) return;
    const items = (await res.json()).items || [];
    if (!items.length || (typeof activeVault === 'function' && !activeVault(current)) || db.day.inbox.secret !== secret) return;
    const added = addInboxItems(items);
    save();
    // Remove from the helper only what is now saved in the app.
    await fetch(HELPER_URL + '/inbox/' + secret + '/done', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ids: items.map(x => x.id)})});
    if (added) { inboxNote = added === 1 ? 'הגיעה משימה חדשה מהשיתוף.' : `הגיעו ${added} משימות חדשות מהשיתוף.`; render(); }
  } catch {} finally { inboxBusy = false; }
}

// Coming back from WhatsApp after sharing: collect right away.
document.addEventListener('visibilitychange', () => { if (!document.hidden && typeof vaultActive !== 'undefined' && vaultActive) pullInbox(true); });

function settleInbox(id) {
  const t = db.tasks.find(x => x.id === id);
  if (t) { t.inbox = false; save(); render(); }
}

/* Home card: what arrived from the share sheet and still waits for a date or a decision. */
function inboxCard() {
  if (!helperReady()) return '';
  pullInbox();
  const rows = db.tasks.map((t, i) => ({t, i})).filter(({t}) => t.inbox && !t.done && !t.date);
  if (!rows.length) return '';
  return `<section class="inbox"><h2>הגיע מהשיתוף</h2>${inboxNote ? `<p class="muted">${esc(inboxNote)}</p>` : ''}
    ${rows.map(({t, i}) => `<div class="line"><span>${esc(t.text)}<small>${new Date(t.sharedAt || Date.now()).toLocaleString('he-IL', {day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit'})}</small></span>
      <button type="button" onclick="edit('tasks',${i})">קבע תאריך</button> <button type="button" onclick="settleInbox('${esc(t.id)}')">בלי תאריך</button></div>`).join('')}</section>`;
}

function inboxSettings() {
  if (!helperReady()) return '';
  syncNormalize();
  const on = !!db.day.inbox.secret;
  return `<section><h2>שליחה מוואטסאפ</h2>
    <p>${on ? 'קיצור הדרך מחובר. כל טקסט שתשתף אליו יופיע כאן כמשימה חדשה.' : 'שתף הודעה מוואטסאפ (או מכל אפליקציה) ישר ל־Life OS, דרך קיצור דרך באייפון.'}</p>
    ${on ? `<label for="inbox-url">הכתובת של קיצור הדרך</label><input id="inbox-url" readonly value="${esc(inboxUrl())}" onclick="this.select()">
      <button type="button" class="primary" onclick="copyInboxUrl(this)">העתקת הכתובת</button> <button type="button" onclick="pullInbox(true)">בדיקה עכשיו</button> <button type="button" onclick="disableInbox()">ניתוק</button>
      <p class="muted">שמור את הכתובת רק בקיצור הדרך שלך. מי שיש לו אותה יכול לשלוח לך משימות. הטקסט נשמר בשירות העזר רק עד שהאפליקציה אוספת אותו (ולכל היותר 30 יום).</p>`
      : '<button type="button" class="primary" onclick="enableInbox()">חיבור קיצור דרך</button>'}</section>`;
}

/* Reminders until done: a task marked "להזכיר עד שאסמן בוצע" sends a notification from its first time, then every
   two hours until 21:00, every day until the task is done. The helper keeps only the task's text, date and times,
   and the app replaces that list whenever it changes (a done task drops out). */
const NAG_EVERY = 120, NAG_LAST = 21 * 60;
let nagBusy = false;

function nagTimes(start) {
  const [h, m] = String(start || '09:00').split(':').map(Number), first = h * 60 + m, times = [];
  if (!Number.isFinite(first)) return ['09:00'];
  for (let t = first; t <= Math.max(first, NAG_LAST); t += NAG_EVERY) times.push(String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'));
  return times;
}

function nagList() {
  return db.tasks.filter(t => t.nag && !t.done && t.text).slice(0, 30)
    .map(t => ({id: String(t.id), text: String(t.text).trim().slice(0, 120), date: t.date || day(), times: nagTimes(t.nagStart)}));
}

async function nagSync() {
  if (!helperReady() || nagBusy || !db.day?.push || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  const nags = nagList(), sig = JSON.stringify(nags);
  if (sig === db.day.nagSig) return;
  nagBusy = true;
  try {
    const sub = await (await pushRegistration()).pushManager.getSubscription();
    if (!sub) return;
    const res = await fetch(HELPER_URL + '/nag', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({endpoint: sub.endpoint, nags})});
    if (res.ok) { db.day.nagSig = sig; save(); }
  } catch {} finally { nagBusy = false; }
}
