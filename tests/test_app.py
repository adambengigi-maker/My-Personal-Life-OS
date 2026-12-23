import json, os, threading, unittest, datetime
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from playwright.sync_api import sync_playwright
PASSWORD='local-qa-password-123'
ROOT=Path(__file__).resolve().parents[1]
FIX=json.loads((ROOT/'fixtures/baseline.json').read_text())
class QuietHandler(SimpleHTTPRequestHandler):
 def log_message(self, *args): pass
 def do_GET(self):
  if getattr(self.server,'offline',False):
   self.close_connection=True
   return
  try: super().do_GET()
  except (BrokenPipeError,ConnectionResetError): pass

class QA(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(ROOT)))
  threading.Thread(target=cls.server.serve_forever,daemon=True).start()
  cls.pw=sync_playwright().start(); engine=os.getenv('BROWSER','chromium'); cls.browser=getattr(cls.pw,engine).launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if os.getenv('CHROMIUM_PATH') and engine=='chromium' else {}))
 @classmethod
 def tearDownClass(cls):
  cls.browser.close(); cls.pw.stop(); cls.server.shutdown(); cls.server.server_close()
 def setUp(self):
  self.ctx=self.browser.new_context(viewport={'width':402,'height':874},is_mobile=True,has_touch=True,timezone_id='Asia/Jerusalem'); self.p=self.ctx.new_page(); self.errors=[]; self.p.on('pageerror',lambda e:self.errors.append(str(e)))
  self.p.set_default_timeout(10000)
  self.ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
  base=f'http://127.0.0.1:{self.server.server_port}'
  self.p.add_init_script(f'''if (location.origin === {json.dumps(base)}
    && !localStorage.getItem('lifeos-vault-1') && !localStorage.getItem('lifeos01')) {{
    localStorage.setItem('lifeos01',{json.dumps(json.dumps(FIX))});
  }}''')
  self.p.clock.install(time=datetime.datetime.fromisoformat('2026-12-03T15:00:00+02:00'))
  self.p.goto(base+'/',timeout=10000)
  self.p.on('dialog',lambda dialog:dialog.accept())
  self.unlock(self.p, setup=True)
 def unlock(self, page, setup=False, password=PASSWORD):
  page.locator('#vault-password').fill(password)
  if setup: page.locator('#vault-confirm').fill(password)
  page.locator('#vault-form button').click()
  page.wait_for_function('vaultActive')
 def flush(self):
  self.p.wait_for_function('pendingWrites === 0')
 def tearDown(self):
  try: self.assertEqual(self.errors,[])
  finally: self.ctx.close()
 def ev(self,s): return self.p.evaluate(s)
 def tab(self,key):
  self.ev("go('money')"); self.p.locator(f'button[data-finance-tab="{key}"]').click()
 def test_boot(self): self.assertEqual(self.ev('VERSION'),json.loads((ROOT/'version.json').read_text())['version'])
 def test_overview(self):
  self.tab('overview'); self.assertIn('7,900',self.p.locator('.finance-body').inner_text())
 def test_transaction_form(self):
  self.tab('transactions'); self.p.get_by_role('button',name='＋ תנועה').click(); self.assertTrue(self.p.locator('#finTx').is_visible())
 def test_category_regression(self):
  self.tab('overview'); self.assertIn('70%',self.p.locator('.finance-body').inner_text())
 def test_bill_payment(self):
  self.tab('bills'); self.ev("financeAction('bills',1)"); self.p.locator('#finItem select[name=account]').select_option('bank'); self.p.locator('#finItem button.primary').click(); self.assertTrue(self.ev('fin().bills[1].done')); self.flush(); self.p.reload(); self.unlock(self.p); self.assertTrue(self.ev('fin().bills[1].done'))
 def test_wait(self):
  self.tab('purchases'); self.ev("financeAction('purchases',1)"); self.assertFalse(self.p.locator('#finItem').is_visible())
 def test_calendar_bill(self): self.assertIn('שכר דירה',self.ev('agenda("2026-12-10")'))
 def test_loan_calendar_regression(self): self.assertIn('הלוואה',self.ev('agenda("2026-12-20")'))
 def test_csv(self):
  self.tab('reports'); self.p.locator('#importAccount').select_option('bank'); self.p.locator('input[type=file]').set_input_files(ROOT/'fixtures/lifeos-csv-test-061.csv'); self.p.wait_for_function('db.money.length===8'); self.p.locator('#importAccount').select_option('bank'); self.p.locator('input[type=file]').set_input_files(ROOT/'fixtures/lifeos-csv-test-061.csv'); self.p.wait_for_function("document.querySelector('input[type=file]').value === ''"); self.assertEqual(self.ev('db.money.length'),8)
 def test_csv_account_regression(self):
  self.tab('reports'); self.assertGreater(self.p.locator('#importAccount').count(),0)
 def test_tasks(self): self.assertIn('שכר דירה',self.ev('financeTaskList("all")'))
 def test_persistence(self):
  self.ev("db.money.push({id:'test',text:'תנועת בדיקה',kind:'income',amount:100,account:'bank',date:day()});save()"); self.flush(); self.p.reload(); self.unlock(self.p); self.assertEqual(self.ev('db.money.length'),6)

 def test_migration_removes_plaintext_and_preserves_fixture(self):
  self.assertIsNone(self.ev("localStorage.getItem('lifeos01')"))
  envelope=self.ev("JSON.parse(localStorage.getItem('lifeos-vault-1'))")
  self.assertEqual(envelope['iterations'],600000)
  self.assertNotIn('שכר דירה',json.dumps(envelope,ensure_ascii=False))
  for section, expected in [('money',FIX['money']), *FIX['finance'].items()]:
   actual=self.ev('db.money' if section=='money' else f'db.finance.{section}')
   self.assertEqual(len(actual),len(expected))
   for row, original in zip(actual,expected):
    self.assertEqual({key:row[key] for key in original},original)

 def test_manual_lock_wrong_password_and_reload(self):
  self.p.locator('#lock-btn').click()
  self.p.locator('#vault-password').wait_for()
  self.assertEqual(self.ev('db'),{})
  self.assertEqual(self.p.locator('#nav button').count(),0)
  self.p.locator('#vault-password').fill('bad-password-123')
  self.p.locator('#vault-form button').click()
  self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('נכשלה')")
  self.assertEqual(self.ev('db'),{})
  self.unlock(self.p)
  self.assertEqual(self.ev('db.money.map(x=>x.text)'),[x['text'] for x in FIX['money']])

 def test_configurable_idle_lock(self):
  self.ev("go('settings')")
  self.assertEqual(self.p.locator('#vault-idle').input_value(),'5')
  self.p.locator('#vault-idle').select_option('1')
  self.flush()
  self.p.clock.fast_forward(61000)
  self.p.locator('#vault-password').wait_for()
  self.unlock(self.p)
  self.ev("go('settings')")
  self.assertEqual(self.p.locator('#vault-idle').input_value(),'1')

 def test_queued_writes_finish_before_manual_lock(self):
  self.ev("""() => {
    db.notes.push({text:'first queue marker'}); save();
    db.notes.push({text:'second queue marker'}); save();
    return lockVault();
  }""")
  self.unlock(self.p)
  self.assertEqual([n['text'] for n in self.ev('db.notes')][-2:],['first queue marker','second queue marker'])

 def test_quota_failure_rolls_back_ui_and_keeps_ciphertext(self):
  before=self.ev("vaultStore.exportEncrypted()")
  self.ev("""() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key === 'lifeos-vault-1') throw new DOMException('test quota','QuotaExceededError');
      original.call(this,key,value);
    };
    db.notes.push({text:'quota failure marker'}); save();
  }""")
  self.flush()
  self.assertEqual(self.ev("vaultStore.exportEncrypted()"),before)
  self.assertFalse(self.ev("db.notes.some(x=>x.text==='quota failure marker')"))
  self.assertIn('נכשלה',self.p.locator('#vault-status').inner_text())

 def test_other_tab_locks_after_commit(self):
  other=self.ctx.new_page()
  other.goto(self.p.url)
  self.unlock(other)
  self.ev("db.notes.push({text:'second tab marker'});save()")
  self.flush()
  other.locator('#vault-password').wait_for()
  self.assertEqual(other.evaluate('db'),{})
  self.unlock(other)
  self.assertEqual(other.evaluate('db.notes.at(-1).text'),'second tab marker')

 def test_stale_tabs_cannot_commit_concurrently(self):
  value=self.p.evaluate("""async password => {
    const create = () => LifeVaultStore.create(localStorage, fn => navigator.locks.request('LifeOS:vault:1',fn));
    const first=create(), second=create();
    const data=await first.unlock(password);
    await second.unlock(password);
    const result=await Promise.allSettled([first.save({...data, marker:1}),second.save({...data,marker:2})]);
    const saved=await create().unlock(password);
    return [result.map(x=>x.status),saved.marker];
  }""", PASSWORD)
  self.assertEqual(value,[['fulfilled','rejected'],1])

 def test_backup_legacy_and_encrypted_wrong_password(self):
  self.ev("go('settings')")
  self.ev("window.shareOrDownload = (text) => {window.qaBackup = text}")
  self.p.get_by_role('button',name='ייצוא גיבוי מוצפן').click()
  self.p.wait_for_function('window.qaBackup')
  raw=self.ev('window.qaBackup')
  self.assertEqual(json.loads(raw)['format'],'LifeOS-vault')
  self.ev("db.notes.push({text:'before restore'});save()")
  self.flush()
  before=self.ev('vaultStore.exportEncrypted()')
  self.p.locator('input[type=file]').set_input_files(dict(name='bad.json',mimeType='application/json',buffer=b'{'))
  self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('אינו גיבוי של Life OS')")
  self.assertEqual(self.ev('vaultStore.exportEncrypted()'),before)
  backup=dict(name='backup.json',mimeType='application/json',buffer=raw.encode())
  self.p.locator('input[type=file]').set_input_files(backup)
  self.p.locator('#backup-password').fill('wrong-password-123')
  self.p.locator('dialog button[value=open]').click()
  self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('הסיסמה לא מתאימה')")
  self.assertEqual(self.ev('vaultStore.exportEncrypted()'),before)
  self.p.locator('input[type=file]').set_input_files(backup)
  self.p.locator('#backup-password').fill(PASSWORD)
  self.p.locator('dialog button[value=open]').click()
  self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('שוחזר')")
  self.assertFalse(self.ev("db.notes.some(n=>n.text==='before restore')"))
  legacy={**FIX,'tasks':[],'notes':[{'text':'legacy restore marker'}]}
  self.p.locator('input[type=file]').set_input_files(dict(name='legacy.json',mimeType='application/json',buffer=json.dumps(legacy).encode()))
  self.p.wait_for_function("db.notes[0]?.text === 'legacy restore marker' && pendingWrites === 0")
  self.p.reload()
  self.unlock(self.p)
  self.assertEqual(self.ev('db.notes[0].text'),'legacy restore marker')
  self.assertIsNone(self.ev("localStorage.getItem('lifeos01')"))

 def test_offline_reload_and_write(self):
  self.p.wait_for_function('navigator.serviceWorker.controller !== null')
  self.server.offline=True
  try:
   # The HTTP server can no longer deliver any bytes. Force unique
   # navigation URLs so the ordinary HTTP cache cannot satisfy the test.
   self.p.goto(self.p.url+'?offline=1')
   self.unlock(self.p)
   self.ev("db.notes.push({text:'offline marker'});save()")
   self.flush()
   self.p.goto(self.p.url.replace('offline=1','offline=2'))
   self.unlock(self.p)
   self.assertEqual(self.ev('db.notes.at(-1).text'),'offline marker')
  finally:
   self.server.offline=False

 def test_dedicated_finance_forms(self):
  fields={
   'accounts':['bankType','amount'],
   'cards':['limit','openingDebt','billingDay'],
   'budgets':['period','month','threshold'],
   'bills':['frequency','date','account','project'],
   'debts':['paid','interest','monthlyPayment','installments','account'],
   'savings':['paid','monthlyDeposit','date','account'],
   'purchases':['priority','url','date','category','account'],
  }
  for section,names in fields.items():
   with self.subTest(section=section):
    self.tab(section)
    self.p.get_by_role('button',name='＋ חדש').click()
    for name in names:
     self.assertTrue(self.p.locator(f'#finItem [name="{name}"]').is_visible())
    self.p.locator('#finItem').evaluate('dialog=>dialog.close()')

 def test_corrupt_vault_fails_closed(self):
  self.ev('lockVault()')
  self.ev("""() => {
    const envelope=JSON.parse(vaultStore.exportEncrypted());
    envelope.ciphertext='invalid';
    localStorage.setItem('lifeos-vault-1',JSON.stringify(envelope));
  }""")
  raw=self.ev('vaultStore.exportEncrypted()')
  self.p.locator('#vault-password').fill(PASSWORD)
  self.p.locator('#vault-form button').click()
  self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('נכשלה')")
  self.assertEqual(self.ev('db'),{})
  self.assertEqual(self.ev('vaultStore.exportEncrypted()'),raw)

def _my_day_approve(self):
 self.ev("db.events.push({id:'m1',text:'פגישה',date:day(),time:'16:00',end:'17:00'});db.tasks.push({id:'t1',text:'להתקשר לביטוח',date:day(),subtasks:[]});db.day.kinds['להתקשר לביטוח']='g';save();go('home')")
 self.assertIn('התוכנית להיום',self.p.locator('#app').inner_text())
 self.p.locator('.dayhero button.primary').first.click(); self.flush()
 self.assertEqual(self.ev("db.day.plans[day()].status"),'approved')
 self.assertIn('אחר כך',self.p.locator('#app').inner_text())
 self.p.screenshot(path='/tmp/myday-home.png',full_page=True)
QA.test_my_day_approve=_my_day_approve

def _my_day_change(self):
 self.ev("db.tasks.push({id:'t2',text:'לקנות מתנה',date:day(),subtasks:[]});save();go('home')")
 self.p.get_by_role('button',name='רוצה לשנות').first.click(); self.flush()
 self.assertIn('סיימתי, מאשר',self.p.locator('#app').inner_text())
 self.p.locator('.daytimein').first.fill('18:30'); self.p.locator('.daytimein').first.dispatch_event('change'); self.flush()
 self.assertEqual(self.ev("db.tasks.find(t=>t.id==='t2').time"),'18:30')
 self.p.screenshot(path='/tmp/myday-change.png',full_page=True)
 self.p.get_by_role('button',name='סיימתי, מאשר').click(); self.flush()
 self.assertEqual(self.ev("db.day.plans[day()].status"),'approved')
 self.assertEqual(self.ev("db.day.plans[day()].blocks.find(b=>b.id==='t:t2').kind"),'g')
 self.assertEqual(self.errors,[])
QA.test_my_day_change=_my_day_change

def _boundary_pause(self):
 self.ev("db.boundaries.push({id:'b1',limit:300,reason:'לחסוך לטיול בקיץ'});normalize();save()")
 def add_expense(text):
  self.tab('transactions'); self.p.get_by_role('button',name='＋ תנועה').click()
  f=self.p.locator('#finTx form'); f.locator('[name=text]').fill(text); f.locator('[name=amount]').fill('650'); f.locator('button.primary').click()
 before=self.ev('db.money.length')
 add_expense('אוזניות')
 self.assertTrue(self.p.locator('#boundaryStop').is_visible())
 self.assertIn('לחסוך לטיול בקיץ',self.p.locator('#boundaryStop').inner_text())
 self.p.locator('#boundary-no').click()
 self.assertEqual(self.ev('db.money.length'),before)
 add_expense('אוזניות')
 self.p.locator('#boundary-yes').click()
 self.p.wait_for_function(f'db.money.length === {before+1}'); self.flush()
 self.assertEqual(self.ev('db.money.length'),before+1)
 self.ev("go('settings')"); self.p.get_by_role('button',name='הסרה').click()
 self.assertIn('לחסוך לטיול בקיץ',self.p.locator('#boundaryStop').inner_text())
 self.p.get_by_role('button',name='להשאיר כמו שהוא').click()
 self.assertEqual(self.ev('db.boundaries.length'),1)
QA.test_boundary_pause=_boundary_pause

def _boundary_before_buying(self):
 self.ev("db.boundaries.push({id:'b1',limit:300,reason:'לחסוך לטיול בקיץ'});normalize();save();go('home')")
 before=self.ev('db.money.length'); stop=self.p.locator('#boundaryStop')
 def ask(amount):
  self.ev("go('home')"); self.p.get_by_role('button',name='בדיקה לפני קנייה').click()
  self.p.locator('#ask-text').fill('אוזניות'); self.p.locator('#ask-amount').fill(amount); self.p.locator('#ask-check').click()
 ask('120')
 self.p.wait_for_function("document.querySelector('#vault-status').textContent.includes('בתוך הגבול')")
 self.assertFalse(stop.is_visible())
 ask('650')
 self.p.locator('#boundary-no').wait_for()
 self.assertIn('לחסוך לטיול בקיץ',stop.inner_text())
 self.p.screenshot(path='/tmp/boundary-stop.png')
 self.p.locator('#boundary-no').click()
 self.assertEqual(self.ev('db.money.length'),before)
 ask('650')
 self.p.locator('#boundary-yes').click()
 form=self.p.locator('#finTx form'); form.locator('button.primary').wait_for()
 self.assertEqual(self.ev('db.money.length'),before)
 self.assertEqual(form.locator('[name=text]').input_value(),'אוזניות')
 form.locator('button.primary').click()
 self.p.wait_for_function(f'db.money.length === {before+1}'); self.flush()
 self.assertFalse(stop.is_visible())
 # Raising an existing expense above the limit pauses too.
 self.ev("db.money.push({id:'small',text:'מתנה',date:day(),amount:100,kind:'expense',category:''});save();edit('money',db.money.length-1)")
 form.locator('[name=amount]').fill('700'); form.locator('button.primary').click()
 self.p.locator('#boundary-no').click()
 self.assertEqual(self.ev("Number(db.money.find(x=>x.id==='small').amount)"),100)
 # Changing the boundary shows the original first and can update the reason; leaving works even with an empty amount.
 self.ev("go('settings')"); self.p.get_by_role('button',name='שינוי',exact=True).click()
 self.assertIn('לחסוך לטיול בקיץ',stop.inner_text())
 self.p.locator('#boundary-new').fill(''); self.p.get_by_role('button',name='להשאיר כמו שהוא').click()
 self.assertEqual(self.ev('db.boundaries[0].limit'),300)
 self.p.get_by_role('button',name='שינוי',exact=True).click()
 self.p.locator('#boundary-new').fill('400'); self.p.locator('#boundary-new-reason').fill('לחסוך לרכב'); self.p.locator('#boundary-change').click()
 self.p.wait_for_function('db.boundaries[0].limit === 400'); self.flush()
 self.assertEqual(self.ev('db.boundaries[0].reason'),'לחסוך לרכב')
 self.assertEqual(self.errors,[])
QA.test_boundary_before_buying=_boundary_before_buying

def _notification_steps(self):
 # The helper service is stubbed inside the page, so no request can reach the real service
 # (in WebKit, requests can go through the app's service worker and skip Playwright routing).
 self.ev("""window.helperCalls=[];const realFetch=window.fetch;
  window.fetch=(u,o)=>String(u).startsWith(HELPER_URL)?(helperCalls.push(String(u).slice(HELPER_URL.length)),Promise.resolve(new Response('{"publicKey":"AAAA","ok":true}',{status:200}))):realFetch(u,o);
  window.PushManager=function(){};window.Notification={requestPermission:()=>Promise.resolve('granted')};
  window.stubReg=r=>Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{getRegistration:()=>Promise.resolve(r),ready:Promise.resolve(r)}});
  stubReg({active:{},pushManager:{getSubscription:()=>new Promise(()=>{})}});go('settings')""")
 calls=lambda:self.ev('helperCalls')
 # A stuck step must end with a clear message, not silence.
 self.p.get_by_role('button',name='הפעלת התראה בערב').click()
 self.p.wait_for_function("document.querySelector('#app').innerText.includes('מפעיל')")
 self.p.wait_for_function("helperCalls.includes('/vapid')"); self.p.wait_for_timeout(100)
 stuck="document.querySelector('#app').innerText.includes('רישום אצל אפל')"
 for _ in range(60):  # the time limit starts only after the earlier steps finish
  if self.ev(stuck): break
  self.p.clock.run_for(1000); self.p.wait_for_timeout(20)
 self.assertTrue(self.ev(stuck),self.ev("document.querySelector('#app').innerText.slice(-400)"))
 self.assertFalse(self.ev('db.day.push'))
 # The working path saves on the service and offers a test notification.
 self.ev("""stubReg({active:{},pushManager:{getSubscription:()=>Promise.resolve({endpoint:'https://push.invalid/x',toJSON(){return {endpoint:this.endpoint,keys:{p256dh:'k',auth:'a'}}}})}})""")
 self.p.get_by_role('button',name='הפעלת התראה בערב').click()
 self.p.wait_for_function("document.querySelector('#app').innerText.includes('ההתראה בערב פעילה.')")
 self.assertTrue(self.ev('db.day.push')); self.assertIn('/subscribe',calls())
 self.p.get_by_role('button',name='שליחת התראת בדיקה').click()
 self.p.wait_for_function("document.querySelector('#app').innerText.includes('נשלחה התראת בדיקה')")
 self.assertIn('/test',calls())
QA.test_notification_steps=_notification_steps

def _glass_navigation(self):
 # The approved five-button bar: home, discover, agent (center), calendar, management.
 nav=self.p.locator('#nav button')
 self.assertEqual(nav.count(),5)
 self.assertEqual(self.p.locator('#nav button.active').inner_text().strip(),'בית')
 self.assertEqual(self.p.locator('#nav .agentbtn').get_attribute('aria-label'),'הסוכן')
 self.assertEqual(self.p.locator('.world').count(),3)
 # The greeting uses the saved name, and the name survives a reload.
 self.ev("go('settings')"); self.p.locator('#profile-name').fill('דנה'); self.p.locator('#profile-name').dispatch_event('change'); self.flush()
 self.p.reload(); self.unlock(self.p); self.ev("go('home')")
 self.assertIn('דנה',self.p.locator('.greet h1').inner_text())
 self.p.locator('.world-body').click(); self.assertIn('BODY',self.p.locator('#app h1').inner_text())
 self.assertEqual(self.p.locator('#nav button.active').inner_text().strip(),'בית')
 nav.nth(4).click(); self.assertEqual(self.ev('page'),'life')
 self.p.locator('#nav .agentbtn').click(); self.assertEqual(self.ev('page'),'add')
 nav.nth(1).click(); self.assertIn('גילוי',self.p.locator('#app h1').inner_text())
 self.p.locator('#profile-btn').click(); self.assertEqual(self.ev('page'),'settings')
 # The new font and icon are part of the cached app shell, so they work offline.
 self.assertEqual(self.ev("document.querySelector('link[rel=apple-touch-icon]').getAttribute('href')"),'lifeos-icon-070-180.png')
QA.test_glass_navigation=_glass_navigation

def _share_inbox(self):
 # A text shared from WhatsApp through the iPhone Shortcut arrives on the home screen as a new task.
 # The helper service is stubbed inside the page (see _notification_steps).
 self.ev("""window.helperCalls=[];window.inboxItems=[{id:'w1',text:'ארוחה עם דנה ביום שלישי ב־20:00',at:Date.now()}];const realFetch=window.fetch;
  window.fetch=(u,o)=>{u=String(u);if(!u.startsWith(HELPER_URL))return realFetch(u,o);helperCalls.push((o?.method||'GET')+' '+u.slice(HELPER_URL.length).replace(/inbox\\/[^/]+/,'inbox/S'));
   if(u.endsWith('/done')){const ids=JSON.parse(o.body).ids;inboxItems=inboxItems.filter(x=>!ids.includes(x.id));}
   return Promise.resolve(new Response(JSON.stringify({items:inboxItems,ok:true}),{status:200}))};go('settings')""")
 self.p.get_by_role('button',name='חיבור קיצור דרך').click()
 self.assertRegex(self.p.locator('#inbox-url').input_value(),r'^https://.+/inbox/[A-Za-z0-9_-]{32}$')
 self.p.get_by_role('button',name='בדיקה עכשיו').click()
 self.p.wait_for_function("helperCalls.includes('POST /inbox/S/done')")
 self.flush(); self.ev("go('home')")
 card=self.p.locator('section.inbox')
 self.assertIn('ארוחה עם דנה',card.inner_text())
 self.assertEqual(self.ev("db.tasks.filter(t=>t.inboxId==='w1').length"),1)
 self.assertEqual(self.ev('inboxItems.length'),0)
 card.get_by_role('button',name='בלי תאריך').click()
 self.assertEqual(self.p.locator('section.inbox').count(),0)
 self.flush()
QA.test_share_inbox=_share_inbox

def _agent_chat(self):
 # The helper is stubbed in-page (WebKit sends page fetches through the app's service worker, past Playwright routing).
 self.ev("""window.agentCalls=[];const realFetch=window.fetch;
  window.fetch=(u,o)=>{u=String(u);if(!u.startsWith(HELPER_URL+'/agent/'))return realFetch(u,o);agentCalls.push(JSON.parse(o.body));
   return Promise.resolve(new Response(JSON.stringify({reply:'הוספתי הצעה למשימה.',actions:[{type:'add_task',text:'לקנות מתנה לדנה',date:'2026-12-04',time:'',id:''}],left:59}),{status:200}))};go('add')""")
 self.p.locator('#agent-text').fill('תזכיר לי לקנות מתנה לדנה מחר')
 self.p.get_by_role('button',name='שלח').click()
 self.p.locator('.agent-act').wait_for()
 self.assertIn('לקנות מתנה לדנה',self.p.locator('.agent-act').inner_text())
 self.assertEqual(self.ev("db.tasks.some(t=>t.text==='לקנות מתנה לדנה')"),False)
 sent=self.ev('agentCalls[0]')
 self.assertEqual(sent['mode'],'chat'); self.assertEqual(sent['messages'][-1]['text'],'תזכיר לי לקנות מתנה לדנה מחר')
 self.assertNotIn('money',sent['context']); self.assertNotIn('7,900',json.dumps(sent,ensure_ascii=False))
 self.p.locator('.agent-act').get_by_role('button',name='אשר').click()
 self.assertEqual(self.ev("db.tasks.filter(t=>t.text==='לקנות מתנה לדנה'&&t.date==='2026-12-04').length"),1)
 self.assertIn('בוצע',self.p.locator('.agent-act').inner_text())
 self.ev("go('settings')"); self.assertIn('מה הסוכן יודע עליי',self.p.locator('#app').inner_text())

QA.test_agent_chat=_agent_chat

def _task_reminder(self):
 self.ev("go('tasks');openTask()")
 form=self.p.locator('#taskdialog form')
 form.locator('textarea[name=text]').fill('לדבר עם רואה החשבון')
 form.locator('input[name=nag]').check(); form.locator('input[name=nagStart]').fill('10:00')
 form.get_by_role('button',name='שמירה').click()
 t=self.ev("db.tasks.find(t=>t.text==='לדבר עם רואה החשבון')")
 self.assertEqual((t['nag'],t['nagStart']),(True,'10:00'))
 self.assertEqual(self.ev("nagList().find(n=>n.text==='לדבר עם רואה החשבון').times"),['10:00','12:00','14:00','16:00','18:00','20:00'])
 i=self.ev("db.tasks.findIndex(t=>t.text==='לדבר עם רואה החשבון')"); self.ev(f"edit('tasks',{i})")
 form=self.p.locator('#taskdialog form'); form.locator('input[name=nag]').uncheck(); form.get_by_role('button',name='שמירה').click()
 self.assertEqual(self.ev("db.tasks.find(t=>t.text==='לדבר עם רואה החשבון').nag"),False)

QA.test_task_reminder=_task_reminder

def _evening_agent_plan(self):
 self.ev("""const T=tomorrow();db.tasks.push({id:'ep1',text:'אימון ערב',date:T,done:false,subtasks:[]});db.day.eveningTime='14:00';delete db.day.plans[T];
  const realFetch=window.fetch;window.fetch=(u,o)=>{u=String(u);if(!u.startsWith(HELPER_URL+'/agent/'))return realFetch(u,o);
   return Promise.resolve(new Response(JSON.stringify({reply:'מחר יום רגוע. האימון בערב.',actions:[{type:'reschedule_task',id:'ep1',date:T,time:'19:00',text:'',remind:false}]}),{status:200}))};go('home')""")
 card=self.p.locator('section.daycard',has_text='התוכנית למחר')
 card.locator('.agent-plan').wait_for()
 self.assertIn('האימון בערב',card.inner_text()); self.assertIn('19:00',card.inner_text())
 card.get_by_role('button',name='מאשר').click()
 self.assertEqual(self.ev("db.day.plans[tomorrow()].blocks.find(b=>b.id==='t:ep1').time"),'19:00')

QA.test_evening_agent_plan=_evening_agent_plan
