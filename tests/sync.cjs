process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){
  const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);
  const ctx=vm.createContext({Date,URL,URLSearchParams,Intl,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},getElementById(){return null},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true});
  for(const f of ['finance-061.js','myday.js','boundaries.js','sync.js'])vm.runInContext(fs.readFileSync(f,'utf8'),ctx);
  vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);
  vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];normalize();render=()=>{};save=()=>{};persist=()=>{};",ctx);
  return s=>vm.runInContext(s,ctx);
}
const ics=`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nSUMMARY:פגישת צוות\r\nDTSTART:20261216T080000Z\r\nDTEND:20261216T090000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a2\r\nSUMMARY:בוטל\r\nSTATUS:CANCELLED\r\nDTSTART:20261216T100000Z\r\nDTEND:20261216T110000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a3\r\nSUMMARY:חוזר מורכב\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE\r\nDTSTART:20261216T120000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;
test('calendar link events are parsed in local time and cancelled ones are skipped',()=>{
  const r=setup(); const ev=JSON.parse(r(`JSON.stringify(icsParse(${JSON.stringify(ics)}))`));
  a.equal(ev.length,1); a.equal(ev[0].time,'10:00'); a.equal(ev[0].end,'11:00'); a.equal(ev[0].text,'פגישת צוות');
});
test('a resync replaces only that calendar and keeps ids stable',()=>{
  const r=setup();
  r("db.events=[{id:'mine',text:'שלי',date:'2026-12-16',time:'12:00'}];db.day.calendars=[{id:'c1',name:'עבודה',url:'https://calendar.google.com/x.ics'}]");
  r(`applyCalendar(db.day.calendars[0],icsParse(${JSON.stringify(ics)}))`);
  const id=r("db.events.find(x=>x.calId==='c1').id");
  r(`applyCalendar(db.day.calendars[0],icsParse(${JSON.stringify(ics)}))`);
  a.equal(r("db.events.filter(x=>x.calId==='c1').length"),1);
  a.equal(r("db.events.find(x=>x.calId==='c1').id"),id);
  a.equal(r("db.events.some(x=>x.id==='mine')"),true);
});
test('synced meetings count as fixed in My Day',()=>{
  const r=setup();
  r(`db.day.calendars=[{id:'c1',name:'עבודה',url:'https://x'}];applyCalendar(db.day.calendars[0],icsParse(${JSON.stringify(ics)}))`);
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
