import cv2, numpy as np, sys
def vert(path, f, dbg=None):
    im = cv2.imread(path); g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY); H, W = g.shape
    mask = np.zeros_like(g); mask[60:900, :] = 255; mask[740:, :340] = 0; mask[780:, 1200:] = 0; mask[:80, 1180:] = 0
    lines = cv2.createLineSegmentDetector().detect(cv2.bitwise_and(g, mask))[0]
    V = []
    for x1, y1, x2, y2 in lines.reshape(-1, 4):
        if mask[int(y1), int(x1)] == 0 or mask[int(y2), int(x2)] == 0: continue
        dx, dy = x2 - x1, y2 - y1; ln = np.hypot(dx, dy)
        if ln < 45: continue
        a = np.degrees(np.arctan2(abs(dx), abs(dy)))
        if a > 6: continue
        if abs((x1 + x2) / 2 - W / 2) < 120: continue  # 중앙 부근 세로선은 정보가 적음
        V.append((x1, y1, x2, y2, ln))
    V = np.array(V)
    # 각 선분: x 오프셋 u=x-cx, 기울기 dx/dy. 피치 φ면 dx/dy ≈ -u*tanφ/f (위로 갈수록 중앙 쪽) → 강건 회귀
    cx, cy = W / 2, H / 2
    u = (V[:, 0] + V[:, 2]) / 2 - cx
    s = (V[:, 2] - V[:, 0]) / (V[:, 3] - V[:, 1])  # dx/dy (y 아래 방향)
    w = V[:, 4]
    # s = k*u (원점 통과). k = tanφ/f (부호는 아래서 결정). 반복 가중 중앙값
    k = np.median(s / u)
    for _ in range(5):
        r = s - k * u; sig = 1.4826 * np.median(abs(r)) + 1e-4
        ww = w * (abs(r) < 2.5 * sig)
        k = np.sum(ww * u * s) / np.sum(ww * u * u)
    n = int(np.sum(ww > 0))
    # 위로 갈수록 중앙으로 모이면(카메라가 위를 봄) 오른쪽 선(u>0)은 위로 갈수록 x 감소 → dy<0일때 dx<0 → s>0 ... s = dx/dy, y가 증가(아래로) 시 x 증가 → s>0 for u>0 이면 위로 수렴
    phi = np.degrees(np.arctan(k * f))  # +: 카메라 위로 들림
    # 부트스트랩 불확도
    rng = np.random.default_rng(1); ks = []
    idx = np.where(ww > 0)[0]
    for _ in range(300):
        b = rng.choice(idx, len(idx)); ks.append(np.sum(w[b] * u[b] * s[b]) / np.sum(w[b] * u[b] ** 2))
    sd = float(np.degrees(np.std(np.arctan(np.array(ks) * f))))
    if dbg:
        o = cv2.imread(dbg) if False else im.copy()
        for i in idx: l = V[i]; cv2.line(o, (int(l[0]), int(l[1])), (int(l[2]), int(l[3])), (255, 0, 255), 2)
        cv2.imwrite(dbg, o)
    return dict(phi=float(phi), sd=sd, n=n)
if __name__ == '__main__':
    print(vert(sys.argv[1], float(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else None))
