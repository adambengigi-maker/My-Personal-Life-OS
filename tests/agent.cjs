process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){
  const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);
  const ctx=vm.createContext({Date,URL,URLSearchParams,Intl,crypto,btoa,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},getElementById(){return null},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true});
  for(const f of ['finance-061.js','myday.js','boundaries.js','sync.js','agent.js'])vm.runInContext(fs.readFileSync(f,'utf8'),ctx);
  vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);
  vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];normalize();render=()=>{};save=()=>{};persist=()=>{};",ctx);
  return s=>vm.runInContext(s,ctx);
}
const kvEnv=()=>{const kv=new Map();return {kv,env:{ANTHROPIC_API_KEY:'test-key',LIFEOS:{get:async(k,t)=>kv.has(k)?(t==='json'?JSON.parse(kv.get(k)):kv.get(k)):null,put:async(k,v)=>kv.set(k,v),delete:async k=>kv.delete(k)}}};};
const secret=n=>'agentsecret'+String(n).padStart(2,'0')+'abcdefghijklmnopqrstuvwxyz';

test('agent context: week calendar, open tasks and notes, never money or boundaries',()=>{
  const r=setup();
  r(`db.tasks.push({id:'t1',text:'לקנות חלב',date:day(),done:false,subtasks:[]},{id:'t2',text:'ישן',date:day(),done:true,subtasks:[]});
     db.events.push({id:'e1',text:'פגישת צוות',date:day(),time:'10:00',end:'11:00'});
     db.boundaries=[{id:'b1',limit:500,reason:'סוד'}];db.agent.notes.push({id:'n1',text:'מעדיף אימון בערב'})`);
  const c=JSON.parse(r('JSON.stringify(agentContext())'));
  a.deepEqual(c.tasks.map(t=>t.id),['t1']); a.equal(c.tasks[0].kind,'גמיש');
  a.ok(c.events.some(e=>e.text==='פגישת צוות'&&e.kind==='קבוע'));
  a.deepEqual(c.notes,['מעדיף אימון בערב']);
  const raw=JSON.stringify(c); a.ok(!/סוד|limit|amount/.test(raw)); a.equal('money' in c||'finance' in c||'boundaries' in c,false);
});

test('agent actions wait for approval; approve adds, cancel leaves nothing',()=>{
  const r=setup();
  r(`db.agent.chat.push({role:'assistant',text:'הצעה',actions:[{type:'add_task',text:'מתנה לדנה',date:'2026-12-24',time:'',id:'',state:'pending'},{type:'add_event',text:'רואה חשבון',date:'2027-01-03',time:'10:00',id:'',state:'pending'},{type:'add_note',text:'אוהב בוקר שקט',date:'',time:'',id:'',state:'pending'}]})`);
  const before=r('db.tasks.length');
  r('agentAction(0,0,"yes");agentAction(0,1,"no");agentAction(0,2,"yes")');
  a.equal(r('db.tasks.length'),before+1); a.equal(r('db.tasks.at(-1).text'),'מתנה לדנה'); a.equal(r('db.tasks.at(-1).date'),'2026-12-24');
  a.equal(r('db.events.some(e=>e.text==="רואה חשבון")'),false);
  a.deepEqual(JSON.parse(r('JSON.stringify(db.agent.chat[0].actions.map(x=>x.state))')),['done','rejected','done']);
  a.equal(r('db.agent.notes.at(-1).text'),'אוהב בוקר שקט');
  r('agentAction(0,0,"yes")'); a.equal(r('db.tasks.length'),before+1,'an approved action is not applied twice');
});

test('agent may move one flexible task today on its own, only into a free slot, with undo',()=>{
  const r=setup();
  r(`db.tasks.push({id:'t1',text:'לסדר מגירה',date:day(),time:'09:00',done:false,subtasks:[]});db.events.push({id:'e1',text:'פגישה',date:day(),time:'14:00',end:'15:00'})`);
  r(`globalThis.ok={type:'move_flexible',id:'t1',date:day(),time:'16:00',text:''};agentAutoMove(ok);globalThis.bad={type:'move_flexible',id:'t1',date:day(),time:'14:30',text:''};agentAutoMove(bad)`);
  a.equal(r('ok.state'),'auto'); a.equal(r('bad.state'),'skipped'); a.equal(r('db.tasks.find(t=>t.id==="t1").time'),'16:00');
  r(`db.day.kinds[dayKey('לסדר מגירה')]='p';globalThis.prot={type:'move_flexible',id:'t1',date:day(),time:'18:00',text:''};agentAutoMove(prot)`);
  a.equal(r('prot.state'),'skipped','a protected block is never moved on its own');
  r(`db.agent.chat.push({role:'assistant',text:'הזזתי',actions:[ok]});agentAction(db.agent.chat.length-1,0,'undo')`);
  a.equal(r('db.tasks.find(t=>t.id==="t1").time'),'09:00');
});

test('helper agent: shapes the request and keeps only valid actions',async()=>{
  const g=await import('../worker/src/agent.js');
  const req=g.agentRequest({mode:'plan',context:{today:'2026-12-21'},messages:[{role:'assistant',text:'היי'},{role:'user',text:'א'},{role:'user',text:'ב'}]});
  a.equal(req.mode,'plan'); a.equal(req.messages.length,1); a.equal(req.messages[0].role,'user'); a.match(req.messages[0].content,/CONTEXT:[\s\S]*2026-12-21[\s\S]*א\nב$/);
  a.equal(g.agentRequest({messages:[{role:'user',text:'  '}]}),null);
  const body=g.claudeBody(req); a.equal(body.model,'claude-sonnet-5-5'); a.equal(body.output_config.format.type,'json_schema'); a.equal('temperature' in body,false);
  a.equal(g.claudeBody({...req,mode:'chat'}).model,'claude-haiku-5-5');
  const out=g.agentReply(JSON.stringify({reply:' בסדר ',actions:[{type:'add_task',text:'x',date:'2026-12-24',time:'',id:''},{type:'add_task',text:'y',date:'24/12',time:'',id:''},
    {type:'pay',text:'z',date:'',time:'',id:''},{type:'complete_task',text:'',date:'',time:'',id:''},{type:'move_flexible',text:'',date:'',time:'16:00',id:'a'},{type:'move_flexible',text:'',date:'',time:'17:00',id:'b'}]}));
  a.equal(out.reply,'בסדר'); a.deepEqual(out.actions.map(x=>x.type+(x.id||x.text)),['add_taskx','move_flexiblea']);
  a.equal(g.agentReply('not json'),null);
});

test('helper agent: paired devices only, daily limit, engine errors in plain words',async()=>{
  const w=(await import('../worker/src/index.js')).default, {kv,env}=kvEnv(), realFetch=globalThis.fetch;
  let calls=0, answer={ok:true,status:200,body:{stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({reply:'מחר יש לך פגישה',actions:[]})}]}};
  globalThis.fetch=async(url,init)=>{calls++;a.equal(url,'https://api.anthropic.com/v1/messages');a.equal(init.headers['x-api-key'],'test-key');return new Response(JSON.stringify(answer.body),{status:answer.status});};
  const ask=s=>w.fetch(new Request('https://h/agent/'+s,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://adambengigi-maker.github.io'},body:JSON.stringify({messages:[{role:'user',text:'מה יש לי מחר?'}],context:{}})}),env);
  try{
    let r=await ask(secret(1)); a.equal(r.status,200); const d=await r.json(); a.equal(d.reply,'מחר יש לך פגישה'); a.equal(d.left,59);
    a.ok([...kv.keys()].every(k=>!k.includes(secret(1))),'the secret itself is never stored');
    for(const n of [2,3])a.equal((await ask(secret(n))).status,200);
    a.equal((await ask(secret(4))).status,403,'a fourth unknown device is refused'); a.equal(calls,3);
    a.equal((await ask('short')).status,404);
    answer={status:400,body:{error:{message:'Your credit balance is too low'}}};
    r=await ask(secret(1)); a.equal(r.status,502); a.equal((await r.json()).error,'credit');
    kv.set('agent:count:'+(await import('../worker/src/agent.js')).jerusalemDay(),'60');
    r=await ask(secret(1)); a.equal(r.status,429); a.equal((await r.json()).error,'daily-limit'); a.equal(calls,4);
    delete env.ANTHROPIC_API_KEY; a.equal((await ask(secret(1))).status,503);
  }finally{globalThis.fetch=realFetch;}
});
