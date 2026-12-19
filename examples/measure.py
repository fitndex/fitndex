"""measure.py - one set from Python 3, standard library only: make an upload, send the video, start the set, wait.

    FITNDEX_API_KEY=fx_live_... python3 measure.py squat.mov squat

Prints each rep's mean velocity. When the set asks which lift it was (lift_check), it prints the question and the
call that answers it.
"""
import json, os, sys, time, urllib.error, urllib.request

API = os.environ.get('FITNDEX_API_URL', 'https://api.fitndex.com')
KEY = os.environ.get('FITNDEX_API_KEY') or sys.exit('Set FITNDEX_API_KEY to your key first.')
if len(sys.argv) != 3:
    sys.exit('Like this: python3 measure.py squat.mov squat')
path, lift = sys.argv[1], sys.argv[2]


def call(method, route, body=None):
    req = urllib.request.Request(API + route, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        err = json.load(e)['error']
        sys.exit(f"{err['code']}: {err['message']}")


# 1. make an upload
up = call('POST', '/v1/uploads', {'type': 'mov' if path.lower().endswith('.mov') else 'mp4'})

# 2. send the video, up to five tries: a broken connection or a 5xx is tried again, and "already exists" on a
#    later try means an earlier one arrived
with open(path, 'rb') as f:
    video = f.read()
for n in range(1, 6):
    req = urllib.request.Request(up['upload']['url'], data=video, method=up['upload']['method'], headers=up['upload']['headers'])
    try:
        urllib.request.urlopen(req, timeout=600).close()
        break
    except urllib.error.HTTPError as e:
        if n > 1 and 'already exists' in e.read().decode(errors='replace').lower():
            break
        if e.code < 500 or n == 5:
            sys.exit(f'The video could not be sent ({e.code}).')
    except OSError:
        if n == 5:
            sys.exit('The video could not be sent: no connection.')
    time.sleep(float(os.environ.get('FITNDEX_RETRY_S', 2)) * 2 ** (n - 1))

# 3. start the set, then 4. read it every two seconds until it is done or failed
s = call('POST', '/v1/sets', {'video': up['video'], 'lift': lift})
while s['status'] in ('queued', 'running'):
    time.sleep(float(os.environ.get('FITNDEX_POLL_S', 2)))
    s = call('GET', '/v1/sets/' + s['id'])

if s['status'] == 'done':
    for i, r in enumerate(s['reps'], 1):
        print(f"rep {i}: {r['mean_m_s'] if r['mean_m_s'] is not None else '–'} m/s")
elif 'lift_check' not in s:
    print(s['error']['message'])
if 'lift_check' in s:
    q = s['lift_check']
    print(q['message'], '(' + ' or '.join(q['choices']) + ')')
    print(f"Answer: POST {API}/v1/sets/{s['id']}/lift {{\"lift\": \"{q['choices'][0]}\"}}")
