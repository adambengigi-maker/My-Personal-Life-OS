process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(now='2026-12-03T19:30:00Z'){
  const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);
  const FixedDate=class extends Date{constructor(...x){super(...(x.length?x:[now]))}static now(){return Date.parse(now)}};
  const ctx=vm.createContext({Date:FixedDate,URL,URLSearchParams,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true,prompt:()=>'למצוא את מספר הפוליסה'});
  vm.runInContext(fs.readFileSync('finance-061.js','utf8'),ctx);
  vm.runInContext(fs.readFileSync('myday.js','utf8'),ctx);
  vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);
  vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];db.events=[];db.tasks=[];normalize();render=()=>{};save=()=>{};persist=()=>{};",ctx);
  return s=>vm.runInContext(s,ctx);
}
// Local time in the fixture: 2026-12-03 21:30 (Asia/Jerusalem).
const seed=`db.day.kinds={'תפילה':'p','ערב שמור':'p','פרויקט החדר':'g','להתקשר לביטוח':'g'};
db.events.push({id:'pray',text:'תפילה',date:'2026-12-04',time:'07:30',end:'08:00',kind:'block'});
db.events.push({id:'train',text:'הדרכה',date:'2026-12-04',time:'14:00',end:'15:00'});
db.events.push({id:'eve',text:'ערב שמור',date:'2026-12-04',time:'19:00',end:'22:00',kind:'block'});
db.tasks.push({id:'room',text:'פרויקט החדר',date:'2026-12-04',time:'11:00',subtasks:[]});
db.tasks.push({id:'ins',text:'להתקשר לביטוח',date:'2026-12-03',subtasks:[]});`;

test('evening proposal appears after the chosen time and carries unfinished tasks',()=>{
  const r=setup();r(seed);
  a.equal(r("myDay().includes('התוכנית למחר מוכנה')"),true);
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='t:ins').carried"),true);
  r("db.day.eveningTime='22:00'");
  a.equal(r("myDay().includes('התוכנית למחר מוכנה')"),false);
});
test('external meetings are fixed by default',()=>{
  const r=setup();r(seed);
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='e:train').kind"),'f');
});
test('a new routine block type is asked once and remembered',()=>{
  const r=setup();r(seed+"db.events.push({id:'new',text:'קפה עם יוסי',date:'2026-12-04',time:'17:00',end:'18:00',kind:'block'})");
  r("approveDay('2026-12-04')");
  a.equal(r("db.day.plans['2026-12-04']"),undefined);
  a.equal(r("dayView"),'kind');
  r("setKind('קפה עם יוסי','f')");
  r("approveDay('2026-12-04')");
  a.equal(r("db.day.plans['2026-12-04'].status"),'approved');
  a.equal(r("db.day.kinds['קפה עם יוסי']"),'f');
});
test('approval moves unfinished tasks to tomorrow and counts the postponement',()=>{
  const r=setup();r(seed);r("approveDay('2026-12-04')");
  a.equal(r("db.tasks.find(t=>t.id==='ins').date"),'2026-12-04');
  a.equal(r("db.tasks.find(t=>t.id==='ins').postponed"),1);
});
test('calendar change moves one flexible block, keeps protected time, and can be undone',()=>{
  const r=setup();r(seed);r("approveDay('2026-12-04')");
  r("db.events.find(e=>e.id==='train').time='11:00';db.events.find(e=>e.id==='train').end='12:00'");
  const res=r("JSON.stringify(dayReconcile('2026-12-04').moved)");
  const moved=JSON.parse(res);
  a.equal(moved.id,'t:room');a.equal(moved.from,'11:00');
  a.ok(!['07:30','19:00','20:00','21:00','11:00'].includes(moved.to));
  a.equal(r("db.day.plans['2026-12-04'].blocks.find(b=>b.id==='e:eve').time"),'19:00');
  r("undoMove('2026-12-04')");
  a.equal(r("db.day.plans['2026-12-04'].blocks.find(b=>b.id==='t:room').time"),'11:00');
  a.equal(r("db.day.plans['2026-12-04'].conflict"),'t:room');
});
test('a protected block is never moved automatically',()=>{
  const r=setup();r(seed+"db.day.kinds['פרויקט החדר']='p'");r("approveDay('2026-12-04')");
  r("db.events.find(e=>e.id==='train').time='11:00';db.events.find(e=>e.id==='train').end='12:00'");
  const res=JSON.parse(r("JSON.stringify(dayReconcile('2026-12-04'))"));
  a.equal(res.moved,undefined);a.equal(res.conflict.id,'t:room');
});
test('no change means no reconcile and no new approval request',()=>{
  const r=setup();r(seed);r("approveDay('2026-12-04')");
  a.equal(r("dayReconcile('2026-12-04')"),null);
});
test('a task postponed three times gets a gentle question with three ways out',()=>{
  const r=setup();r(seed+"db.tasks.find(t=>t.id==='ins').postponed=3");
  const h=r('myDay()');
  a.ok(h.includes('נדחתה כבר 3 פעמים'));a.ok(h.includes('לפרק לצעד קטן'));
  r("stuckAnswer('ins','step')");
  a.equal(r("db.tasks.find(t=>t.id==='ins').postponed"),0);
  a.equal(r("db.tasks.some(t=>t.parentTask==='ins'&&t.text==='למצוא את מספר הפוליסה')"),true);
});
test('older databases without day data still load',()=>{
  const r=setup();r("delete db.day;normalize()");
  a.equal(r("db.day.eveningTime"),'21:00');
});
test('ordinary tasks are flexible without a question',()=>{
  const r=setup();r(seed+"db.tasks.push({id:'n2',text:'לקנות מתנה',date:'2026-12-04',subtasks:[]})");
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='t:n2').kind"),'g');
  r("approveDay('2026-12-04')");
  a.equal(r("db.day.plans['2026-12-04'].status"),'approved');
});
test('"I want to change" edits time, kind and takes a task off the day',()=>{
  const r=setup();r(seed);
  r("dayChange('2026-12-04')");
  const h=r('myDay()');
  a.ok(h.includes('סיימתי, מאשר'));a.ok(h.includes('לא ביום הזה'));
  r("dayTaskTime('t:room','16:00')");
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='t:room').time"),'16:00');
  r("setKind('פרויקט החדר','p')");
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='t:room').kind"),'p');
  r("dayPostpone('2026-12-04','t:ins')");
  a.equal(r("db.tasks.find(t=>t.id==='ins').date"),'2026-12-05');
  a.equal(r("db.tasks.find(t=>t.id==='ins').postponed"),1);
  a.equal(r("dayProposal('2026-12-04').some(b=>b.id==='t:ins')"),false);
  r("approveDay('2026-12-04')");
  a.equal(r("dayEdit"),'');
  a.equal(r("db.day.plans['2026-12-04'].blocks.find(b=>b.id==='e:train').kind"),'f');
});
test('changing an approved plan reopens it as a proposal',()=>{
  const r=setup('2026-12-04T07:00:00Z');r(seed);r("approveDay('2026-12-04')");
  r("dayChange('2026-12-04')");
  a.equal(r("db.day.plans['2026-12-04']"),undefined);
  a.ok(r('myDay()').includes('סיימתי, מאשר'));
});
test('after undo, the person can send the block to a free slot',()=>{
  const r=setup();r(seed);r("approveDay('2026-12-04')");
  r("db.events.find(e=>e.id==='train').time='11:00';db.events.find(e=>e.id==='train').end='12:00'");
  r("dayReconcile('2026-12-04');undoMove('2026-12-04')");
  r("moveToFree('2026-12-04','t:room')");
  const b=JSON.parse(r("JSON.stringify(db.day.plans['2026-12-04'].blocks.find(b=>b.id==='t:room'))"));
  a.notEqual(b.time,'11:00');
  a.equal(r("db.day.plans['2026-12-04'].conflict"),undefined);
});
test('a done task is crossed out and is not shown as now',()=>{
  const r=setup('2026-12-04T09:10:00Z');r(seed);r("approveDay('2026-12-04')");
  a.ok(r('myDay()').includes('<small>עכשיו</small><h2>פרויקט החדר'));
  r("db.tasks.find(t=>t.id==='room').done=true");
  const h=r('myDay()');
  a.ok(!h.includes('<small>עכשיו</small><h2>פרויקט החדר'));
  a.ok(h.includes('dayrow done'));
});
test('a calendar meeting stays fixed even if its name was marked otherwise',()=>{
  const r=setup();r(seed+"db.day.kinds['הדרכה']='g'");
  a.equal(r("dayProposal('2026-12-04').find(b=>b.id==='e:train').kind"),'f');
  a.ok(r('daySettings()').includes('סוגי פעילות שזכרתי'));
});
