/* Life OS helper service: evening Web Push reminders and read-only calendar fetch.
   Stores only push subscriptions with their evening time. Calendar content is never stored. */
import {generateVapid, sendPush} from './push.js';

const ORIGIN = 'https://adambengigi-maker.github.io';
const SUBJECT = 'https://adambengigi-maker.github.io/My-Personal-Life-OS/';
const CALENDAR_HOSTS = [/^outlook\.office365\.com$/, /^outlook\.live\.com$/, /^calendar\.google\.com$/, /^p\d+-caldav\.icloud\.com$/, /^[\w-]+\.icloud\.com$/];

const cors = origin => ({'Access-Control-Allow-Origin': origin === ORIGIN || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '') ? origin : ORIGIN,
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin'});
const json = (data, status, origin) => new Response(JSON.stringify(data), {status, headers: {...cors(origin), 'Content-Type': 'application/json'}});

export function calendarUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').replace(/^webcal:/i, 'https:')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  return CALENDAR_HOSTS.some(rx => rx.test(url.hostname)) ? url : null;
}

/* Is "now" inside the 15-minute window that starts at hh:mm in the given time zone? */
export function dueNow(now, time, tz) {
  if (!/^\d{2}:\d{2}$/.test(time || '')) return false;
  let parts;
  try { parts = new Intl.DateTimeFormat('en-GB', {timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(now); } catch { return false; }
  const h = +parts.find(p => p.type === 'hour').value, m = +parts.find(p => p.type === 'minute').value;
  const [th, tm] = time.split(':').map(Number);
  const diff = (h * 60 + m) - (th * 60 + tm);
  return diff >= 0 && diff < 15;
}

export function localDay(now, tz) {
  try { return new Intl.DateTimeFormat('en-CA', {timeZone: tz}).format(now); } catch { return now.toISOString().slice(0, 10); }
}

async function vapid(env) {
  let v = await env.LIFEOS.get('vapid', 'json');
  if (!v) { v = await generateVapid(); await env.LIFEOS.put('vapid', JSON.stringify(v)); }
  return v;
}

async function subKey(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return 'sub:' + [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

function validSubscription(s) {
  try { return s && typeof s.endpoint === 'string' && new URL(s.endpoint).protocol === 'https:' && s.endpoint.length < 1000
    && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string'; } catch { return false; }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response(null, {headers: cors(origin)});
    const url = new URL(request.url);
    if (url.pathname === '/vapid' && request.method === 'GET') return json({publicKey: (await vapid(env)).publicKey}, 200, origin);
    if (url.pathname === '/subscribe' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!validSubscription(body?.subscription) || !/^\d{2}:\d{2}$/.test(body?.eveningTime || '')) return json({error: 'bad request'}, 400, origin);
      const tz = typeof body.tz === 'string' && body.tz.length < 64 ? body.tz : 'Asia/Jerusalem';
      const s = body.subscription;
      await env.LIFEOS.put(await subKey(s.endpoint), JSON.stringify({subscription: {endpoint: s.endpoint, keys: {p256dh: s.keys.p256dh, auth: s.keys.auth}}, eveningTime: body.eveningTime, tz, sent: ''}));
      return json({ok: true}, 200, origin);
    }
    if (url.pathname === '/unsubscribe' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (typeof body?.endpoint === 'string') await env.LIFEOS.delete(await subKey(body.endpoint));
      return json({ok: true}, 200, origin);
    }
    if (url.pathname === '/test' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (typeof body?.endpoint !== 'string') return json({error: 'bad request'}, 400, origin);
      const name = await subKey(body.endpoint), row = await env.LIFEOS.get(name, 'json');
      if (!row) return json({error: 'unknown subscription'}, 404, origin);
      if (row.tested && Date.now() - row.tested < 60000) return json({error: 'wait a minute'}, 429, origin);
      await env.LIFEOS.put(name, JSON.stringify({...row, tested: Date.now()}));
      const res = await sendPush(row.subscription, JSON.stringify({title: 'Life OS', body: 'בדיקה: ההתראות עובדות.', url: './'}), await vapid(env), SUBJECT);
      if (res.status === 404 || res.status === 410) await env.LIFEOS.delete(name);
      return json({ok: res.ok, status: res.status}, res.ok ? 200 : 502, origin);
    }
    if (url.pathname === '/ics' && request.method === 'GET') {
      const target = calendarUrl(url.searchParams.get('url'));
      if (!target) return json({error: 'calendar address not supported'}, 400, origin);
      const res = await fetch(target.href, {headers: {Accept: 'text/calendar'}, redirect: 'follow'});
      if (!res.ok) return json({error: 'calendar unavailable', status: res.status}, 502, origin);
      const text = await res.text();
      if (text.length > 2_000_000 || !text.includes('BEGIN:VCALENDAR')) return json({error: 'not a calendar'}, 502, origin);
      return new Response(text, {headers: {...cors(origin), 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store'}});
    }
    return json({error: 'not found'}, 404, origin);
  },

  async scheduled(event, env) {
    const now = new Date(event.scheduledTime), keys = vapid(env);
    const list = await env.LIFEOS.list({prefix: 'sub:'});
    for (const {name} of list.keys) {
      const row = await env.LIFEOS.get(name, 'json');
      if (!row || !dueNow(now, row.eveningTime, row.tz) || row.sent === localDay(now, row.tz)) continue;
      const res = await sendPush(row.subscription, JSON.stringify({title: 'Life OS', body: 'התוכנית למחר מוכנה. דקה לעבור עליה?', url: './'}), await keys, SUBJECT);
      if (res.status === 404 || res.status === 410) await env.LIFEOS.delete(name);
      else if (res.ok) await env.LIFEOS.put(name, JSON.stringify({...row, sent: localDay(now, row.tz)}));
    }
  }
};
