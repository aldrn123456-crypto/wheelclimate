// 경로 추천 로직 성질 검사: 무작위로 만든 캠퍼스 지도(경로·WheelSense 측정값) 표본으로 규칙이 항상 지켜지는지 본다.
// 실행: npm test   (표본 수는 SAMPLES 환경변수, 기본 2000. 시드는 SEED, 기본 20261210)
const test = require('node:test');
const assert = require('node:assert');
const R = require('../route.js');

const SAMPLES = Number(process.env.SAMPLES || 2000);
const SEED = Number(process.env.SEED || 20261210);
assert.ok(SAMPLES >= 1000 && SAMPLES <= 3000, `SAMPLES 는 1000~3000 이어야 합니다 (현재 ${SAMPLES})`);

// 재현 가능한 난수 (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 무작위 캠퍼스: 노드 3~12개, 구간마다 경사(0~14%, 일부는 8.3% 경계 근처)·둔턱·진동·시간대별 그늘·계단 여부
function randomCampus(r) {
  const n = 3 + Math.floor(r() * 10);
  const nodes = Array.from({length: n}, (_, i) => ['n' + i, '노드' + i, Math.round(r() * 1000), Math.round(r() * 640)]);
  const edges = [];
  const density = 0.15 + r() * 0.6;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (r() > density) continue;
    const slope = r() < 0.15 ? +(8.3 + (r() - 0.5) * 0.2).toFixed(2) : +(r() * 14).toFixed(1);
    const e = ['n' + i, 'n' + j, slope, Math.floor(r() * 5), +(0.5 + r() * 2.5).toFixed(1), '보도블록', [r(), r(), r()].map(v => +v.toFixed(2))];
    if (r() < 0.1) e.push(1);
    edges.push(e);
  }
  return {name: '표본', scale: 0.3 + r() * 0.5, nodes, edges};
}

const passable = e => R.grade(e) !== 'bad';
const pathCost = (p, cost) => p.reduce((s, e) => s + cost(e), 0);

function reachable(D, s, t, ok) {
  const seen = new Set([s]), q = [s];
  while (q.length) {
    const u = q.shift();
    if (u === t) return true;
    D.E.forEach(e => { if (!ok(e)) return; const v = e.a === u ? e.b : e.b === u ? e.a : null; if (v && !seen.has(v)) { seen.add(v); q.push(v); } });
  }
  return false;
}

// s 에서 t 로 이어지는지, 같은 장소를 두 번 지나지 않는지 확인하고 지나는 노드 목록을 돌려준다
function walk(p, s, t) {
  let cur = s; const seen = new Set([s]);
  for (const e of p) {
    assert.ok(e.a === cur || e.b === cur, '경로 구간이 끊겨 있음');
    cur = e.a === cur ? e.b : e.a;
    assert.ok(!seen.has(cur), '같은 장소를 두 번 지남');
    seen.add(cur);
  }
  assert.strictEqual(cur, t, '도착지에서 끝나지 않음');
}

// 작은 지도에서 통행 가능한 모든 단순 경로의 최소 비용 (완전 탐색)
function bruteMin(D, s, t, cost) {
  let best = Infinity;
  const go = (u, seen, c) => {
    if (c >= best) return;
    if (u === t) { best = c; return; }
    D.E.forEach(e => { const w = cost(e); if (w === Infinity) return; const v = e.a === u ? e.b : e.b === u ? e.a : null; if (v && !seen.has(v)) { seen.add(v); go(v, seen, c + w); seen.delete(v); } });
  };
  go(s, new Set([s]), 0);
  return best;
}

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b)), `${msg}: ${a} != ${b}`);

// 표본 생성 (모든 검사가 같은 표본을 쓴다)
const r = rng(SEED);
const SAMPLE_LIST = Array.from({length: SAMPLES}, () => {
  const c = randomCampus(r), D = R.buildGraph(c), ids = Object.keys(D.N);
  let s = ids[Math.floor(r() * ids.length)], t = ids[Math.floor(r() * ids.length)];
  if (s === t) t = ids[(ids.indexOf(s) + 1) % ids.length];
  return {c, D, s, t, ti: Math.floor(r() * 3)};
});
const stats = {withRoute: 0, noRoute: 0, blockedShortest: 0, brute: 0};

test(`표본 ${SAMPLES}개 생성 (시드 ${SEED})`, () => {
  assert.strictEqual(SAMPLE_LIST.length, SAMPLES);
});

test('1. 추천 경로에는 통행 불가 구간(경사 8.3% 초과·계단)이 없다', () => {
  for (const {D, s, t, ti} of SAMPLE_LIST) {
    const p = R.recommend(D, s, t, ti);
    if (!p) continue;
    for (const e of p) {
      assert.ok(!e.stairs, '계단 포함');
      assert.ok(e.slope <= R.SLOPE_LIMIT, `경사 ${e.slope}% 포함`);
    }
    assert.strictEqual(R.summarize(p, ti).bad, 0);
  }
});

test('2. 통행 가능한 경로가 있으면 반드시 하나를 돌려주고, 없으면 돌려주지 않는다', () => {
  for (const {D, s, t, ti} of SAMPLE_LIST) {
    const exists = reachable(D, s, t, passable), p = R.recommend(D, s, t, ti);
    if (exists) { stats.withRoute++; assert.ok(p && p.length > 0, `${s}→${t} 경로가 있는데 추천 없음`); }
    else { stats.noRoute++; assert.strictEqual(p, null); }
    const sp = R.shortest(D, s, t);
    if (sp && sp.some(e => !passable(e))) stats.blockedShortest++;
  }
  assert.ok(stats.withRoute > 0 && stats.noRoute > 0, '두 경우가 모두 표본에 있어야 함');
});

test('3. 추천 경로는 출발지에서 도착지까지 끊김 없이 이어지고 같은 장소를 두 번 지나지 않는다', () => {
  for (const {D, s, t, ti} of SAMPLE_LIST) {
    const p = R.recommend(D, s, t, ti);
    if (p) walk(p, s, t);
    const sp = R.shortest(D, s, t);
    if (sp) walk(sp, s, t);
  }
});

test('4. 같은 입력에는 같은 결과가 나온다 (반복 실행·데이터 복사본)', () => {
  for (const {c, D, s, t, ti} of SAMPLE_LIST) {
    const a = R.recommend(D, s, t, ti), b = R.recommend(D, s, t, ti);
    const D2 = R.buildGraph(JSON.parse(JSON.stringify(c))), c2 = R.recommend(D2, s, t, ti);
    const ids = p => p && p.map(e => e.i);
    assert.deepStrictEqual(ids(a), ids(b));
    assert.deepStrictEqual(ids(a), ids(c2));
    assert.deepStrictEqual(R.summarize(a, ti), R.summarize(c2, ti));
  }
});

test('5. 구간 입력 순서를 섞어도 추천 경로의 비용은 같다', () => {
  const r2 = rng(SEED + 1);
  for (const {c, D, s, t, ti} of SAMPLE_LIST) {
    const cost = e => R.costRec(e, ti);
    const p = R.recommend(D, s, t, ti);
    const sh = {...c, edges: c.edges.slice().sort(() => r2() - 0.5)};
    const q = R.recommend(R.buildGraph(sh), s, t, ti);
    assert.strictEqual(!!p, !!q);
    if (p) near(pathCost(p, cost), pathCost(q, cost), '순서에 따라 비용이 달라짐');
  }
});

test('6. 추천 경로는 통행 가능한 모든 경로 중 비용이 가장 낮다 (노드 8개 이하 완전 탐색 대조)', () => {
  for (const {D, s, t, ti} of SAMPLE_LIST) {
    if (Object.keys(D.N).length > 8) continue;
    stats.brute++;
    const cost = e => R.costRec(e, ti), p = R.recommend(D, s, t, ti), best = bruteMin(D, s, t, cost);
    if (best === Infinity) assert.strictEqual(p, null);
    else near(pathCost(p, cost), best, '최소 비용 아님');
  }
  assert.ok(stats.brute >= 300, `완전 탐색 대조 표본 부족 (${stats.brute})`);
});

test('7. 그늘이 많아지면 추천에서 밀려나지 않는다 (추천 경로 구간의 그늘을 늘려도 여전히 최적)', () => {
  for (const {c, D, s, t, ti} of SAMPLE_LIST) {
    const p = R.recommend(D, s, t, ti);
    if (!p) continue;
    const on = new Set(p.map(e => e.i));
    const c2 = {...c, edges: c.edges.map((e, i) => { if (!on.has(i)) return e; const x = e.slice(); x[6] = e[6].slice(); x[6][ti] = Math.min(1, e[6][ti] + 0.3); return x; })};
    const D2 = R.buildGraph(c2), cost2 = e => R.costRec(e, ti);
    const q = R.recommend(D2, s, t, ti);
    near(pathCost(q, cost2), pathCost(p.map(e => D2.E[e.i]), cost2), '그늘을 늘린 경로가 밀려남');
    assert.ok(pathCost(q, cost2) <= pathCost(p, e => R.costRec(e, ti)) + 1e-9, '그늘을 늘렸는데 비용이 올라감');
  }
});

test('8. 다른 조건이 같으면 그늘이 많은 길을 고른다 (두 갈래 길 표본)', () => {
  const r3 = rng(SEED + 2);
  for (let k = 0; k < SAMPLES; k++) {
    const ti = Math.floor(r3() * 3), slope = +(r3() * 8.3).toFixed(1), lo = +(r3() * 0.8).toFixed(2), hi = +(lo + 0.05 + r3() * (0.95 - lo)).toFixed(2);
    const sh = v => { const a = [r3(), r3(), r3()]; a[ti] = v; return a; };
    // A→B 를 위(U)·아래(L) 두 갈래로 잇고, 두 갈래는 길이·경사·둔턱·진동이 같다. 그늘만 다르다.
    const hiUp = r3() < 0.5;
    const c = {scale: 0.5, nodes: [['A', 'A', 0, 300], ['U', 'U', 400, 0], ['L', 'L', 400, 600], ['B', 'B', 800, 300]],
      edges: [['A', 'U', slope, 1, 1.2, '', sh(hiUp ? hi : lo)], ['U', 'B', slope, 1, 1.2, '', sh(hiUp ? hi : lo)], ['A', 'L', slope, 1, 1.2, '', sh(hiUp ? lo : hi)], ['L', 'B', slope, 1, 1.2, '', sh(hiUp ? lo : hi)]]};
    const p = R.recommend(R.buildGraph(c), 'A', 'B', ti);
    const via = p[0].a === 'A' ? p[0].b : p[0].a;
    assert.strictEqual(via, hiUp ? 'U' : 'L', `그늘 ${hi} 길 대신 ${lo} 길을 고름`);
  }
});

test('9. 경사 경계값: 8.3% 는 통행 가능(주의), 8.3% 를 조금이라도 넘거나 계단이면 통행 불가', () => {
  const e = (slope, stairs) => ({slope, stairs: !!stairs});
  assert.strictEqual(R.grade(e(8.3)), 'warn');
  assert.strictEqual(R.grade(e(8.31)), 'bad');
  assert.strictEqual(R.grade(e(5)), 'ok');
  assert.strictEqual(R.grade(e(5.01)), 'warn');
  assert.strictEqual(R.grade(e(0, 1)), 'bad');
  assert.strictEqual(R.costRec({slope: 8.31, stairs: false, len: 10, shade: [1, 1, 1], bumps: 0, vib: 0}, 1), Infinity);
});

test('10. 시연 캠퍼스(한남대·건국대) 모든 출발/도착·시간대에서 1~3번 성질이 지켜진다', () => {
  let n = 0;
  for (const c of Object.values(R.CAMPUS)) {
    const D = R.buildGraph(c), ids = Object.keys(D.N);
    for (const s of ids) for (const t of ids) for (let ti = 0; ti < 3; ti++) {
      if (s === t) continue;
      n++;
      const p = R.recommend(D, s, t, ti);
      assert.strictEqual(!!p, reachable(D, s, t, passable));
      if (p) { walk(p, s, t); assert.ok(p.every(passable)); }
    }
  }
  assert.strictEqual(n, 2 * 8 * 7 * 3);
});

test.after(() => {
  console.log(`# samples ${SAMPLES} (seed ${SEED}) · 통행 가능 경로 있음 ${stats.withRoute} · 없음 ${stats.noRoute} · 최단 경로가 통행 불가 구간을 지나는 표본 ${stats.blockedShortest} · 완전 탐색 대조 ${stats.brute}`);
});
