// 사용법:
//   node tools/export-png.js 2027-01 "../27년 1월/2027-01_출근버스.png"   → 월간 달력 이미지
//   node tools/export-png.js icons                                       → 앱 아이콘 PNG
// Microsoft Edge(헤드리스)로 그려요. 설정값은 기본값을 써요.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].find((p) => fs.existsSync(p));
if (!EDGE) { console.error('Microsoft Edge를 찾지 못했어요.'); process.exit(1); }

const edge = (args) => execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--allow-file-access-from-files', '--force-device-scale-factor=1', ...args], { maxBuffer: 128 << 20 }).toString();

const arg = process.argv[2];
if (arg === 'icons') {
  // SVG를 캔버스에 원하는 크기로 그려서 PNG로 저장해요
  const svg = fs.readFileSync(path.join(__dirname, '..', 'icons', 'icon.svg'), 'utf8');
  const sizes = [180, 192, 512];
  const tmp = path.join(require('os').tmpdir(), 'crewbus-icons.html');
  fs.writeFileSync(tmp, '<!doctype html><pre id="out"></pre><script>' +
    'const img=new Image();img.onload=()=>{document.getElementById("out").textContent=' + JSON.stringify(sizes) +
    '.map(s=>{const c=document.createElement("canvas");c.width=c.height=s;c.getContext("2d").drawImage(img,0,0,s,s);return c.toDataURL("image/png")}).join("\\n")};' +
    'img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(' + JSON.stringify(svg) + ');</script>');
  const html = edge(['--virtual-time-budget=4000', '--dump-dom', pathToFileURL(tmp).href]);
  const urls = html.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) || [];
  if (urls.length !== sizes.length) { console.error('아이콘을 만들지 못했어요.'); process.exit(1); }
  sizes.forEach((size, i) => {
    const out = path.join(__dirname, '..', 'icons', 'icon-' + size + '.png');
    fs.writeFileSync(out, Buffer.from(urls[i].split(',')[1], 'base64'));
    console.log('만듦:', out);
  });
  fs.unlinkSync(tmp);
} else if (/^\d{4}-\d{2}$/.test(arg || '')) {
  const out = path.resolve(process.argv[3] || arg + '_출근버스.png');
  const url = pathToFileURL(path.join(__dirname, 'export.html')).href + '?month=' + arg;
  const html = edge(['--virtual-time-budget=4000', '--dump-dom', url]);
  const m = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(html);
  if (!m) { console.error('이미지를 만들지 못했어요.'); process.exit(1); }
  fs.writeFileSync(out, Buffer.from(m[1], 'base64'));
  console.log('만듦:', out);
} else {
  console.log('사용법: node tools/export-png.js 2027-01 [저장경로] | icons');
}
