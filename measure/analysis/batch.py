import json, numpy as np, math, os
from vp import vp
from vert import vert
F = 753.0; CY = 480
V = json.load(open('/tmp/vp/vp.json'))
os.makedirs('/tmp/dbg', exist_ok=True)
rows = []
for x in V:
    if x['tilt'] != 0: continue
    fn = '/tmp/vp/' + os.path.basename(x['file'])
    tag = os.path.basename(fn)[:-4]
    r = vp(fn, f'/tmp/dbg/{tag}_vp.png')
    try:
        k = vert(fn, F)
    except Exception as e:
        k = None
    if r is None or k is None:
        rows.append(dict(tag=tag, id=x['id'], src=x['src'], dir=x['dir'], ok=False)); continue
    yh = CY + F * math.tan(math.radians(k['phi']))
    a = math.degrees(math.atan((yh - r['y']) / F))
    rows.append(dict(tag=tag, id=x['id'], src=x['src'], dir=x['dir'], ok=True, vp_y=round(r['y'], 1), vp_n=r['n'],
                     phi=round(k['phi'], 2), phi_sd=round(k['sd'], 2), phi_n=k['n'], grade_deg=round(a, 2),
                     grade_pct=round(math.tan(math.radians(a)) * 100, 1)))
    print(rows[-1])
json.dump(rows, open('/tmp/vp_rows.json', 'w'), indent=1)
