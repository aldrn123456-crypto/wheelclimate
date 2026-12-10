"""캠퍼스 실제 보행로·건물(OpenStreetMap)과 고도(공개 DEM 타일)를 받아 구간별 경사를 추정한다.

GitHub Actions(terrain.yml)에서 실행해 terrain-data.js 로 저장한다. API 키가 필요 없는 공개 자료만 쓴다.
- 보행로·건물: OpenStreetMap, Overpass API (ODbL)
- 고도: AWS Open Data Terrain Tiles (Terrarium 인코딩, Mapzen/Tilezen; 한국은 주로 SRTM 30 m 기반)
경사는 30 m급 DEM에서 구한 '추정치'이며 WheelSense 실측으로 보정할 대상이다.
"""
import io, json, math, sys, time, urllib.parse, urllib.request
from PIL import Image

CAMPUS = {
    "hannam": {"name": "한남대", "osm_name": "한남대학교", "search": (36.33, 127.39, 36.38, 127.45)},
    "konkuk": {"name": "건국대", "osm_name": "건국대학교", "search": (37.52, 127.05, 37.56, 127.10),
               "fallback": (37.5372, 127.0700, 37.5472, 127.0845)},
}
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
            "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]
WALK = {"footway", "path", "pedestrian", "steps", "service", "residential", "living_street", "cycleway",
        "unclassified", "tertiary", "secondary", "track", "corridor"}
Z = 15


SUSPECT = 25  # % 이상이면 DEM 이상값 의심


def overpass(q):
    last = None
    for attempt in range(4):
        for url in OVERPASS:
            try:
                req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": q}).encode(),
                                             headers={"User-Agent": "wheelclimate-terrain/1.0"})
                with urllib.request.urlopen(req, timeout=180) as r:
                    return json.load(r)
            except Exception as e:  # noqa: BLE001
                last = e
                print(f'overpass 재시도 {url}: {e}', file=sys.stderr)
                time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"overpass failed: {last}")


def campus_boundary(c):
    s, w, n, e = c["search"]
    q = f'[out:json][timeout:120];(way["amenity"="university"]["name"~"^{c["osm_name"]}"]({s},{w},{n},{e});' \
        f'relation["amenity"="university"]["name"~"^{c["osm_name"]}"]({s},{w},{n},{e}););out geom;'
    d = overpass(q)
    rings = []
    for el in d["elements"]:
        if el["type"] == "way":
            rings.append([(p["lat"], p["lon"]) for p in el["geometry"]])
        else:
            for m in el.get("members", []):
                if m.get("role") == "outer" and "geometry" in m:
                    rings.append([(p["lat"], p["lon"]) for p in m["geometry"]])
    if not rings and c.get("fallback"):
        s, w, n, e = c["fallback"]
        print(f'{c["osm_name"]}: OSM 경계 없음, 고정 범위 사용', file=sys.stderr)
        rings = [[(s, w), (s, e), (n, e), (n, w), (s, w)]]
    if not rings:
        raise RuntimeError(f'{c["osm_name"]} 경계를 찾지 못함')
    rings.sort(key=lambda r: -len(r))
    return rings


def inside(pt, ring):
    y, x = pt
    c = False
    for i in range(len(ring)):
        y1, x1 = ring[i]
        y2, x2 = ring[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-15) + x1:
            c = not c
    return c


def tile_xy(lat, lon):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


_tiles = {}


def tile(tx, ty):
    if (tx, ty) not in _tiles:
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png"
        for attempt in range(4):
            try:
                with urllib.request.urlopen(url, timeout=60) as r:
                    _tiles[(tx, ty)] = Image.open(io.BytesIO(r.read())).convert("RGB")
                break
            except Exception:  # noqa: BLE001
                time.sleep(3 * (attempt + 1))
        else:
            raise RuntimeError(f"tile {tx},{ty} 실패")
    return _tiles[(tx, ty)]


def px_elev(gx, gy):
    tx, ty = int(gx // 256), int(gy // 256)
    r, g, b = tile(tx, ty).getpixel((int(gx) % 256, int(gy) % 256))
    return r * 256 + g + b / 256 - 32768


def elev(lat, lon):
    x, y = tile_xy(lat, lon)
    x, y = x * 256 - .5, y * 256 - .5
    x0, y0 = math.floor(x), math.floor(y)
    fx, fy = x - x0, y - y0
    e00, e10, e01, e11 = px_elev(x0, y0), px_elev(x0 + 1, y0), px_elev(x0, y0 + 1), px_elev(x0 + 1, y0 + 1)
    return (e00 * (1 - fx) + e10 * fx) * (1 - fy) + (e01 * (1 - fx) + e11 * fx) * fy


def build(key, c):
    rings = campus_boundary(c)
    outer = rings[0]
    lats = [p[0] for r in rings for p in r]
    lons = [p[1] for r in rings for p in r]
    s, n, w, e = min(lats), max(lats), min(lons), max(lons)
    lat0, lon0 = s, w
    kx, ky = math.cos(math.radians((s + n) / 2)) * 111320, 110540
    P = lambda la, lo: (round((lo - lon0) * kx, 1), round((n - la) * ky, 1))  # y는 아래로 (SVG)
    pad = .0006
    d = overpass(f'[out:json][timeout:180];(way["highway"]({s-pad},{w-pad},{n+pad},{e+pad});'
                 f'way["building"]({s-pad},{w-pad},{n+pad},{e+pad}););out geom tags;')
    inany = lambda pt: any(inside(pt, r) for r in rings)
    paths, blds = [], []
    for el in d["elements"]:
        t, g = el.get("tags", {}), el.get("geometry", [])
        pts = [(p["lat"], p["lon"]) for p in g]
        if len(pts) < 2:
            continue
        if "building" in t:
            if not inany((sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))):
                continue
            lv = t.get("building:levels")
            h = t.get("height")
            try:
                height = float(h) if h else float(lv) * 3.5 if lv else None
            except ValueError:
                height = None
            blds.append({"p": [P(*q) for q in pts], "h": height, "n": t.get("name")})
        elif t.get("highway") in WALK:
            if not any(inany(q) for q in pts):
                continue
            # 10 m 이하 간격으로 촘촘히 나눠 고도를 뽑고, 20 m 이상 구간 단위로 경사 계산
            dense = []
            for (a, b) in zip(pts, pts[1:]):
                xa, ya = P(*a); xb, yb = P(*b)
                L = math.hypot(xb - xa, yb - ya)
                k = max(1, int(L // 10))
                for i in range(k):
                    f = i / k
                    dense.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
            dense.append(pts[-1])
            xy = [P(*q) for q in dense]
            z0 = [elev(*q) for q in dense]
            # DEM 잡음 완화: 앞뒤 1점 이동 평균
            z = [sum(z0[max(0, k - 1):k + 2]) / len(z0[max(0, k - 1):k + 2]) for k in range(len(z0))]
            segs, i = [], 0
            while i < len(dense) - 1:
                j, L = i, 0.0
                while j < len(dense) - 1 and L < 20:
                    L += math.hypot(xy[j + 1][0] - xy[j][0], xy[j + 1][1] - xy[j][1]); j += 1
                if L < 10 and segs:  # 짧은 꼬리는 앞 구간에 붙임
                    prev = segs[-1]
                    i0 = prev["i0"]
                    L2 = prev["len"] + L
                    prev.update({"p": xy[i0:j + 1], "len": round(L2, 1), "s": round(abs(z[j] - z[i0]) / L2 * 100, 1)})
                    i = j
                    continue
                if L < 3:
                    break
                slope = abs(z[j] - z[i]) / L * 100
                segs.append({"p": xy[i:j + 1], "s": round(slope, 1), "len": round(L, 1), "i0": i})
                i = j
            steps = t["highway"] == "steps"
            for g in segs:
                g.pop("i0", None)
                # 30 m 해상도 지표면 모델의 한계: 계단이 아닌데 25% 넘게 나오면 건물·수목·절개지 영향으로 보고 '검증 필요'로 표시
                if not steps and g["s"] > SUSPECT:
                    g["q"] = 1
            paths.append({"hw": t["highway"], "steps": steps, "n": t.get("name"), "segs": segs})
    W = round((e - w) * kx, 1); H = round((n - s) * ky, 1)
    return {"key": key, "name": c["name"], "w": W, "h": H, "bbox": [s, w, n, e],
            "boundary": [[P(*q) for q in r] for r in rings], "paths": paths, "buildings": blds}


def main(out):
    data = {"generated": time.strftime("%Y-%m-%d"), "sources": {
        "paths": "OpenStreetMap contributors (ODbL), Overpass API",
        "elevation": "AWS Open Data Terrain Tiles (Terrarium, Tilezen) — 한국 지역은 주로 SRTM 30 m",
        "note": "경사는 공공 고도 데이터(지표면 모델이라 건물·수목 높이가 섞일 수 있음) 기반 추정치이며 WheelSense 실측으로 보정 예정"}, "campus": {}}
    for k, c in CAMPUS.items():
        try:
            d = build(k, c)
        except Exception as e:  # noqa: BLE001
            print(f'{c["name"]} 실패: {e}', file=sys.stderr)
            continue
        time.sleep(5)
        segs = [s for p in d["paths"] for s in p["segs"]]
        print(f'{c["name"]}: 보행로 {len(d["paths"])}개, 구간 {len(segs)}개, 건물 {len(d["buildings"])}개, '
              f'범위 {d["w"]}×{d["h"]} m', file=sys.stderr)
        data["campus"][k] = d
    with open(out, "w", encoding="utf-8") as f:
        f.write("// 자동 생성: scripts/fetch_terrain.py (GitHub Actions terrain.yml). 직접 고치지 마세요.\n")
        f.write("window.WC_TERRAIN=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "terrain-data.js")
