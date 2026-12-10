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
      : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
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

test('지도 색 일관성: 추천 경로 띠가 등급 색 선을 덮지 않고, 범례와 같은 색이다 (384개 상태 전수)', async () => {
  const { ctx, page, problems } = await open({ width: 1440, height: 900 });
  const r = await page.evaluate(() => {
    const $ = id => document.getElementById(id);
    const legend = [...document.querySelectorAll('.ws-leg span')].find(s => s.textContent.includes('추천 경로')).querySelector('i');
    const legendColor = getComputedStyle(legend).backgroundColor;
    let n = 0, covered = 0, translucent = 0, bandColors = new Set(), gradeColors = {};
    for (const k of [...$('ws-tabs').querySelectorAll('button')].map(b => b.dataset.k)) {
      $('ws-tabs').querySelector(`[data-k="${k}"]`).click();
      for (const t of [0, 1, 2]) {
        $('ws-time').querySelector(`[data-t="${t}"]`).click();
        const ids = [...$('ws-from').options].map(o => o.value);
        for (const f of ids) for (const to of ids) {
          $('ws-from').value = f; $('ws-to').value = to; $('ws-to').dispatchEvent(new Event('change')); n++;
          const els = [...$('ws-svg').children];
          const isGrade = e => /var\(--ws-(ok|warn|bad)\)/.test(e.getAttribute('stroke') || '');
          const first = els.findIndex(isGrade);
          const bands = els.filter(e => /ws-route-band/.test(e.getAttribute('stroke') || ''));
          if (els.slice(first).some(e => bands.includes(e))) covered++;
          if (els.some(e => e.hasAttribute('stroke-opacity') || (e.getAttribute('opacity') && e.tagName === 'line'))) translucent++;
          bands.forEach(e => bandColors.add(getComputedStyle(e).stroke));
          els.filter(isGrade).forEach(e => { const g = e.getAttribute('stroke'); (gradeColors[g] ??= new Set()).add(getComputedStyle(e).stroke); });
        }
      }
    }
    return { n, covered, translucent, legendColor, bandColors: [...bandColors], gradeColors: Object.fromEntries(Object.entries(gradeColors).map(([k, v]) => [k, [...v]])) };
  });
  assert.equal(r.n, 384);
  assert.equal(r.covered, 0, '추천 경로 띠가 등급 색 선 위에 그려진 상태 수');
  assert.equal(r.translucent, 0, '반투명 선이 있는 상태 수');
  assert.deepEqual(r.bandColors, [r.legendColor], '지도 띠 색 = 범례 색');
  for (const [g, cs] of Object.entries(r.gradeColors)) assert.equal(cs.length, 1, g + ' 색이 한 가지');
  summary.push(`- 지도 색 일관성 384개 상태: 띠가 등급 선을 덮은 상태 0, 띠 색 ${r.bandColors[0]} = 범례 색`);
  assert.deepEqual(problems, []);
  await ctx.close();
});
