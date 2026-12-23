/* Life OS smart agent: the app sends a short question with a small slice of the day (events, open tasks,
   the notes the person approved), the helper asks Claude and returns a reply plus suggested actions.
   Nothing from the conversation is stored here. Only a daily request counter and the hashes of paired devices are kept. */

export const AGENT_DAILY = 60, AGENT_DEVICES = 3, AGENT_TURNS = 12, AGENT_TEXT = 2000, AGENT_CONTEXT = 40000, AGENT_ACTIONS = 8;
export const AGENT_MODELS = {chat: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5'};
export const ACTION_TYPES = ['add_task', 'add_event', 'complete_task', 'reschedule_task', 'move_flexible', 'add_note', 'remind_task'];
export const agentSecret = raw => /^[A-Za-z0-9_-]{32,64}$/.test(raw || '') ? raw : '';

export const AGENT_SCHEMA = {
  type: 'object',
  properties: {
    reply: {type: 'string', description: 'Short answer in Hebrew for the person.'},
    actions: {type: 'array', items: {
      type: 'object',
      properties: {
        type: {type: 'string', enum: ACTION_TYPES},
        text: {type: 'string', description: 'Task, event or note text in Hebrew. Empty when not needed.'},
        date: {type: 'string', description: 'YYYY-MM-DD or empty.'},
        time: {type: 'string', description: 'HH:MM (24h) or empty.'},
        id: {type: 'string', description: 'Existing task id from the context, or empty.'},
        remind: {type: 'boolean', description: 'add_task only: remind until done.'}
      },
      required: ['type', 'text', 'date', 'time', 'id', 'remind'],
      additionalProperties: false
    }}
  },
  required: ['reply', 'actions'],
  additionalProperties: false
};

export const SYSTEM = `You are the agent inside Life OS, a personal life-management app for one person in Israel.
You are a practical work hub, not a mentor or coach: short, warm, concrete answers in natural Hebrew. No lectures, no judgment.

Each request carries CONTEXT (JSON): today's date and time, calendar events for the coming week, open tasks with their ids
and kinds (מוגן protected, קבוע fixed, גמיש flexible), and NOTES the person approved about themself. Use only that data.
If something is missing, say so plainly; never invent events or tasks.

You can suggest actions. The app applies them by permission level, so suggest freely but precisely:
- add_task: text, optional date and time.
- add_event: text, date, optional time.
- complete_task: id of an open task.
- reschedule_task: id, new date, optional time.
- move_flexible: id of a flexible (גמיש) task planned for TODAY, and a new free time today. At most one per answer,
  only into a slot that overlaps no event or other planned task. The app does this on its own and tells the person.
- remind_task: id of an open task and a first time (time, default 09:00). From then the person gets a phone notification
  every two hours until 21:00, every day, until they mark the task done ("reminder until done").
- For a NEW task the person wants to be reminded about until done, use add_task with remind=true and time = first reminder
  (default 09:00). remind is false otherwise.
- add_note: a short new fact about the person's lasting preferences that they clearly told you
  (for example "מעדיף להתאמן בערב"). The person approves each note.
Never suggest anything about money, purchases or personal boundaries, and never send messages to other people.
Everything except move_flexible waits for the person's approval, so in the reply say what you suggest, not that it is done.
Resolve relative dates ("מחר", "ביום חמישי") against CONTEXT.today. Dates are YYYY-MM-DD, times HH:MM.
When asked to plan the day, order the day around fixed and protected items, put flexible tasks into free windows,
and suggest reschedule_task or move_flexible actions only where something really changes.
When MESSAGE is "EVENING_PLAN <date>", the person is about to approve their plan for that date in the evening. Plan that date:
return one reschedule_task (date = that date, time = start) for each open task that is due that date or overdue and has no
time of its own, placed in free windows between fixed and protected items, using NOTES (for example training in the evening).
Leave a task out only if it clearly does not fit; say so in the reply. No other action types. The reply is two or three
short Hebrew sentences that explain the shape of the day (what is fixed, where the flexible tasks went).
Keep the reply under about 120 words unless the person asks for more.`;

const valid = {
  date: d => d === '' || /^\d{4}-\d{2}-\d{2}$/.test(d),
  time: t => t === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
};

/* Shape the app's request; returns null when it is not usable. */
export function agentRequest(body) {
  if (!body || typeof body !== 'object') return null;
  const mode = body.mode === 'plan' ? 'plan' : 'chat';
  const turns = Array.isArray(body.messages) ? body.messages.slice(-AGENT_TURNS) : [];
  const messages = turns.map(m => ({role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.text || '').trim().slice(0, AGENT_TEXT)}))
    .filter(m => m.content);
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') return null;
  // Consecutive turns from the same side are merged, as the API expects alternating roles.
  const merged = [];
  for (const m of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += '\n' + m.content; else merged.push({...m});
  }
  const context = JSON.stringify(body.context && typeof body.context === 'object' ? body.context : {});
  if (context.length > AGENT_CONTEXT) return null;
  const last = merged[merged.length - 1];
  last.content = `CONTEXT:\n${context}\n\nMESSAGE:\n${last.content}`;
  return {mode, messages: merged};
}

/* Keep only well-formed actions from the model's answer. */
export function agentReply(raw) {
  let data;
  try { data = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  if (!data || typeof data.reply !== 'string') return null;
  const actions = (Array.isArray(data.actions) ? data.actions : []).filter(a => a && ACTION_TYPES.includes(a.type))
    .map(a => ({type: a.type, text: String(a.text || '').trim().slice(0, 300), date: String(a.date || ''), time: String(a.time || ''), id: String(a.id || '').slice(0, 64), remind: a.type === 'add_task' && a.remind === true}))
    .filter(a => valid.date(a.date) && valid.time(a.time))
    .filter(a => ['complete_task', 'reschedule_task', 'move_flexible', 'remind_task'].includes(a.type) ? a.id : a.text)
    .slice(0, AGENT_ACTIONS);
  let moved = false;
  return {reply: data.reply.trim().slice(0, 3000), actions: actions.filter(a => a.type !== 'move_flexible' || (!moved && (moved = true)))};
}

/* Request for the Claude Messages API. Haiku answers ordinary questions; Sonnet plans the day. */
export function claudeBody(req) {
  return {
    model: AGENT_MODELS[req.mode],
    max_tokens: 4000,
    system: SYSTEM,
    messages: req.messages,
    output_config: {effort: req.mode === 'plan' ? 'medium' : 'low', format: {type: 'json_schema', schema: AGENT_SCHEMA}}
  };
}

export function jerusalemDay(now = new Date()) {
  try { return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jerusalem'}).format(now); } catch { return now.toISOString().slice(0, 10); }
}

/* Only devices paired with this helper may spend the credit: the first few app secrets that call are kept (as hashes). */
async function paired(env, hash) {
  const devices = (await env.LIFEOS.get('agent:devices', 'json')) || [];
  if (devices.includes(hash)) return true;
  if (devices.length >= AGENT_DEVICES) return false;
  devices.push(hash);
  await env.LIFEOS.put('agent:devices', JSON.stringify(devices));
  return true;
}

export async function agent(request, env, url, origin, {json, hashKey}) {
  const secret = agentSecret(url.pathname.split('/')[2]);
  if (!secret || request.method !== 'POST') return json({error: 'not found'}, 404, origin);
  if (!env.ANTHROPIC_API_KEY) return json({error: 'no-key'}, 503, origin);
  if (!(await paired(env, await hashKey('ag:', secret)))) return json({error: 'not-paired'}, 403, origin);
  const req = agentRequest(await request.json().catch(() => null));
  if (!req) return json({error: 'bad request'}, 400, origin);
  const countKey = 'agent:count:' + jerusalemDay(), count = Number(await env.LIFEOS.get(countKey)) || 0;
  if (count >= AGENT_DAILY) return json({error: 'daily-limit'}, 429, origin);
  await env.LIFEOS.put(countKey, String(count + 1), {expirationTtl: 2 * 86400});
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21'},
    body: JSON.stringify(claudeBody(req))
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message = String(data?.error?.message || '');
    const error = res.status === 401 ? 'bad-key' : /credit|balance/i.test(message) ? 'credit' : res.status === 429 || res.status === 529 ? 'busy' : 'engine';
    return json({error, status: res.status}, 502, origin);
  }
  if (data?.stop_reason === 'refusal') return json({error: 'refusal'}, 502, origin);
  const text = (data?.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const reply = agentReply(text);
  if (!reply) return json({error: 'engine'}, 502, origin);
  return json({...reply, model: req.mode, left: AGENT_DAILY - count - 1}, 200, origin);
}
