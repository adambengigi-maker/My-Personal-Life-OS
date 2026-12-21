/* Application data is available only for the lifetime of an unlocked session. */
const vaultStatus = document.querySelector('#vault-status');
const vaultNav = document.querySelector('#nav');
const idleChoices = [1, 3, 5, 10, 15, 30];
let vaultActive = false;
let vaultEpoch = 0;
let vaultBusy = false;
let restoreBusy = false;
let committed = null;
let writes = Promise.resolve();
let pendingWrites = 0;
let writeError = '';
let idleTimer;
let lastActivity;
let vaultStore;

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function recordList(value) {
  return Array.isArray(value) && value.every(row => record(row) && typeof row.text === 'string'
    && ['date', 'time', 'end', 'until', 'completedAt'].every(
      key => row[key] == null || typeof row[key] === 'string'
    ));
}

function validDatabase(data) {
  return record(data)
    && Object.keys(modules).every(k => data[k] === undefined || recordList(data[k]))
    && (data.categories === undefined || Array.isArray(data.categories) && data.categories.every(c => typeof c === 'string'))
    && (data.finance === undefined || record(data.finance)
      && Object.keys(finTypes).every(k => data.finance[k] === undefined || recordList(data.finance[k])))
    && (data.tasks === undefined || data.tasks.every(t => !Array.isArray(t.subtasks) || recordList(t.subtasks)));
}

function normalizeDatabase(data) {
  const previous = db;
  db = data;
  try {
    for (const key in modules) db[key] ??= [];
    normalize();
    return db;
  } finally {
    db = previous;
  }
}

function activeVault(epoch) {
  return vaultActive && vaultEpoch === epoch;
}

let vaultStatusTimer = 0;
function setVaultStatus(message) {
  vaultStatus.textContent = message;
  vaultStatus.hidden = !message;
  clearTimeout(vaultStatusTimer);
  // A floating notice: short confirmations fade quickly, problems stay longer.
  if (message && !message.endsWith('…')) {
    const problem = /נכשל|לא |אינו|אינה/.test(message);
    vaultStatusTimer = setTimeout(() => { vaultStatus.hidden = true; }, problem ? 10000 : 4000);
  }
}

function persist(data) {
  if (!vaultActive || restoreBusy) throw Error('יש לפתוח את הכספת ולהמתין לסיום השחזור.');
  const snapshot = JSON.parse(JSON.stringify(data));
  const epoch = vaultEpoch;
  pendingWrites++;
  setVaultStatus('שומר בהצפנה…');
  writes = writes.then(async () => {
    if (writeError) return;
    try {
      await vaultStore.save(snapshot);
      committed = snapshot;
    } catch (error) {
      writeError = /changed|conflict/.test(error.message)
        ? 'הנתונים השתנו בחלון אחר. השינויים שלא נשמרו בוטלו.'
        : 'השמירה נכשלה. השינויים שלא נשמרו בוטלו.';
    }
  }).finally(() => {
    pendingWrites--;
    if (pendingWrites || !activeVault(epoch)) return;
    if (writeError) {
      db = structuredClone(committed);
      editing = null;
      render();
      setVaultStatus(writeError);
      writeError = '';
    } else setVaultStatus('השינויים נשמרו בהצפנה.');
  });
  return writes;
}

function save() {
  return persist(db);
}

function vaultSettings() {
  return `<section><h2>אבטחה</h2><label for="vault-idle">נעילה לאחר חוסר פעילות</label>
    <select id="vault-idle" onchange="setVaultIdle(this.value)">
    ${idleChoices.map(n => `<option value="${n}" ${idleMinutes() === n ? 'selected' : ''}>${n} דקות</option>`).join('')}
    </select><button type="button" onclick="lockVault()">נעילה עכשיו</button></section>`;
}

function idleMinutes() {
  return idleChoices.includes(db.vaultIdleMinutes) ? db.vaultIdleMinutes : 5;
}

function setVaultIdle(value) {
  const minutes = Number(value);
  if (!vaultActive || !idleChoices.includes(minutes)) return;
  db.vaultIdleMinutes = minutes;
  save();
  vaultActivity();
}

function checkVaultIdle() {
  clearTimeout(idleTimer);
  if (!vaultActive) return;
  const remaining = lastActivity + idleMinutes() * 60000 - Date.now();
  if (remaining <= 0) lockVault();
  else idleTimer = setTimeout(checkVaultIdle, remaining);
}

function vaultActivity(event) {
  if (!vaultActive) return;
  if (Date.now() - lastActivity >= idleMinutes() * 60000) {
    event.stopImmediatePropagation();
    lockVault();
    return;
  }
  lastActivity = Date.now();
  checkVaultIdle();
}

function showVault(message = '') {
  vaultNav.replaceChildren();
  let mode;
  try {
    if (!vaultStore) throw Error('Unavailable');
    mode = vaultStore.state();
  } catch {
    app.innerHTML = '<h1>הכספת אינה זמינה</h1><p>יש לפתוח את Life OS בכתובת HTTPS בדפדפן תומך.</p>';
    return;
  }
  const setup = mode !== 'encrypted';
  app.innerHTML = `<h1>${setup ? 'הגדרת סיסמה' : 'פתיחת Life OS'}</h1>
    <section><form id="vault-form"><label for="vault-password">סיסמה</label>
    <input id="vault-password" type="password" name="password" required
    autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="12"' : ''}>
    ${setup ? '<label for="vault-confirm">אימות סיסמה</label><input id="vault-confirm" type="password" name="confirmation" required minlength="12" autocomplete="new-password"><p>בחר סיסמה בת 12 תווים לפחות. שמור אותה במקום בטוח כדי לפתוח את הנתונים והגיבויים.</p>' : ''}
    ${mode === 'legacy' ? '<p>הנתונים הקיימים יוצפנו ויאומתו לפני הסרת העותק הישן.</p>' : ''}
    <button class="primary">${setup ? 'הגדרה והצפנה' : 'פתח נעילה'}</button></form></section>`;
  document.querySelector('#vault-form').addEventListener('submit', event => openVault(event, setup));
  setVaultStatus(message);
}

async function openVault(event, setup) {
  event.preventDefault();
  if (vaultBusy) return;
  const form = event.currentTarget;
  const epoch = vaultEpoch;
  let password = form.elements.password.value;
  if (setup && ([...password].length < 12 || password !== form.elements.confirmation.value)) {
    setVaultStatus('יש להזין סיסמה בת 12 תווים לפחות ולאמת אותה.');
    return;
  }
  vaultBusy = true;
  form.reset();
  form.querySelector('button').disabled = true;
  setVaultStatus('פותח את הכספת…');
  try {
    const operation = setup ? vaultStore.migrate(password) : vaultStore.unlock(password);
    password = null;
    const data = await operation;
    const before = JSON.stringify(data);
    const normalized = normalizeDatabase(data);
    if (JSON.stringify(normalized) !== before) await vaultStore.save(normalized);
    if (epoch !== vaultEpoch) throw Error('Session interrupted');
    committed = structuredClone(normalized);
    db = normalized;
    vaultActive = true;
    vaultEpoch++;
    lastActivity = Date.now();
    setVaultStatus('');
    render();
    checkVaultIdle();
  } catch {
    vaultActive = false;
    db = {};
    committed = null;
    await vaultStore.lock();
    showVault('פתיחת הכספת נכשלה. בדוק את הסיסמה או את תקינות האחסון.');
  } finally {
    vaultBusy = false;
  }
}

async function lockVault(message = '') {
  if (!vaultActive) return;
  vaultBusy = true;
  vaultActive = false;
  vaultEpoch++;
  clearTimeout(idleTimer);
  db = {};
  editing = null;
  page = 'home';
  expanded.clear();
  taskCategory = '';
  app.inert = false;
  document.querySelector('#vault-backup-dialog')?.dispatchEvent(new Event('vault-cancel'));
  app.replaceChildren();
  vaultNav.replaceChildren();
  setVaultStatus('נועל את הכספת…');
  await writes;
  await vaultStore.lock();
  committed = null;
  showVault(writeError || message);
  writeError = '';
  vaultBusy = false;
}

async function backup() {
  const epoch = vaultEpoch;
  await writes;
  if (!activeVault(epoch) || restoreBusy) return;
  try {
    await shareOrDownload(vaultStore.exportEncrypted(), 'lifeos-backup-encrypted.json', 'application/json');
  } catch {
    setVaultStatus('ייצוא הגיבוי נכשל.');
  }
}

async function restore(event) {
  const input = event.target;
  const file = input.files[0];
  input.value = '';
  if (!file || !vaultActive || restoreBusy || document.querySelector('#vault-backup-dialog')) return;
  setVaultStatus('בודק את קובץ הגיבוי…');
  const epoch = vaultEpoch;
  let failure = 'שחזור נכשל: הקובץ שנבחר אינו גיבוי של Life OS. בחר את הקובץ lifeos-backup-encrypted.json.';
  try {
    let candidate = JSON.parse(await file.text());
    if (!activeVault(epoch)) return;
    if (candidate?.format === 'LifeOS-vault') {
      const password = await askBackupPassword();
      if (password === null || !activeVault(epoch)) return;
      failure = 'שחזור נכשל: הסיסמה לא מתאימה לקובץ הגיבוי. צריך את הסיסמה של האפליקציה שבה נוצר הגיבוי.';
      candidate = await LifeVault.open(candidate, password);
    }
    failure = 'שחזור נכשל: הקובץ נפתח, אבל התוכן שלו לא תקין.';
    await writes;
    if (!activeVault(epoch) || restoreBusy) return;
    if (!validDatabase(candidate) || !Array.isArray(candidate.tasks)) throw Error('Invalid backup');
    failure = 'שחזור נכשל. הנתונים הקיימים לא השתנו.';
    const next = normalizeDatabase(candidate);
    if (!confirm('להחליף את כל הנתונים בגיבוי?')) return;
    restoreBusy = true;
    app.inert = true;
    vaultNav.inert = true;
    try {
      const queued = writes.then(async () => {
        if (!activeVault(epoch)) return;
        await vaultStore.save(next, true);
        committed = structuredClone(next);
        if (activeVault(epoch)) {
          db = next;
          editing = null;
          render();
          setVaultStatus('הגיבוי שוחזר ונשמר בהצפנה.');
        }
      });
      pendingWrites++;
      writes = queued.catch(() => {});
      await queued;
    } finally {
      pendingWrites--;
      restoreBusy = false;
      app.inert = false;
      vaultNav.inert = false;
    }
  } catch {
    if (activeVault(epoch)) setVaultStatus(failure);
  }
}

function askBackupPassword() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.id = 'vault-backup-dialog';
    dialog.innerHTML = '<form method="dialog"><label for="backup-password">סיסמת הגיבוי</label><input id="backup-password" type="password" autocomplete="off" required><button value="open">פתח גיבוי</button><button value="cancel" formnovalidate>ביטול</button></form>';
    let submitted = null;
    dialog.addEventListener('submit', event => {
      if (event.submitter?.value === 'open') submitted = dialog.querySelector('input').value;
      dialog.querySelector('input').value = '';
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(submitted);
    }, {once: true});
    // Resolve also when locking removes the DOM before the user submits.
    dialog.addEventListener('vault-cancel', () => {
      submitted = null;
      dialog.querySelector('input').value = '';
      dialog.close('cancel');
    }, {once: true});
    document.body.append(dialog);
    dialog.showModal();
  });
}

window.addEventListener('beforeunload', event => {
  if (!pendingWrites) return;
  event.preventDefault();
  event.returnValue = '';
});
for (const event of ['pointerdown', 'keydown', 'input', 'scroll']) {
  window.addEventListener(event, vaultActivity, {capture: true, passive: true});
}
document.addEventListener('visibilitychange', checkVaultIdle);
window.addEventListener('pageshow', checkVaultIdle);
window.addEventListener('pagehide', () => {
  if (vaultActive) lockVault();
  else vaultEpoch++;
});
window.addEventListener('storage', event => {
  if ([LifeVaultStore.legacy, LifeVaultStore.encrypted, null].includes(event.key)) {
    if (vaultActive) lockVault('הנתונים השתנו בחלון אחר. פתח את הכספת מחדש.');
    else if (!vaultBusy && vaultStore) showVault();
  }
});

try {
  if (!crypto.subtle || !navigator.locks) throw Error('Unavailable');
  vaultStore = LifeVaultStore.create(
    localStorage, fn => navigator.locks.request('LifeOS:vault:1', fn), validDatabase
  );
} catch {
  // Keep the app closed if secure storage cannot be initialized.
}
showVault();

let workerRegistration;
if ('serviceWorker' in navigator) {
  workerRegistration = navigator.serviceWorker.register(new URL('sw.js', BASE), {
    updateViaCache: 'none'
  }).catch(() => null);
}

async function activateAppUpdate() {
  if (!workerRegistration) return;
  const registration = await workerRegistration;
  if (!registration) return;
  await registration.update();
  const installing = registration.installing;
  if (installing) {
    await new Promise((resolve, reject) => {
      function installed() {
        if (installing.state === 'installed' || installing.state === 'activated') resolve();
        if (installing.state === 'redundant') reject(Error('Update failed'));
      }
      installing.addEventListener('statechange', installed);
      installed();
    });
  }
  if (!registration.waiting) return;
  await new Promise((resolve, reject) => {
    const controller = navigator.serviceWorker.controller;
    const switchWorker = () => {
      if (navigator.serviceWorker.controller === controller) return;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', switchWorker);
      reject(Error('Update timed out'));
    }, 10000);
    navigator.serviceWorker.addEventListener('controllerchange', switchWorker, {once: true});
    registration.waiting.postMessage('activate-lifeos-update');
  });
}
