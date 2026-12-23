process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){
  const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);
  const ctx=vm.createContext({Date,URL,URLSearchParams,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},getElementById(){return null},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true});
  for(const f of ['finance-061.js','myday.js','boundaries.js'])vm.runInContext(fs.readFileSync(f,'utf8'),ctx);
  vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);
  vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];normalize();render=()=>{};save=()=>{};persist=()=>{};",ctx);
  return s=>vm.runInContext(s,ctx);
}
test('older databases load with an empty boundary list',()=>{const r=setup();a.equal(r('db.boundaries.length'),0)});
test('an unplanned expense above the limit crosses the boundary',()=>{
  const r=setup();r("db.boundaries.push({id:'b1',limit:300,reason:'טיול בקיץ'});normalize()");
  a.equal(r("purchaseBoundary({kind:'expense',amount:'650'}).id"),'b1');
  a.equal(r("purchaseBoundary({kind:'expense',amount:'300'})"),null);
});
test('income, transfers and planned purchases are never paused',()=>{
  const r=setup();r("db.boundaries.push({id:'b1',limit:300});normalize()");
  a.equal(r("purchaseBoundary({kind:'income',amount:'5000'})"),null);
  a.equal(r("purchaseBoundary({kind:'transfer',amount:'5000'})"),null);
  a.equal(r("purchaseBoundary({kind:'expense',amount:'5000',source:{type:'purchases'}})"),null);
});
test('the strictest crossed boundary is shown',()=>{
  const r=setup();r("db.boundaries.push({id:'a',limit:1000},{id:'b',limit:300});normalize()");
  a.equal(r("purchaseBoundary({kind:'expense',amount:'2000'}).id"),'b');
});
test('an edit pauses only when it raises the expense',()=>{
  const r=setup();
  a.equal(r("boundaryRaised({amount:'650'},null)"),true);
  a.equal(r("boundaryRaised({amount:'650'},{amount:'650'})"),false);
  a.equal(r("boundaryRaised({amount:'650'},{amount:'65',kind:'expense'})"),true);
  a.equal(r("boundaryRaised({amount:'650'},{amount:'900',kind:'income'})"),true);
});
test('the home card appears only when there is a boundary',()=>{
  const r=setup();a.equal(r('boundaryCard()'),'');
  r("db.boundaries.push({id:'a',limit:300});normalize()");a.match(r('boundaryCard()'),/בדיקה לפני קנייה/);
});
