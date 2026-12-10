"""한남대 경사 원격 측정 자료 수집 (GitHub Actions에서 실행).

키 없이 접근 가능한 자료만 쓴다.
1) DEM 두 종: Terrarium(SRTM 30 m, 현재 사이트 추정값) + Copernicus GLO-30 (ESA, 30 m)
2) OSM: 계단(step_count), 경사(incline), 경사로(ramp) 태그
3) 항공사진: Esri World Imagery z19 타일 (구간 길이·형태 확인)
4) 거리 이미지: Google 지도 거리뷰 / 카카오 로드뷰 화면 캡처 (Playwright)
   - 거리뷰 파노라마는 중력 기준으로 수평이 맞춰져 있으므로, 경사진 직선 도로의 소실점은
     수평선에서 atan(경사)만큼 위/아래에 놓인다. pitch 0°/8° 두 장을 찍어 화면 초점거리(px)를 교정한다.
결과는 measure/out/ 에 저장된다.
"""
import io, json, math, os, sys, time, urllib.parse, urllib.request
from PIL import Image, ImageDraw

OUT = 'measure/out'
os.makedirs(OUT, exist_ok=True)
T = json.load(open('measure/targets.json'))
UA = {"User-Agent": "wheelclimate-measure/1.0 (research, ASVF)"}


def get(url, timeout=60, data=None):
    for a in range(4):
        try:
            req = urllib.request.Request(url, data=data, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            print('retry', url[:90], e, file=sys.stderr)
            time.sleep(3 * (a + 1))
    return None


def hav(a, b):
    R = 6371008.8
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    x = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(x))


def bearing(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


# ---------- DEM ----------
_tiles = {}


def terrarium(lat, lon, Z=15):
    n = 2 ** Z
    x = (lon + 180) / 360 * n * 256 - .5
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n * 256 - .5

    def px(gx, gy):
        tx, ty = gx // 256, gy // 256
        if (tx, ty) not in _tiles:
            b = get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png")
            _tiles[(tx, ty)] = Image.open(io.BytesIO(b)).convert('RGB')
        r, g, bb = _tiles[(tx, ty)].getpixel((gx % 256, gy % 256))
        return r * 256 + g + bb / 256 - 32768
    x0, y0 = math.floor(x), math.floor(y)
    fx, fy = x - x0, y - y0
    return ((px(x0, y0) * (1 - fx) + px(x0 + 1, y0) * fx) * (1 - fy) +
            (px(x0, y0 + 1) * (1 - fx) + px(x0 + 1, y0 + 1) * fx) * fy)


def copernicus_sampler():
    try:
        import rasterio
    except ImportError:
        return None
    url = ('https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N36_00_E127_00_DEM/'
           'Copernicus_DSM_COG_10_N36_00_E127_00_DEM.tif')
    b = get(url, timeout=300)
    if not b:
        return None
    open('/tmp/cop.tif', 'wb').write(b)
    ds = rasterio.open('/tmp/cop.tif')
    arr = ds.read(1)

    def f(lat, lon):
        r, c = ds.index(lon, lat, op=float)
        r, c = r - .5, c - .5
        r0, c0 = math.floor(r), math.floor(c)
        fr, fc = r - r0, c - c0
        v = lambda i, j: float(arr[i, j])
        return ((v(r0, c0) * (1 - fc) + v(r0, c0 + 1) * fc) * (1 - fr) +
                (v(r0 + 1, c0) * (1 - fc) + v(r0 + 1, c0 + 1) * fc) * fr)
    return f


# ---------- 항공사진 ----------
def esri_crop(t, path):
    Z = 19
    pts = t['pts']
    lat = sum(p[0] for p in pts) / len(pts)
    lon = sum(p[1] for p in pts) / len(pts)
    n = 2 ** Z

    def gxy(la, lo):
        return ((lo + 180) / 360 * n * 256,
                (1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n * 256)
    cx, cy = gxy(lat, lon)
    half = 256
    x0, y0 = int(cx - half), int(cy - half)
    img = Image.new('RGB', (2 * half, 2 * half))
    for tx in range(x0 // 256, (x0 + 2 * half) // 256 + 1):
        for ty in range(y0 // 256, (y0 + 2 * half) // 256 + 1):
            b = get(f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{ty}/{tx}")
            if b:
                try:
                    img.paste(Image.open(io.BytesIO(b)).convert('RGB'), (tx * 256 - x0, ty * 256 - y0))
                except Exception:  # noqa: BLE001
                    pass
    dr = ImageDraw.Draw(img)
    xy = [(gxy(*p)[0] - x0, gxy(*p)[1] - y0) for p in pts]
    dr.line(xy, fill=(255, 210, 0), width=3)
    for p in (xy[0], xy[-1]):
        dr.ellipse([p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5], outline=(255, 60, 60), width=2)
    mpp = 156543.03392 * math.cos(math.radians(lat)) / n  # m/px
    L = 10 / mpp
    dr.rectangle([16, 2 * half - 34, 16 + L, 2 * half - 26], fill=(255, 255, 255))
    dr.text((16, 2 * half - 22), '10 m', fill=(255, 255, 255))
    dr.text((16, 12), f"{t['id']}  Esri World Imagery z19  {mpp:.2f} m/px", fill=(255, 255, 255))
    img.save(path)
    return round(mpp, 3)


# ---------- OSM ----------
def osm_features():
    s, w, n, e = T['bbox']
    q = (f'[out:json][timeout:120];('
         f'way["highway"="steps"]({s},{w},{n},{e});'
         f'way["incline"]({s},{w},{n},{e});way["ramp"]({s},{w},{n},{e});'
         f'node["kerb"]({s},{w},{n},{e});way["wheelchair"]({s},{w},{n},{e});node["wheelchair"]({s},{w},{n},{e});'
         f'node["entrance"]({s},{w},{n},{e}););out geom tags;')
    for url in ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]:
        b = get(url, timeout=180, data=urllib.parse.urlencode({"data": q}).encode())
        if b:
            return json.loads(b)
    return {"elements": []}


# ---------- 거리 이미지 ----------
def street_shots(targets):
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return {}
    res = {}
    with sync_playwright() as p:
        br = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                                     '--ignore-gpu-blocklist', '--lang=ko-KR'])
        ctx = br.new_context(viewport={'width': 1280, 'height': 960}, locale='ko-KR')
        pg = ctx.new_page()
        for t in targets:
          try:
              a, b = t['pts'][0], t['pts'][-1]
              mid = t['pts'][len(t['pts']) // 2]
              hd = bearing(a, b)
              r = res.setdefault(t['id'], {})
              for tag, (pt, h) in {'gsv_fwd': (a, hd), 'gsv_back': (b, (hd + 180) % 360),
                                   'gsv_mid': (mid, hd)}.items():
                  for pitch in (0, 8):
                      url = (f"https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={pt[0]},{pt[1]}"
                             f"&heading={hd if tag != 'gsv_back' else h:.1f}&pitch={pitch}&fov=90")
                      try:
                          pg.goto(url, timeout=60000)
                          pg.wait_for_timeout(9000)
                          fn = f"{OUT}/{t['id']}_{tag}_p{pitch}.png"
                          pg.screenshot(path=fn)
                          r[f'{tag}_p{pitch}'] = {'file': fn, 'final_url': pg.url}
                      except Exception as e:  # noqa: BLE001
                          r[f'{tag}_p{pitch}'] = {'error': str(e)[:200]}
              for tag, pt in {'kakao_a': a, 'kakao_mid': mid}.items():
                  try:
                      pg.goto(f"https://map.kakao.com/link/roadview/{pt[0]},{pt[1]}", timeout=60000)
                      pg.wait_for_timeout(9000)
                      fn = f"{OUT}/{t['id']}_{tag}.png"
                      pg.screenshot(path=fn)
                      r[tag] = {'file': fn, 'final_url': pg.url}
                  except Exception as e:  # noqa: BLE001
                      r[tag] = {'error': str(e)[:200]}
              # 위성(구글) 고배율
              try:
                  pg.goto(f"https://www.google.com/maps/@{mid[0]},{mid[1]},45m/data=!3m1!1e3", timeout=60000)
                  pg.wait_for_timeout(8000)
                  fn = f"{OUT}/{t['id']}_gsat.png"
                  pg.screenshot(path=fn)
                  r['gsat'] = {'file': fn}
              except Exception as e:  # noqa: BLE001
                  r['gsat'] = {'error': str(e)[:200]}
          except Exception as e:  # noqa: BLE001
            res.setdefault(t['id'], {})['fatal'] = str(e)[:300]
          json.dump(res, open(f'{OUT}/shots.json', 'w'), ensure_ascii=False, indent=1)
        br.close()
    return res


def main():
    cop = copernicus_sampler()
    rows = []
    for t in T['targets']:
        a, b = t['pts'][0], t['pts'][-1]
        L = sum(hav(p, q) for p, q in zip(t['pts'], t['pts'][1:]))
        ta, tb = terrarium(*a), terrarium(*b)
        row = dict(id=t['id'], len_m=round(L, 1), bearing=round(bearing(a, b), 1),
                   srtm_a=round(ta, 2), srtm_b=round(tb, 2), srtm_slope=round(abs(tb - ta) / L * 100, 1),
                   site_slope=t['dem_slope'])
        if cop:
            ca, cb = cop(*a), cop(*b)
            row.update(cop_a=round(ca, 2), cop_b=round(cb, 2), cop_slope=round(abs(cb - ca) / L * 100, 1))
        row['aerial_mpp'] = esri_crop(t, f"{OUT}/{t['id']}_aerial.png")
        rows.append(row)
        print(row)
    json.dump(rows, open(f'{OUT}/dem.json', 'w'), ensure_ascii=False, indent=1)
    import traceback
    errs = []
    if os.environ.get('SKIP_DEM') is None:
        pass
    try:
        json.dump(osm_features(), open(f'{OUT}/osm.json', 'w'), ensure_ascii=False)
    except Exception:  # noqa: BLE001
        errs.append(traceback.format_exc())
    try:
        shots = street_shots(T['targets'])
        json.dump(shots, open(f'{OUT}/shots.json', 'w'), ensure_ascii=False, indent=1)
    except Exception:  # noqa: BLE001
        errs.append(traceback.format_exc())
    open(f'{OUT}/errors.txt', 'w').write('\n\n'.join(errs) or 'ok')


if __name__ == '__main__':
    main()
