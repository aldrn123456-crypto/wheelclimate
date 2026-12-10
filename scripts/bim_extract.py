"""혁신파크 아이디어 공모전 대상작 '한남 브릿지 30' 3D 모형(HTML)에서 건물 윤곽·혁신허브 위치를 꺼내
terrain-data.js의 한남대 OSM 건물과 맞춰(평행 이동) bim-data.js로 저장한다.

사용: python scripts/bim_extract.py <한남브릿지30.html> terrain-data.js bim-data.js
"""
import json, math, re, sys, time

src, terrain, out = sys.argv[1:4]
s = open(src, encoding="utf-8").read()
BL = json.loads(re.search(r"const BL=(\[.*?\]),CAMPUS=", s, re.S).group(1))
hub = json.loads("[" + re.search(r"GATE_HUB=\[([^\]]+)\]", s).group(1) + "]")
t = open(terrain, encoding="utf-8").read()
T = json.loads(t[t.index("=") + 1:].rstrip().rstrip(";"))
h = T["campus"]["hannam"]


def area_c(p):
    a = cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(p, p[1:] + p[:1]):
        c = x1 * y2 - x2 * y1; a += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c
    a /= 2
    return abs(a), ((cx / (6 * a), cy / (6 * a)) if a else tuple(p[0]))


# 모형 평면은 북쪽이 +y, terrain-data는 SVG처럼 아래가 +y → y 뒤집고 평행 이동만 찾는다
ours = [(a, x, -y) for a, (x, y) in (area_c(b["p"]) for b in h["buildings"])]
theirs = [(b["a"], b["c"][0], b["c"][1]) for b in BL]


def score(dx, dy, tol=8.0):
    hit = []
    for a, x, y in ours:
        X, Y = x + dx, y + dy
        d, p = min(((X - q[1]) ** 2 + (Y - q[2]) ** 2, q) for q in theirs)
        if d < tol * tol:
            hit.append((p[1] - x, p[2] - y))
    return hit


best = (0, None)
for o in ours:
    if o[0] < 800: continue
    for q in theirs:
        if q[0] < 400 or abs(math.log(o[0] / q[0])) > 0.4: continue
        hit = score(q[1] - o[1], q[2] - o[2])
        if len(hit) > best[0]: best = (len(hit), hit)
hit = best[1]
dx = sum(d[0] for d in hit) / len(hit); dy = sum(d[1] for d in hit) / len(hit)
hit = score(dx, dy)
rate = len(hit) / len(ours)
print(f"정합: 한남대 OSM 건물 {len(ours)}개 중 {len(hit)}개({rate:.0%})가 모형 건물과 8 m 안에서 겹침, 이동량 ({dx:.1f}, {dy:.1f}) m")
if rate < 0.8:
    sys.exit("정합 실패")
data = {"generated": time.strftime("%Y-%m-%d"),
        "source": "혁신파크 아이디어 공모전 대상작 '한남 브릿지 30' 3D 모형 (건물 윤곽: urban:SCAN 평면, OpenStreetMap·Overture)",
        "hub": hub, "fh": 4.2,
        "align": {"hannam": [round(dx, 2), round(dy, 2)], "matched": len(hit), "of": len(ours)},
        "buildings": [{"a": b["a"], "c": b["c"], "p": b["p"]} for b in BL if math.hypot(b["c"][0] - 500, b["c"][1] - 500) < 492]}
with open(out, "w", encoding="utf-8") as f:
    f.write("window.WC_BIM=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
