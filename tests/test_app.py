import json, os, threading, unittest, datetime
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
FIX=json.loads((ROOT/'fixtures/baseline.json').read_text())
class QA(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(ROOT)))
  threading.Thread(target=cls.server.serve_forever,daemon=True).start()
  cls.pw=sync_playwright().start(); engine=os.getenv('BROWSER','chromium'); cls.browser=getattr(cls.pw,engine).launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if os.getenv('CHROMIUM_PATH') and engine=='chromium' else {}))
 @classmethod
 def tearDownClass(cls):
  cls.browser.close(); cls.pw.stop(); cls.server.shutdown(); cls.server.server_close()
 def setUp(self):
  self.ctx=self.browser.new_context(viewport={'width':402,'height':874},is_mobile=True,has_touch=True,timezone_id='Asia/Jerusalem'); self.p=self.ctx.new_page(); self.errors=[]; self.p.on('pageerror',lambda e:self.errors.append(str(e)))
  self.ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
  self.p.clock.install(time=datetime.datetime.fromisoformat('2026-12-03T15:00:00+02:00')); self.p.goto(f'http://127.0.0.1:{self.server.server_port}/',timeout=10000); self.p.evaluate('(x)=>localStorage.setItem("lifeos01",JSON.stringify(x))',FIX); self.p.reload(); self.p.on('dialog',lambda d:d.accept())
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
  self.tab('bills'); self.ev("financeAction('bills',1)"); self.p.locator('#finItem select[name=account]').select_option('bank'); self.p.locator('#finItem button.primary').click(); self.assertTrue(self.ev('fin().bills[1].done')); self.p.reload(); self.assertTrue(self.ev('fin().bills[1].done'))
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
  self.ev("db.money.push({id:'test',kind:'income',amount:100,account:'bank',date:day()});save()"); self.p.reload(); self.assertEqual(self.ev('db.money.length'),6)
