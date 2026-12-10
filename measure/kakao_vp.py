"""카카오 로드뷰 소실점 경사 판독용 캡처 (GitHub Actions).

각 파노라마에서 도로 진행 방향(pan=b)과 반대 방향(pan=b+180)을 tilt 0 / tilt 10 으로 찍는다.
- tilt 0/10 두 장의 세로 이동량으로 화면 초점거리(px)를 교정
- 정·역방향 소실점 높이 차의 절반 → 경사각 (카메라 기울기 오차가 상쇄됨)
"""
import json, os
from playwright.sync_api import sync_playwright
OUT = 'measure/out_vp'
os.makedirs(OUT, exist_ok=True)
P = json.load(open('measure/kakao_panos.json'))
res = []
with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    pg = br.new_context(viewport={'width': 1280, 'height': 960}, locale='ko-KR').new_page()
    for q in P:
        for d, pan in (('fwd', q['bearing']), ('back', (q['bearing'] + 180) % 360)):
            for tilt in (0, 10):
                fn = f"{OUT}/{q['id']}_{q['src']}_{d}_t{tilt}.png"
                url = (f"https://map.kakao.com/?panoid={q['panoid']}&pan={pan:.1f}&tilt={tilt}&zoom=0"
                       f"&map_type=TYPE_MAP&map_attribute=ROADVIEW")
                try:
                    pg.goto(url, timeout=45000)
                    pg.wait_for_timeout(6500)
                    pg.screenshot(path=fn)
                    res.append(dict(q, dir=d, pan=pan, tilt=tilt, file=fn, final_url=pg.url))
                except Exception as e:  # noqa: BLE001
                    res.append(dict(q, dir=d, pan=pan, tilt=tilt, error=str(e)[:200]))
                json.dump(res, open(f'{OUT}/vp.json', 'w'), ensure_ascii=False, indent=1)
    br.close()
