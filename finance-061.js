const finTypes = {
  accounts: 'חשבונות בנק', cards: 'כרטיסי אשראי', budgets: 'תקציבים',
  bills: 'התחייבויות', debts: 'הלוואות וחובות', savings: 'חסכונות', purchases: 'רכישות',
};
const moneyKinds = { income: 'הכנסה', expense: 'הוצאה', transfer: 'העברה' };
const moneyFormat = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' });
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const cents = value => Math.round(num(value) * 100);
const ils = value => moneyFormat.format(value);
const txKind = row => row.kind || 'expense';
const loanPrincipalCents = row => row.source?.type === 'debts' && row.principal != null
  ? Math.min(cents(row.amount), Math.max(0, cents(row.principal))) : 0;
const txSum = (rows, kind) => rows.filter(row => txKind(row) === kind)
  .reduce((sum, row) => sum + cents(row.amount) - (kind === 'expense' ? loanPrincipalCents(row) : 0), 0) / 100;
let financeTab = 'overview', financeMonth, financePeriod = 'month';

function fin() {
  if (!db.finance || typeof db.finance !== 'object' || Array.isArray(db.finance)) db.finance = {};
  for (const key in finTypes) if (!Array.isArray(db.finance[key])) db.finance[key] = [];
  return db.finance;
}

function financeAccounts() {
  return [...fin().accounts, ...fin().cards];
}

function financeRows(key) {
  if (key === 'accounts') return fin().accounts.filter(row => row.type !== 'card');
  if (key === 'cards') return [...fin().cards, ...fin().accounts.filter(row => row.type === 'card')];
  return fin()[key];
}

function accountBalance(account) {
  let total = cents(account.amount);
  for (const row of db.money) {
    if (row.date && row.date > day()) continue;
    if (row.account === account.id) total += txKind(row) === 'income' ? cents(row.amount) : -cents(row.amount);
    if (txKind(row) === 'transfer' && row.to === account.id) total += cents(row.amount);
  }
  return total / 100;
}

function financeField(label, name, value, attributes = '') {
  return `<label>${label}<input name="${name}" value="${esc(value)}" ${attributes}></label>`;
}

function financeSelect(label, name, choices, value) {
  return `<label>${label}<select name="${name}">${opts(choices, value)}</select></label>`;
}

function moneyField(label, name, value, min = '0.01') {
  return financeField(label, name, value, `type="number" required step="0.01" ${min === '' ? '' : 'min="'+min+'"'}`);
}

function accountSelect(label, name, value = '') {
  return financeSelect(label, name, [['','ללא שיוך'], ...financeAccounts().map(a => [a.id,a.text])], value);
}

function financeButtons(cancel = true) {
  return `<div class="toolbar"><button class="primary">שמירה</button>${cancel ? '<button type="button" onclick="this.closest(\'dialog\').close()">ביטול</button>' : ''}</div>`;
}

function moneyForm() {
  const x = editing?.k === 'money' ? db.money[editing.i] : {};
  const linked = Boolean(x.source);
  const reimbursable = db.money.filter(row => row !== x && txKind(row) === 'expense' && row.id);
  return `<form onsubmit="saveMoney(event, this)">
    <h2>${editing?.k === 'money' ? 'עריכת תנועה' : 'תנועה חדשה'}</h2>
    ${financeField('תיאור','text',x.text,'required')}
    <fieldset ${linked?'disabled':''}>
    ${moneyField('סכום בשקלים','amount',x.amount)}
    ${financeField('תאריך','date',x.date || day(),'type="date" required')}
    ${financeSelect('סוג','kind',Object.entries(moneyKinds),txKind(x))}
    ${accountSelect('חשבון או כרטיס','account',x.account)}
    ${accountSelect('חשבון יעד בהעברה','to',x.to)}
    </fieldset>
    ${financeField('קטגוריה','category',x.category)}
    ${financeSelect('אמצעי תשלום','method',[['','ללא'],['card','כרטיס'],['cash','מזומן'],['bank','העברה בנקאית'],['direct','הוראת קבע'],['check','המחאה']],x.method)}
    ${financeSelect('פרויקט','project',[['','ללא'],...db.projects.map(p => [p.id,p.text])],x.project)}
    ${financeSelect('החזר עבור הוצאה','reimbursementFor',[['','ללא'],...reimbursable.map(row=>[row.id,row.date+' · '+row.text])],x.reimbursementFor)}
    ${linked ? '<p>סכום, תאריך וסוג התנועה נקבעו בעת הרישום מהפעולה המקושרת.</p>' : ''}
    ${financeButtons(page==='money')}
  </form>`;
}

function isLinkedTransaction(row) {
  return Boolean(row?.source || db.money.some(other => other.reimbursementFor && other.reimbursementFor === row?.id));
}

function saveMoney(event, form) {
  event.preventDefault();
  const x = Object.fromEntries(new FormData(form || event.target));
  const index = editing?.k === 'money' ? editing.i : -1;
  const old = db.money[index];
  x.text = x.text.trim();
  if (old?.source) {
    for (const key of ['amount','date','kind','account','to']) x[key] = old[key];
  }
  if (!x.text || cents(x.amount) <= 0 || !validDate(x.date) || !Object.hasOwn(moneyKinds,x.kind)) {
    alert('בדוק את התיאור, הסכום והתאריך');
    return;
  }
  if (x.kind !== 'transfer') x.to = '';
  if (x.kind === 'transfer' && (!x.account || !x.to || x.account === x.to)) {
    alert('בחר שני חשבונות שונים');
    return;
  }
  if (x.reimbursementFor) {
    const original = db.money.find(row => row.id === x.reimbursementFor);
    const already = txSum(db.money.filter(row => row !== old && row.reimbursementFor === x.reimbursementFor),'income');
    if (x.kind !== 'income' || !original || txKind(original) !== 'expense' || cents(already) + cents(x.amount) > cents(original.amount)) {
      alert('בחר הכנסה ושייך אותה להוצאה עם יתרה מספקת להחזר');
      return;
    }
    x.project = original.project || '';
  }
  const recovered = txSum(db.money.filter(row => row.reimbursementFor && row.reimbursementFor === old?.id),'income');
  if (recovered && (x.kind !== 'expense' || cents(x.amount) < cents(recovered))) {
    alert('התנועה משויכת להחזר קיים');
    return;
  }
  const row = {...old, ...x, id: old?.id || uid()};
  if (old) db.money[index] = row;
  else db.money.push(row);
  for (const reimbursement of db.money.filter(item => item.reimbursementFor === row.id)) reimbursement.project = row.project;
  save();
  financeTab = 'transactions';
  financeMonth = x.date.slice(0,7);
  go('money');
}

const frequencies = [['','חד פעמית'],['weekly','שבועית'],['monthly','חודשית'],['yearly','שנתית']];
const priorities = [['low','נמוכה'],['normal','רגילה'],['high','גבוהה']];

const itemFields = {
  accounts: x => financeField('שם חשבון הבנק','text',x.text,'required') +
    moneyField('יתרת פתיחה','amount',x.amount ?? 0,'') +
    financeSelect('סוג חשבון','bankType',[['current','עו״ש'],['deposit','פיקדון'],['other','אחר']],x.bankType),
  cards: x => financeField('שם כרטיס האשראי','text',x.text,'required') +
    moneyField('מסגרת אשראי','limit',x.limit ?? 0,'0') +
    moneyField('חוב בפתיחה','openingDebt',x.openingDebt ?? Math.max(0,-num(x.amount)),'0') +
    financeField('יום חיוב בחודש','billingDay',x.billingDay,'type="number" min="1" max="31" required'),
  budgets: x => financeField('קטגוריה','text',x.text,'required') +
    financeSelect('תקופה','period',[['month','חודש'],['year','שנה']],x.period || 'month') +
    financeField('חודש תחילת התקופה','month',(x.date || day()).slice(0,7),'type="month" required') +
    moneyField('תקרת תקציב','amount',x.amount) +
    financeField('סף התרעה באחוזים','threshold',x.threshold ?? 80,'type="number" min="1" max="100" required'),
  bills: x => financeField('שם ההתחייבות','text',x.text,'required') +
    moneyField('סכום חיוב','amount',x.amount) +
    financeSelect('תדירות','frequency',frequencies,x.frequency) +
    financeField('מועד חיוב הבא','date',x.date || day(),'type="date" required') +
    accountSelect('חשבון לתשלום','account',x.account) +
    financeSelect('פרויקט','project',[['','ללא'],...db.projects.map(p=>[p.id,p.text])],x.project) +
    `<p>מצב תשלום · ${x.done ? 'שולם' : 'פתוח'}</p>`,
  debts: x => financeField('מלווה / שם ההלוואה','text',x.text,'required') +
    moneyField('קרן','amount',x.amount) +
    moneyField('קרן ששולמה עד כה','paid',x.paid ?? 0,'0') +
    moneyField('ריבית שנתית באחוזים','interest',x.interest ?? 0,'0') +
    moneyField('תשלום חודשי','monthlyPayment',x.monthlyPayment ?? 0,'0') +
    financeField('מספר תשלומים','installments',x.installments,'type="number" min="1" step="1"') +
    financeField('מועד תשלום הבא','date',x.date,'type="date"') +
    accountSelect('חשבון לתשלום','account',x.account),
  savings: x => financeField('יעד החיסכון','text',x.text,'required') +
    moneyField('סכום יעד','amount',x.amount) +
    moneyField('נצבר עד כה','paid',x.paid ?? 0,'0') +
    moneyField('הפקדה חודשית','monthlyDeposit',x.monthlyDeposit ?? 0,'0') +
    financeField('תאריך יעד','date',x.date,'type="date"') +
    accountSelect('חשבון ממנו מייעדים כסף','account',x.account),
  purchases: x => financeField('מוצר','text',x.text,'required') +
    moneyField('מחיר מתוכנן','amount',x.amount) +
    financeSelect('עדיפות','priority',priorities,x.priority || 'normal') +
    financeField('קישור למוצר','url',x.url,'type="url"') +
    financeField('סוף תקופת ההמתנה','date',x.date || day(),'type="date" required') +
    financeField('קטגוריית תקציב','category',x.category) +
    accountSelect('חשבון לרכישה','account',x.account),
};

function finEdit(key,index) {
  const x = financeRows(key)[index] || {};
  const dialog = document.getElementById('finItem');
  dialog.innerHTML = `<form onsubmit="finSave(event,'${key}',${index})">
    <h2>${finTypes[key]}</h2>${itemFields[key](x)}
    <label>הערות<textarea name="note">${esc(x.note)}</textarea></label>
    ${financeButtons()}
  </form>`;
  dialog.showModal();
}

function finSave(event,key,index) {
  event.preventDefault();
  const x = Object.fromEntries(new FormData(event.target));
  const old = financeRows(key)[index];
  x.text = x.text.trim();
  if (!x.text || (['debts','savings'].includes(key) && cents(x.paid) > cents(x.amount)) ||
      (x.url && !/^https?:\/\//i.test(x.url))) {
    alert('בדוק את השם, הסכומים או כתובת הקישור');
    return;
  }
  if (key === 'accounts') x.type = 'bank';
  if (key === 'cards') {
    x.type='card';
    x.amount=old && num(old.amount)>0 && !num(x.openingDebt) ? old.amount : -num(x.openingDebt);
  }
  if (key === 'budgets') {
    x.date = x.month + '-01';
    delete x.month;
  }
  if (key === 'bills' && x.date !== old?.date) x.anchorDay = Number(x.date.slice(-2));
  if (old) Object.assign(old,x);
  else fin()[key].push({...x,id:uid()});
  save();
  render();
}

function finDelete(key,index) {
  const row = financeRows(key)[index];
  if (!row || !confirm('למחוק את הפריט?')) return;
  if ((key === 'accounts' || key === 'cards') && (
    db.money.some(x=>x.account===row.id || x.to===row.id) ||
    ['bills','debts','savings','purchases'].some(k=>fin()[k].some(x=>x.account===row.id)))) {
    alert('יש תנועות או פריטים שמקושרים לחשבון הזה');
    return;
  }
  const owner = key === 'cards' && fin().accounts.includes(row) ? fin().accounts : fin()[key];
  owner.splice(owner.indexOf(row),1);
  save();
  render();
}

function nextBillDate(x) {
  if (x.frequency === 'weekly') return plusDays(x.date,7);
  const date = new Date(x.date+'T12:00:00');
  const anchor = x.anchorDay || date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + (x.frequency === 'yearly' ? 12 : 1));
  date.setDate(Math.min(anchor,new Date(date.getFullYear(),date.getMonth()+1,0).getDate()));
  return localDate(date);
}

function billDueOn(date) {
  return fin().bills.filter(x => !x.done && x.date && x.date === date);
}

function debtDueOn(date) { return fin().debts.filter(x=>!x.done && x.date===date && cents(x.paid)<cents(x.amount)); }
function billAgenda(date) {
  return billDueOn(date).map(x=>`<div class="line"><span><b>${esc(x.text)}</b><small>התחייבות · ${ils(num(x.amount))}</small></span>
    <button onclick="financeTab='bills';go('money');financeAction('bills',${fin().bills.indexOf(x)})">תשלום</button></div>`).join('') + debtDueOn(date).map(x=>`<div class="line"><span><b>${esc(x.text)}</b><small>הלוואה · ${ils(num(x.monthlyPayment || x.monthly))}</small></span><button onclick="financeTab='debts';go('money');financeAction('debts',${fin().debts.indexOf(x)})">החזר</button></div>`).join('');
}

const actionNames = {bills:'רישום תשלום', debts:'רישום החזר', savings:'רישום הפקדה', purchases:'אישור ורישום רכישה'};

function financeAction(key,index) {
  const row = financeRows(key)[index];
  if (!row || row.done || (key === 'purchases' && row.date > day())) return;
  const remaining = Math.max(0,(cents(row.amount)-cents(row.paid))/100);
  const dialog = document.getElementById('finItem');
  dialog.innerHTML = `<form data-id="${esc(row.id)}" data-due="${esc(row.date || '')}" onsubmit="postFinanceAction(event,'${key}',${index})">
    <h2>${actionNames[key]}</h2><p>${esc(row.text)}</p>
    ${key === 'debts' ? moneyField('סך התשלום','amount',row.monthlyPayment || remaining) +
      moneyField('מתוכו על חשבון הקרן','principal',Math.min(remaining,num(row.monthlyPayment)||remaining),'0') : ''}
    ${key === 'savings' ? moneyField('סכום לייעוד בחיסכון','amount',Math.min(remaining,num(row.monthlyDeposit)||remaining,savingsAvailable()/100)) +
      '<p>הסכום יישמר במעקב החיסכון ויופחת מהכסף הפנוי.</p>' : accountSelect('חשבון או כרטיס','account',row.account)}
    ${key === 'purchases' ? financeField('קטגוריית הוצאה','category',row.category) : ''}
    ${financeButtons()}
  </form>`;
  dialog.showModal();
}

function savingsAvailable() {
  const f=fin();
  return Math.max(0,financeAccounts().reduce((sum,a)=>sum+cents(accountBalance(a)),0)-f.bills.filter(x=>!x.done&&x.date&&x.date<=day().slice(0,7)+"-31").reduce((sum,x)=>sum+cents(x.amount),0)-f.savings.reduce((sum,x)=>sum+cents(x.paid),0)-f.purchases.filter(x=>!x.done).reduce((sum,x)=>sum+cents(x.amount),0));
}
function postFinanceAction(event,key,index) {
  event.preventDefault();
  const row = financeRows(key)[index];
  if (!row || row.done || (key === 'purchases' && row.date > day())) return;
  if (row.id!==event.target.dataset.id || (row.date||'')!==event.target.dataset.due) return;
  if (key==='bills' && db.money.some(x=>x.source?.type===key && x.source.id===row.id && x.date===day())) {
    alert('כבר נרשם תשלום היום עבור התחייבות זו');
    return;
  }
  const data = Object.fromEntries(new FormData(event.target));
  const amount = cents(data.amount ?? row.amount);
  const principal = cents(data.principal);
  const remaining = cents(row.amount)-cents(row.paid);
  if (amount <= 0 || (key === 'debts' && (principal < 0 || principal > amount || principal > remaining)) ||
      (key === 'savings' && (amount > remaining || amount > savingsAvailable()))) {
    alert('בדוק את הסכום מול היתרה');
    return;
  }
  if (key !== 'savings' && !financeAccounts().some(a=>a.id===data.account)) {
    alert('בחר חשבון או כרטיס לרישום ההוצאה');
    return;
  }
  const next = JSON.parse(JSON.stringify(db));
  const nextRow = next.finance[key].find(item => item.id === row.id);
  const entryId = uid();
  if (key === 'savings') {
    nextRow.paid = (cents(row.paid)+amount)/100;
    (nextRow.deposits ??= []).push({id:entryId,date:day(),amount:amount/100});
  } else {
    next.money.push({
      id:entryId,text:row.text,date:day(),amount:amount/100,kind:'expense',
      account:data.account,category:data.category || row.category || finTypes[key],
      project:row.project || '',...(key==='debts' ? {principal:principal/100} : {}),source:{type:key,id:row.id,due:row.date || ''},
    });
    if (key === 'debts') {
      nextRow.paid = (cents(row.paid)+principal)/100;
      if (row.date) nextRow.date = nextBillDate({...row,frequency:'monthly'});
    }
    if (key === 'bills') {
      if (row.frequency) nextRow.date = nextBillDate(row);
      else nextRow.done = true;
    }
    if (key === 'purchases') {
      nextRow.done = true;
      next.shopping.push({text:row.text,done:true,source:entryId});
    }
  }
  try {
    persist(next);
  } catch {
    alert('לא ניתן לשמור את הפעולה במכשיר');
    return;
  }
  db = next;
  render();
}

function financePeriodRows() {
  return db.money.filter(x=>(x.date||'').startsWith(financePeriod==='year' ? financeMonth.slice(0,4) : financeMonth));
}

const categoryKey = value => String(value || "אחר").normalize("NFC").trim().replace(/\s+/g," ") || "אחר";

function budgetSummary() {
  return fin().budgets.filter(b=>b.period==='year' ? b.date?.slice(0,4)===financeMonth.slice(0,4) : b.date?.slice(0,7)===financeMonth)
    .map(b=>{
      const period=b.period==='year' ? b.date.slice(0,4) : b.date.slice(0,7);
      const expenses=db.money.filter(x=>categoryKey(x.category)===categoryKey(b.text) && x.date?.startsWith(period));
      const used=txSum(expenses,'expense');
      const planned=fin().purchases.filter(x=>!x.done && categoryKey(x.category)===categoryKey(b.text) &&
        (x.date>=day()?x.date:day()).startsWith(period)).reduce((sum,x)=>sum+cents(x.amount),0)/100;
      const ratio=Math.round(100*used/(num(b.amount)||1));
      const alertText=used>num(b.amount)?'חריגה מהתקציב':ratio>=(b.threshold??80)?'ניצול גבוה':
        used+planned>num(b.amount)?'חריגה צפויה לפי הרכישות המתוכננות':'';
      return `<p><b>${esc(b.text)}</b> · ${ils(used)} / ${ils(num(b.amount))} · ${ratio}%</p>
        <progress aria-label="ניצול התקציב" max="${num(b.amount)||1}" value="${used}"></progress>
        ${planned ? `<small>מתוכנן לרכישות · ${ils(planned)}</small>` : ''}
        ${alertText ? `<p class="warn" role="status">${alertText}</p>` : ''}`;
    }).join('') || '<p>אין תקציבים לתקופה</p>';
}

function projectFinance(project) {
  const rows=db.money.filter(x=>x.project===project.id);
  const expense=txSum(rows,'expense');
  const reimbursed=txSum(rows.filter(x=>x.reimbursementFor),'income');
  const net=expense-reimbursed;
  const budget=num(project.budget);
  return `<p>הוצאות פרויקט · ${ils(expense)} · החזרים · ${ils(reimbursed)}</p>
    ${budget ? `<p class="${net>budget?'warn':''}">תקציב שנותר · ${ils(budget-net)}</p>
      <progress aria-label="ניצול תקציב פרויקט" max="${budget}" value="${Math.max(0,net)}"></progress>` : ''}`;
}

function financeReport(rows) {
  const loans=rows.filter(row=>row.source?.type==='debts' && txKind(row)==='expense');
  const split=loans.filter(row=>row.principal!=null);
  const principal=split.reduce((sum,row)=>sum+loanPrincipalCents(row),0)/100;
  const interest=txSum(split,'expense');
  const unallocated=txSum(loans.filter(row=>row.principal==null),'expense');
  const loanSummary=loans.length ? `<section><h2>החזרי הלוואות</h2>
    <p>החזר קרן · ${ils(principal)}</p><p>ריבית · ${ils(interest)}</p>
    ${unallocated ? `<p>החזרים ישנים ללא פיצול · ${ils(unallocated)}. סכום זה עדיין נכלל בהוצאות.</p>` : ''}
    </section>` : '';
  return ['income','expense'].map(kind=>{
    const values=rows.filter(x=>txKind(x)===kind);
    const total=txSum(values,kind);
    const categories=[...new Set(values.map(x=>categoryKey(x.category)))]
      .map(label=>[label,txSum(values.filter(x=>categoryKey(x.category)===label),kind)]).filter(([,value])=>value!==0).sort((a,b)=>b[1]-a[1]);
    return `<section><h2>${moneyKinds[kind]} · ${ils(total)}</h2>
      ${categories.map(([label,value])=>`<label>${esc(label)} · ${ils(value)}
        <progress max="${total||1}" value="${value}"></progress></label>`).join('') || '<p>אין תנועות בתקופה</p>'}</section>`;
  }).join('')+loanSummary;
}

function finSection(key, available) {
  const rows=financeRows(key);
  return `<section><h2>${finTypes[key]}</h2><button onclick="finEdit('${key}',-1)">＋ חדש</button>
    ${rows.map((row,i)=>{
      const balance=['accounts','cards'].includes(key)?accountBalance(row):num(row.amount);
      const progress=['debts','savings'].includes(key);
      const canAct=actionNames[key] && !row.done && !(key==='purchases'&&row.date>day()) &&
        !(progress&&cents(row.paid)>=cents(row.amount));
      return `<div class="finance-item"><div class="line"><span><b>${esc(row.text)}</b>
        <small>${ils(balance)} ${esc(row.date||'')} ${row.done?' · הושלם':''}</small>
        ${key==='cards' ? `<small>מסגרת · ${ils(num(row.limit))} · יום חיוב ${esc(row.billingDay||'')}</small>` : ''}
        ${progress ? `<small>יתרה ליעד · ${ils(Math.max(0,(cents(row.amount)-cents(row.paid))/100))}</small>
          <progress max="${num(row.amount)||1}" value="${num(row.paid)}"></progress>` : ''}
        ${row.url&&/^https?:\/\//i.test(row.url) ? `<a href="${esc(row.url)}" target="_blank" rel="noopener">קישור למוצר</a>` : ''}
        ${key==='purchases'&&!row.done ? `<small>אומדן פנוי לאחר הרכישה ולפני יתר הרכישות · ${ils(available - num(row.amount))}</small>
          ${row.date>day() ? '<small>בתקופת המתנה</small>' : ''}` : ''}
        </span><button aria-label="עריכה" onclick="finEdit('${key}',${i})">✎</button>
        <button aria-label="מחיקה" onclick="finDelete('${key}',${i})">×</button></div>
        ${canAct ? `<button onclick="financeAction('${key}',${i})">${actionNames[key]}</button>` : ''}
        </div>`;
    }).join('') || '<p>אין פריטים עדיין</p>'}
  </section><dialog id="finItem"></dialog>`;
}

function finScreen() {
  financeMonth ||= day().slice(0,7);
  const f=fin();
  const rows=financePeriodRows();
  const balance=financeAccounts().reduce((sum,a)=>sum+cents(accountBalance(a)),0)/100;
  const due=f.bills.filter(x=>!x.done&&x.date&&x.date<=day().slice(0,7)+'-31').reduce((sum,x)=>sum+cents(x.amount),0)/100;
  const reserved=f.savings.reduce((sum,x)=>sum+cents(x.paid),0)/100;
  const planned=f.purchases.filter(x=>!x.done).reduce((sum,x)=>sum+cents(x.amount),0)/100;
  let content;
  if (financeTab==='overview') content=`<section class="hero"><small>יתרה נטו כולל אשראי</small><h2>${ils(balance)}</h2>
    <p>אומדן פנוי אחרי התחייבויות החודש, חיסכון ורכישות מתוכננות · ${ils(balance-due-reserved-planned)}</p>
    <p>התחייבויות · ${ils(due)} · חיסכון · ${ils(reserved)} · רכישות · ${ils(planned)}</p>
    <small>תנועות ללא שיוך נכללות בדוחות בלבד.</small></section>
    <div class="grid"><section>הכנסות<h2>${ils(txSum(rows,'income'))}</h2></section>
    <section>הוצאות<h2>${ils(txSum(rows,'expense'))}</h2></section></div><section><h2>ניצול תקציב</h2>${budgetSummary()}</section>`;
  else if (financeTab==='reports') content=financeReport(rows)+`<section><h2>ייבוא CSV</h2>
    <p>עמודות date,text,amount,kind,category. תאריך YYYY-MM-DD, סוג income או expense.</p>
    <label>חשבון לייבוא<select id="importAccount">${opts([['','בחר חשבון'],...financeAccounts().map(a=>[a.id,a.text])],'')}</select></label>
    <input aria-label="ייבוא CSV" type="file" accept=".csv,text/csv" onchange="importMoney(event)"></section>`;
  else if (financeTab==='transactions') content=`<section>${rows.slice().sort((a,b)=>b.date?.localeCompare(a.date)).map(x=>{
    const i=db.money.indexOf(x);
    return `<div class="line"><span>${esc(x.text)}<small>${esc(x.date)} · ${esc(moneyKinds[txKind(x)])} · ${esc(x.category)}
      ${x.reimbursementFor?' · החזר הוצאה':''}</small></span><b>${ils(num(x.amount))}</b>
      <button aria-label="עריכה" onclick="edit('money',${i})">✎</button>
      ${isLinkedTransaction(x)?'':`<button aria-label="מחיקה" onclick="del('money',${i})">×</button>`}</div>`;
  }).join('')||'אין תנועות בתקופה'}</section>`;
  else content=finSection(financeTab,balance-due-reserved);
  return `<div class="toolbar"><h1>הכסף שלי.</h1><button class="primary" onclick="editing=null;financeTab='transactions';render();document.getElementById('finTx').showModal()">＋ תנועה</button></div>
    <div class="chips finance-tabs">${Object.entries({overview:'סקירה',transactions:'תנועות',...finTypes,reports:'דוחות וייבוא'}).map(([key,label])=>
      `<button class="${financeTab===key?'active':''}" data-finance-tab="${key}" aria-pressed="${financeTab===key}"
        onclick="editing=null;financeTab='${key}';render()">${label}</button>`).join('')}</div>
    ${['overview','reports','transactions'].includes(financeTab)?`<div class="finance-period"><label>תקופה
      <select onchange="financePeriod=this.value;render()">${opts([['month','חודש'],['year','שנה']],financePeriod)}</select></label>
      <label>${financePeriod==='year'?'שנת דוח (לפי השנה שנבחרה)':'חודש'}<input type="month" value="${esc(financeMonth)}" onchange="if(this.value)financeMonth=this.value;render()"></label></div>`:''}
    <div class="finance-body" data-finance-tab="${financeTab}">${content}</div>
    <dialog id="finTx">${moneyForm()}</dialog>`;
}

function financeTaskList(view) {
  const today=day();
  const end=plusDays(today,6);
  const due=[...fin().bills,...fin().debts.filter(x=>cents(x.paid)<cents(x.amount))].filter(x=>!x.done && x.date && (
    view==='all' || view==='today'&&x.date<=today ||
    view==='week'&&x.date>=today&&x.date<=end || view==='future'&&x.date>today));
  return due.length ? `<section><h2>התחייבויות לתשלום</h2>
    ${[...new Set(due.map(x=>x.date))].sort().map(date=>`<small>${esc(date)}</small>${billAgenda(date)}`).join('')}</section>` : '';
}

function parseMoneyCSV(content) {
  const records=[];
  let record=[], field='', quoted=false, closed=false;
  const csv=content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for (let i=0;i<=csv.length;i++) {
    const character=csv[i] ?? '\n';
    if (quoted) {
      if (character==='"' && csv[i+1]==='"') { field+='"'; i++; }
      else if (character==='"') { quoted=false; closed=true; }
      else field+=character;
      continue;
    }
    if (character===',' || character==='\n') {
      record.push(field);
      if (character==='\n') {
        if (record.some(value=>value.trim())) records.push(record);
        record=[];
      }
      field='';
      closed=false;
    } else if (character==='"' && !field && !closed) {
      quoted=true;
    } else {
      if (closed || character==='"') throw new Error('בדוק את המרכאות בקובץ CSV');
      field+=character;
    }
  }
  if (quoted) throw new Error('בדוק את המרכאות בקובץ CSV');
  return records;
}

async function importMoney(event) {
  const input=event.target;
  const current=vaultEpoch;
  if (!input.files[0]) return;
  try {
    const account=document.getElementById("importAccount")?.value;
    if (!financeAccounts().some(a=>a.id===account)) throw new Error("בחר חשבון לייבוא");
    const rows=parseMoneyCSV(await input.files[0].text());
    if (!activeVault(current) || restoreBusy) return;
    const columns=rows.shift()?.map(value=>value.trim().toLowerCase()) || [];
    if (!['date','text','amount','kind'].every(key=>columns.includes(key))) {
      throw new Error('חסרות עמודות חובה בקובץ CSV');
    }
    const signature=x=>JSON.stringify([x.date,String(x.text||"").trim(),cents(x.amount),txKind(x),x.account||""]);
    const seen=new Set(db.money.map(signature));
    const incoming=[];
    let ignored=0;
    for (const values of rows) {
      const get=key=>(values[columns.indexOf(key)]||'').trim();
      const x={date:get('date'),text:get('text'),amount:get('amount'),kind:get('kind').toLowerCase(),category:get('category'),account};
      if (values.length!==columns.length || !x.text || !validDate(x.date) ||
          cents(x.amount)<=0 || !['income','expense'].includes(x.kind) || seen.has(signature(x))) {
        ignored++;
        continue;
      }
      seen.add(signature(x));
      incoming.push({...x,amount:cents(x.amount)/100,account,id:uid()});
    }
    if (!incoming.length) {
      alert('לא נמצאו תנועות חדשות. בדוק את מבנה הקובץ או אם הוא כבר יובא.');
      return;
    }
    const status=ignored?'\nשורות כפולות או לא תקינות שדולגו: '+ignored:'';
    if (!confirm('לייבא '+incoming.length+' תנועות?'+status)) return;
    const next={...db,money:[...db.money,...incoming]};
    persist(next);
    db=next;
    render();
  } catch (error) {
    alert('ייבוא CSV נכשל. '+error.message);
  } finally {
    input.value='';
  }
}
