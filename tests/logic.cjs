process.env.TZ='Asia/Jerusalem';
const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'), code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
function setup(){const store=new Map([['lifeos01',fs.readFileSync('fixtures/baseline.json','utf8')]]);const FixedDate=class extends Date{constructor(...x){super(...(x.length?x:['2026-12-03T13:00:00Z']))}static now(){return Date.parse('2026-12-03T13:00:00Z')}};const ctx=vm.createContext({Date:FixedDate,URL,URLSearchParams,location:{protocol:'http:',href:'http://localhost/',search:''},window:{addEventListener(){},scrollTo(){}},document:{addEventListener(){},querySelector(){return {}},documentElement:{dataset:{}}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},console,alert(){},confirm:()=>true,FormData:class{constructor(x){return Object.entries(x.fields)}}});vm.runInContext(fs.readFileSync('finance-061.js','utf8'),ctx);vm.runInContext(code.replace(/if\(new URLSearchParams\(location.search\)[\s\S]*$/,''),ctx);vm.runInContext("db=JSON.parse(localStorage.getItem('lifeos01'));for(const k in modules)db[k]??=[];normalize();financeMonth='2026-12';render=()=>{};persist=()=>{};save=()=>{};function action(k,i,fields){let r=financeRows(k)[i];postFinanceAction({preventDefault(){},target:{dataset:{id:r.id,due:r.date||''},fields}},k,i)};function balance(){return financeAccounts().reduce((s,x)=>s+accountBalance(x),0)}",ctx);return s=>vm.runInContext(s,ctx)}
const cases=[['balance','balance()',7900],['income',"txSum(financePeriodRows(),'income')",5200],['expense',"txSum(financePeriodRows(),'expense')",1300],['transfer',"db.money.push({kind:'transfer',amount:500,account:'bank',to:'card',date:day()});balance()",7900],['bill calendar','billDueOn("2026-12-10").length',1],['bill payment',"action('bills',1,{account:'bank'});balance()",7800],['bill closed',"action('bills',1,{account:'bank'});fin().bills[1].done",true],['bill once',"action('bills',1,{account:'bank'});action('bills',1,{account:'bank'});db.money.length",6],['bill removed',"action('bills',1,{account:'bank'});billDueOn('2026-12-15').length",0],['bill missing account',"action('bills',1,{account:''});db.money.length",5],['purchase',"action('purchases',0,{account:'bank',category:'קניות'});balance()",7100],['purchase once',"action('purchases',0,{account:'bank'});action('purchases',0,{account:'bank'});db.money.length",6],['waiting',"action('purchases',1,{account:'bank'});db.money.length",5],['savings',"action('savings',0,{amount:500});fin().savings[0].paid",2500],['savings cash',"action('savings',0,{amount:500});balance()",7900],['loan principal',"action('debts',0,{amount:1000,principal:950,account:'bank'});fin().debts[0].paid",3950],['loan next',"action('debts',0,{amount:1000,principal:950,account:'bank'});fin().debts[0].date",'2027-01-20'],['loan cash',"action('debts',0,{amount:1000,principal:950,account:'bank'});balance()",6900],['valid date','validDate("2028-02-29")',true],['invalid date','validDate("2026-02-29")',false],['UTC','parseICSDate({v:"20261204T080000Z",key:"DTSTART"}).time','10:00'],['category regression','budgetSummary().includes("70%")',true],['loan calendar regression','agenda("2026-12-20").includes("הלוואה")',true],['CSV account selector regression',"financeTab='reports';finScreen().includes('importAccount')",true],['savings over available regression',"action('savings',0,{amount:8000});fin().savings[0].paid",2000],['unassigned cash',"db.money.push({kind:'income',amount:300,date:day()});balance()",7900]];
for(const [name,expr,expected] of cases)test(name,()=>a.equal(setup()(expr),expected));
for(const [name,expr,expected] of [['loan task','financeTaskList("all").includes("הלוואה")',true],['loan moves calendar',"action('debts',0,{amount:1000,principal:950,account:'bank'});debtDueOn('2026-12-20').length",0],['savings exact limit',"action('savings',0,{amount:1200});fin().savings[0].paid",3200],['savings above limit',"action('savings',0,{amount:1200.01});fin().savings[0].paid",2000],['report normalized','financeReport(financePeriodRows()).includes(ils(700))',true]])test(name,()=>a.equal(setup()(expr),expected));

test('loan payment deducts full cash but only interest enters expenses',()=>{
  const run=setup();
  run("action('debts',0,{amount:1000,principal:950,account:'bank'})");
  a.equal(run('balance()'),6900);
  a.equal(run('fin().debts[0].paid'),3950);
  a.equal(run("txSum(financePeriodRows(),'expense')"),1350);
  a.equal(run('db.money.at(-1).principal'),950);
  a.equal(run("financeReport(financePeriodRows()).includes('החזר קרן · '+ils(950))"),true);
  a.equal(run("financeReport(financePeriodRows()).includes('ריבית · '+ils(50))"),true);
});

test('legacy loan payment without a split keeps its historical expense total',()=>{
  const run=setup();
  run("db.money.push({kind:'expense',amount:1000,account:'bank',date:day(),source:{type:'debts'}})");
  a.equal(run('balance()'),6900);
  a.equal(run("txSum(financePeriodRows(),'expense')"),2300);
  a.equal(run("financeReport(financePeriodRows()).includes('החזרים ישנים ללא פיצול')"),true);
});
