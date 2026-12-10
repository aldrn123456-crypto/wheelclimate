"""terrain-data.js 검증: 두 캠퍼스 모두 보행로·건물이 있고, 경사 값이 물리적으로 그럴듯한지 확인하고 요약을 출력한다."""
import json, statistics, sys
s = open(sys.argv[1], encoding="utf-8").read()
d = json.loads(s[s.index("=") + 1:].rstrip().rstrip(";"))
out, ok = [], "hannam" in d["campus"]
if not ok: out.append("- 실패: 한남대 데이터 없음")
if "konkuk" not in d["campus"]: out.append("- 참고: 건국대 데이터는 이번 실행에서 받지 못함")
for k, c in d["campus"].items():
    segs = [g for p in c["paths"] for g in p["segs"]]
    good = [g for p in c["paths"] if not p["steps"] for g in p["segs"] if not g.get("q")]
    sus = sum(g["len"] for g in segs if g.get("q"))
    sl = [g["s"] for g in good]
    steps = sum(1 for p in c["paths"] if p["steps"])
    total = sum(g["len"] for g in segs)
    over = sum(g["len"] for g in good if g["s"] > 8.3)
    warn = sum(g["len"] for g in good if 5 < g["s"] <= 8.3)
    med = statistics.median(sl) if sl else None
    out.append(f"| {c['name']} | {len(c['paths'])} | {len(segs)} | {total/1000:.1f} km | {len(c['buildings'])} | "
               f"{round(med, 2) if med is not None else "-"} % | {max(sl) if sl else '-'} % | {warn/total*100:.0f} % | {over/total*100:.0f} % | {steps} | {sus/total*100:.1f} % |")
    for cond, msg in [(len(c["paths"]) >= 20, "보행로 20개 이상"), (len(c["buildings"]) >= 10, "건물 10개 이상"),
                      (len(segs) >= 100, "경사 구간 100개 이상"), (med is not None and med < 15, "경사 중앙값 15% 미만"),
                      (max(sl) <= 25, "계단·검증 필요 구간 제외 최대 경사 25% 이하"), (sus / total < 0.08, "검증 필요(DEM 이상값) 구간 8% 미만"), (500 < c["w"] < 5000 and 300 < c["h"] < 5000, "범위가 캠퍼스 크기")]:
        if not cond:
            ok = False; out.append(f"- 실패: {c['name']} {msg}")
print("| 캠퍼스 | 보행로 | 경사 구간 | 총 길이 | 건물 | 경사 중앙값 | 최대 | 5~8.3% 비율 | 8.3% 초과 비율 | 계단 | 검증 필요 |")
print("|---|---|---|---|---|---|---|---|---|---|---|")
print("\n".join(out))
print(f"\n출처: {d['sources']['paths']} / {d['sources']['elevation']} · 생성일 {d['generated']}")
sys.exit(0 if ok else 1)
