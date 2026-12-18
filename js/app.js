// 화면: 다음 출근, 달력, 일정 카드, 설정, 이미지 저장, 캘린더 내보내기
(function () {
  'use strict';
  const C = window.CrewBus;
  let B = null;                 // 버스 시간표 (잠금을 푼 뒤에 채워져요)
  const LS_SET = 'crewbus.settings.v1';
  const LS_BOOK = 'crewbus.booked.v1';
  const LS_KEY = 'crewbus.key.v1';
  const $ = (id) => document.getElementById(id);
  const t = C.absTime;

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 */ } };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let settings = C.merged(load(LS_SET, {}));
  let booked = load(LS_BOOK, {});
  let months = [];
  let cur = '';

  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  const STEPPERS = [
    { key: 'arriveBefore', label: 'T2 도착 여유', hint: '쇼업 몇 분 전에 인천공항 T2에 도착할지', min: 0, max: 300, accent: true },
    { key: 'showUpBefore', label: '쇼업 시간', hint: '비행기 출발 몇 분 전이 쇼업인지', min: 30, max: 300 },
    { key: 'busNormal', label: '버스 소요 · 평소', hint: () => B.outbound.from + ' ↔ 인천공항 T2', min: 30, max: 240 },
    { key: 'busRush', label: '버스 소요 · 출퇴근', hint: '아래 출퇴근 시간대에 출발하는 버스', min: 30, max: 240 },
    { key: 'returnAfter', label: '귀가 버스 여유', hint: '착륙 후 몇 분 뒤 버스부터 추천할지', min: 0, max: 240 },
    { key: 'alarmBefore', label: '캘린더 알림', hint: '출근 버스 출발 몇 분 전에 알림이 울릴지', min: 0, max: 600 }
  ];

  function initialMonth() {
    const today = C.absDate(C.nowAbs()).slice(0, 7);
    if (months.includes(today)) return today;
    return months.find((m) => m > today) || months[months.length - 1] || today;
  }

  // ---------- 그리기 ----------
  function renderAll() {
    renderHeader();
    renderNext();
    const model = C.monthModel(cur, settings);
    renderCalendar(model);
    renderList(model);
    const sched = model.sched;
    $('foot').textContent = (sched ? '스케줄: ' + sched.source + ' · ' : '') +
      '버스 시간표 ' + B.updated + ' 기준 · 실제 시각은 버스타고에서 다시 확인하세요.';
  }

  function renderHeader() {
    const [y, m] = cur.split('-').map(Number);
    $('monthTitle').textContent = y + '년 ' + m + '월';
    const i = months.indexOf(cur);
    $('prevMonth').disabled = i <= 0;
    $('nextMonth').disabled = i === -1 || i >= months.length - 1;
    $('quickSetting').innerHTML = 'T2 도착 = <b>쇼업 ' + C.fmtDur(settings.arriveBefore) + ' 전</b><span class="q-edit">변경</span>';
  }

  function renderNext() {
    const el = $('next');
    const now = C.nowAbs();
    const n = C.allCommutes(settings).find((c) => c.kind === 'out' && c.su >= now);
    if (!n) {
      el.innerHTML = '<div class="next-empty">예정된 출근이 없어요.<br>다음 달 스케줄이 들어오면 여기에 표시돼요.</div>';
      el.onclick = null;
      return;
    }
    const f = n.flight;
    const dd = Math.floor(n.su / 1440) - Math.floor(now / 1440);
    const dl = dd === 0 ? '오늘' : dd === 1 ? '내일' : 'D-' + dd;
    const ok = !!booked[n.key];
    el.innerHTML =
      '<div class="next-top"><span class="kicker">다음 출근</span><span class="dday">' + dl + '</span></div>' +
      '<div class="next-flt">' + C.mdLabel(n.date) + ' · ' + esc(f.flt) + ' ' + f.from + '→' + f.to + ' ' + t(n.dep) + ' 출발' + (f.tvl ? ' <span class="tvl">TVL</span>' : '') + '</div>' +
      '<div class="next-grid">' +
        cell('버스 출발', n.bus ? t(n.bus.dep) : '없음', esc(B.outbound.from), n.bus ? '' : 'warn') +
        cell('T2 도착', n.bus ? t(n.bus.arr) : '-', '목표 ' + t(n.target), '') +
        cell('쇼업', t(n.su), '인천공항 T2', 'su') +
      '</div>' +
      '<div class="next-foot ' + (ok ? 'ok' : 'todo') + '">' + (ok ? '✓ 버스 예약 완료' : '버스 예약 전이에요 · 아래 카드에서 버스타고 열기') + '</div>';
    el.onclick = () => { if (cur !== n.date.slice(0, 7)) { cur = n.date.slice(0, 7); renderAll(); } focusCard(n.key); };
    function cell(label, big, small, cls) {
      return '<div class="ng ' + cls + '"><small>' + label + '</small><strong>' + big + '</strong><em>' + small + '</em></div>';
    }
  }

  function renderCalendar(model) {
    const cal = $('calendar');
    const today = C.absDate(C.nowAbs());
    cal.innerHTML = '';
    model.weeks.forEach((week) => week.forEach((day) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'day' + (day.inMonth ? '' : ' out') + (day.dow === 0 ? ' sun' : '') + (day.date === today ? ' today' : '');
      if (!day.inMonth) { b.disabled = true; b.innerHTML = '<span class="dnum">' + day.dom + '</span>'; cal.appendChild(b); return; }
      let h = '<span class="dnum">' + day.dom + '</span>';
      day.blocks.forEach((blk) => {
        const it = blk.item;
        if (it) {
          const label = it.cls === 'lo' ? it.left : it.title;
          h += '<span class="chip ' + it.cls + (it.cont ? ' cont' : '') + '">' + esc(label) + '</span>';
        }
        blk.anns.forEach((a) => {
          const done = a.ref && booked[a.ref.key] && (a.kind === 'bus' || a.kind === 'ret');
          h += '<span class="ann ' + a.kind + (done ? ' done' : '') + '">' + (a.kind === 'nobus' ? a.label + '×' : a.time) + '</span>';
        });
      });
      b.innerHTML = h;
      const first = day.anns.find((a) => a.ref);
      b.setAttribute('aria-label', C.mdLabel(day.date) + ' ' + day.items.map((i) => i.title).join(', '));
      b.onclick = () => {
        if (first) focusCard(first.ref.key);
        else if (day.items.length) toast(C.mdLabel(day.date) + ' ' + day.items.map((i) => i.cls === 'lo' ? 'LO ' + i.left : i.title + (i.left ? ' ' + i.left : '')).join(' · '));
      };
      cal.appendChild(b);
    }));
  }

  function renderList(model) {
    const list = $('list');
    if (!model.sched) { list.innerHTML = '<p class="empty">이 달 스케줄이 아직 없어요.</p>'; return; }
    if (!model.commutes.length) { list.innerHTML = '<p class="empty">이 달에는 인천 출발·도착 비행이 없어요.</p>'; return; }
    list.innerHTML = model.commutes.map(card).join('');
    list.querySelectorAll('input[data-book]').forEach((cb) => {
      cb.onchange = () => {
        if (cb.checked) booked[cb.dataset.book] = true; else delete booked[cb.dataset.book];
        save(LS_BOOK, booked);
        renderAll();
        toast(cb.checked ? '예약 완료로 표시했어요' : '예약 표시를 지웠어요');
      };
    });
  }

  function card(c) {
    const f = c.flight;
    const id = 'c-' + c.key.replace(/[^A-Za-z0-9]/g, '');
    const ok = !!booked[c.key];
    const tvl = f.tvl ? ' <span class="tvl">TVL</span>' : '';
    let rows = '';
    if (c.kind === 'out') {
      if (c.bus) {
        rows += row('bus', '출근 버스', '<strong>' + t(c.bus.dep) + ' → ' + t(c.bus.arr) + '</strong>' +
          (C.absDate(c.bus.dep) !== c.date ? ' <span class="warn-txt">(전날)</span>' : ''),
          esc(B.outbound.from) + ' → T2 · ' + C.fmtDur(c.bus.travel) + (c.bus.rush ? ' (출퇴근 시간대)' : ''));
      } else {
        rows += row('nobus', '버스', '<strong class="warn-txt">시간 안에 도착하는 버스가 없어요</strong>', '첫차·막차 시간을 확인하세요');
      }
      rows += row('', 'T2 도착 목표', '<strong>' + t(c.target) + '</strong>', '쇼업 ' + C.fmtDur(settings.arriveBefore) + ' 전' + (c.bus ? ' · 여유 ' + C.fmtDur(c.slack) : ''));
      rows += row('su', '쇼업', '<strong>' + t(c.su) + '</strong>', '출발 ' + C.fmtDur(settings.showUpBefore) + ' 전');
      if (c.prev) rows += row('sub', '한 대 앞 버스', t(c.prev.dep) + ' → ' + t(c.prev.arr), '');
    } else {
      rows += row('', '착륙', '<strong>' + t(c.arr) + '</strong> 인천공항', '탑승 가능 ' + t(c.ready) + ' (착륙 ' + C.fmtDur(settings.returnAfter) + ' 후)');
      if (c.bus) {
        rows += row('ret', '귀가 버스', '<strong>' + t(c.bus.dep) + ' → ' + t(c.bus.arr) + '</strong>' +
          (C.absDate(c.bus.dep) !== c.date ? ' <span class="warn-txt">(다음날)</span>' : ''),
          'T2 → ' + esc(B.inbound.to) + ' · 대기 ' + C.fmtDur(c.wait) + ' · ' + C.fmtDur(c.bus.travel) + (c.bus.rush ? ' (출퇴근 시간대)' : ''));
        if (c.next) rows += row('sub', '다음 버스', t(c.next.dep) + ' → ' + t(c.next.arr), '');
      } else {
        rows += row('nobus', '귀가 버스', '<strong class="warn-txt">탈 수 있는 버스가 없어요</strong>', '막차 ' + B.inbound.times[B.inbound.times.length - 1]);
      }
    }
    const head = c.kind === 'out'
      ? esc(f.flt) + ' ' + f.from + '→' + f.to + ' <b>' + t(c.dep) + '</b> 출발' + tvl
      : esc(f.flt) + ' ' + f.from + '→' + f.to + ' <b>' + t(c.arr) + '</b> 도착';
    return '<article class="card ' + c.kind + (ok ? ' booked' : '') + '" id="' + id + '">' +
      '<div class="card-head"><span class="tag ' + c.kind + '">' + (c.kind === 'out' ? '출근' : '귀가') + '</span>' +
      '<span class="card-date">' + C.mdLabel(c.date) + '</span><span class="card-flt">' + head + '</span></div>' +
      '<div class="rows">' + rows + '</div>' +
      '<div class="card-actions">' +
        '<a class="btn-link" href="' + B.bookingUrl + '" target="_blank" rel="noopener">버스타고 열기 ↗</a>' +
        '<label class="check"><input type="checkbox" data-book="' + esc(c.key) + '"' + (ok ? ' checked' : '') + '><span>예약 완료</span></label>' +
      '</div></article>';

    function row(cls, label, main, sub) {
      return '<div class="r ' + cls + '"><span class="r-label">' + label + '</span><span class="r-main">' + main +
        (sub ? '<span class="r-sub">' + sub + '</span>' : '') + '</span></div>';
    }
  }

  function focusCard(key) {
    const el = document.getElementById('c-' + key.replace(/[^A-Za-z0-9]/g, ''));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  // ---------- 설정 ----------
  function buildSteppers() {
    $('steppers').innerHTML = STEPPERS.map((s) =>
      '<div class="row stepper' + (s.accent ? ' accent' : '') + '" data-key="' + s.key + '">' +
        '<span class="row-label">' + s.label + '<small>' + esc(typeof s.hint === 'function' ? s.hint() : s.hint) + '</small></span>' +
        '<span class="step">' +
          '<button type="button" data-d="-5" aria-label="' + s.label + ' 5분 줄이기">−</button>' +
          '<output></output>' +
          '<button type="button" data-d="5" aria-label="' + s.label + ' 5분 늘리기">+</button>' +
        '</span></div>').join('');
    $('steppers').querySelectorAll('.stepper').forEach((r) => {
      const conf = STEPPERS.find((s) => s.key === r.dataset.key);
      r.querySelectorAll('button').forEach((btn) => {
        btn.onclick = () => {
          const v = Math.min(conf.max, Math.max(conf.min, settings[conf.key] + Number(btn.dataset.d)));
          settings[conf.key] = v;
          apply();
        };
      });
    });
  }

  function fillSettings() {
    $('steppers').querySelectorAll('.stepper').forEach((r) => { r.querySelector('output').textContent = C.fmtDur(settings[r.dataset.key]); });
    $('rush1a').value = settings.rush1[0]; $('rush1b').value = settings.rush1[1];
    $('rush2a').value = settings.rush2[0]; $('rush2b').value = settings.rush2[1];
    $('includeTvl').checked = !!settings.includeTvl;
    $('outTimes').value = (settings.outTimes || B.outbound.times).join(', ');
    $('inTimes').value = (settings.inTimes || B.inbound.times).join(', ');
    $('outLabel').textContent = B.outbound.from + ' → ' + B.outbound.to + ' 출발';
    $('inLabel').textContent = B.inbound.from + ' → ' + B.inbound.to + ' 출발';
    $('busSource').textContent ='기본 시간표: 버스타고 노선 ' + B.outbound.from + ' ↔ ' + B.outbound.to + ' (' + B.updated + ' 기준, 하루 ' + B.outbound.times.length + '회)';
  }

  function apply() {
    save(LS_SET, settings);
    fillSettings();
    renderAll();
  }

  function openSheet() {
    fillSettings();
    const sh = $('sheet');
    sh.hidden = false;
    requestAnimationFrame(() => sh.classList.add('open'));
    document.body.classList.add('lock');
  }
  function closeSheet() {
    const sh = $('sheet');
    sh.classList.remove('open');
    document.body.classList.remove('lock');
    setTimeout(() => { sh.hidden = true; }, 220);
  }

  function bindSettings() {
    buildSteppers();
    $('openSettings').onclick = openSheet;
    $('quickSetting').onclick = openSheet;
    $('sheet').querySelectorAll('[data-close]').forEach((e) => { e.onclick = closeSheet; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });
    [['rush1a', 'rush1', 0], ['rush1b', 'rush1', 1], ['rush2a', 'rush2', 0], ['rush2b', 'rush2', 1]].forEach(([id, k, i]) => {
      $(id).onchange = () => {
        if (!/^\d{2}:\d{2}$/.test($(id).value)) return;
        settings[k] = settings[k].slice(); settings[k][i] = $(id).value; apply();
      };
    });
    $('includeTvl').onchange = () => { settings.includeTvl = $('includeTvl').checked; apply(); };
    [['outTimes', 'outTimes', B.outbound.times], ['inTimes', 'inTimes', B.inbound.times]].forEach(([id, k, def]) => {
      $(id).onchange = () => {
        const v = C.parseTimes($(id).value);
        if (!v.length) { toast('시간을 읽지 못했어요. 예: 04:35, 04:50'); fillSettings(); return; }
        settings[k] = v.join(',') === def.join(',') ? null : v;
        apply();
        toast('시간표 ' + v.length + '회로 저장했어요');
      };
    });
    $('resetTimes').onclick = () => { settings.outTimes = null; settings.inTimes = null; apply(); toast('기본 시간표로 되돌렸어요'); };
    $('resetAll').onclick = () => {
      if (!window.confirm('모든 설정을 처음 값으로 되돌릴까요? (예약 체크는 그대로 둬요)')) return;
      settings = C.merged({}); apply(); toast('처음 값으로 되돌렸어요');
    };
    $('forgetKey').hidden = !window.SCHEDULE_LOCK;
    $('forgetKey').onclick = () => {
      if (!window.confirm('이 휴대폰에서 비밀번호를 지울까요? 다음에 열 때 비밀번호를 다시 넣어야 해요.')) return;
      localStorage.removeItem(LS_KEY);
      location.reload();
    };
  }

  // ---------- 저장/내보내기 ----------
  async function shareOrDownload(blob, filename, title) {
    const file = new File([blob], filename, { type: blob.type });
    if (isTouch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancel'; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return 'downloaded';
  }

  function bindActions() {
    $('saveImage').onclick = async () => {
      const cv = C.renderMonthImage(cur, settings, { scale: 2 });
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      const res = await shareOrDownload(blob, cur + '_출근버스.png', cur + ' 비행 스케줄');
      if (res === 'shared') toast('공유 창에서 "이미지 저장"을 누르면 사진에 저장돼요');
      else if (res === 'downloaded') toast('이미지를 내려받았어요');
    };
    $('exportCal').onclick = async () => {
      const commutes = C.monthCommutes(cur, settings);
      if (!commutes.length) { toast('이 달에는 내보낼 일정이 없어요'); return; }
      const ics = C.buildICS(commutes, settings, booked);
      if (isIOS) {
        // 아이폰 Safari는 캘린더 파일을 열면 '모두 추가' 화면을 보여줘요
        window.location.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
        return;
      }
      const res = await shareOrDownload(new Blob([ics], { type: 'text/calendar' }), cur + '_출퇴근.ics', cur + ' 출퇴근 일정');
      if (res === 'downloaded') toast('캘린더 파일(.ics)을 내려받았어요. 열면 캘린더에 추가돼요');
    };
    $('prevMonth').onclick = () => { const i = months.indexOf(cur); if (i > 0) { cur = months[i - 1]; renderAll(); window.scrollTo(0, 0); } };
    $('nextMonth').onclick = () => { const i = months.indexOf(cur); if (i < months.length - 1) { cur = months[i + 1]; renderAll(); window.scrollTo(0, 0); } };
  }

  let toastTimer;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ---------- 비밀번호 잠금 ----------
  // 스케줄과 버스 시간표는 data/schedule.enc.js 에 암호화(AES-GCM)돼 있어요.
  // 비밀번호에서 만든 열쇠는 이 휴대폰에만 저장돼서, 한 번 넣으면 다음부터는 바로 열려요.
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u8) => btoa(String.fromCharCode.apply(null, u8));

  async function decryptWith(raw) {
    const L = window.SCHEDULE_LOCK;
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(L.iv) }, key, b64d(L.data));
    const data = JSON.parse(new TextDecoder().decode(pt));
    window.SCHEDULES = data.schedules;
    window.BUS_DEFAULT = data.bus;
  }

  async function deriveKey(pass) {
    const L = window.SCHEDULE_LOCK;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64d(L.salt), iterations: L.iter }, base, 256);
    return new Uint8Array(bits);
  }

  async function tryStoredKey() {
    const s = load(LS_KEY, null);
    if (!s || s.salt !== window.SCHEDULE_LOCK.salt) return false;
    try { await decryptWith(b64d(s.key)); return true; } catch (e) { return false; }
  }

  function showLock() {
    $('lock').hidden = false;
    document.body.classList.add('locked');
    if (!window.crypto || !crypto.subtle) {
      $('lockMsg').textContent = '이 주소에서는 열 수 없어요. https 주소로 열어주세요.';
      $('lockBtn').disabled = true;
      return;
    }
    $('lockForm').onsubmit = async (e) => {
      e.preventDefault();
      const pass = $('lockPass').value;
      if (!pass) return;
      $('lockBtn').disabled = true;
      $('lockMsg').textContent = '확인하는 중…';
      try {
        const raw = await deriveKey(pass);
        await decryptWith(raw);
        save(LS_KEY, { salt: window.SCHEDULE_LOCK.salt, key: b64e(raw) });
        $('lockPass').value = '';
        $('lock').hidden = true;
        document.body.classList.remove('locked');
        start();
      } catch (err) {
        $('lockMsg').textContent = '비밀번호가 맞지 않아요.';
        $('lockBtn').disabled = false;
        $('lockPass').select();
      }
    };
    setTimeout(() => $('lockPass').focus(), 150);
  }

  function start() {
    B = window.BUS_DEFAULT;
    months = C.months();
    cur = initialMonth();
    bindSettings();
    bindActions();
    renderAll();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) renderNext(); });
  }

  async function boot() {
    if (window.SCHEDULE_LOCK && !(window.SCHEDULES && Object.keys(window.SCHEDULES).length)) {
      const ok = window.crypto && crypto.subtle ? await tryStoredKey() : false;
      if (!ok) { showLock(); return; }
    }
    start();
  }

  boot();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
