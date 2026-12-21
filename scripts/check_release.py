"""Validate and optionally assemble the exact public Pages artifact."""
import argparse
import json
import re
import shutil
import struct
from pathlib import Path

PUBLIC = (
    'index.html', 'finance-061.js', 'vault.js', 'vault-store.js', 'vault-ui.js', 'myday.js', 'boundaries.js', 'sync.js', 'agent.js',
    'sw.js', 'manifest.json', 'version.json', 'life-icon.png', 'heebo-hebrew.woff2', 'heebo-latin.woff2',
    'lifeos-icon-070-180.png', 'lifeos-icon-070-192.png', 'lifeos-icon-070-512.png',
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    for name in PUBLIC:
        assert (root / name).is_file(), name
    html = (root / 'index.html').read_text()
    version = json.loads((root / 'version.json').read_text())['version']
    manifest = json.loads((root / 'manifest.json').read_text())
    worker = (root / 'sw.js').read_text()
    assert re.fullmatch(r'\d+(\.\d+)+', version)
    for source in (html, worker):
        assert re.search(r"const VERSION\s*=\s*'([^']+)'", source)[1] == version
    assert re.search(r'name="lifeos-version" content="([^"]+)"', html)[1] == version
    for script in re.findall(r'<script src="([^"]+)"', html):
        assert script in PUBLIC and repr(script) in worker, script
    for icon in manifest['icons']:
        name = icon['src'].split('?')[0]
        assert name in PUBLIC and repr(name) in worker, name
        png = (root / name).read_bytes()
        assert png[:8] == b'\x89PNG\r\n\x1a\n'
        assert struct.unpack('>II', png[16:24]) == tuple(map(int, icon['sizes'].split('x'))), name
    assert re.search(r'rel="apple-touch-icon"[^>]*href="([^"]+)"', html)[1] in PUBLIC
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
        assert not any(args.output.iterdir()), 'Output must be empty'
        for name in PUBLIC:
            shutil.copy2(root / name, args.output / name)
    print(f'Release metadata and {len(PUBLIC)} public files verified for {version}')


if __name__ == '__main__':
    main()
