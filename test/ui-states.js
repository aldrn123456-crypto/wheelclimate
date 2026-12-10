// 화면의 경로 비교 표(#ws-rows)와 지도(#ws-svg)를 모든 캠퍼스 × 시간대 × 출발/도착 조합으로 읽어 온다.
// browser.test.js 와 fixture 생성(node test/ui-states.js <html> <out.json>)에서 같이 쓴다.
const crypto = require('crypto');
const h = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function collect(page) {
  const raw = await page.evaluate(() => {
    const $ = id => document.getElementById(id), out = [];
    const campuses = [...$('ws-tabs').querySelectorAll('button')].map(b => b.dataset.k);
    for (const k of campuses) {
      $('ws-tabs').querySelector(`[data-k="${k}"]`).click();
      const times = [...$('ws-time').querySelectorAll('button')].map(b => b.dataset.t);
      for (const t of times) {
        $('ws-time').querySelector(`[data-t="${t}"]`).click();
        const ids = [...$('ws-from').options].map(o => o.value);
        for (const f of ids) for (const to of ids) {
          $('ws-from').value = f; $('ws-to').value = to;
          $('ws-to').dispatchEvent(new Event('change'));
          out.push({k, t, f, to, rows: $('ws-rows').innerHTML, svg: $('ws-svg').innerHTML});
        }
      }
    }
    return out;
  });
  return raw.map(r => ({key: `${r.k}|${r.t}|${r.f}|${r.to}`, rows: r.rows, svg: h(r.svg)}));
}

async function open(file) {
  const { chromium } = require('playwright');
  const path = require('path');
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox']});
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('file://' + path.resolve(file), {waitUntil: 'load'});
  await page.waitForSelector('#ws-rows tr');
  return {browser, page, errors};
}

module.exports = {collect, open};

if (require.main === module) {
  (async () => {
    const [file, out] = process.argv.slice(2);
    const {browser, page, errors} = await open(file);
    const s = await collect(page);
    await browser.close();
    if (errors.length) throw new Error(errors.join('\n'));
    require('fs').writeFileSync(out, JSON.stringify(s, null, 1) + '\n');
    console.log(`${s.length} states -> ${out}`);
  })().catch(e => { console.error(e); process.exit(1); });
}
