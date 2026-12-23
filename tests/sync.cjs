process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){
  const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);
  const ctx=vm.createContext({Date,URL,URLSearchParams,Intl,crypto,btoa,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},getElementById(){return null},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true});
  for(const f of ['finance-061.js','myday.js','boundaries.js','sync.js'])vm.runInContext(fs.readFileSync(f,'utf8'),ctx);
  vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);
  vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];normalize();render=()=>{};save=()=>{};persist=()=>{};",ctx);
  return s=>vm.runInContext(s,ctx);
}
const ics=`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nSUMMARY:פגישת צוות\r\nDTSTART:20261216T080000Z\r\nDTEND:20261216T090000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a2\r\nSUMMARY:בוטל\r\nSTATUS:CANCELLED\r\nDTSTART:20261216T100000Z\r\nDTEND:20261216T110000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a3\r\nSUMMARY:חוזר מורכב\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE\r\nDTSTART:20261216T120000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;
test('calendar link events are parsed in local time and cancelled ones are skipped',()=>{
  const r=setup(); const ev=JSON.parse(r(`JSON.stringify(icsParse(${JSON.stringify(ics)},'2026-12-10','2026-12-20'))`));
  const team=ev.filter(e=>e.text==='פגישת צוות'); a.equal(team.length,1); a.equal(team[0].time,'10:00'); a.equal(team[0].end,'11:00');
  a.equal(ev.some(e=>e.text==='בוטל'),false);
  a.deepEqual(ev.filter(e=>e.text==='חוזר מורכב').map(e=>e.date),['2026-12-16']); // Mon/Wed repeat: only Wed 16 falls inside this window
});
const outlook=[
 'BEGIN:VCALENDAR','BEGIN:VTIMEZONE','TZID:Israel Standard Time','END:VTIMEZONE',
 'BEGIN:VEVENT','UID:w1','SUMMARY:סטנדאפ','DTSTART;TZID=Israel Standard Time:20261102T090000','DTEND;TZID=Israel Standard Time:20261102T091500',
 'RRULE:FREQ=WEEKLY;UNTIL=20270301T070000Z;INTERVAL=1;BYDAY=MO,WE;WKST=SU','EXDATE;TZID=Israel Standard Time:20261223T090000','END:VEVENT',
 'BEGIN:VEVENT','UID:w1','RECURRENCE-ID;TZID=Israel Standard Time:20261221T090000','SUMMARY:סטנדאפ (הוזז)','DTSTART;TZID=Israel Standard Time:20261221T130000','DTEND;TZID=Israel Standard Time:20261221T131500','END:VEVENT',
 'BEGIN:VEVENT','UID:w1','RECURRENCE-ID;TZID=Israel Standard Time:20261228T090000','STATUS:CANCELLED','DTSTART;TZID=Israel Standard Time:20261228T090000','END:VEVENT',
 'BEGIN:VEVENT','UID:m1','SUMMARY:ועדה','DTSTART;TZID="Israel Standard Time":20260908T160000','DTEND;TZID="Israel Standard Time":20260908T170000','RRULE:FREQ=MONTHLY;BYDAY=2TU','END:VEVENT',
 'BEGIN:VEVENT','UID:d1','SUMMARY:ריצה','DTSTART;TZID=Israel Standard Time:20150101T060000','DTEND;TZID=Israel Standard Time:20150101T063000','RRULE:FREQ=DAILY;INTERVAL=2','END:VEVENT',
 'BEGIN:VEVENT','UID:c1','SUMMARY:קורס','DTSTART:20261221T150000Z','DTEND:20261221T160000Z','RRULE:FREQ=WEEKLY;COUNT=2','END:VEVENT',
 'BEGIN:VEVENT','UID:a1','SUMMARY:חופש','DTSTART;VALUE=DATE:20261224','DTEND;VALUE=DATE:20261225','END:VEVENT',
 'END:VCALENDAR'].join('\r\n');
test('Outlook links: Windows time zones, repeats, skipped and moved meetings',()=>{
  const r=setup(); const ev=JSON.parse(r(`JSON.stringify(icsParse(${JSON.stringify(outlook)},'2026-12-20','2027-01-31'))`));
  const on=t=>ev.filter(e=>e.text===t).map(e=>e.date+' '+e.time);
  a.deepEqual(on('סטנדאפ').slice(0,4),['2026-12-30 09:00','2027-01-04 09:00','2027-01-06 09:00','2027-01-11 09:00']);
  a.deepEqual(on('סטנדאפ (הוזז)'),['2026-12-21 13:00']);
  a.equal(ev.find(e=>e.text==='סטנדאפ (הוזז)').end,'13:15');
  a.deepEqual(on('ועדה'),['2027-01-12 16:00']);
  a.equal(on('ריצה').length,21); a.ok(on('ריצה').every(x=>x.endsWith('06:00')));
  a.deepEqual(on('קורס'),['2026-12-21 17:00','2026-12-28 17:00']);
  a.deepEqual(on('חופש'),['2026-12-24 ']);
});
const personal=['BEGIN:VCALENDAR',
 'BEGIN:VEVENT','UID:g1','DTSTART;TZID=Asia/Jerusalem:20261221T180000','DTEND;TZID=Asia/Jerusalem:20261221T190000','RRULE:FREQ=WEEKLY;BYDAY=MO','SUMMARY:חוג',
 'BEGIN:VALARM','ACTION:EMAIL','UID:alarm-1','SUMMARY:Alarm notification','DESCRIPTION:x','TRIGGER:-P0DT0H30M0S','END:VALARM','END:VEVENT',
 'BEGIN:VEVENT','UID:g1','RECURRENCE-ID;TZID=Asia/Jerusalem:20261228T180000','DTSTART;TZID=Asia/Jerusalem:20261229T200000','DTEND;TZID=Asia/Jerusalem:20261229T210000','SUMMARY:חוג (הוזז)',
 'BEGIN:VALARM','UID:alarm-2','TRIGGER:-PT15M','END:VALARM','END:VEVENT',
 'BEGIN:VEVENT','UID:i1','DTSTART;TZID=Asia/Jerusalem:20261222T093000','DURATION:PT1H45M','SUMMARY:רופא','END:VEVENT',
 'BEGIN:VEVENT','UID:i2','DTSTART;VALUE=DATE:20261218','DTEND;VALUE=DATE:20261223','SUMMARY:טיול','END:VEVENT',
 'BEGIN:VEVENT','UID:i3','DTSTART;TZID=Asia/Jerusalem:20261223T220000','DTEND;TZID=Asia/Jerusalem:20261224T013000','SUMMARY:מסיבה','END:VEVENT',
 'BEGIN:VEVENT','UID:i4','DTSTART;TZID=Asia/Jerusalem:20261225T220000','DTEND;TZID=Asia/Jerusalem:20261226T000000','SUMMARY:סרט','END:VEVENT',
 'BEGIN:VEVENT','UID:i5','DTSTART;VALUE=DATE:20261226','DURATION:P1D','SUMMARY:יום הולדת','END:VEVENT',
 'END:VCALENDAR'].join('\r\n');
test('Google and iCloud links: reminders, lengths, trips and events past midnight',()=>{
  const r=setup(); const ev=JSON.parse(r(`JSON.stringify(icsParse(${JSON.stringify(personal)},'2026-12-20','2027-01-05'))`));
  const on=t=>ev.filter(e=>e.text===t).map(e=>[e.date,e.time,e.end].join(' ').trim());
  a.deepEqual(on('חוג'),['2026-12-21 18:00 19:00','2027-01-04 18:00 19:00']);
  a.deepEqual(on('חוג (הוזז)'),['2026-12-29 20:00 21:00']);
  a.equal(ev.some(e=>e.text==='Alarm notification'),false);
  a.deepEqual(on('רופא'),['2026-12-22 09:30 11:15']);
  a.deepEqual(on('טיול'),['2026-12-20','2026-12-21','2026-12-22']);
  a.deepEqual(on('מסיבה'),['2026-12-23 22:00 23:59','2026-12-24 00:00 01:30']);
  a.deepEqual(on('סרט'),['2026-12-25 22:00 23:59']);
  a.deepEqual(on('יום הולדת'),['2026-12-26']);
});
test('the same calendar link is not connected twice',()=>{
  const r=setup(); r("syncCalendars=()=>{};FormData=class{constructor(t){this.t=t}*[Symbol.iterator](){yield* Object.entries(this.t)}}");
  const add=u=>r(`addCalendar({preventDefault(){},target:{name:'בית',url:'${u}'}})`);
  add('webcal://p01-caldav.icloud.com/published/2/dummy'); add('https://p01-caldav.icloud.com/published/2/dummy');
  a.equal(r('db.day.calendars.length'),1);
});
test('a resync replaces only that calendar and keeps ids stable',()=>{
  const r=setup();
  r("db.events=[{id:'mine',text:'שלי',date:'2026-12-16',time:'12:00'}];db.day.calendars=[{id:'c1',name:'עבודה',url:'https://calendar.google.com/x.ics'}]");
  const sync=()=>r(`applyCalendar(db.day.calendars[0],icsParse(${JSON.stringify(ics)},'2026-12-10','2026-12-20'))`);
  sync(); const id=r("db.events.find(x=>x.calId==='c1'&&x.text==='פגישת צוות').id");
  sync();
  a.equal(r("db.events.filter(x=>x.calId==='c1').length"),2);
  a.equal(r("db.events.find(x=>x.calId==='c1'&&x.text==='פגישת צוות').id"),id);
  a.equal(r("db.events.some(x=>x.id==='mine')"),true);
});
test('synced meetings count as fixed in My Day',()=>{
  const r=setup();
  r(`db.day.calendars=[{id:'c1',name:'עבודה',url:'https://x'}];applyCalendar(db.day.calendars[0],icsParse(${JSON.stringify(ics)},'2026-12-10','2026-12-20'))`);
  a.equal(r("dayProposal('2026-12-16').find(b=>b.text==='פגישת צוות').kind"),'f');
});
test('settings show once the helper service address is set',()=>{const r=setup();a.match(r('syncSettings()'),/הפעלת התראה בערב/);a.match(r('HELPER_URL'),/^https:\/\/lifeos-helper[a-z0-9.-]*\.(workers|pages)\.dev$/)});
test('helper: calendar address allowlist and evening window',async()=>{
  const w=await import('../worker/src/index.js');
  a.ok(w.calendarUrl('webcal://p12-caldav.icloud.com/published/2/abc'));
  a.ok(w.calendarUrl('https://outlook.office365.com/owa/calendar/x/calendar.ics'));
  a.equal(w.calendarUrl('https://evil.example.com/x.ics'),null);
  a.equal(w.calendarUrl('https://calendar.google.com:8443/x'),null);
  const at=new Date('2026-12-14T19:05:00Z'); // 21:05 in Jerusalem
  a.equal(w.dueNow(at,'21:00','Asia/Jerusalem'),true);
  a.equal(w.dueNow(at,'20:45','Asia/Jerusalem'),false);
  a.equal(w.localDay(at,'Asia/Jerusalem'),'2026-12-14');
});
test('helper: push payload decrypts with the standard key exchange',async()=>{
  const {encryptPayload}=await import('../worker/src/push.js'), c=require('node:crypto');
  const ua=c.createECDH('prime256v1');ua.generateKeys();const auth=c.randomBytes(16);
  const body=Buffer.from(await encryptPayload({endpoint:'https://x',keys:{p256dh:ua.getPublicKey().toString('base64url'),auth:auth.toString('base64url')}},'שלום'));
  // RFC 8291 receiver side, written independently with node:crypto.
  const salt=body.subarray(0,16),idlen=body[20],as=body.subarray(21,21+idlen),ct=body.subarray(21+idlen);
  const shared=ua.computeSecret(as);
  const ikm=Buffer.from(c.hkdfSync('sha256',shared,auth,Buffer.concat([Buffer.from('WebPush: info\0'),ua.getPublicKey(),as]),32));
  const cek=Buffer.from(c.hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16));
  const nonce=Buffer.from(c.hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12));
  const d=c.createDecipheriv('aes-128-gcm',cek,nonce);d.setAuthTag(ct.subarray(-16));
  const plain=Buffer.concat([d.update(ct.subarray(0,-16)),d.final()]);
  a.equal(plain.subarray(0,-1).toString(),'שלום');a.equal(plain.at(-1),2);
});
test('helper: test notification needs a saved device and waits a minute between tries',async()=>{
  const w=(await import('../worker/src/index.js')).default, kv=new Map();
  const env={LIFEOS:{get:async(k,t)=>kv.has(k)?(t==='json'?JSON.parse(kv.get(k)):kv.get(k)):null,put:async(k,v)=>kv.set(k,v),delete:async k=>kv.delete(k)}};
  const post=(path,body)=>w.fetch(new Request('https://h'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://adambengigi-maker.github.io'},body:JSON.stringify(body)}),env);
  a.equal((await post('/test',{endpoint:'https://web.push.apple.com/x'})).status,404);
  const s={endpoint:'https://web.push.apple.com/x',keys:{p256dh:'k',auth:'a'}};
  a.equal((await post('/subscribe',{subscription:s,eveningTime:'21:00',tz:'Asia/Jerusalem'})).status,200);
  const key=[...kv.keys()].find(k=>k.startsWith('sub:'));
  kv.set(key,JSON.stringify({...JSON.parse(kv.get(key)),tested:Date.now()}));
  a.equal((await post('/test',{endpoint:s.endpoint})).status,429);
});
test('share inbox: Shortcut text is kept until the app collects it',async()=>{
  const w=(await import('../worker/src/index.js')).default, kv=new Map();
  const env={LIFEOS:{get:async(k,t)=>kv.has(k)?(t==='json'?JSON.parse(kv.get(k)):kv.get(k)):null,put:async(k,v)=>kv.set(k,v),delete:async k=>kv.delete(k)}};
  const secret='abcdefghijklmnopqrstuvwxyz012345_-AB';
  const req=(path,init={})=>w.fetch(new Request('https://h'+path,init),env);
  a.equal((await req('/inbox/short',{method:'POST',body:'x'})).status,404);
  let r=await req('/inbox/'+secret,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'ארוחה עם דנה ביום שלישי ב־20:00'})});
  a.equal(r.status,200); a.match(await r.text(),/נשלח/);
  a.equal((await req('/inbox/'+secret,{method:'POST',headers:{'Content-Type':'text/plain'},body:'  לקנות מתנה לאמא\r\n'})).status,200);
  a.equal((await req('/inbox/'+secret,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'text=%D7%98%D7%A1%D7%98'})).status,200);
  a.equal((await req('/inbox/'+secret,{method:'POST',body:'   '})).status,400);
  a.ok([...kv.keys()].every(k=>!k.includes(secret)),'the secret itself is never a storage key');
  const items=(await (await req('/inbox/'+secret)).json()).items;
  a.deepEqual(items.map(x=>x.text),['ארוחה עם דנה ביום שלישי ב־20:00','לקנות מתנה לאמא','טסט']);
  await req('/inbox/'+secret+'/done',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[items[0].id,items[1].id]})});
  a.deepEqual((await (await req('/inbox/'+secret)).json()).items.map(x=>x.text),['טסט']);
  await req('/inbox/'+secret+'/done',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[items[2].id]})});
  a.equal(kv.size,0,'an empty inbox leaves nothing stored');
  for(let i=0;i<50;i++)await req('/inbox/'+secret,{method:'POST',body:'פריט '+i});
  a.equal((await req('/inbox/'+secret,{method:'POST',body:'עוד אחד'})).status,429);
});
test('share inbox: collected texts become undated tasks once, shown on the home card',()=>{
  const r=setup();
  a.doesNotMatch(r('inboxSettings()'),/inbox-url/);
  r("enableInbox()");
  a.match(r('db.day.inbox.secret'),/^[A-Za-z0-9_-]{32}$/);
  a.match(r('inboxSettings()'),/\/inbox\//);
  const items=JSON.stringify([{id:'i1',text:'קפה עם יוסי מחר ב־9',at:Date.now()},{id:'i2',text:'',at:1}]);
  a.equal(r(`addInboxItems(${items})`),1);
  a.equal(r(`addInboxItems(${items})`),0,'the same item is never added twice');
  const t=JSON.parse(r("JSON.stringify(db.tasks.find(t=>t.inboxId==='i1'))"));
  a.equal(t.date,''); a.equal(t.inbox,true); a.equal(t.done,false);
  r('pullInbox=()=>{}');
  a.match(r('inboxCard()'),/הגיע מהשיתוף[\s\S]*קפה עם יוסי/);
  a.doesNotMatch(r("taskList('today')"),/קפה עם יוסי/,'not shown twice on the home screen');
  r(`settleInbox(${JSON.stringify(t.id)})`);
  a.equal(r('inboxCard()'),'');
  a.match(r("taskList('today')"),/קפה עם יוסי/);
});
