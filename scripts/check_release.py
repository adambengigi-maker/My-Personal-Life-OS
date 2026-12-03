import json,re
from pathlib import Path
p=Path('.'); html=(p/'index.html').read_text(); version=json.loads((p/'version.json').read_text())['version']; manifest=json.loads((p/'manifest.json').read_text())
assert re.search(r"const VERSION='([^']+)'",html).group(1)==version
assert re.search(r'name="lifeos-version" content="([^"]+)"',html).group(1)==version
for icon in manifest['icons']: assert (p/icon['src'].split('?')[0]).is_file(),icon
assert (p/re.search(r'rel="apple-touch-icon"[^>]*href="([^"]+)"',html).group(1)).is_file()
print('Release version and icon paths OK:',version)
