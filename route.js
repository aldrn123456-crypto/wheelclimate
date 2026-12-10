// WheelClimate 경로 추천 로직 (화면 코드와 분리한 모듈)
// - 브라우저: <script src="route.js"> 로 불러오면 window.WheelRoute 로 쓴다.
// - Node: require('./route.js') 로 불러와 자동 테스트에 쓴다.
// 규칙: WheelSense 측정값 기준으로 경사 8.3%(1/12) 초과 또는 계단 구간은 '통행 불가'로 먼저 제외하고,
//       남은 구간 중 거리·경사·그늘·둔턱·진동을 합친 비용이 가장 낮은(그늘이 많을수록 유리한) 경로를 고른다.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.WheelRoute = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SLOPE_LIMIT = 8.3; // 장애인등편의법 시행규칙 경사로 기울기 1/12
  const SLOPE_WARN = 5;

  // 캠퍼스 데이터: nodes = [id, 이름, x, y], edges = [a, b, 경사%, 둔턱 수, 진동 RMS, 노면, [09시,12시,15시 그늘 비율], 계단 여부]
  const CAMPUS = {
    hannam: {name: '한남대', scale: .55,
      hills: [[640, 200, 170], [640, 200, 120], [640, 200, 70], [300, 140, 110], [300, 140, 60]],
      blds: [[290, 385, 80, 52], [470, 290, 96, 60], [250, 205, 96, 58], [660, 195, 90, 62], [780, 75, 84, 58], [740, 425, 90, 58]],
      nodes: [['gate', '정문', 120, 520], ['main', '본관', 330, 420], ['lib', '중앙도서관', 520, 330], ['stu', '학생회관', 300, 250], ['eng', '공과대학', 700, 240], ['dorm', '기숙사', 820, 120], ['gym', '체육관', 780, 460], ['plaza', '중앙광장', 480, 470]],
      edges: [['gate', 'plaza', 2.1, 1, 1.2, '아스팔트', [.3, .2, .3]], ['gate', 'main', 6.4, 2, 1.8, '보도블록', [.6, .3, .5]], ['main', 'plaza', 3.0, 0, 1.1, '보도블록', [.5, .2, .4]], ['main', 'stu', 9.8, 1, 2.0, '보도블록', [.7, .4, .6]], ['plaza', 'lib', 4.2, 1, 1.3, '아스팔트', [.3, .15, .5]], ['lib', 'stu', 3.5, 2, 2.4, '보도블록', [.8, .5, .4]], ['lib', 'eng', 10.5, 0, 1.5, '아스팔트', [.2, .1, .4]], ['plaza', 'gym', 2.8, 1, 1.0, '가로수길', [.5, .4, .3]], ['gym', 'eng', 6.9, 0, 1.4, '가로수길', [.6, .45, .7]], ['eng', 'dorm', 7.6, 3, 2.6, '보도블록', [.6, .5, .5]], ['stu', 'dorm', 12.0, 0, 1.9, '계단', [.8, .6, .7], 1], ['lib', 'gym', 5.1, 1, 1.6, '보도블록', [.7, .5, .6]]]},
    konkuk: {name: '건국대', scale: .6,
      water: 'M380,250 C430,190 590,190 640,250 C690,320 620,400 520,400 C410,400 340,320 380,250Z',
      hills: [[860, 140, 110], [860, 140, 60], [150, 120, 80]],
      blds: [[210, 380, 90, 54], [255, 175, 100, 60], [475, 430, 92, 56], [715, 410, 96, 60], [815, 125, 86, 58], [655, 75, 96, 56]],
      nodes: [['gate', '정문', 120, 560], ['mill', '새천년관', 260, 420], ['lib', '상허기념도서관', 300, 220], ['stu', '학생회관', 520, 470], ['eng', '공학관', 760, 450], ['dorm', '기숙사', 860, 170], ['art', '예술디자인대학', 700, 120], ['lake', '일감호 북측', 520, 150]],
      edges: [['gate', 'mill', 2.4, 1, 1.2, '보도블록', [.5, .3, .4]], ['gate', 'stu', 1.6, 2, 1.4, '아스팔트', [.15, .05, .2]], ['mill', 'lib', 3.8, 1, 1.3, '보도블록', [.6, .4, .5]], ['mill', 'stu', 2.2, 0, 1.0, '아스팔트', [.3, .15, .5]], ['stu', 'eng', 1.9, 1, 1.1, '아스팔트', [.2, .1, .6]], ['lib', 'lake', 2.9, 0, 1.5, '데크', [.7, .6, .4]], ['lake', 'art', 4.4, 1, 1.7, '보도블록', [.65, .5, .3]], ['art', 'dorm', 9.4, 2, 2.2, '보도블록', [.5, .3, .6]], ['eng', 'dorm', 6.2, 1, 1.6, '아스팔트', [.2, .1, .5]], ['eng', 'art', 8.9, 0, 1.8, '보도블록', [.4, .3, .4], 1], ['stu', 'lake', 3.1, 3, 2.8, '데크', [.2, .1, .15]]]}
  };

  const TIMES = ['09:00', '12:00', '15:00'];
  const HEAT = [.4, 1, .8]; // 시간대별 더위 가중치

  // 구간 등급: 계단이거나 경사 8.3% 초과면 통행 불가
  const grade = e => e.stairs || e.slope > SLOPE_LIMIT ? 'bad' : e.slope > SLOPE_WARN ? 'warn' : 'ok';

  function buildGraph(c) {
    const N = {};
    c.nodes.forEach(([id, n, x, y]) => N[id] = {id, n, x, y});
    const E = c.edges.map(([a, b, slope, bumps, vib, surf, shade, stairs], i) => ({i, a, b, slope, bumps, vib, surf, shade, stairs: !!stairs, len: Math.round(Math.hypot(N[a].x - N[b].x, N[a].y - N[b].y) * c.scale)}));
    return {c, N, E};
  }

  // 무방향 그래프 다익스트라. cost 가 Infinity 인 구간은 쓰지 않는다. 경로가 없으면 null.
  function dijkstra(D, s, t, cost) {
    const dist = {}, prev = {}, Q = new Set(Object.keys(D.N));
    Q.forEach(k => dist[k] = Infinity);
    dist[s] = 0;
    while (Q.size) {
      let u = null;
      Q.forEach(k => { if (u === null || dist[k] < dist[u]) u = k; });
      if (dist[u] === Infinity) break;
      Q.delete(u);
      if (u === t) break;
      D.E.forEach(e => {
        const v = e.a === u ? e.b : e.b === u ? e.a : null;
        if (!v || !Q.has(v)) return;
        const w = cost(e);
        if (w === Infinity) return;
        if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = {u, e}; }
      });
    }
    const p = [];
    let k = t;
    while (prev[k]) { p.unshift(prev[k].e); k = prev[k].u; }
    return dist[t] === Infinity ? null : p;
  }

  const costShort = e => e.len;
  // 추천 비용: 통행 불가는 제외(Infinity), 그늘이 적을수록·덥고·경사·둔턱·진동이 클수록 비싸다.
  const costRec = (e, ti) => grade(e) === 'bad' ? Infinity : e.len * (1 + Math.max(0, e.slope - 2) * .25 + (1 - e.shade[ti]) * HEAT[ti] * .8) + e.bumps * 25 + e.vib * 10;

  const shortest = (D, s, t) => dijkstra(D, s, t, costShort);
  const recommend = (D, s, t, ti) => dijkstra(D, s, t, e => costRec(e, ti));

  function summarize(p, ti) {
    if (!p || !p.length) return null;
    const len = p.reduce((s, e) => s + e.len, 0);
    return {len, max: Math.max(...p.map(e => e.stairs ? 99 : e.slope)), bumps: p.reduce((s, e) => s + e.bumps, 0), shade: Math.round(p.reduce((s, e) => s + e.len * e.shade[ti], 0) / len * 100), min: (len / 0.8 / 60).toFixed(1), bad: p.filter(e => grade(e) === 'bad').length};
  }

  return {SLOPE_LIMIT, SLOPE_WARN, CAMPUS, TIMES, HEAT, grade, buildGraph, dijkstra, costShort, costRec, shortest, recommend, summarize};
});
