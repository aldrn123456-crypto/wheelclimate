// 제출용 단일 파일 만들기: index.html 의 <script src="route.js"> 를 route.js 내용으로 바꿔 dist/WheelClimate.html 로 저장
// 실행: npm run build
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, 'route.js'), 'utf8');
const tag = '<script src="route.js"></script>';
if (!html.includes(tag)) throw new Error('index.html 에 route.js 스크립트 태그가 없습니다');
fs.mkdirSync(path.join(__dirname, 'dist'), {recursive: true});
const out = path.join(__dirname, 'dist', 'WheelClimate.html');
let page = html.replace(tag, () => '<script>\n' + js.replace(/<\/script/gi, '<\\/script') + '</script>');
const ttag = '<script src="terrain-data.js"></script>', tfile = path.join(__dirname, 'terrain-data.js');
if (page.includes(ttag) && fs.existsSync(tfile)) page = page.replace(ttag, () => '<script>\n' + fs.readFileSync(tfile, 'utf8').replace(/<\/script/gi, '<\\/script') + '</script>');
// 3D 모형(three.js + 대상작 모형 데이터)은 사이트에서는 지연 로딩, 단일 파일에서는 그 자리에 바로 넣는다
const btag = '<!-- bim-scripts -->', bfiles = ['vendor/three.min.js', 'vendor/OrbitControls.js', 'bim-data.js'].map(f => path.join(__dirname, f));
if (page.includes(btag) && bfiles.every(f => fs.existsSync(f))) page = page.replace(btag, () => bfiles.map(f => '<script>\n' + fs.readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>').join('\n'));
// 이미지(assets/*.webp)는 단일 파일에서 data URI로
page = page.replace(/src="(assets\/[^"]+\.webp)"/g, (m, f) => { const fp = path.join(__dirname, f); return fs.existsSync(fp) ? `src="data:image/webp;base64,${fs.readFileSync(fp).toString('base64')}"` : m; });
fs.writeFileSync(out, page);
console.log('built', path.relative(process.cwd(), out));
