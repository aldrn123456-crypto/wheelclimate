# WheelClimate 캠퍼스 데모

**데모 주소: https://aldrn123456-crypto.github.io/wheelclimate/** · 캠퍼스 데모 바로가기: https://aldrn123456-crypto.github.io/wheelclimate/#campus

> 지도와 구간 수치는 실측 전 **샘플(예시) 데이터**입니다.

휠체어 이용자를 위한 그늘·접근성 경로 데모(ASVF 2027 제출용)입니다. 경로 추천 로직을 화면 코드에서 떼어 `route.js` 로 분리했고, GitHub Actions에서 무작위 표본으로 매번 검증합니다.

## 추천 규칙 (`route.js`)

1. WheelSense 측정값 기준으로 **경사 8.3%(1/12) 초과** 또는 **계단** 구간은 통행 불가로 먼저 뺍니다.
2. 남은 구간에서 `길이 × (1 + 경사 가중 + (1 − 그늘 비율) × 시간대 더위 × 0.8) + 둔턱 × 25 + 진동 × 10` 비용이 가장 낮은 경로를 고릅니다. 그늘이 많을수록 유리합니다.

## 파일

| 파일 | 내용 |
|---|---|
| `index.html` | 데모 화면. `route.js` 를 불러와 씁니다 (같은 폴더에서 열기). |
| `route.js` | 경로 추천 로직 (브라우저 `window.WheelRoute`, Node `require`) |
| `build.js` | `route.js` 를 넣은 제출용 단일 파일 `dist/WheelClimate.html` 생성 |
| `test/route.test.js` | 무작위 표본 1000~3000개 성질 검사 |
| `test/browser.test.js` | 분리 전 원본 화면 384개 상태와 비교해 화면 동작이 그대로인지 검사 |

## 실행

```bash
npm test                    # 표본 2000개 (SAMPLES=1000~3000, SEED 로 바꿀 수 있음)
npm install && npx playwright install chromium
npm run test:browser        # 단일 파일 빌드 후 화면 대조
```

Actions(`.github/workflows/pages.yml`)는 표본 1000·2000·3000개를 각각 다른 시드로 돌리고, 화면 대조와 배포본 점검(`npm run test:site`: 샘플 표시, "예시 구간 보고서 받기" CSV 다운로드, 경로 비교 1500건)을 통과하면 `main`에서 GitHub Pages로 배포합니다. 제출용 단일 HTML은 Artifacts로 받을 수 있습니다.
