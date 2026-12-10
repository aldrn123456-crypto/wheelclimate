// 화면 동작이 그대로인지 검사: 로직 분리 전 원본 화면에서 기록한 384개 상태(캠퍼스 2 × 시간대 3 × 출발 8 × 도착 8)의
// 경로 비교 표와 지도 그림을 index.html(분리본)·dist/WheelClimate.html(제출용 단일 파일)과 대조한다. 실행: npm run test:browser
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const {collect, open} = require('./ui-states.js');
const expected = require('./fixtures/ui-snapshot.json');

for (const file of ['index.html', 'dist/WheelClimate.html']) {
  test(`${file}: 원본 화면과 384개 상태가 모두 같다`, {timeout: 120000}, async () => {
    const {browser, page, errors} = await open(path.join(__dirname, '..', file));
    try {
      const got = await collect(page);
      assert.deepStrictEqual(errors, [], '페이지 오류');
      assert.strictEqual(got.length, expected.length);
      got.forEach((g, i) => assert.deepStrictEqual(g, expected[i], `다른 상태: ${expected[i].key}`));
    } finally { await browser.close(); }
  });
}
