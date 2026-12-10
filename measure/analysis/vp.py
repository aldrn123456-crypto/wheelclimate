import cv2, numpy as np, sys, json
def vp(path, dbg=None):
    im = cv2.imread(path); g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    H, W = g.shape
    mask = np.zeros_like(g); mask[380:900, :] = 255
    mask[740:, :340] = 0; mask[780:, 1200:] = 0; mask[680:960, 380:900] = 0  # 미니맵·컨트롤·화살표
    lsd = cv2.createLineSegmentDetector()
    lines = lsd.detect(cv2.bitwise_and(g, mask))[0]
    L = []
    for x1, y1, x2, y2 in (lines.reshape(-1, 4) if lines is not None else []):
        if mask[int(y1), int(x1)] == 0 or mask[int(y2), int(x2)] == 0: continue
        dx, dy = x2 - x1, y2 - y1; ln = np.hypot(dx, dy)
        a = abs(np.degrees(np.arctan2(dy, dx))) % 180
        a = min(a, 180 - a)
        if ln < 35 or a < 12 or a > 78: continue
        L.append((x1, y1, x2, y2, ln))
    L = np.array(L)
    if len(L) < 4: return None
    best = None
    rng = np.random.default_rng(0)
    def inter(a, b):
        p = np.cross(np.cross([a[0], a[1], 1], [a[2], a[3], 1]), np.cross([b[0], b[1], 1], [b[2], b[3], 1]))
        return None if abs(p[2]) < 1e-9 else p[:2] / p[2]
    def dist(l, P):  # 각도 오차: 선분 중점→P 방향과 선분 방향
        m = np.array([(l[0] + l[2]) / 2, (l[1] + l[3]) / 2]); d = np.array([l[2] - l[0], l[3] - l[1]])
        v = P - m
        c = abs(np.dot(d, v)) / (np.linalg.norm(d) * np.linalg.norm(v) + 1e-9)
        return np.degrees(np.arccos(min(1, c)))
    for _ in range(3000):
        i, j = rng.choice(len(L), 2, replace=False)
        P = inter(L[i], L[j])
        if P is None or abs(P[0] - W / 2) > 350 or abs(P[1] - H / 2) > 200: continue
        s = sum(l[4] for l in L if dist(l, P) < 1.5)
        if best is None or s > best[0]: best = (s, P)
    if best is None: return None
    inl = [l for l in L if dist(l, best[1]) < 1.5]
    # 최소제곱 정밀화
    A = []; b = []
    for l in inl:
        n = np.array([l[3] - l[1], -(l[2] - l[0])]); n = n / np.linalg.norm(n)
        A.append(n * np.sqrt(l[4])); b.append(np.dot(n, l[:2]) * np.sqrt(l[4]))
    P = np.linalg.lstsq(np.array(A), np.array(b), rcond=None)[0]
    if dbg:
        o = im.copy()
        for l in inl: cv2.line(o, (int(l[0]), int(l[1])), (int(l[2]), int(l[3])), (0, 255, 255), 2)
        for l in inl: cv2.line(o, (int((l[0]+l[2])/2), int((l[1]+l[3])/2)), (int(P[0]), int(P[1])), (0, 140, 255), 1)
        cv2.circle(o, (int(P[0]), int(P[1])), 8, (0, 0, 255), 2)
        cv2.line(o, (0, H // 2), (W, H // 2), (255, 255, 255), 1)
        cv2.imwrite(dbg, o)
    return dict(x=float(P[0]), y=float(P[1]), n=len(inl), w=float(best[0]))
if __name__ == '__main__':
    print(vp(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None))
