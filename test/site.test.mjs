// WheelClimate 배포본 자동 점검 (npm run test:site).
// GitHub Pages와 같은 하위 경로(/wheelclimate/)로 index.html을 띄우고
//  1) 페이지가 오류 없이 열리는지, 외부 요청 없이 동작하는지
//  2) 샘플/예시 데이터 표시가 남아 있는지
//  3) "예시 구간 보고서 받기" 버튼이 실제로 CSV를 내려받는지 (데스크톱·휴대폰 화면)
//  4) 캠퍼스 데모 경로 비교가 표본 SAMPLES건(기본 1500건, 1000~3000 권장)에서 규칙을 지키는지
// 를 확인한다. 결과 요약은 test/out/summary.md, 화면 캡처는 test/out/*.png 로 남긴다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(here, '..');
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });

const BASE = '/wheelclimate/';
const SAMPLES = Math.min(3000, Math.max(1000, Number(process.env.SAMPLES) || 1500));
const summary = [];

let server, origin, browser;
let knownWarnings = 0;

before(async () => {
  server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (!url.startsWith(BASE)) { res.writeHead(404); return res.end('not found'); }
    let rel = url.slice(BASE.length) || 'index.html';
    const file = path.join(siteDir, rel);
    if (!file.startsWith(siteDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); return res.end('not found');
    }
    const type = file.endsWith('.html') ? 'text/html; charset=utf-8'
      : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.webp') ? 'image/webp' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  // 한글 파일명이 그대로 저장되려면 브라우저가 UTF-8 로캘로 떠야 한다 (로캘이 비어 있으면 Chromium이 "download"로 바꿔 저장).
  browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
});

after(async () => {
  await browser?.close();
  server?.close();
  summary.push(`- 참고: 초안 애니메이션의 SVG pathLength 브라우저 경고 ${knownWarnings}건 (기능 영향 없음, 초안 코드 미수정)`);
  fs.writeFileSync(path.join(outDir, 'summary.md'), summary.join('\n') + '\n');
});

async function open(viewport) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, locale: 'ko-KR' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    // 초안 GSAP 애니메이션이 SVG pathLength 속성을 비운 채로 한 프레임 쓰면서 나는 브라우저 경고.
    // 화면·기능 영향 없음. 초안 코드는 수정하지 않기로 했으므로 건수만 기록한다.
    if (/attribute pathLength: Unexpected end of attribute/.test(m.text())) { knownWarnings++; return; }
    problems.push('console: ' + m.text());
  });
  page.on('request', r => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) problems.push('외부 요청: ' + u);
  });
  page.on('requestfailed', r => { if (!r.url().startsWith('blob:')) problems.push('요청 실패: ' + r.url()); });
  const resp = await page.goto(origin + BASE, { waitUntil: 'load' });
  assert.equal(resp.status(), 200);
  await page.waitForSelector('#ws-rows tr');
  return { ctx, page, problems };
}

test('페이지가 오류 없이 열리고 외부 요청이 없다', async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  assert.match(await page.title(), /WheelClimate/);
  await page.locator('#campus').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, 'campus-desktop.png') });
  assert.deepEqual(problems, []);
  summary.push('- 페이지 열림, 콘솔 오류·외부 요청 0건');
  await ctx.close();
});

test('샘플/예시 데이터 표시가 유지된다', async () => {
  const { ctx, page } = await open({ width: 1440, height: 900 });
  const note = await page.locator('.ws-note', { hasText: '샘플 데이터' }).innerText();
  assert.match(note, /샘플 데이터 기반/);
  assert.match(note, /실측 전 예시/);
  const body = await page.locator('body').innerText();
  assert.match(body, /예시 구간 보고서 받기/);
  summary.push('- 샘플 데이터 안내 문구 확인: "' + note.trim() + '"');
  await ctx.close();
});

for (const [label, viewport] of [['데스크톱 1440px', { width: 1440, height: 900 }], ['휴대폰 390px', { width: 390, height: 844 }]]) {
  test(`예시 구간 보고서 다운로드 (${label})`, async () => {
    const { ctx, page, problems } = await open(viewport);
    const btn = page.locator('#report');
    await btn.scrollIntoViewIfNeeded();
    for (let k = 0; k < 3; k++) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), btn.click()]);
      assert.equal(dl.suggestedFilename(), 'WheelClimate-가상캠퍼스-예시.csv');
      const buf = fs.readFileSync(await dl.path());
      const text = buf.toString('utf8');
      assert.ok(text.startsWith('﻿'), '엑셀 한글용 BOM이 있어야 함');
      const lines = text.replace(/^﻿/, '').split(/\r\n/);
      assert.equal(lines[0], '가상 캠퍼스 실증 예시 데이터');
      assert.equal(lines[1], '구간,조사일,조사 방법,통행 상태,시설 점검 항목');
      assert.equal(lines.length, 4);
      for (const l of lines.slice(1)) assert.equal(l.split(',').length, 5);
      if (k === 0) await dl.saveAs(path.join(outDir, `report-${viewport.width}.csv`));
    }
    const shot = path.join(outDir, `report-button-${viewport.width}.png`);
    await page.screenshot({ path: shot });
    assert.deepEqual(problems, []);
    summary.push(`- 보고서 다운로드 ${label}: 3회 모두 CSV 4줄·BOM 정상`);
    await ctx.close();
  });
}

test(`캠퍼스 경로 비교 표본 ${SAMPLES}건`, async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  await page.locator('#campus').scrollIntoViewIfNeeded();
  const results = await page.evaluate(async (N) => {
    const $ = id => document.getElementById(id);
    let seed = 20261210;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const campuses = [...$('ws-tabs').querySelectorAll('button')].map(b => b.dataset.k);
    const setCampus = k => $('ws-tabs').querySelector(`button[data-k="${k}"]`).click();
    const setTime = t => $('ws-time').querySelector(`button[data-t="${t}"]`).click();
    const setPair = (f, t) => {
      $('ws-from').value = f; $('ws-from').dispatchEvent(new Event('change'));
      $('ws-to').value = t; $('ws-to').dispatchEvent(new Event('change'));
    };
    const read = () => [...$('ws-rows').querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
    const cases = [];
    // 1) 전수: 캠퍼스 × 시각 × 출발 × 도착
    for (const k of campuses) {
      setCampus(k);
      const nodes = [...$('ws-from').options].map(o => o.value);
      for (let t = 0; t < 3; t++) for (const f of nodes) for (const d of nodes) cases.push({ k, t, f, d });
    }
    const exhaustive = cases.length;
    // 2) 무작위 순서 조작 (캠퍼스·시각 전환이 섞인 상태 유지 확인)
    while (cases.length < N) {
      const k = campuses[Math.floor(rnd() * campuses.length)];
      setCampus(k);
      const nodes = [...$('ws-from').options].map(o => o.value);
      cases.push({ k, t: Math.floor(rnd() * 3), f: nodes[Math.floor(rnd() * nodes.length)], d: nodes[Math.floor(rnd() * nodes.length)] });
    }
    const out = [];
    for (const c of cases.slice(0, N)) {
      setCampus(c.k); setTime(c.t); setPair(c.f, c.d);
      out.push({ ...c, rows: read(), pressedTime: $('ws-time').querySelector('[aria-pressed="true"]')?.dataset.t,
        pressedCampus: $('ws-tabs').querySelector('[aria-pressed="true"]')?.dataset.k });
    }
    return { out, campuses, exhaustive };
  }, SAMPLES);

  const num = s => parseFloat(String(s).replace(/[^0-9.]/g, ''));
  let same = 0, routed = 0, detour = 0, shadeGain = 0, avoidedBad = 0, noRoute = 0;
  const fails = [];
  for (const r of results.out) {
    const where = `${r.k} ${['09:00', '12:00', '15:00'][r.t]} ${r.f}→${r.d}`;
    try {
      assert.equal(r.pressedCampus, r.k, '선택한 캠퍼스 표시');
      assert.equal(r.pressedTime, String(r.t), '선택한 시각 표시');
      if (r.f === r.d) {
        assert.equal(r.rows.length, 1); assert.match(r.rows[0][0], /다르게 골라/); same++; continue;
      }
      assert.equal(r.rows.length, 6, '비교 항목 6줄');
      const row = Object.fromEntries(r.rows.map(([n, a, b]) => [n, { a, b }]));
      for (const n of ['거리', '최대 경사', '통행 불가 구간', '둔턱', '그늘 비율', '예상 시간']) assert.ok(row[n], n + ' 줄 존재');
      if (row['거리'].b === '경로 없음') { noRoute++; continue; }
      routed++;
      const shortLen = num(row['거리'].a), recLen = num(row['거리'].b);
      assert.ok(recLen >= shortLen, `추천 거리(${recLen}) >= 최단 거리(${shortLen})`);
      assert.equal(row['통행 불가 구간'].b, '0곳', '추천 경로에 통행 불가 구간 없음');
      assert.ok(num(row['최대 경사'].b) <= 8.3, '추천 경로 최대 경사 8.3% 이하');
      const sh = num(row['그늘 비율'].b);
      assert.ok(sh >= 0 && sh <= 100, '그늘 비율 0~100%');
      assert.ok(Math.abs(num(row['예상 시간'].b) - recLen / 0.8 / 60) < 0.06, '예상 시간 = 거리 / 0.8m/s');
      if (recLen > shortLen) detour++;
      if (sh > num(row['그늘 비율'].a)) shadeGain++;
      if (num(row['통행 불가 구간'].a) > 0) avoidedBad++;
    } catch (e) { fails.push(`${where}: ${e.message}`); }
  }
  summary.push(`- 경로 비교 표본 ${results.out.length}건 (캠퍼스 ${results.campuses.join(', ')} 전수 ${results.exhaustive}건 + 무작위): ` +
    `통과 ${results.out.length - fails.length}건, 실패 ${fails.length}건`);
  summary.push(`  - 경로 계산 ${routed}건 중 최단 경로의 통행 불가 구간을 피한 경우 ${avoidedBad}건, 우회 ${detour}건, 그늘 비율 증가 ${shadeGain}건 · 같은 지점 선택 ${same}건 · 경로 없음 ${noRoute}건`);
  if (fails.length) summary.push('  - 실패 예: ' + fails.slice(0, 5).join(' / '));
  assert.equal(results.out.length, SAMPLES);
  assert.deepEqual(fails, []);
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('지도 색 일관성: 경로는 두 가지 색(추천 실선·최단 점선)만, 범례와 같은 색, 반투명 없음 (384개 상태 전수)', async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  const r = await page.evaluate(() => {
    const $ = id => document.getElementById(id);
    const css = el => getComputedStyle(el).color;
    const legRec = css(document.querySelector('.ws-leg .r')), legShort = css(document.querySelector('.ws-leg .s'));
    let n = 0, translucent = 0, recOverShort = 0, recColors = new Set(), shortColors = new Set(), strokeColors = new Set();
    for (const k of [...$('ws-tabs').querySelectorAll('button')].map(b => b.dataset.k)) {
      $('ws-tabs').querySelector(`[data-k="${k}"]`).click();
      for (const t of [0, 1, 2]) {
        $('ws-time').querySelector(`[data-t="${t}"]`).click();
        const ids = [...$('ws-from').options].map(o => o.value);
        for (const f of ids) for (const to of ids) {
          $('ws-from').value = f; $('ws-to').value = to; $('ws-to').dispatchEvent(new Event('change')); n++;
          const svg = $('ws-svg');
          if (svg.querySelector('[stroke-opacity]')) translucent++;
          const rec = svg.querySelector('g.ws-rec'), sh = svg.querySelector('g.ws-short');
          if (rec.compareDocumentPosition(sh) & Node.DOCUMENT_POSITION_FOLLOWING) recOverShort++;
          if (rec.children.length) recColors.add(getComputedStyle(rec).stroke);
          if (sh.children.length) shortColors.add(getComputedStyle(sh).stroke);
          svg.querySelectorAll('line,path').forEach(e => { const c = getComputedStyle(e).stroke; if (c && c !== 'none' && c !== 'rgba(0, 0, 0, 0)') strokeColors.add(c); });
        }
      }
    }
    return { n, translucent, recOverShort, legRec, legShort, recColors: [...recColors], shortColors: [...shortColors], strokeColors: [...strokeColors] };
  });
  assert.equal(r.n, 384);
  assert.equal(r.translucent, 0, '반투명 선이 있는 상태 수');
  assert.equal(r.recOverShort, 0, '추천 경로가 최단 경로 아래에 그려진 상태 수');
  assert.deepEqual(r.recColors, [r.legRec], '추천 경로 색 = 범례 색');
  assert.deepEqual(r.shortColors, [r.legShort], '최단 경로 색 = 범례 색');
  assert.ok(r.strokeColors.length <= 6, '지도 선 색 수 ' + r.strokeColors.join(' '));
  summary.push(`- 지도 색 일관성 384개 상태: 추천 ${r.recColors[0]}·최단 ${r.shortColors[0]} = 범례 색, 지도 선 색 ${r.strokeColors.length}가지, 반투명 0`);
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('실제 지형 섹션: 두 캠퍼스 보행로·건물·경사 색이 데이터와 일치하고, BIM 모형·출처가 표시된다', async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  const hasData = fs.existsSync(path.join(siteDir, 'terrain-data.js'));
  const body = await page.locator('#terrain').innerText();
  assert.match(body, /혁신파크 아이디어 공모전/);
  assert.match(body, /한남 브릿지 30/);
  assert.equal(await page.locator('#terrain a[href*="XAWhhgoBUY5B4MGGjZRXMP"]').count(), 1, 'BIM 모형 링크');
  if (!hasData) {
    assert.match(body, /준비 중/);
    summary.push('- 지형 섹션: terrain-data.js 없음, 준비 중 안내 표시 확인');
    assert.deepEqual(problems, []); await ctx.close(); return;
  }
  const r = await page.evaluate(() => {
    const T = window.WC_TERRAIN, out = [];
    const cat = (g, st) => g.q ? 'q' : st || g.s > 8.3 ? 'bad' : g.s > 5 ? 'warn' : 'ok';
    for (const btn of [...document.querySelectorAll('#wt-tabs button')].map(b => b.dataset.k)) {
      document.querySelector(`#wt-tabs [data-k="${btn}"]`).click();
      const c = T.campus[btn], svg = document.getElementById('wt-svg');
      const want = c.paths.flatMap(p => p.segs.map(g => cat(g, p.steps)));
      const got = [...svg.querySelectorAll('polyline[class^="wt-"]')].map(e => e.getAttribute('class').slice(3));
      const colors = {};
      svg.querySelectorAll('polyline[class^="wt-"]').forEach(e => { (colors[e.getAttribute('class')] ??= new Set()).add(getComputedStyle(e).stroke); });
      const bb = svg.querySelector('polygon').getBBox(), vb = svg.viewBox.baseVal;
      out.push({ key: btn, name: c.name, pressed: document.querySelector(`#wt-tabs [data-k="${btn}"]`).getAttribute('aria-pressed'),
        segs: want.length, match: JSON.stringify(want) === JSON.stringify(got), bld: svg.querySelectorAll('g[fill="#c4cebb"] polygon').length, nb: c.buildings.length,
        colorsPerClass: Object.values(colors).map(s => s.size), inside: bb.x >= vb.x - 1 && bb.y >= vb.y - 1 && bb.x + bb.width <= vb.x + vb.width + 1 && bb.y + bb.height <= vb.y + vb.height + 1,
        stats: document.getElementById('wt-stats').innerText.replace(/\s+/g, ' '), src: document.getElementById('wt-src').innerText });
    }
    return out;
  });
  assert.ok(r.length >= 1 && r[0].key === 'hannam', '한남대 데이터');
  for (const c of r) {
    assert.equal(c.pressed, 'true');
    assert.ok(c.segs >= 100, `${c.name} 구간 수 ${c.segs}`);
    assert.ok(c.match, `${c.name} 구간별 색 분류가 데이터와 다름`);
    assert.equal(c.bld, c.nb);
    assert.ok(c.colorsPerClass.every(n => n === 1), '분류마다 한 가지 색');
    assert.ok(c.inside, `${c.name} 캠퍼스 경계가 지도 범위를 벗어남`);
    assert.match(c.stats, /km/);
    assert.match(c.src, /OpenStreetMap/);
    assert.match(c.src, /WheelSense 실측으로 보정/);
    summary.push(`- 지형 ${c.name}: 구간 ${c.segs}개 색 분류 일치, 건물 ${c.bld}개, ${c.stats}`);
  }
  await page.locator('#terrain').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(outDir, 'terrain-desktop.png') });
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('대상작 3D 모형: 모형 건물과 OSM 건물 위치가 실제로 겹친다 (저장된 이동량 재계산)', () => {
  const read = (f, k) => { const s = fs.readFileSync(path.join(siteDir, f), 'utf8'); return JSON.parse(s.slice(s.indexOf('=') + 1).trim().replace(/;$/, '')); };
  const B = read('bim-data.js'), T = read('terrain-data.js'), h = T.campus.hannam, [dx, dy] = B.align.hannam;
  const cen = p => { let a = 0, x = 0, y = 0; p.forEach((q, i) => { const r = p[(i + 1) % p.length], c = q[0] * r[1] - r[0] * q[1]; a += c; x += (q[0] + r[0]) * c; y += (q[1] + r[1]) * c; }); return [x / (3 * a), y / (3 * a)]; };
  const theirs = B.buildings.map(b => b.c);
  let hit = 0;
  for (const b of h.buildings) {
    const [x, y] = cen(b.p), X = x + dx, Y = -y + dy;
    if (theirs.some(c => Math.hypot(c[0] - X, c[1] - Y) < 8)) hit++;
  }
  assert.ok(hit / h.buildings.length >= 0.9, `정합 ${hit}/${h.buildings.length}`);
  assert.ok(B.buildings.length >= 300);
  summary.push(`- 대상작 모형 정합: 한남대 OSM 건물 ${hit}/${h.buildings.length}개가 모형 건물과 8 m 안에서 겹침, 모형 건물 ${B.buildings.length}개`);
});

for (const [label, viewport] of [['데스크톱 1440px', { width: 1440, height: 900 }], ['휴대폰 390px', { width: 390, height: 844 }]]) {
  test(`대상작 3D 모형 섹션이 그려지고 시점 전환이 된다 (${label})`, async () => {
    const { ctx, page, problems } = await open(viewport);
    await page.locator('#bim').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__wcBim && window.__wcBim.ready, null, { timeout: 30000 });
    const st = await page.evaluate(() => ({ ...window.__wcBim, hannamSegs: window.WC_TERRAIN.campus.hannam.paths.reduce((a, p) => a + p.segs.length, 0) }));
    assert.ok(st.buildings >= 300, '모형 건물 수');
    assert.equal(st.segs, st.hannamSegs, '한남대 경사 구간을 전부 얹어야 함');
    assert.ok(st.hubParts >= 20, '혁신허브 매스');
    const shots = [];
    for (const v of ['hub', 'top', 'all']) {
      await page.click(`#wb-views [data-v="${v}"]`);
      await page.waitForTimeout(900);
      assert.equal(await page.evaluate(() => window.__wcBim.view), v);
      assert.equal(await page.locator(`#wb-views [data-v="${v}"]`).getAttribute('aria-pressed'), 'true');
      const buf = await page.locator('#wb-view canvas').screenshot();
      shots.push(buf.length);
      if (v === 'hub') await page.screenshot({ path: path.join(outDir, `bim-${viewport.width}.png`) });
    }
    assert.ok(shots.every(n => n > 20000), '3D 화면이 비어 있음 ' + shots.join(','));
    assert.match(await page.locator('#wb-src').innerText(), /한남 브릿지 30/);
    assert.deepEqual(problems, []);
    summary.push(`- 3D 모형 ${label}: 모형 건물 ${st.buildings}개 + 혁신허브 매스 + 한남대 경사 구간 ${st.segs}개, 시점 3종 전환 확인`);
    await ctx.close();
  });
}

for (const [label, viewport] of [['데스크톱 1440px', { width: 1440, height: 900 }], ['휴대폰 390px', { width: 390, height: 844 }]]) {
  test(`첫 화면에 '가상 데이터' 예시 추천 경로가 바로 보인다 (${label})`, async () => {
    const { ctx, page, problems } = await open(viewport);
    const card = page.locator('#wq');
    await card.waitFor({ state: 'visible' });
    const r = await page.evaluate(() => {
      const el = document.getElementById('wq'), b = el.getBoundingClientRect(), R = window.WheelRoute, D = R.buildGraph(R.CAMPUS.hannam);
      const rec = R.summarize(R.recommend(D, 'gate', 'dorm', 1), 1), sh = R.summarize(R.shortest(D, 'gate', 'dorm'), 1);
      return { inView: b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth, opacity: +getComputedStyle(el).opacity, rec, sh, data: { ...el.dataset },
        recLines: el.querySelectorAll('g.wq-rec line').length, text: el.innerText };
    });
    assert.ok(r.inView, '카드가 첫 화면 안에 있어야 함');
    assert.equal(r.opacity, 1);
    assert.match(r.text, /가상 데이터/);
    assert.equal(+r.data.rec, r.rec.len); assert.equal(+r.data.short, r.sh.len);
    assert.equal(r.rec.bad, 0, '추천 경로에 통행 불가 없음');
    assert.ok(r.sh.bad > 0 && r.rec.len > r.sh.len, '최단 경로는 통행 불가가 있어 추천과 달라야 함');
    assert.ok(r.recLines > 0);
    await page.screenshot({ path: path.join(outDir, `first-${viewport.width}.png`) });
    await page.evaluate(() => window.scrollTo(0, innerHeight));
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => document.getElementById('wq').classList.contains('off')), true, '스크롤하면 카드가 사라짐');
    assert.deepEqual(problems, []);
    summary.push(`- 첫 화면 예시 경로 ${label}: 추천 ${r.rec.len} m(최대 ${r.rec.max}%) vs 최단 ${r.sh.len} m(통행 불가 ${r.sh.bad}곳), 가상 데이터 표시`);
    await ctx.close();
  });
}

test('다음 단계 섹션: 서울 앱 화면과 링크', async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  await page.locator('#next').scrollIntoViewIfNeeded();
  const img = page.locator('#next img');
  await img.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => { const i = document.querySelector('#next img'); return i.complete && i.naturalWidth > 0; });
  const hrefs = await page.locator('#next .wn-links a').evaluateAll(as => as.map(a => a.href));
  assert.deepEqual(hrefs, ['https://asvf.vercel.app/', 'https://github.com/s6xybr8in/wheel_climate']);
  assert.equal(await page.locator('nav a[href="#next"]').count(), 1);
  assert.deepEqual(problems, []);
  summary.push('- 다음 단계 섹션: 서울 앱 화면·링크 2개 확인');
  await ctx.close();
});

test('원격 측정 섹션: 추정 vs 원격 측정 표·막대가 데이터와 일치하고 "현장 실측 아님" 표시가 있다', async () => {
  const D = (() => { const s = fs.readFileSync(path.join(siteDir, 'measure-data.js'), 'utf8'); return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); })();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { ctx, page, problems } = await open(viewport);
    await page.locator('#measure').scrollIntoViewIfNeeded();
    const st = await page.evaluate(() => ({ ...window.__wcMeasure, rows: document.querySelectorAll('#wm-table tbody tr').length,
      text: document.getElementById('measure').innerText,
      vals: [...document.querySelectorAll('#wm-svg rect')].map(r => [r.dataset.k, +r.dataset.v]),
      overflow: document.getElementById('measure').scrollWidth > document.documentElement.clientWidth }));
    assert.equal(st.rows, D.rows.length);
    assert.equal(st.bars, D.rows.length * 3);
    assert.equal(st.errs, D.rows.length);
    const want = D.rows.flatMap(r => [['site', r.site_dem_pct], ['cop', r.copernicus_pct], ['rem', r.remote_pct]]);
    assert.deepEqual(st.vals, want, '막대 값 = 데이터');
    assert.match(st.text, /현장 실측 아님/);
    assert.match(st.text, /로드뷰/);
    for (const r of D.rows) assert.ok(r.remote_unc_pct > 0 && r.remote_unc_pct < 5, `${r.id} 불확도 범위`);
    assert.equal(st.overflow, false, '가로 넘침 없음');
    assert.deepEqual(problems, []);
    await page.locator('#measure').screenshot({ path: path.join(outDir, `measure-${viewport.width}.png`) });
    await ctx.close();
  }
  summary.push(`- 원격 측정 섹션: ${D.rows.length}개 구간, 추정-원격 최대 차이 ${Math.max(...D.rows.map(r => r.site_dem_pct - r.remote_pct)).toFixed(1)}%p, 데스크톱·휴대폰 표시 확인`);
});
