# Deploys dist/ to the Vercel project "nifendo" (production). Usage: npm run build && python3 scripts/deploy-vercel.py dist <teamId>
# Auth: a Vercel token injected by the environment proxy (no token in code).
import hashlib, json, os, sys, urllib.request
root = sys.argv[1]; team = sys.argv[2]
API = 'https://api.vercel.com'
def req(method, path, data=None, headers=None):
    r = urllib.request.Request(API + path, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r) as resp: return json.loads(resp.read() or b'{}')
    except urllib.error.HTTPError as e:
        return {'_err': e.code, 'body': e.read().decode()[:400]}
files = []
def upload(p, name):
    b = open(p, 'rb').read(); sha = hashlib.sha1(b).hexdigest()
    res = req('POST', f'/v2/files?teamId={team}', b, {'Content-Type': 'application/octet-stream', 'x-vercel-digest': sha, 'Content-Length': str(len(b))})
    if res.get('_err'): print('upload fail', p, res); sys.exit(1)
    files.append({'file': name, 'sha': sha, 'size': len(b)})
for d, _, fs in os.walk(root):
    for f in fs:
        if f == 'vercel.json': continue
        p = os.path.join(d, f); upload(p, os.path.relpath(p, root))
# serverless functions (api/*.mjs at the repo root) go next to the static files; Vercel builds them
api = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'api')
for f in sorted(os.listdir(api)) if os.path.isdir(api) else []:
    if f.endswith('.mjs'): upload(os.path.join(api, f), 'api/' + f)
body = {'name': 'nifendo', 'project': 'nifendo', 'target': 'production', 'files': files, 'projectSettings': {'framework': None, 'buildCommand': None, 'outputDirectory': None, 'installCommand': None}, 'meta': {'source': 'nifnado-fighter-stage1'}}
res = req('POST', f'/v13/deployments?teamId={team}&skipAutoDetectionConfirmation=1', json.dumps(body).encode(), {'Content-Type': 'application/json'})
print(json.dumps({k: res.get(k) for k in ['id', 'url', 'readyState', 'alias', '_err', 'body']}))
