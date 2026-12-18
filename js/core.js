// 계산 로직: 쇼업 시간, 출근/귀가 버스 추천, 달력 모델, 캘린더(.ics), 월간 이미지
(function (global) {
  'use strict';

  const DAY = 1440;
  const WD = ['일', '월', '화', '수', '목', '금', '토'];

  const DEFAULTS = {
    showUpBefore: 110,           // 쇼업 = 비행기 출발 N분 전
    arriveBefore: 70,            // T2 도착 = 쇼업 N분 전
    busNormal: 100,              // 버스 소요(평소)
    busRush: 120,                // 버스 소요(출퇴근 시간대)
    rush1: ['06:30', '09:00'],   // 출퇴근 시간대 1 (버스 출발 시각 기준)
    rush2: ['16:30', '19:00'],   // 출퇴근 시간대 2
    returnAfter: 40,             // 귀가: 착륙 N분 후 버스부터 추천
    includeTvl: true,            // TVL(편승)도 출근 계산
    alarmBefore: 60,             // 캘린더 알림: 출근 버스 출발 N분 전
    outTimes: null,              // null = 기본 시간표
    inTimes: null
  };

  const MAX_GAP = 6 * 60;        // 버스와 목표 시각이 6시간 넘게 벌어지면 "버스 없음"

  // ---------- 시간 유틸 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const dayNum = (date) => { const [y, m, d] = date.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
  const dnDate = (dn) => new Date(dn * 864e5).toISOString().slice(0, 10);
  const abs = (date, time) => dayNum(date) * DAY + (time ? hm(time) : 0);
  const parseDT = (s) => { const [d, t] = s.split(' '); return abs(d, t || '00:00'); };
  const absDate = (a) => dnDate(Math.floor(a / DAY));
  const absTime = (a) => { const m = ((a % DAY) + DAY) % DAY; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  const fmtDur = (min) => {
    const h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + '분';
    return h + '시간' + (m ? ' ' + m + '분' : '');
  };
  // '정류장(세부이름)' → '정류장' 처럼 괄호 앞부분만
  const shortName = (n) => String(n || '').replace(/\s*\(.*\)\s*$/, '');
  const mdLabel = (date) => {
    const [, m, d] = date.split('-').map(Number);
    return m + '/' + d + '(' + WD[new Date(dayNum(date) * 864e5).getUTCDay()] + ')';
  };
  // 기기 시계를 한국 시각 기준 분 단위로
  const nowAbs = () => Math.floor((Date.now() + 9 * 3600e3) / 60000);

  function parseTimes(text) {
    const out = [];
    String(text).split(/[^0-9:]+/).forEach((t) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(t);
      if (m && +m[1] < 24 && +m[2] < 60) out.push(pad(+m[1]) + ':' + m[2]);
    });
    return [...new Set(out)].sort();
  }

  function merged(s) { return Object.assign({}, DEFAULTS, s || {}); }

  function isRush(tm, s) {
    return [s.rush1, s.rush2].some((w) => w && w[0] && w[1] && tm >= hm(w[0]) && tm < hm(w[1]));
  }
  function travel(tm, s) { return isRush(tm, s) ? s.busRush : s.busNormal; }

  function busList(times, days, s) {
    const list = [];
    days.forEach((dn) => times.forEach((t) => {
      const tm = hm(t), dep = dn * DAY + tm, tr = travel(tm, s);
      list.push({ dep, arr: dep + tr, travel: tr, rush: isRush(tm, s) });
    }));
    return list.sort((a, b) => a.dep - b.dep);
  }

  // ---------- 출근 / 귀가 계산 ----------
  function computeOutbound(f, s, times) {
    const dep = parseDT(f.dep);
    const su = dep - s.showUpBefore;
    const target = su - s.arriveBefore;
    const d0 = Math.floor(target / DAY);
    const ok = busList(times, [d0 - 1, d0], s).filter((b) => b.arr <= target && target - b.arr <= MAX_GAP);
    const bus = ok[ok.length - 1] || null;
    const prev = ok[ok.length - 2] || null;
    return {
      kind: 'out', key: f.flt + '|' + f.dep.slice(0, 10) + '|out', flight: f,
      date: f.dep.slice(0, 10), dep, su, target, bus, prev,
      slack: bus ? target - bus.arr : null,
      sortKey: bus ? bus.dep : target
    };
  }

  function computeReturn(f, s, times) {
    const arr = parseDT(f.arr);
    const ready = arr + s.returnAfter;
    const d0 = Math.floor(ready / DAY);
    const ok = busList(times, [d0, d0 + 1], s).filter((b) => b.dep >= ready && b.dep - ready <= MAX_GAP);
    const bus = ok[0] || null;
    const next = ok[1] || null;
    return {
      kind: 'in', key: f.flt + '|' + f.dep.slice(0, 10) + '|in', flight: f,
      date: f.arr.slice(0, 10), arr, ready, bus, next,
      wait: bus ? bus.dep - ready : null,
      sortKey: arr
    };
  }

  function months() { return Object.keys(global.SCHEDULES || {}).sort(); }

  function monthCommutes(key, s) {
    const sched = (global.SCHEDULES || {})[key];
    if (!sched) return [];
    const outT = s.outTimes && s.outTimes.length ? s.outTimes : global.BUS_DEFAULT.outbound.times;
    const inT = s.inTimes && s.inTimes.length ? s.inTimes : global.BUS_DEFAULT.inbound.times;
    const res = [];
    sched.duties.forEach((d) => {
      if (d.type !== 'FLT') return;
      if (d.from === 'ICN' && (!d.tvl || s.includeTvl)) res.push(computeOutbound(d, s, outT));
      if (d.to === 'ICN') res.push(computeReturn(d, s, inT));
    });
    return res.sort((a, b) => a.sortKey - b.sortKey);
  }

  function allCommutes(s) {
    return months().flatMap((k) => monthCommutes(k, s));
  }

  // ---------- 달력 모델 ----------
  function dutyItems(duties) {
    const map = {};
    const add = (date, it) => (map[date] = map[date] || []).push(it);
    duties.forEach((d) => {
      if (d.type === 'FLT') {
        const [dd, dt] = d.dep.split(' '), [ad, at] = d.arr.split(' ');
        const base = { cls: 'flt', title: d.flt, left: d.from + '-' + d.to, tvl: !!d.tvl, ref: d };
        if (dd === ad) add(dd, Object.assign({}, base, { right: dt + ' - ' + at }));
        else {
          add(dd, Object.assign({}, base, { right: dt + ' -' }));
          add(ad, Object.assign({}, base, { right: '- ' + at, cont: true }));
        }
      } else if (d.type === 'LO') {
        const [ed, et] = d.end.split(' ');
        for (let dn = dayNum(d.start); dn <= dayNum(ed); dn++) {
          const date = dnDate(dn);
          add(date, { cls: 'lo', title: 'LO', left: d.city, right: date === ed && et ? '- ' + et : '-' });
        }
      } else if (d.type === 'OFF') {
        add(d.date, { cls: 'off', title: d.code });
      } else if (d.type === 'STBY' || d.type === 'CT') {
        add(d.date, { cls: d.type.toLowerCase(), title: d.code, left: d.place, right: d.time.replace('-', ' - ') });
      }
    });
    return map;
  }

  function commuteAnns(commutes) {
    const map = {};
    const add = (date, a) => (map[date] = map[date] || []).push(a);
    commutes.forEach((c) => {
      if (c.kind === 'out') {
        add(c.date, { kind: 'su', label: '쇼업', time: absTime(c.su), ref: c });
        if (c.bus) {
          const prevDay = absDate(c.bus.dep) !== c.date;
          add(c.date, { kind: 'bus', label: '버스', time: absTime(c.bus.dep), time2: absTime(c.bus.arr), note: prevDay ? '전날' : '', ref: c });
        } else add(c.date, { kind: 'nobus', label: '버스', time: '없음', ref: c });
      } else {
        if (c.bus) {
          const nextDay = absDate(c.bus.dep) !== c.date;
          add(c.date, { kind: 'ret', label: '귀가', time: absTime(c.bus.dep), time2: absTime(c.bus.arr), note: nextDay ? '다음날' : '', ref: c });
        } else add(c.date, { kind: 'nobus', label: '귀가', time: '없음', ref: c });
      }
    });
    return map;
  }

  function monthModel(key, s) {
    const sched = (global.SCHEDULES || {})[key];
    const [y, m] = key.split('-').map(Number);
    const startDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startDn = dayNum(key + '-01') - startDow;
    const nWeeks = Math.ceil((startDow + dim) / 7);
    const commutes = monthCommutes(key, s);
    const items = sched ? dutyItems(sched.duties) : {};
    const anns = commuteAnns(commutes);
    const weeks = [];
    for (let w = 0; w < nWeeks; w++) {
      const week = [];
      for (let d = 0; d < 7; d++) {
        const dn = startDn + w * 7 + d, date = dnDate(dn), inMonth = date.slice(0, 7) === key;
        week.push({
          date, dn, inMonth, dom: +date.slice(8), dow: d,
          items: inMonth ? items[date] || [] : [],
          anns: inMonth ? anns[date] || [] : []
        });
        // 각 비행 바로 아래에 그 비행의 쇼업·버스 시각을 붙여요
        const day = week[week.length - 1];
        day.blocks = [];
        const used = new Set();
        day.items.forEach((it) => {
          const mine = day.anns.filter((a) => !used.has(a) && it.ref && a.ref && a.ref.flight === it.ref);
          mine.forEach((a) => used.add(a));
          day.blocks.push({ item: it, anns: mine });
        });
        const rest = day.anns.filter((a) => !used.has(a));
        if (rest.length) day.blocks.push({ item: null, anns: rest });
      }
      weeks.push(week);
    }
    return { key, y, m, weeks, commutes, sched };
  }

  // ---------- 아이폰 캘린더 (.ics) ----------
  function icsEscape(t) { return String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  function icsDT(a) { return absDate(a).replace(/-/g, '') + 'T' + absTime(a).replace(':', '') + '00'; }
  function fold(line) {
    // 75바이트마다 줄을 접어요 (한글은 3바이트)
    const out = [];
    let cur = '', bytes = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  }

  function buildICS(commutes, s, booked) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const L = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//crew-bus//ko', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:비행 출퇴근', 'X-WR-TIMEZONE:Asia/Seoul',
      'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE'
    ];
    const ev = (uid, start, end, summary, desc, alarmMin) => {
      L.push('BEGIN:VEVENT', 'UID:' + uid + '@crew-bus', 'DTSTAMP:' + stamp,
        'DTSTART;TZID=Asia/Seoul:' + icsDT(start), 'DTEND;TZID=Asia/Seoul:' + icsDT(end),
        'SUMMARY:' + icsEscape(summary), 'DESCRIPTION:' + icsEscape(desc));
      if (alarmMin != null) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(summary), 'TRIGGER:-PT' + alarmMin + 'M', 'END:VALARM');
      L.push('END:VEVENT');
    };
    const B = global.BUS_DEFAULT;
    commutes.forEach((c) => {
      const f = c.flight, uid = c.key.replace(/\|/g, '-').replace(/:/g, '');
      const ok = booked && booked[c.key] ? ' ✓예약' : '';
      if (c.kind === 'out') {
        const info = f.flt + ' ' + f.from + '→' + f.to + ' ' + absTime(c.dep) + ' 출발' + (f.tvl ? ' (TVL)' : '') +
          '\n쇼업 ' + absTime(c.su) + '\nT2 도착 목표 ' + absTime(c.target) + ' (쇼업 ' + fmtDur(s.arriveBefore) + ' 전)';
        if (c.bus) {
          ev(uid + '-bus', c.bus.dep, c.bus.arr, '🚌 출근버스 ' + absTime(c.bus.dep) + ' ' + shortName(B.outbound.from) + '→T2' + ok,
            info + '\n버스 ' + absTime(c.bus.dep) + ' ' + B.outbound.from + ' → ' + absTime(c.bus.arr) + ' ' + B.outbound.to + ' 도착 예정' +
            '\n예약: ' + B.bookingUrl, s.alarmBefore);
        }
        ev(uid + '-su', c.su, c.dep, '✈️ 쇼업 ' + absTime(c.su) + ' ' + f.flt + ' ' + f.from + '→' + f.to,
          info + (c.bus ? '\n출근버스 ' + absTime(c.bus.dep) : '\n이용 가능한 버스 없음'), c.bus ? null : s.alarmBefore);
      } else if (c.bus) {
        ev(uid + '-bus', c.bus.dep, c.bus.arr, '🏠 귀가버스 ' + absTime(c.bus.dep) + ' T2→' + shortName(B.inbound.to) + ok,
          f.flt + ' ' + f.from + '→' + f.to + ' ' + absTime(c.arr) + ' 착륙\n버스 ' + absTime(c.bus.dep) + ' ' + B.inbound.from +
          ' → ' + absTime(c.bus.arr) + ' ' + B.inbound.to + ' 도착 예정\n예약: ' + B.bookingUrl, null);
      }
    });
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  // ---------- 월간 이미지 (Canvas) ----------
  const FONT = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif';
  const COLORS = {
    flt: '#1a7fe8', lo: '#5ab4e8', off: '#a6bd1c', stby: '#cfd3d8', ct: '#1a7fe8',
    su: '#e8590c', bus: '#3b4cca', ret: '#0b8a6f', nobus: '#d6336c'
  };

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function fitText(ctx, text, maxW, size, weight) {
    let sz = size;
    ctx.font = weight + ' ' + sz + 'px ' + FONT;
    while (ctx.measureText(text).width > maxW && sz > 8) { sz -= 0.5; ctx.font = weight + ' ' + sz + 'px ' + FONT; }
  }

  function renderMonthImage(key, s, opts) {
    opts = opts || {};
    const scale = opts.scale || 2;
    const doc = opts.document || global.document;
    const model = monthModel(key, s);
    const W = 1200, PAD = 28, COLW = (W - PAD * 2) / 7;
    const BAR = 22, LINE = 22, GAP = 5, ANN = 23;
    const cellH = (day) => {
      let h = 30;
      day.items.forEach((it) => { h += (it.left != null ? BAR + LINE : BAR) + GAP; });
      h += day.anns.length * ANN;
      return Math.max(h + 8, 104);
    };
    const rowH = model.weeks.map((w) => Math.max.apply(null, w.map(cellH)));
    const TITLE = 128, HEAD = 34, FOOT = 74;
    const H = TITLE + HEAD + rowH.reduce((a, b) => a + b, 0) + FOOT;

    const cv = doc.createElement('canvas');
    cv.width = W * scale; cv.height = H * scale;
    const ctx = cv.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'middle';

    // 제목
    ctx.fillStyle = '#16213a'; ctx.font = '800 30px ' + FONT; ctx.textAlign = 'left';
    ctx.fillText(model.y + '년 ' + model.m + '월 비행 스케줄 · 출근 버스', PAD, 46);
    ctx.fillStyle = '#5b6475'; ctx.font = '500 15px ' + FONT;
    ctx.fillText('쇼업 = 출발 ' + fmtDur(s.showUpBefore) + ' 전   ·   T2 도착 = 쇼업 ' + fmtDur(s.arriveBefore) +
      ' 전   ·   귀가 버스 = 착륙 ' + fmtDur(s.returnAfter) + ' 후부터', PAD, 80);
    // 범례
    let lx = PAD;
    const BD = global.BUS_DEFAULT;
    [['쇼업', COLORS.su, '쇼업 시각'], ['버스', COLORS.bus, '출근버스 ' + BD.outbound.from + ' → T2 도착'],
      ['귀가', COLORS.ret, '귀가버스 T2 → ' + shortName(BD.inbound.to) + ' 도착']].forEach(([lab, col, txt]) => {
      ctx.fillStyle = col; rr(ctx, lx, 100, 36, 19, 9); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '700 11.5px ' + FONT; ctx.textAlign = 'center'; ctx.fillText(lab, lx + 18, 110);
      ctx.fillStyle = '#39404d'; ctx.font = '500 13px ' + FONT; ctx.textAlign = 'left'; ctx.fillText(txt, lx + 42, 110);
      lx += 42 + ctx.measureText(txt).width + 22;
    });
    if (model.sched && model.sched.actual) {
      ctx.textAlign = 'right'; ctx.fillStyle = '#5b6475'; ctx.font = '500 13px ' + FONT;
      ctx.fillText('Actual ' + model.sched.actual + '  ·  Extra ' + model.sched.extra, W - PAD, 110);
    }

    // 요일 머리줄
    let y = TITLE;
    ctx.fillStyle = '#16213a'; ctx.fillRect(PAD, y - 2, W - PAD * 2, 2);
    ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].forEach((d, i) => {
      ctx.fillStyle = i === 0 ? '#e03131' : '#5b6475'; ctx.font = '600 13px ' + FONT; ctx.textAlign = 'center';
      ctx.fillText(d, PAD + COLW * i + COLW / 2, y + HEAD / 2);
    });
    y += HEAD;

    model.weeks.forEach((week, wi) => {
      const h = rowH[wi];
      week.forEach((day, di) => {
        const x = PAD + COLW * di;
        ctx.fillStyle = day.inMonth ? '#ffffff' : '#f3f4f6'; ctx.fillRect(x, y, COLW, h);
        ctx.strokeStyle = '#dfe3e8'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, COLW - 1, h - 1);
        ctx.fillStyle = day.dow === 0 && day.inMonth ? '#e03131' : '#6b7280';
        ctx.font = '500 13px ' + FONT; ctx.textAlign = 'right';
        ctx.fillText(String(day.dom), x + COLW - 9, y + 15);
        let cy = y + 28;
        const ix = x + 6, iw = COLW - 12;
        (day.blocks || []).forEach((blk) => {
          if (blk.item) drawItem(blk.item);
          blk.anns.forEach(drawAnn);
        });
        function drawItem(it) {
          ctx.fillStyle = COLORS[it.cls]; rr(ctx, ix, cy, iw, BAR, 3); ctx.fill();
          ctx.fillStyle = it.cls === 'stby' ? '#3a3f47' : '#ffffff';
          fitText(ctx, it.title + (it.tvl ? '  TVL' : ''), iw - 8, 13, '700'); ctx.textAlign = 'center';
          ctx.fillText(it.title + (it.tvl ? '  TVL' : ''), ix + iw / 2, cy + BAR / 2 + 0.5);
          cy += BAR;
          if (it.left != null) {
            ctx.fillStyle = '#ffffff'; ctx.fillRect(ix, cy, iw, LINE);
            ctx.strokeStyle = '#cfd5dc'; ctx.strokeRect(ix + 0.5, cy + 0.5, iw - 1, LINE - 1);
            ctx.fillStyle = '#374151'; ctx.font = '500 12px ' + FONT;
            ctx.textAlign = 'left'; ctx.fillText(it.left, ix + 5, cy + LINE / 2 + 0.5);
            ctx.textAlign = 'right'; ctx.fillText(it.right, ix + iw - 5, cy + LINE / 2 + 0.5);
            cy += LINE;
          }
          cy += GAP;
        }
        function drawAnn(a) {
          ctx.fillStyle = COLORS[a.kind]; rr(ctx, ix, cy + 2, 34, 18, 9); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = '700 11px ' + FONT; ctx.textAlign = 'center';
          ctx.fillText(a.label, ix + 17, cy + 11.5);
          ctx.fillStyle = a.kind === 'nobus' ? COLORS.nobus : '#111827'; ctx.textAlign = 'left';
          const txt = a.time + (a.time2 ? ' → ' + a.time2 : '') + (a.note ? ' (' + a.note + ')' : '');
          fitText(ctx, txt, iw - 40, 14, '700');
          ctx.fillText(txt, ix + 40, cy + 11.5);
          cy += ANN;
        }
      });
      y += h;
    });

    // 바닥글
    const B = global.BUS_DEFAULT;
    ctx.textAlign = 'left'; ctx.fillStyle = '#5b6475'; ctx.font = '500 13px ' + FONT;
    ctx.fillText('버스 소요: 평소 ' + fmtDur(s.busNormal) + ', 출퇴근 시간대(' + s.rush1.join('~') + ', ' + s.rush2.join('~') + ' 출발) ' +
      fmtDur(s.busRush) + '   ·   시간표: ' + B.outbound.from + ' ↔ ' + B.outbound.to + ' (' + B.updated + ' 기준)', PAD, y + 26);
    ctx.fillStyle = '#8a93a3';
    ctx.fillText('실제 출발 시각·예약은 버스타고에서 다시 확인하세요.', PAD, y + 48);
    return cv;
  }

  global.CrewBus = {
    DEFAULTS, merged, months, monthModel, monthCommutes, allCommutes, buildICS, renderMonthImage,
    parseTimes, absTime, absDate, fmtDur, mdLabel, dayNum, nowAbs, hm, shortName
  };
})(typeof window !== 'undefined' ? window : globalThis);
