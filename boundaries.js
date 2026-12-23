/* Life OS: personal boundaries. A boundary pauses an action, shows the saved reason,
   and lets the person decide. It never blocks and never judges. */
function boundaryNormalize() {
  if (!Array.isArray(db.boundaries)) db.boundaries = [];
  db.boundaries = db.boundaries.filter(b => b && typeof b === 'object');
  for (const b of db.boundaries) {
    if (!b.id) b.id = uid();
    b.type = 'purchase';
    b.limit = Math.max(0, Number(b.limit) || 0);
    b.reason = String(b.reason || '');
  }
}

const boundaryText = b => `לא קונה מעל ${ils(b.limit)} בלי לתכנן`;

/* The strictest purchase boundary this unplanned expense crosses, if any. */
function purchaseBoundary(x) {
  if ((x.kind || 'expense') !== 'expense' || x.source || x.reimbursementFor) return null;
  const amount = Number(x.amount) || 0;
  return db.boundaries.filter(b => b.limit > 0 && amount > b.limit).sort((a, z) => a.limit - z.limit)[0] || null;
}

/* An edit is paused only when it makes the expense bigger than it was, so fixing a typo in the name never stops. */
function boundaryRaised(x, old) {
  return !(old && (old.kind || 'expense') === 'expense' && Number(old.amount) >= Number(x.amount));
}

const saveMoneyUnguarded = saveMoney;
saveMoney = function (event, form) {
  event.preventDefault();
  const target = form || event.target;
  const x = Object.fromEntries(new FormData(target));
  const old = editing?.k === 'money' ? db.money[editing.i] : null;
  // Already confirmed for this form, up to this amount: do not ask twice about the same purchase.
  const confirmed = Number(target.dataset.confirmed) >= Number(x.amount);
  const b = !confirmed && boundaryRaised(x, old) ? purchaseBoundary(x) : null;
  if (!b) return saveMoneyUnguarded(event, target);
  boundaryPause(b, x, () => { target.dataset.confirmed = x.amount; saveMoney({preventDefault() {}, target}, target); });
};

function boundaryDialog() {
  let d = document.getElementById('boundaryStop');
  if (!d) { d = document.createElement('dialog'); d.id = 'boundaryStop'; document.body.append(d); }
  return d;
}

function boundaryPause(b, x, proceed, giveUp = () => document.getElementById('finTx')?.close?.()) {
  const d = boundaryDialog();
  d.innerHTML = `<form method="dialog" class="boundary"><h2>רק רגע</h2>
    <p>קבעת לעצמך: <b>${esc(boundaryText(b))}</b></p>
    ${b.reason ? `<p>הסיבה שכתבת: ${esc(b.reason)}</p>` : ''}
    <p>${esc(x.text || 'הרכישה')} · ${ils(Number(x.amount) || 0)}</p><p>עדיין רוצה?</p>
    <div class="toolbar"><button value="yes" id="boundary-yes">כן, אני בטוח</button><button value="no" class="primary" id="boundary-no">ויתרתי</button></div></form>`;
  d.onclose = () => { const yes = d.returnValue === 'yes'; d.returnValue = ''; if (yes) proceed(); else giveUp(); };
  d.showModal();
}

/* Before buying: the same pause at the moment of the decision, not only when the expense is recorded. */
function boundaryCard() {
  if (!db.boundaries.some(b => b.limit > 0)) return '';
  return `<section class="daycard"><b>עומד לקנות משהו?</b><p class="muted">בדיקה קצרה מול הגבול שקבעת.</p>
    <button type="button" onclick="boundaryAsk()">בדיקה לפני קנייה</button></section>`;
}

function boundaryAsk() {
  const d = boundaryDialog();
  d.innerHTML = `<form method="dialog" class="boundary"><h2>לפני קנייה</h2>
    <label for="ask-text">מה אתה רוצה לקנות?</label><input id="ask-text" maxlength="120" required>
    <label for="ask-amount">כמה זה עולה? (₪)</label><input id="ask-amount" type="number" inputmode="decimal" min="0.01" step="0.01" required>
    <div class="toolbar"><button value="check" class="primary" id="ask-check">בדיקה</button><button value="no" formnovalidate>ביטול</button></div></form>`;
  d.onclose = () => {
    const check = d.returnValue === 'check'; d.returnValue = '';
    if (!check) return;
    const x = {kind: 'expense', text: d.querySelector('#ask-text').value.trim(), amount: d.querySelector('#ask-amount').value};
    const b = purchaseBoundary(x);
    if (!b) { setVaultStatus('זה בתוך הגבול שקבעת.'); return; }
    boundaryPause(b, x, () => boundaryRecord(x), () => setVaultStatus('בסדר. שום דבר לא נרשם.'));
  };
  d.showModal();
}

/* The person decided to buy: open the usual expense form, filled in. Nothing is recorded until they save it. */
function boundaryRecord(x) {
  editing = null; financeTab = 'transactions'; go('money');
  const dialog = document.getElementById('finTx'), form = dialog.querySelector('form');
  form.elements.text.value = x.text;
  form.elements.amount.value = x.amount;
  form.dataset.confirmed = x.amount;
  dialog.showModal();
}

function addBoundary(event) {
  event.preventDefault();
  const x = Object.fromEntries(new FormData(event.target));
  const limit = Number(x.limit);
  if (!(limit > 0)) { alert('בחר סכום גדול מאפס'); return; }
  db.boundaries.push({id: uid(), type: 'purchase', limit, reason: String(x.reason || '').trim()});
  save(); render();
}

/* Changing a boundary = conscious confirmation: show the original and its reason first. */
function changeBoundary(id, remove) {
  const b = db.boundaries.find(z => z.id === id);
  if (!b) return;
  const d = boundaryDialog();
  d.innerHTML = `<form method="dialog" class="boundary"><h2>${remove ? 'להסיר את הגבול?' : 'לשנות את הגבול?'}</h2>
    <p>הגבול היום: <b>${esc(boundaryText(b))}</b></p>${b.reason ? `<p>הסיבה שכתבת: ${esc(b.reason)}</p>` : ''}
    ${remove ? '' : `<label for="boundary-new">סכום חדש</label><input id="boundary-new" type="number" min="1" step="1" value="${esc(b.limit)}" required>
    <label for="boundary-new-reason">הסיבה</label><input id="boundary-new-reason" maxlength="200" value="${esc(b.reason)}">`}
    <p>קח רגע לחשוב. ההחלטה שלך.</p>
    <div class="toolbar"><button value="yes" id="boundary-change">${remove ? 'כן, להסיר' : 'כן, לשנות'}</button><button value="no" class="primary" formnovalidate>להשאיר כמו שהוא</button></div></form>`;
  d.onclose = () => {
    if (d.returnValue === 'yes') {
      if (remove) db.boundaries.splice(db.boundaries.indexOf(b), 1);
      else { const v = Number(d.querySelector('#boundary-new')?.value); if (v > 0) b.limit = v; b.reason = d.querySelector('#boundary-new-reason').value.trim(); }
      save(); render();
    }
    d.returnValue = '';
  };
  d.showModal();
}

function boundarySettings() {
  boundaryNormalize();
  return `<section><h2>גבולות אישיים</h2>
    ${db.boundaries.map(b => `<div class="line"><span>${esc(boundaryText(b))}${b.reason ? `<small>${esc(b.reason)}</small>` : ''}</span>
      <button type="button" onclick="changeBoundary('${esc(b.id)}',false)">שינוי</button><button type="button" onclick="changeBoundary('${esc(b.id)}',true)">הסרה</button></div>`).join('')
      || '<p class="muted">עוד לא הגדרת גבולות.</p>'}
    <form onsubmit="addBoundary(event)"><label for="boundary-limit">לא לקנות בלי לתכנן מעל (₪)</label>
    <input id="boundary-limit" name="limit" type="number" min="1" step="1" required>
    <label for="boundary-reason">למה זה חשוב לך? (יוצג לך ברגע האמת)</label>
    <input id="boundary-reason" name="reason" maxlength="200">
    <button class="primary">הוספת גבול</button></form>
    <p class="muted">רכישה מתוכננת מתוך "רכישות" בכספים לא נעצרת.</p></section>`;
}
