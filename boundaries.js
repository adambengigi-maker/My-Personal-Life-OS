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

let boundaryPassed = false;
const saveMoneyUnguarded = saveMoney;
saveMoney = function (event, form) {
  event.preventDefault();
  const target = form || event.target;
  const x = Object.fromEntries(new FormData(target));
  const isNew = editing?.k !== 'money';
  const b = isNew && !boundaryPassed ? purchaseBoundary(x) : null;
  if (!b) { boundaryPassed = false; return saveMoneyUnguarded(event, target); }
  boundaryPause(b, x, () => { boundaryPassed = true; saveMoney({preventDefault() {}, target}, target); });
};

function boundaryDialog() {
  let d = document.getElementById('boundaryStop');
  if (!d) { d = document.createElement('dialog'); d.id = 'boundaryStop'; document.body.append(d); }
  return d;
}

function boundaryPause(b, x, proceed) {
  const d = boundaryDialog();
  d.innerHTML = `<form method="dialog" class="boundary"><h2>רק רגע</h2>
    <p>קבעת לעצמך: <b>${esc(boundaryText(b))}</b></p>
    ${b.reason ? `<p>הסיבה שכתבת: ${esc(b.reason)}</p>` : ''}
    <p>${esc(x.text || 'הרכישה')} · ${ils(Number(x.amount) || 0)}</p><p>עדיין רוצה?</p>
    <div class="toolbar"><button value="yes" id="boundary-yes">כן, אני בטוח</button><button value="no" class="primary" id="boundary-no">ויתרתי</button></div></form>`;
  d.onclose = () => { if (d.returnValue === 'yes') proceed(); else document.getElementById('finTx')?.close?.(); d.returnValue = ''; };
  d.showModal();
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
    ${remove ? '' : `<label for="boundary-new">סכום חדש</label><input id="boundary-new" type="number" min="1" step="1" value="${esc(b.limit)}">`}
    <p>קח רגע לחשוב. ההחלטה שלך.</p>
    <div class="toolbar"><button value="yes" id="boundary-change">${remove ? 'כן, להסיר' : 'כן, לשנות'}</button><button value="no" class="primary">להשאיר כמו שהוא</button></div></form>`;
  d.onclose = () => {
    if (d.returnValue === 'yes') {
      if (remove) db.boundaries.splice(db.boundaries.indexOf(b), 1);
      else { const v = Number(d.querySelector('#boundary-new')?.value); if (v > 0) b.limit = v; }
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
