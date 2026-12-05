from argparse import ArgumentParser
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import json
import os
import shutil
import subprocess
import sys
import zipfile
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
parser=ArgumentParser(description='Verify an in-place upgrade from both supported legacy versions.')
parser.add_argument('--v061',type=Path,required=True,help='Directory with the production 0.6.1 source')
parser.add_argument('--rc1',type=Path,required=True,help='Original LifeOS-062-Verified.zip')
args=parser.parse_args()
PASSWORD='upgrade-fixture-pw-123'
FIX=json.loads((ROOT/'fixtures/baseline.json').read_text())
FIX['tasks']=[{'text':'משימת בדיקה לפני שדרוג'}]
current=json.loads((ROOT/'version.json').read_text())['version']
next_parts=current.split('.')
next_parts[-1]=str(int(next_parts[-1])+1)
next_version='.'.join(next_parts)

class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args): pass

with TemporaryDirectory() as name, sync_playwright() as p:
    workspace=Path(name)
    for version in ('0.6.1','0.6.2'):
        site=workspace/version
        site.mkdir()
        if version=='0.6.1':
            for path in ['index.html','finance-061.js','version.json']:
                shutil.copy2(args.v061/path,site)
        else:
            with zipfile.ZipFile(args.rc1) as source:
                for path in ['index.html','finance-061.js','version.json']:
                    source.extract(path,site)
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=site))
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        with_context=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            page=with_context.new_page()
            base=f'http://127.0.0.1:{server.server_port}/'
            page.goto(base)
            assert page.evaluate('VERSION')==version
            page.evaluate("(data)=>{db={...db,...data};normalize();save();}",FIX)
            old=page.evaluate("JSON.parse(localStorage.getItem('lifeos01'))")
            assert len(old['money'])==5 and len(old['finance']['bills'])==2
            subprocess.run([sys.executable,str(ROOT/'scripts/check_release.py'),'--output',str(workspace/'dist')],check=True,capture_output=True)
            for source in (workspace/'dist').iterdir():
                shutil.copy2(source,site/source.name)
            shutil.rmtree(workspace/'dist')
            page.evaluate("go('settings');checkUpdate()")
            page.locator('#update-install').wait_for(state='visible')
            page.on('dialog',lambda d:d.accept())
            page.locator('#update-install').click()
            page.locator('#vault-password').fill(PASSWORD)
            page.locator('#vault-confirm').fill(PASSWORD)
            page.locator('#vault-form button').click()
            page.wait_for_function('vaultActive')
            assert page.evaluate('VERSION')==current
            assert page.evaluate('db.tasks')==old['tasks']
            assert page.evaluate('db.money')==old['money']
            assert all(page.evaluate('db.finance')[k]==v for k,v in old['finance'].items())
            assert page.evaluate("localStorage.getItem('lifeos01')") is None
            print(f'{version}: production UI update, same-origin migration, tasks, finance and legacy removal PASS',flush=True)
            if version=='0.6.2':
                for name in ['index.html','sw.js','version.json']:
                    target=site/name
                    target.write_text(target.read_text().replace(current,next_version))
                page.wait_for_function('navigator.serviceWorker.controller !== null')
                page.evaluate("go('settings');checkUpdate()")
                page.locator('#update-install').click()
                page.locator('#vault-password').fill(PASSWORD)
                page.locator('#vault-form button').click()
                page.wait_for_function('vaultActive')
                assert page.evaluate('VERSION')==next_version
                assert page.evaluate('db.tasks')==old['tasks']
                assert page.evaluate('db.money')==old['money']
                print(f'{current}: newer service worker activation and same-origin encrypted data retention PASS',flush=True)
        finally:
            with_context.close()
            server.shutdown()
            server.server_close()
