import http.server, webbrowser, sys, os, urllib.request
from pathlib import Path
os.chdir(Path(__file__).resolve().parent/'data/dorm01/web')
url='http://127.0.0.1:8766/'
try:
    server=http.server.ThreadingHTTPServer(('127.0.0.1',8766),http.server.SimpleHTTPRequestHandler)
except OSError:
    if b'SplatSafe' not in urllib.request.urlopen(url,timeout=3).read(): raise
    webbrowser.open(url)
else:
    print('Dorm viewer',url,flush=True)
    if '--quiet' not in sys.argv: webbrowser.open(url)
    server.serve_forever()

