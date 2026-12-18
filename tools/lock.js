// 스케줄 잠금 도구 (PC 전용)
//   node tools/lock.js set-password   비밀번호를 정하고 바로 잠가요 (터미널에서 직접 입력)
//   node tools/lock.js encrypt        저장된 열쇠로 스케줄을 다시 잠가요 (매달 업데이트 때)
//   node tools/lock.js check          잠긴 파일이 열쇠로 잘 열리는지 확인해요 (들어있는 달만 보여줘요)
//
// 원본(../스케줄원본/schedule.js, bus.js)과 열쇠(../스케줄원본/잠금키.json)는 저장소 밖에 있어서 인터넷에 올라가지 않아요.
// 비밀번호 자체는 어디에도 저장하지 않아요. 열쇠 파일은 비밀번호로 만든 열쇠라서 남에게 주면 안 돼요.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const PRIVATE = path.join(ROOT, '..', '스케줄원본');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const KEY_FILE = path.resolve(opt('key', path.join(PRIVATE, '잠금키.json')));
const OUT = path.resolve(opt('out', path.join(ROOT, 'data', 'schedule.enc.js')));
const ITER = 600000;

function fail(msg) { console.error('\n' + msg); process.exit(1); }

function askHidden(question) {
  return new Promise((resolve) => {
    if (process.env.CREWBUS_PASS) { resolve(process.env.CREWBUS_PASS); return; }
    const stdin = process.stdin;
    if (!stdin.isTTY) fail('터미널에서 직접 실행해 주세요.');
    process.stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let s = '';
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData);
          process.stdout.write('\n'); resolve(s); return;
        }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (c === '\u007f' || c === '\b') { if (s.length) { s = s.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        s += c; process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

function loadPlain() {
  const sandbox = { window: {} };
  for (const f of ['bus.js', 'schedule.js']) {
    const p = path.join(PRIVATE, f);
    if (!fs.existsSync(p)) fail('원본 파일이 없어요: ' + p);
    vm.runInNewContext(fs.readFileSync(p, 'utf8'), sandbox, { filename: p });
  }
  return { schedules: sandbox.window.SCHEDULES, bus: sandbox.window.BUS_DEFAULT };
}

function readKey() {
  if (!fs.existsSync(KEY_FILE)) fail('열쇠 파일이 없어요. 먼저 "node tools/lock.js set-password" 를 실행해 주세요.');
  return JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
}

function encrypt() {
  const k = readKey();
  const plain = loadPlain();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(k.key, 'base64'), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(plain), 'utf8'), c.final(), c.getAuthTag()]);
  const lock = { v: 1, iter: k.iter, salt: k.salt, iv: iv.toString('base64'), data: ct.toString('base64') };
  fs.writeFileSync(OUT, '// 비밀번호로 잠긴 스케줄이에요. 원본은 이 저장소에 없어요.\nwindow.SCHEDULE_LOCK = ' + JSON.stringify(lock) + ';\n');
  console.log('잠금 완료: ' + Object.keys(plain.schedules).sort().join(', ') + ' → ' + path.relative(ROOT, OUT));
}

function check() {
  const k = readKey();
  const src = fs.readFileSync(OUT, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const L = sandbox.window.SCHEDULE_LOCK;
  if (L.salt !== k.salt) fail('잠긴 파일과 열쇠가 맞지 않아요. "node tools/lock.js encrypt" 로 다시 잠가주세요.');
  const buf = Buffer.from(L.data, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(k.key, 'base64'), Buffer.from(L.iv, 'base64'));
  d.setAuthTag(buf.subarray(buf.length - 16));
  const data = JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8'));
  console.log('열림 확인: ' + Object.keys(data.schedules).sort().join(', ') + ' (버스 시간표 ' + data.bus.outbound.times.length + '회)');
}

async function setPassword() {
  console.log('아이폰 앱을 열 때 쓸 비밀번호를 정해요. 입력한 글자는 * 로 보여요.');
  const p1 = await askHidden('새 비밀번호 (6자 이상): ');
  if (p1.length < 6) fail('6자 이상으로 정해주세요.');
  const p2 = process.env.CREWBUS_PASS ? p1 : await askHidden('한 번 더 입력: ');
  if (p1 !== p2) fail('두 번 입력한 비밀번호가 달라요. 다시 실행해 주세요.');
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(p1.normalize('NFC'), salt, ITER, 32, 'sha256');
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, JSON.stringify({ v: 1, iter: ITER, salt: salt.toString('base64'), key: key.toString('base64') }, null, 2));
  console.log('열쇠 저장: ' + KEY_FILE);
  encrypt();
  check();
  console.log('\n끝났어요. 이 창은 닫아도 돼요.');
}

const cmd = args[0];
if (cmd === 'set-password') setPassword();
else if (cmd === 'encrypt') encrypt();
else if (cmd === 'check') check();
else console.log('사용법: node tools/lock.js set-password | encrypt | check');
