/* FASTLINE PRO
   Four tools on top of the analyser's network, all driven by the plan the crashing
   slider has chosen:
   - 달력 공정표: work days onto real dates (weekly pattern, Korean public holidays),
     bars you can drag to see float being spent
   - 확률 공기: PERT/Monte-Carlo simulation, criticality index, and the number of days to
     crash to hit a target probability
   - 진도관리: earned value against the baseline, CPM forecast of the finish, and a
     least-cost recovery plan for the work that is left
   - 지연 시나리오: delay events, then recovery by crashing, overlapping, overtime
   One small engine underneath: a CPM pass that takes lags and earliest-start limits, a
   driving-path finder, and a least-cost crash loop over any set of "things you can buy a
   day from" (an activity, or the overlap on a link). */
(() => {
'use strict';
const FL = window.FL; if (!FL) return;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const { won, esc } = FL; const css = FL.css;
const fmtN = (v, d = 0) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('ko-KR');
const ro = w => { const c = w.charCodeAt(w.length - 1) - 0xAC00; if (c < 0 || c > 11171) return w + '로'; const j = c % 28; return w + (j === 0 || j === 8 ? '로' : '으로'); };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const FONT = "font-family:'Geist','Noto Sans KR',sans-serif";

/* ---------------- demo site ---------------- */
const DEMO = [
  ['A', '착공 준비·가설', 10, 8, 3000, 3600, ''], ['B', '흙막이 (CIP)', 25, 20, 42000, 47000, 'A'],
  ['C', '터파기·잔토 반출', 20, 16, 18000, 20800, 'B'], ['D', '기초·버림 콘크리트', 15, 12, 26000, 28400, 'C'],
  ['E', '지하 골조', 30, 25, 52000, 56500, 'D'], ['F', '지하 방수·되메우기', 12, 10, 9000, 10200, 'E'],
  ['G', '철골 공장제작', 45, 38, 85000, 90600, 'A'], ['H', '1~3F 철골 세우기', 25, 20, 60000, 64500, 'E,G'],
  ['I', '4~5F 철골 세우기', 15, 12, 36000, 38700, 'H'], ['J', '데크·슬래브 타설', 25, 21, 40000, 43600, 'I'],
  ['K', '내화피복', 15, 12, 12000, 13500, 'J'], ['L', '커튼월', 40, 34, 95000, 101600, 'J'],
  ['M', '창호', 20, 16, 30000, 32800, 'L'], ['N', '옥상 방수', 10, 8, 8000, 8900, 'J'],
  ['O', '전기 설비', 50, 42, 70000, 75600, 'J'], ['P', '기계·위생 설비', 45, 38, 65000, 70250, 'J'],
  ['Q', '소방 설비', 30, 25, 28000, 30500, 'K'], ['R', '엘리베이터', 40, 34, 42000, 45600, 'J'],
  ['S', '칸막이·미장', 30, 25, 35000, 38500, 'K,O,P'], ['T', '바닥·천장 마감', 25, 21, 48000, 51600, 'S'],
  ['U', '외부 조경·포장', 15, 12, 15000, 16500, 'F,M,N'], ['V', '시운전·사용승인', 15, 12, 6000, 7200, 'T,R,Q,U'],
].map(([id, name, dn, dc, cn, cc, pred]) => ({ id, name, dn, dc, cn, cc, pred }));
function loadDemo() {
  $('#start').value = '2026-03-02'; $('#contract').value = 267; $('#amount').value = 160; $('#rate').value = 0.5; $('#indirect').value = 0;
  FL.load(DEMO.map(r => ({ ...r })), '시연 현장 · 근린생활시설 신축 (지하 1층·지상 5층, 예시 데이터)');
}
{ const b = document.createElement('button'); b.className = 'btn pri'; b.type = 'button'; b.id = 'demo'; b.textContent = '시연 현장으로 보기 · 22공정';
  b.onclick = loadDemo; const chips = $('#exam').parentElement; chips.insertBefore(b, chips.firstChild); }

/* ---------------- engine ---------------- */
const LK = (i, j) => i * 4096 + j;
function model() {
  const net = FL.net; const acts = net.acts;
  return { n: acts.length, acts, order: net.order, pi: acts.map(a => a.pi), succ: acts.map(a => a.succ) };
}
// CPM with optional earliest-start limits and link lags (negative lag = overlap)
function sched(m, dur, o = {}) {
  const n = m.n, ES = new Float64Array(n), EF = new Float64Array(n), LS = new Float64Array(n), LF = new Float64Array(n);
  const lag = o.lag, mi = o.minES;
  for (const i of m.order) {
    let s = mi ? (mi[i] || 0) : 0;
    for (const p of m.pi[i]) { const v = EF[p] + (lag ? (lag.get(LK(p, i)) || 0) : 0); if (v > s) s = v; }
    ES[i] = s; EF[i] = s + dur[i];
  }
  let T = 0; for (let i = 0; i < n; i++) if (EF[i] > T) T = EF[i];
  for (let k = m.order.length - 1; k >= 0; k--) {
    const i = m.order[k]; let lf = T;
    for (const s of m.succ[i]) { const v = LS[s] - (lag ? (lag.get(LK(i, s)) || 0) : 0); if (v < lf) lf = v; }
    LF[i] = lf; LS[i] = lf - dur[i];
  }
  const TF = new Float64Array(n), crit = new Array(n);
  for (let i = 0; i < n; i++) { TF[i] = LS[i] - ES[i]; crit[i] = TF[i] < 1e-6; }
  return { ES, EF, LS, LF, TF, crit, T };
}
// critical paths along driving links only
function drivePaths(m, r, o = {}) {
  const lag = o.lag, mi = o.minES, eps = 1e-6, out = [];
  const lg = (i, j) => lag ? (lag.get(LK(i, j)) || 0) : 0;
  const drives = (p, i) => r.crit[p] && Math.abs(r.EF[p] + lg(p, i) - r.ES[i]) < eps;
  const starts = []; for (let i = 0; i < m.n; i++) if (r.crit[i] && !m.pi[i].some(p => drives(p, i))) starts.push(i);
  const walk = (i, path) => {
    if (out.length > 300) return;
    const nx = m.succ[i].filter(s => r.crit[s] && drives(i, s));
    if (Math.abs(r.EF[i] - r.T) < eps) out.push(path);
    nx.forEach(s => walk(s, [...path, s]));
  };
  starts.forEach(s => walk(s, [s]));
  return out;
}
/* least-cost crashing over "elements": {key, type:'act'|'link', i, j, slope, cap}
   one day at a time, cheapest set that shortens every critical path */
function crashG(m, dur0, elems, o = {}, maxSteps = 400) {
  const dur = Float64Array.from(dur0), lag = new Map(o.lag || []), left = new Map(elems.map(e => [e.key, e.cap]));
  let r = sched(m, dur, { minES: o.minES, lag });
  const steps = [{ T: r.T, cum: 0, set: [] }];
  for (let it = 0; it < maxSteps; it++) {
    const ps = drivePaths(m, r, { minES: o.minES, lag }); if (!ps.length) break;
    const onPath = ps.map(p => { const s = new Set(p.map(i => 'a' + i)); for (let k = 0; k + 1 < p.length; k++) s.add('l' + p[k] + '_' + p[k + 1]); return s; });
    const cands = elems.filter(e => left.get(e.key) > 0.5 && onPath.some(s => s.has(e.type === 'act' ? 'a' + e.i : 'l' + e.i + '_' + e.j)));
    if (!cands.length) break;
    const tag = e => e.type === 'act' ? 'a' + e.i : 'l' + e.i + '_' + e.j;
    let best = null, bestCost = Infinity;
    const c = cands.slice().sort((a, b) => a.slope - b.slope);
    if (c.length <= 14) {
      const M = 1 << c.length;
      for (let s = 1; s < M; s++) {
        let cost = 0; const set = [];
        for (let k = 0; k < c.length; k++) if (s >> k & 1) { cost += c[k].slope; set.push(c[k]); }
        if (cost >= bestCost) continue;
        if (onPath.every(P => set.some(e => P.has(tag(e))))) { best = set; bestCost = cost; }
      }
    } else {
      const set = []; let rest = onPath.slice();
      while (rest.length) {
        let pick = null, sc = Infinity;
        c.forEach(e => { if (set.includes(e)) return; const hit = rest.filter(P => P.has(tag(e))).length; if (hit && e.slope / hit < sc) { sc = e.slope / hit; pick = e; } });
        if (!pick) break; set.push(pick); rest = rest.filter(P => !P.has(tag(pick)));
      }
      if (!rest.length) { best = set; bestCost = set.reduce((s, e) => s + e.slope, 0); }
    }
    if (!best) break;
    best.forEach(e => { if (e.type === 'act') dur[e.i] -= 1; else lag.set(LK(e.i, e.j), (lag.get(LK(e.i, e.j)) || 0) - 1); left.set(e.key, left.get(e.key) - 1); });
    const r2 = sched(m, dur, { minES: o.minES, lag });
    if (r2.T > r.T - 1e-9) { best.forEach(e => { if (e.type === 'act') dur[e.i] += 1; else lag.set(LK(e.i, e.j), (lag.get(LK(e.i, e.j)) || 0) + 1); }); break; }
    steps.push({ T: r2.T, cum: steps[steps.length - 1].cum + bestCost, set: best.map(e => e.key) });
    r = r2;
  }
  return steps;
}
function tally(steps, upto) { const m = new Map(); for (let k = 1; k <= upto; k++) steps[k].set.forEach(key => m.set(key, (m.get(key) || 0) + 1)); return m; }

/* ---------------- shared state ---------------- */
const P = () => {
  const k = FL.k, sn = FL.snaps[k], c = FL.cfg();
  return { k, d: sn.d, r: sn.r, T: sn.r.T, c, pen: c.amount * 10000 * c.rate / 1000 };
};
function planChip() {
  const p = P(), T0 = FL.snaps[0].r.T;
  const t = p.k ? `기준 계획 · 단축안 −${p.k}일 (${p.T}일) · 정상 ${T0}일` : `기준 계획 · 정상 공기 ${p.T}일`;
  $$('[data-plan]').forEach(e => e.textContent = t);
}
const COL = () => ({ red: css('--red'), blue: css('--blue'), ink: css('--ink'), mut: css('--mut'), line: css('--line'), soft: css('--soft'), card: css('--card'), gl: css('--nodeline'), redS: css('--redS'), blueS: css('--blueS') });
function niceStep(raw, n = 4) { if (!(raw > 0) || !isFinite(raw)) return 1; const e = 10 ** Math.floor(Math.log10(raw / n)); const f = raw / n / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; }
function setP(el) { const mn = +el.min || 0, mx = +el.max || 100; el.style.setProperty('--p', ((+el.value - mn) / (mx - mn || 1) * 100) + '%'); }
function counter(el, to, fmt, ms = 700) {
  const from = +(el.dataset.v || 0); el.dataset.v = to; const t0 = performance.now();
  const st = now => { const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(from + (to - from) * e); if (p < 1) requestAnimationFrame(st); };
  requestAnimationFrame(st);
}

/* ---------------- tabs ---------------- */
const tabs = $('#tabs');
{
  const secs = [...$('#app').children].filter(e => e.tagName === 'SECTION');
  // [0] verdict + site conditions stay visible; the rest go into tabs
  secs.forEach((s, ix) => { if (ix === 0 || s.dataset.tab) return; s.dataset.tab = s.querySelector('#tbl,#cpmTbl') ? 'data' : 'analysis'; });
}
let tab = 'analysis';
const RENDER = {};
function showTab(t, scroll) {
  tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $$('#app [data-tab]').forEach(s => s.hidden = s.dataset.tab !== t);
  if (t === 'analysis' || t === 'data') FL.refresh(); else if (RENDER[t]) RENDER[t]();
  if (scroll) { const y = tabs.getBoundingClientRect().top + scrollY - 6; if (Math.abs(scrollY - y) > 40) scrollTo({ top: y, behavior: 'smooth' }); }
}
tabs.addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) showTab(b.dataset.t, true); });
showTab('analysis');
let dirty = {};
function onPlan() { planChip(); dirty = { cal: 1, risk: 1, evm: 1, scn: 1 }; if (RENDER[tab]) { dirty[tab] = 0; RENDER[tab](); } }
document.addEventListener('fl:run', () => { calOverride.clear(); riskCurveDirty = true; scnInit(); evInit(); onPlan(); });
document.addEventListener('fl:k', onPlan);
$$('#tabs button').forEach(b => b.addEventListener('click', () => { if (dirty[b.dataset.t] && RENDER[b.dataset.t]) { dirty[b.dataset.t] = 0; } }));

/* ============================================================
   1. 달력 공정표
   ============================================================ */
const DAY = 864e5;
const HOL = {
  '2026-01-01': '신정', '2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴', '2026-03-01': '삼일절', '2026-03-02': '대체공휴일',
  '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일', '2026-06-03': '전국동시지방선거', '2026-06-06': '현충일',
  '2026-08-15': '광복절', '2026-08-17': '대체공휴일', '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴', '2026-10-03': '개천절',
  '2026-10-05': '대체공휴일', '2026-10-09': '한글날', '2026-12-25': '성탄절',
  '2027-01-01': '신정', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일', '2027-03-01': '삼일절',
  '2027-05-05': '어린이날', '2027-05-13': '부처님오신날', '2027-06-06': '현충일', '2027-08-15': '광복절', '2027-08-16': '대체공휴일',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴', '2027-10-03': '개천절', '2027-10-04': '대체공휴일', '2027-10-09': '한글날',
  '2027-10-11': '대체공휴일', '2027-12-25': '성탄절', '2027-12-27': '대체공휴일',
  '2028-01-01': '신정', '2028-01-26': '설날 연휴', '2028-01-27': '설날', '2028-01-28': '설날 연휴', '2028-03-01': '삼일절', '2028-05-02': '부처님오신날',
  '2028-05-05': '어린이날', '2028-06-06': '현충일', '2028-08-15': '광복절', '2028-10-02': '추석 연휴', '2028-10-03': '추석·개천절', '2028-10-04': '추석 연휴',
  '2028-10-05': '대체공휴일', '2028-10-09': '한글날', '2028-12-25': '성탄절',
};
const pd = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const dk = t => new Date(t).toISOString().slice(0, 10);
const WD = '일월화수목금토';
const fmtD = t => { const z = new Date(t); return `${z.getUTCFullYear()}년 ${z.getUTCMonth() + 1}월 ${z.getUTCDate()}일 (${WD[z.getUTCDay()]})`; };
const fmtS = t => { const z = new Date(t); return `${z.getUTCMonth() + 1}/${z.getUTCDate()}`; };
let calMode = 6, calHol = true, calZoom = 'fit', calSel = -1;
const calOverride = new Map();   // activity id → earliest start (work-day index)
function workdays(start, need) {
  const W = []; let t = pd(start), g = 0;
  while (W.length < need && g < 6000) {
    const w = new Date(t).getUTCDay();
    const ok = (calMode === 7 || (calMode === 6 ? w !== 0 : (w !== 0 && w !== 6))) && !(calHol && HOL[dk(t)]);
    if (ok) W.push(t); t += DAY; g++;
  }
  return W;
}
const isWork = t => { const w = new Date(t).getUTCDay(); return (calMode === 7 || (calMode === 6 ? w !== 0 : (w !== 0 && w !== 6))) && !(calHol && HOL[dk(t)]); };
function calPlan(extraOverride) {
  const m = model(), p = P();
  const mi = new Float64Array(m.n);
  m.acts.forEach((a, i) => { const v = calOverride.get(a.id); if (v != null) mi[i] = v; });
  if (extraOverride) mi[extraOverride[0]] = extraOverride[1];
  const r = sched(m, p.d, { minES: mi });
  return { m, p, r, mi };
}
let calCache = null;
function renderCal() {
  if (!FL.net || !FL.net.acts.length) return;
  const { m, p, r } = calPlan(), C = COL();
  const base = sched(m, p.d);
  const need = Math.max(r.T, p.c.contract, base.T) + 40;
  const W = workdays(p.c.start, need);
  const t0 = pd(p.c.start);
  const endT = W[Math.max(0, Math.ceil(r.T) - 1)] + DAY, endC = W[Math.max(0, p.c.contract - 1)] + DAY;
  const lastT = Math.max(endT, endC) + 14 * DAY;
  const days = Math.round((lastT - t0) / DAY);
  const sc = $('#calSc'), boxW = sc.clientWidth || 900;
  const px = calZoom === 'week' ? 22 : calZoom === 'month' ? 5 : Math.max(innerWidth < 600 ? 1.6 : 1.2, (boxW - 16) / days);
  const Wd = Math.ceil(days * px) + 16, rowH = 32, top = 56;
  const list = m.order.slice().sort((a, b) => base.ES[a] - base.ES[b] || base.TF[a] - base.TF[b]);
  const H = top + list.length * rowH + 30;
  const X = t => 8 + (t - t0) / DAY * px;
  const xs = w => X(W[Math.min(W.length - 1, Math.floor(w))]);         // start of work day w
  const xe = w => w <= 0 ? X(W[0]) : X(W[Math.min(W.length - 1, Math.ceil(w) - 1)] + DAY); // end of the w-th work day
  let g = `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${C.red}" stroke-width="2" opacity=".45"/></pattern></defs>`;
  // non-working days
  let nonWork = 0, hols = 0;
  for (let d = 0; d < days; d++) {
    const t = t0 + d * DAY; if (isWork(t)) continue;
    const h = calHol && HOL[dk(t)]; if (t < endT) { nonWork++; if (h) hols++; }
    g += `<rect x="${X(t)}" y="${top - 6}" width="${Math.max(1, px)}" height="${H - top - 18}" fill="${h ? C.red : C.mut}" opacity="${h ? .1 : .055}"><title>${fmtD(t)}${h ? ' · ' + h : ' · 휴무'}</title></rect>`;
  }
  // month header
  const z0 = new Date(t0); let mt = Date.UTC(z0.getUTCFullYear(), z0.getUTCMonth(), 1);
  while (mt < lastT) {
    const z = new Date(mt), nx = Date.UTC(z.getUTCFullYear(), z.getUTCMonth() + 1, 1);
    const a = Math.max(X(mt), 8), b = X(nx);
    g += `<line x1="${X(mt)}" x2="${X(mt)}" y1="6" y2="${H - 18}" stroke="${C.line}"/>`;
    if (b - a > 26) g += `<text x="${a + 6}" y="22" font-size="12" font-weight="700" fill="${C.ink}">${(z.getUTCMonth() === 0 || mt <= t0) && b - a > 64 ? z.getUTCFullYear() + '.' : ''}${z.getUTCMonth() + 1}월</text>`;
    mt = nx;
  }
  // week / day ticks
  if (px >= 4) for (let d = 0; d < days; d++) { const t = t0 + d * DAY, w = new Date(t).getUTCDay(); if (w === 1) { g += `<line x1="${X(t)}" x2="${X(t)}" y1="34" y2="${top - 6}" stroke="${C.line}"/>`; if (px >= 9) g += `<text x="${X(t) + 3}" y="47" font-size="10" fill="${C.mut}">${fmtS(t)}</text>`; } }
  if (px >= 18) for (let d = 0; d < days; d++) { const t = t0 + d * DAY; g += `<text x="${X(t) + px / 2}" y="${top - 12}" font-size="9" text-anchor="middle" fill="${isWork(t) ? C.mut : C.red}">${WD[new Date(t).getUTCDay()]}</text>`; }
  g += `<line x1="0" x2="${Wd}" y1="${top - 6}" y2="${top - 6}" stroke="${C.line}"/>`;
  list.forEach((i, ri) => {
    const a = m.acts[i], y = top + ri * rowH, cp = r.crit[i], sel = i === calSel;
    if (ri % 2) g += `<rect x="0" y="${y}" width="${Wd}" height="${rowH}" fill="${C.soft}" opacity=".35"/>`;
    if (p.d[i] <= 0) { const x = xs(r.ES[i]); g += `<path d="M${x} ${y + 8} l8 8 l-8 8 l-8 -8z" fill="${cp ? C.red : C.blue}"/>`; return; }
    const x1 = xs(r.ES[i]), x2 = xe(r.EF[i]);
    // float tail
    if (r.TF[i] > 0.5) g += `<line x1="${x2}" x2="${xe(r.LF[i])}" y1="${y + rowH / 2}" y2="${y + rowH / 2}" stroke="${C.gl}" stroke-width="2" stroke-dasharray="2 4" stroke-linecap="round"/><circle cx="${xe(r.LF[i])}" cy="${y + rowH / 2}" r="2.5" fill="${C.gl}"/>`;
    // pushed start (dragged) shown hatched
    if (r.ES[i] > base.ES[i] + 0.5 && calOverride.has(a.id)) g += `<rect x="${xs(base.ES[i])}" y="${y + 9}" width="${Math.max(0, x1 - xs(base.ES[i]))}" height="${rowH - 18}" fill="url(#hatch)" rx="3"/>`;
    g += `<rect class="cb" data-i="${i}" x="${x1}" y="${y + 6}" width="${Math.max(3, x2 - x1)}" height="${rowH - 12}" rx="6" fill="${cp ? C.red : C.blue}" opacity="${cp ? 1 : .62}" ${sel ? `stroke="${C.ink}" stroke-width="2"` : ''}/>`;
    if (x2 - x1 > 54) g += `<text x="${x1 + 8}" y="${y + rowH / 2 + 4}" font-size="11" font-weight="600" fill="#fff" pointer-events="none">${p.d[i]}일</text>`;
  });
  // completion markers
  const ln = (x, col, lab, dash, up) => `<line x1="${x}" x2="${x}" y1="${top - 6}" y2="${H - 22}" stroke="${col}" stroke-width="2" ${dash ? 'stroke-dasharray="5 4"' : ''}/><path d="M${x} ${H - 22} l6 6 l-6 6 l-6 -6z" fill="${col}"/><text x="${x + (up ? -10 : 10)}" y="${H - 6}" font-size="11" font-weight="700" fill="${col}" text-anchor="${up ? 'end' : 'start'}">${lab}</text>`;
  const late = endT > endC;
  g += ln(X(endC), C.ink, '계약 준공 ' + fmtS(endC - DAY), true, late);
  g += ln(X(endT), C.red, '예상 준공 ' + fmtS(endT - DAY), false, !late);
  sc.innerHTML = `<svg width="${Wd}" height="${H}" viewBox="0 0 ${Wd} ${H}" style="${FONT}" role="img" aria-label="달력 공정표, 예상 준공 ${fmtD(endT - DAY)}">${g}</svg>`;
  $('#calLab').innerHTML = `<div class="hd">공정 · ${list.length}개</div>` + list.map(i => `<div class="${r.crit[i] ? 'cp' : ''}${i === calSel ? ' sel' : ''}" data-i="${i}"><b>${esc(m.acts[i].id)}</b>${esc(m.acts[i].name)}</div>`).join('');
  $('#calLab').querySelectorAll('div[data-i]').forEach(d => d.style.height = rowH + 'px');
  // headline + KPIs
  const lateW = Math.ceil(r.T) - p.c.contract, lateCal = Math.round((endT - endC) / DAY);
  $('#calTitle').innerHTML = lateCal === 0 ? `예상 준공일은 ${fmtD(endT - DAY).replace(/ \(.\)/, '')}, <em class="ok">계약 준공일에 딱 맞습니다.</em>` : lateW > 0 ? `예상 준공일은 ${fmtD(endT - DAY).replace(/ \(.\)/, '')}, 계약보다 <em>${lateCal}일</em> 늦습니다.` : `예상 준공일은 ${fmtD(endT - DAY).replace(/ \(.\)/, '')}, 계약보다 <em class="ok">${-lateCal}일</em> 여유가 있습니다.`;
  $('#calKpis').innerHTML = [['착공일', fmtD(t0).replace(/^\d+년 /, '')], ['예상 준공일', fmtD(endT - DAY).replace(/^\d+년 /, ''), lateW > 0 ? 'red' : ''], ['계약 준공일', fmtD(endC - DAY).replace(/^\d+년 /, '')], ['쉬는 날 · 그중 공휴일', `${nonWork}일 · ${hols}일`]]
    .map(x => `<div><p>${x[0]}</p><b class="num ${x[2] || ''}">${x[1]}</b></div>`).join('');
  $('#calReset').hidden = !calOverride.size;
  calCache = { m, p, r, base, W, X, xs, xe, px, t0, list, top, rowH };
  renderCalInfo();
}
function renderCalInfo() {
  const box = $('#calInfo'); if (!calCache || calSel < 0) { box.innerHTML = '공정 이름이나 막대를 누르면 날짜와 여유가 여기에 나옵니다.'; return; }
  const { m, p, r, W } = calCache, i = calSel, a = m.acts[i];
  const s = W[Math.floor(r.ES[i])], e = W[Math.max(0, Math.ceil(r.EF[i]) - 1)];
  const pr = a.pi.map(j => m.acts[j].name).join(', ') || '없음', su = a.succ.map(j => m.acts[j].name).join(', ') || '없음';
  box.innerHTML = `<b>${esc(a.id)} ${esc(a.name)}</b> · ${fmtD(s)} → ${fmtD(e)} · ${p.d[i]}작업일 · ${r.crit[i] ? '<b style="color:var(--red)">주공정</b>' : `여유 <b>${Math.round(r.TF[i])}일</b>`}<br>선행: ${esc(pr)} · 후행: ${esc(su)}`;
}
RENDER.cal = renderCal;
$('#calMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; calMode = +b.dataset.v; $$('#calMode button').forEach(x => x.classList.toggle('on', x === b)); renderCal(); });
$('#calZoom').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; calZoom = b.dataset.v; $$('#calZoom button').forEach(x => x.classList.toggle('on', x === b)); renderCal(); });
$('#calHol').addEventListener('change', e => { calHol = e.target.checked; renderCal(); });
$('#calReset').onclick = () => { calOverride.clear(); renderCal(); };
$('#calLab').addEventListener('click', e => { const d = e.target.closest('div[data-i]'); if (!d) return; calSel = +d.dataset.i; renderCal(); });
{ // drag a bar to push its start
  const sc = $('#calSc'), tip = $('#calTip'); let drag = null, raf = 0;
  sc.addEventListener('pointerdown', e => {
    const b = e.target.closest('rect.cb'); if (!b || !calCache) return;
    const i = +b.dataset.i; const { m } = calCache;
    const without = new Map(calOverride); without.delete(m.acts[i].id);
    const keep = new Map(calOverride); calOverride.clear(); without.forEach((v, k) => calOverride.set(k, v));
    const free = calPlan().r.ES[i]; calOverride.clear(); keep.forEach((v, k) => calOverride.set(k, v));
    drag = { i, x0: e.clientX, es0: calCache.r.ES[i], free, moved: false, T0: calCache.r.T };
    sc.setPointerCapture(e.pointerId); sc.classList.add('drag'); e.preventDefault();
  });
  sc.addEventListener('pointermove', e => {
    if (!drag) return; const dx = e.clientX - drag.x0; if (Math.abs(dx) > 3) drag.moved = true; if (!drag.moved) return;
    const { W, t0, px, m, p } = calCache;
    const t = W[Math.floor(drag.es0)] + dx / px * DAY;
    let w = W.findIndex(x => x >= t - DAY / 2); if (w < 0) w = W.length - 1;
    w = Math.max(Math.round(drag.free), w);
    calOverride.set(m.acts[drag.i].id, w);
    cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      calSel = drag.i; renderCal();
      const r = calCache.r, base = sched(model(), p.d), push = w - Math.round(drag.free), dT = Math.ceil(r.T) - Math.ceil(base.T);
      const lateNow = Math.max(0, Math.ceil(r.T) - p.c.contract), lateBase = Math.max(0, Math.ceil(base.T) - p.c.contract);
      const fl = Math.round(sched(model(), p.d).TF[drag.i]);
      tip.hidden = false; tip.style.left = Math.min(innerWidth - 310, e.clientX + 16) + 'px'; tip.style.top = (e.clientY + 18) + 'px';
      tip.innerHTML = `<b>${esc(m.acts[drag.i].name)}</b>착수 ${fmtS(W[w])} · ${push}작업일 미룸<br>` +
        (dT <= 0 ? `<span class="g">여유 ${fl}일 안 — 준공일 그대로</span>` : `<span class="r">준공 +${dT}작업일 · 지체상금 +${won((lateNow - lateBase) * p.pen)}</span>`);
    });
  });
  const end = e => { if (!drag) return; sc.classList.remove('drag'); tip.hidden = true; if (!drag.moved) { calSel = drag.i; renderCal(); } drag = null; };
  sc.addEventListener('pointerup', end); sc.addEventListener('pointercancel', end);
}

/* ============================================================
   2. 확률 공기 (Monte-Carlo)
   ============================================================ */
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function gamma(r, k) { if (k < 1) return gamma(r, k + 1) * Math.pow(r(), 1 / k); const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { let x, v; do { x = gauss(r); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = r(); if (u < 1 - .0331 * x ** 4 || Math.log(u) < .5 * x * x + d * (1 - v + Math.log(v))) return d * v; } }
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + .3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x)); };
const Phi = z => .5 * (1 + erf(z / Math.SQRT2));
const WEATHER = /토공|터파기|흙막이|굴착|기초|골조|철골|커튼월|외장|외부|조경|포장|방수|도로|지붕|옥상/;
let riskU = .5, riskWx = true, riskN = 10000, riskTarget = 80, riskCurveDirty = true, riskCurve = null, riskRes = null, riskAnim = 0;
function shape(i) {
  const a = FL.net.acts[i], s = .05 + .4 * riskU, w = riskWx && WEATHER.test(a.name) ? 1.6 : 1;
  const lo = 1 - .5 * s, hi = 1 + s * w;
  return { lo, hi, al: 1 + 4 * (1 - lo) / (hi - lo), be: 1 + 4 * (hi - 1) / (hi - lo), w };
}
function sampleG(R, seed) {   // multiplicative duration factors, R runs × n activities
  const n = FL.net.acts.length, G = new Float32Array(R * n), rr = rng(seed), S = FL.net.acts.map((a, i) => shape(i));
  for (let k = 0; k < R; k++) for (let i = 0; i < n; i++) { const s = S[i], x = gamma(rr, s.al), y = gamma(rr, s.be); G[k * n + i] = s.lo + x / (x + y) * (s.hi - s.lo); }
  return G;
}
function fwdT(m, d, G, off, EF) { let T = 0; for (const i of m.order) { let s = 0; for (const p of m.pi[i]) if (EF[p] > s) s = EF[p]; EF[i] = s + d[i] * G[off + i]; if (EF[i] > T) T = EF[i]; } return T; }
function renderRisk(animate) {
  if (!FL.net || !FL.net.acts.length) return;
  const m = model(), p = P(), n = m.n, N = riskN;
  cancelAnimationFrame(riskAnim);
  const G = sampleG(N, 7919 + Math.round(riskU * 1000) + (riskWx ? 1 : 0));
  const Ts = new Float32Array(N), critC = new Float64Array(n), EF = new Float64Array(n), dur = new Float64Array(n);
  let done = 0;
  const step = () => {
    const upto = animate ? Math.min(N, done + Math.max(150, Math.ceil(N / 46))) : N;
    for (let k = done; k < upto; k++) {
      for (let i = 0; i < n; i++) dur[i] = p.d[i] * G[k * n + i];
      const r = sched(m, dur); Ts[k] = r.T; for (let i = 0; i < n; i++) if (r.crit[i]) critC[i]++;
    }
    done = upto; drawRisk(Ts.subarray(0, done), critC, done, N, p, m);
    const pg = $('#mcPg'); pg.style.width = (done / N * 100) + '%';
    if (done < N) riskAnim = requestAnimationFrame(step); else { pg.style.width = '0'; riskRes = { Ts: Ts.slice(), critC, N }; }
  };
  step();
  renderRiskCurve();
}
function drawRisk(Ts, critC, done, N, p, m) {
  const C = COL(); const c = p.c.contract, n = Ts.length; if (!n) return;
  const sorted = Float32Array.from(Ts).sort(); const q = f => sorted[Math.min(n - 1, Math.floor(f * n))];
  let on = 0, sum = 0, penSum = 0; for (let k = 0; k < n; k++) { sum += Ts[k]; if (Ts[k] <= c + 1e-9) on++; penSum += Math.max(0, Math.ceil(Ts[k] - 1e-9) - c); }
  const prob = on / n, mean = sum / n, ePen = penSum / n * p.pen;
  $('#mcProb').textContent = Math.round(prob * 100); $('#mcRuns').textContent = `${done.toLocaleString('ko-KR')} / ${N.toLocaleString('ko-KR')}회`;
  $('#riskTitle').innerHTML = prob >= .78 ? `계약 공기 ${c}일 안에 끝날 확률은 <em class="ok">${Math.round(prob * 100)}%</em>입니다.` : prob >= .5 ? `계약 공기 ${c}일 안에 끝날 확률은 <em>${Math.round(prob * 100)}%</em>입니다.` : `계약 공기 ${c}일 안에 끝날 확률은 <em>${Math.round(prob * 100)}%</em>뿐입니다.`;
  $('#mcKpis').innerHTML = [['평균 공기', fmtN(mean, 1) + '일'], ['P50 · 반반', fmtN(q(.5), 0) + '일'], ['P80 · 열에 여덟', fmtN(q(.8), 0) + '일'], ['기대 지체상금', won(ePen)]].map(x => `<div><p>${x[0]}</p><b class="num">${x[1]}</b></div>`).join('');
  // histogram + cumulative line
  const box = $('#mcHist'), Wd = box.clientWidth || 700, H = box.clientHeight || 300, L = 46, R = 46, B = 30, Tp = 16;
  const lo = Math.floor(Math.min(sorted[0], c, p.T) - 2), hi = Math.ceil(Math.max(sorted[n - 1], c, p.T) + 2);
  const bins = new Array(hi - lo + 1).fill(0); for (let k = 0; k < n; k++) bins[Math.floor(Ts[k]) - lo]++;
  const mx = Math.max(...bins) * 1.12 || 1;
  const X = v => L + (Wd - L - R) * (v - lo) / (hi - lo + 1), Y = v => Tp + (H - Tp - B) * (1 - v / mx);
  const bw = Math.max(1, (Wd - L - R) / (hi - lo + 1) - (Wd > 600 ? 2 : 1));
  let g = `<rect x="${X(c + 1)}" y="${Tp}" width="${Math.max(0, X(hi + 1) - X(c + 1))}" height="${H - Tp - B}" fill="${C.redS}" opacity=".7"/>`;
  g += `<text x="${X(c + 1) + 8}" y="${Tp + 16}" font-size="12" font-weight="700" fill="${C.red}">지연 구간 · ${Math.round((1 - prob) * 100)}%</text>`;
  bins.forEach((v, j) => { if (!v) return; const d = lo + j; g += `<rect x="${X(d) + 1}" y="${Y(v)}" width="${bw}" height="${H - B - Y(v)}" rx="2" fill="${d > c ? C.red : C.blue}" opacity="${d > c ? .85 : .7}"><title>${d}일: ${v.toLocaleString('ko-KR')}회 (${fmtN(v / n * 100, 1)}%)</title></rect>`; });
  // cumulative probability, on its own 0–100% scale drawn as a line across the plot
  let cum = 0, pts = []; bins.forEach((v, j) => { cum += v; pts.push(`${X(lo + j + 1)},${Tp + (H - Tp - B) * (1 - cum / n)}`); });
  g += `<polyline fill="none" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round" points="${X(lo)},${H - B} ${pts.join(' ')}" opacity=".85"/>`;
  for (const v of [0, .5, .8, 1]) g += `<text x="${Wd - R + 6}" y="${Tp + (H - Tp - B) * (1 - v) + 4}" font-size="10" fill="${C.mut}">${v * 100}%</text>`;
  const st = niceStep(hi - lo, Wd < 520 ? 3 : 6); for (let d = Math.ceil(lo / st) * st; d <= hi; d += st) g += `<text x="${X(d) + bw / 2}" y="${H - 10}" font-size="11" fill="${C.mut}" text-anchor="middle">${d}일</text>`;
  g += `<line x1="${L}" x2="${Wd - R}" y1="${H - B}" y2="${H - B}" stroke="${C.line}" stroke-width="1.5"/>`;
  const mk = (v, col, lab, row, dash) => `<line x1="${X(v + .5)}" x2="${X(v + .5)}" y1="${Tp}" y2="${H - B}" stroke="${col}" stroke-width="1.6" ${dash ? 'stroke-dasharray="4 4"' : ''}/><text x="${X(v + .5) + 5}" y="${Tp + 34 + row * 15}" font-size="11" font-weight="700" fill="${col}">${lab}</text>`;
  g += mk(c, C.ink, `계약 ${c}일`, 0, true) + (Math.round(p.T) !== c ? mk(Math.round(p.T), C.blue, `계획 ${Math.round(p.T)}일`, 1) : '') + mk(Math.round(q(.8)), C.red, `P80 ${Math.round(q(.8))}일`, 2);
  g += `<text x="${L}" y="${Tp - 4}" font-size="11" fill="${C.mut}">막대 = 그 공기로 끝난 횟수 · 선 = 누적 확률</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" style="${FONT}" role="img" aria-label="공기 분포, 계약 내 준공 확률 ${Math.round(prob * 100)}%">${g}</svg>`;
  // criticality index
  const all = [...critC].map((v, i) => [i, v / n]), always = all.filter(x => x[1] > .995), ci = all.filter(x => x[1] > .005 && x[1] <= .995).sort((a, b) => b[1] - a[1]).slice(0, 9);
  $('#mcCrit').innerHTML = (always.length ? `<p class="sub2" style="margin:0 0 4px">매번 주공정 · ${always.length}개</p><div class="ci-all">${always.map(([i]) => `<span>${esc(m.acts[i].name)}</span>`).join('')}</div><p class="sub2" style="margin:0 0 6px">상황에 따라 주공정이 되는 공정</p>` : '') + (ci.length ? '' : '<p class="hint">없음 — 주공정이 흔들리지 않습니다.</p>') + ci.map(([i, f]) => `<div class="r"><span>${esc(m.acts[i].name)}</span><div class="t"><i style="width:${(f * 100).toFixed(1)}%;opacity:${.35 + .65 * f}"></i></div><b>${Math.round(f * 100)}%</b></div>`).join('');
  // PERT formula along the deterministic critical path
  let mu = 0, va = 0; drivePaths(m, p.r).forEach(path => { let a1 = 0, v1 = 0; path.forEach(i => { const s = shape(i), d = p.d[i], A = d * s.lo, Bv = d * s.hi; a1 += (A + 4 * d + Bv) / 6; v1 += ((Bv - A) / 6) ** 2; }); if (a1 > mu) { mu = a1; va = v1; } });
  const sd = Math.sqrt(va), pz = sd ? Phi((c + .5 - mu) / sd) : (mu <= c ? 1 : 0);
  $('#mcPert').innerHTML = `<div><p>PERT 공식 (주공정선만)</p><b>${Math.round(pz * 100)}%</b></div><div><p>시뮬레이션 (모든 경로)</p><b style="color:var(--red)">${Math.round(prob * 100)}%</b></div>`;
  $('#mcPertNote').textContent = `기대 공기 μ = ${fmtN(mu, 1)}일, σ = ${fmtN(sd, 1)}일 → Z = ${fmtN((c + .5 - mu) / (sd || 1), 2)}. 공식은 주공정선 하나(기대 공기가 가장 긴 경로)만 보고, 시뮬레이션은 다른 경로가 늦어져 주공정이 바뀌는 경우까지 셉니다. 그래서 보통 시뮬레이션 확률이 더 낮습니다.`;
}
function renderRiskCurve() {
  if (!FL.net || !FL.net.acts.length) return;
  const m = model(), sn = FL.snaps, ev = FL.ev, c = FL.cfg(), pen = c.amount * 10000 * c.rate / 1000, n = m.n;
  if (riskCurveDirty || !riskCurve) {
    const R = 1200, G = sampleG(R, 104729 + Math.round(riskU * 1000) + (riskWx ? 1 : 0)), EF = new Float64Array(n);
    riskCurve = sn.map((s, k) => { let on = 0, pe = 0; for (let r = 0; r < R; r++) { const T = fwdT(m, s.d, G, r * n, EF); if (T <= c.contract + 1e-9) on++; pe += Math.max(0, Math.ceil(T - 1e-9) - c.contract); } return { k, P: on / R, eTot: ev[k].cum + pe / R * pen + c.indirect * s.r.T, det: ev[k].total }; });
    riskCurveDirty = false;
  }
  const C = COL(), tgt = riskTarget / 100;
  const need = riskCurve.find(x => x.P >= tgt), rOpt = riskCurve.reduce((b, x) => x.eTot < b.eTot ? x : b, riskCurve[0]);
  const opt = FL.opt;
  $('#tgtOut').textContent = riskTarget + '%';
  $('#tgtRes').innerHTML = need ? `${riskTarget}% 확률로 계약 공기를 지키려면 <b style="color:var(--red)">${need.k}일 단축</b> · 크래싱비 ${won(ev[need.k].cum)}` : `최대로 단축해도 ${riskTarget}%에 닿지 못합니다 (최대 ${Math.round(riskCurve[riskCurve.length - 1].P * 100)}%)`;
  $('#tgtApply').disabled = !need; $('#tgtApply').dataset.k = need ? need.k : '';
  $('#riskOpt').innerHTML = `기간이 확정이라고 보면 <b>${opt}일</b> 단축이 최적 · 불확실성까지 넣으면 <b style="color:var(--red)">${rOpt.k}일</b> 단축이 기대 총비용 ${won(rOpt.eTot)}로 가장 쌉니다` + (rOpt.k < opt ? ' — 공기가 흔들리면 주공정만 줄여서는 준공이 그만큼 당겨지지 않기 때문입니다.' : rOpt.k > opt ? ' — 늦어질 위험만큼 미리 더 줄여 두는 편이 쌉니다.' : '.');
  const chart = (box, f, col, fmt, extra, label) => {
    const Wd = box.clientWidth || 420, H = box.clientHeight || 220, L = 52, R = 14, Tp = 14, B = 28, K = Math.max(1, riskCurve.length - 1);
    const vals = riskCurve.map(f).concat(extra.also ? riskCurve.map(extra.also) : []); const lo = extra.min != null ? extra.min : Math.min(...vals) * .95, hi = extra.max != null ? extra.max : Math.max(...vals) * 1.05;
    const X = k => L + (Wd - L - R) * k / K, Y = v => Tp + (H - Tp - B) * (1 - (v - lo) / (hi - lo || 1));
    let g = ''; const st = extra.step || niceStep(hi - lo, 4);
    for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) g += `<line x1="${L}" x2="${Wd - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.line}"/><text x="${L - 6}" y="${Y(v) + 4}" font-size="10" fill="${C.mut}" text-anchor="end">${fmt(v)}</text>`;
    const tk = Math.max(1, Math.ceil(K / 6)); for (let k = 0; k <= K; k += tk) g += `<text x="${X(k)}" y="${H - 8}" font-size="10" fill="${C.mut}" text-anchor="middle">${k}일</text>`;
    g += extra.pre ? extra.pre(X, Y) : '';
    g += `<polyline fill="none" stroke="${col}" stroke-width="2.6" stroke-linejoin="round" points="${riskCurve.map((x, k) => X(k) + ',' + Y(f(x))).join(' ')}"/>`;
    g += extra.post ? extra.post(X, Y) : '';
    box.innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" style="${FONT}" role="img" aria-label="${label}">${g}</svg>`;
  };
  chart($('#pkChart'), x => x.P, C.red, v => Math.round(v * 100) + '%', {
    min: 0, max: 1, step: .25,
    pre: (X, Y) => `<line x1="${X(0)}" x2="${X(riskCurve.length - 1)}" y1="${Y(tgt)}" y2="${Y(tgt)}" stroke="${C.ink}" stroke-dasharray="4 4"/><text x="${X(0) + 4}" y="${Y(tgt) - 6}" font-size="11" font-weight="700" fill="${C.ink}">목표 ${riskTarget}%</text>`,
    post: (X, Y) => (need ? `<circle cx="${X(need.k)}" cy="${Y(need.P)}" r="6" fill="${C.card}" stroke="${C.red}" stroke-width="3"/>` : '') + `<circle cx="${X(FL.k)}" cy="${Y(riskCurve[FL.k].P)}" r="4.5" fill="${C.blue}"/>`,
  }, '단축일수별 계약 내 준공 확률');
  chart($('#ekChart'), x => x.eTot, C.red, v => won(v).replace('만원', '만').replace('억원', '억'), {
    also: x => x.det,
    pre: (X, Y) => `<polyline fill="none" stroke="${C.gl}" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" points="${riskCurve.map((x, k) => X(k) + ',' + Y(x.det)).join(' ')}"/>`,
    post: (X, Y) => `<circle cx="${X(rOpt.k)}" cy="${Y(rOpt.eTot)}" r="6" fill="${C.card}" stroke="${C.red}" stroke-width="3"/><circle cx="${X(opt)}" cy="${Y(riskCurve[opt].det)}" r="5" fill="${C.card}" stroke="${C.gl}" stroke-width="2.5"/>`,
  }, '단축일수별 기대 총비용');
  // three-point table
  const p = P();
  $('#tpTbl').innerHTML = '<thead><tr><th>공정</th><th style="text-align:right">낙관 a</th><th style="text-align:right">보통 m</th><th style="text-align:right">비관 b</th><th>날씨</th></tr></thead><tbody>' +
    m.order.map(i => { const s = shape(i), d = p.d[i]; return `<tr><td style="padding:8px 6px">${esc(m.acts[i].name)}</td><td class="num" style="text-align:right;padding:8px 6px">${fmtN(d * s.lo, 1)}</td><td class="num" style="text-align:right;padding:8px 6px;font-weight:700">${d}</td><td class="num" style="text-align:right;padding:8px 6px">${fmtN(d * s.hi, 1)}</td><td style="padding:8px 6px">${s.w > 1 ? '<span class="tag red">민감</span>' : ''}</td></tr>`; }).join('') + '</tbody>';
}
RENDER.risk = () => renderRisk(false);
{
  const u = $('#riskU'); setP(u);
  const lab = () => { const v = +u.value; $('#riskUOut').textContent = v < 34 ? '낮음' : v < 67 ? '보통' : '높음'; };
  lab();
  let t = 0;
  u.addEventListener('input', () => { setP(u); lab(); riskU = +u.value / 100; riskCurveDirty = true; clearTimeout(t); t = setTimeout(() => renderRisk(false), 120); });
  $('#riskWx').addEventListener('change', e => { riskWx = e.target.checked; riskCurveDirty = true; renderRisk(false); });
  $('#riskN').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; riskN = +b.dataset.v; $$('#riskN button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#mcRun').onclick = () => renderRisk(true);
  const tg = $('#tgt'); setP(tg);
  tg.addEventListener('input', () => { setP(tg); riskTarget = +tg.value; renderRiskCurve(); });
  $('#tgtApply').onclick = () => { const k = +$('#tgtApply').dataset.k; if (isFinite(k)) { FL.setK(k); } };
}

/* ============================================================
   3. 진도관리 (EVM)
   ============================================================ */
let evDay = 0, evPreset = 'late', evOv = new Map(), evPlay = 0, evRec = null;
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; }
function factors(a) {
  const h = hash(a.id + a.name);
  if (evPreset === 'plan') return { pf: 1, cf: 1 };
  if (evPreset === 'cost') return { pf: 1, cf: 1.08 + .12 * h };
  const heavy = WEATHER.test(a.name);
  return { pf: heavy ? .8 + .1 * h : .93 + .07 * h, cf: 1.02 + .1 * h };
}
function evInit() { evOv.clear(); evRec = null; const p = FL.snaps.length ? P() : null; if (p) evDay = Math.round(p.T * .45); }
function evState() {
  const m = model(), p = P(), r = p.r, n = m.n;
  const bud = m.acts.map((a, i) => a.cn + (isFinite(a.slope) ? a.slope * (a.dn - p.d[i]) : 0));
  const BAC = bud.reduce((s, v) => s + v, 0);
  const plannedPct = (i, t) => p.d[i] <= 0 ? (t >= r.ES[i] ? 1 : 0) : clamp((t - r.ES[i]) / p.d[i]);
  const dA = Float64Array.from(p.d, (d, i) => d / factors(m.acts[i]).pf), rA = sched(m, dA);
  const actualPct = (i, t) => dA[i] <= 0 ? (t >= rA.ES[i] ? 1 : 0) : clamp((t - rA.ES[i]) / dA[i]);
  const PV = t => bud.reduce((s, b, i) => s + b * plannedPct(i, t), 0);
  const s = evDay;
  const pct = m.acts.map((a, i) => evOv.has(a.id) ? evOv.get(a.id).pct : actualPct(i, s));
  const ac = m.acts.map((a, i) => evOv.has(a.id) && evOv.get(a.id).ac != null ? evOv.get(a.id).ac : bud[i] * pct[i] * factors(a).cf);
  const EV = bud.reduce((t, b, i) => t + b * pct[i], 0), AC = ac.reduce((t, v) => t + v, 0), PVs = PV(s);
  // forecast: done work fixed, work in progress continues at its observed rate, the rest at plan
  const dur = new Float64Array(n), mi = new Float64Array(n), rem = new Float64Array(n), rate = new Float64Array(n);
  m.acts.forEach((a, i) => {
    const pp = plannedPct(i, s), q = pct[i];
    if (q >= .999) { dur[i] = 0; mi[i] = Math.min(s, rA.EF[i]); rem[i] = 0; rate[i] = 1; return; }
    const obs = q > 0 && q < .999 && pp > .02 ? clamp(q / Math.max(q, pp), .3, 1.5) : 1; rate[i] = obs;
    rem[i] = p.d[i] * (1 - q) / (q > 0 ? obs : 1); dur[i] = Math.ceil(rem[i] - 1e-9); mi[i] = s;
  });
  const fr = sched(m, dur, { minES: mi });
  // earned schedule: the day the plan expected to have earned what has been earned
  let ES = 0; { let lo = 0, hi = p.T; for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (PV(mid) < EV) lo = mid; else hi = mid; } ES = lo; }
  return { rA, m, p, r, bud, BAC, pct, ac, EV, AC, PVs, PV, plannedPct, actualPct, fr, dur, mi, s, ES, Tf: fr.T, n };
}
function evRecovery(S) {
  const { m, p, dur, mi } = S;
  const elems = [];
  m.acts.forEach((a, i) => { if (dur[i] <= 0 || !isFinite(a.slope)) return; const cap = Math.floor((p.d[i] - a.dc) * dur[i] / Math.max(1, p.d[i])); if (cap > 0) elems.push({ key: 'a' + i, type: 'act', i, slope: a.slope, cap }); });
  const steps = crashG(m, dur, elems, { minES: mi });
  const tot = steps.map((st, k) => ({ k, T: st.T, cum: st.cum, pen: Math.max(0, Math.ceil(st.T - 1e-9) - p.c.contract) * p.pen }));
  tot.forEach(x => x.total = x.cum + x.pen + p.c.indirect * x.T);
  const best = tot.reduce((b, x) => x.total < b.total - 1e-9 ? x : b, tot[0]);
  const hit = tot.find(x => x.T <= p.c.contract + 1e-9);
  return { steps, tot, best, hit };
}
function gaugeSVG(v, label, C) {
  const lo = .5, hi = 1.5, a = clamp((v - lo) / (hi - lo)) * Math.PI, cx = 110, cy = 100, R = 80;
  const arc = (f0, f1, col, w) => { const a0 = Math.PI * (1 - f0), a1 = Math.PI * (1 - f1); return `<path d="M${cx + R * Math.cos(a0)} ${cy - R * Math.sin(a0)} A${R} ${R} 0 0 1 ${cx + R * Math.cos(a1)} ${cy - R * Math.sin(a1)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`; };
  const col = v < .95 ? C.red : v > 1.05 ? C.blue : C.ink;
  const nx = cx + (R - 16) * Math.cos(Math.PI - a), ny = cy - (R - 16) * Math.sin(Math.PI - a);
  return `<svg viewBox="0 0 220 128" style="${FONT}">${arc(0, .45, C.redS, 14)}${arc(.45, .55, C.line, 14)}${arc(.55, 1, C.blueS, 14)}${arc(0, clamp((v - lo) / (hi - lo)), col, 5)}
    <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${C.ink}" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="6" fill="${C.ink}"/>
    <text x="${cx}" y="${cy - 26}" text-anchor="middle" font-size="26" font-weight="800" fill="${col}">${v.toFixed(2)}</text>
    <text x="${cx - R}" y="${cy + 22}" font-size="10" fill="${C.mut}" text-anchor="middle">0.5</text><text x="${cx + R}" y="${cy + 22}" font-size="10" fill="${C.mut}" text-anchor="middle">1.5</text><text x="${cx}" y="${cy + 24}" font-size="12" font-weight="700" fill="${C.ink}" text-anchor="middle">${label}</text></svg>`;
}
function renderEvm() {
  evSeen = true;
  if (!FL.net || !FL.net.acts.length) return;
  const sl = $('#evDay'), p0 = P(), m0 = model(); const Tend = Math.ceil(Math.max(p0.T, sched(m0, Float64Array.from(p0.d, (d, i) => d / factors(m0.acts[i]).pf)).T)); sl.max = Tend; if (evDay > Tend) evDay = Math.round(p0.T * .45); sl.value = evDay; setP(sl);
  const S = evState(), { m, p, s } = S, C = COL();
  const Wd = new Date(pd(p.c.start)); const W = workdays(p.c.start, Math.ceil(Math.max(S.Tf, p.T, p.c.contract)) + 5);
  $('#evDayOut').textContent = `${s}일차 · ${fmtS(W[Math.min(W.length - 1, s)])}`;
  const SPI = S.PVs ? S.EV / S.PVs : 1, CPI = S.AC ? S.EV / S.AC : 1, EAC = CPI ? S.BAC / CPI : S.BAC;
  const lateF = Math.ceil(S.Tf - 1e-9) - p.c.contract, penF = Math.max(0, lateF) * p.pen;
  $('#evG').innerHTML = `<div class="gauge">${gaugeSVG(SPI, 'SPI · 공정', C)}<p>${SPI < .95 ? '계획보다 느림' : SPI > 1.05 ? '계획보다 빠름' : '계획대로'}</p></div><div class="gauge">${gaugeSVG(CPI, 'CPI · 원가', C)}<p>${CPI < .95 ? '예산 초과' : CPI > 1.05 ? '예산 절감' : '예산대로'}</p></div>`;
  $('#evKpis').innerHTML = [['계획 기성 PV', won(S.PVs)], ['실적 기성 EV', won(S.EV)], ['실투입비 AC', won(S.AC)], ['최종 예상 공사비 EAC', won(EAC), EAC > S.BAC * 1.005 ? 'red' : ''], ['예상 준공', `${Math.ceil(S.Tf)}일 (${fmtS(W[Math.min(W.length - 1, Math.ceil(S.Tf) - 1)])})`, lateF > 0 ? 'red' : 'blue'], ['실적 기준 공정 위치', `${fmtN(S.ES, 0)}일차 (${s - S.ES >= .5 ? Math.round(s - S.ES) + '일 늦음' : '정상'})`]]
    .map(x => `<div><p>${x[0]}</p><b class="num ${x[2] || ''}">${x[1]}</b></div>`).join('');
  $('#evTitle').innerHTML = S.pct.every(q => q >= .999) ? (lateF > 0 ? `${Math.ceil(S.Tf)}일차에 준공 — 계약보다 <em>${lateF}일</em> 늦었습니다.` : `${Math.ceil(S.Tf)}일차에 준공 — 계약보다 <em class="ok">${-lateF}일</em> 먼저 끝났습니다.`) : lateF > 0 ? `공사 ${s}일차, 이 추세면 준공이 <em>${lateF}일</em> 늦어집니다.` : `공사 ${s}일차, 이 추세면 계약보다 <em class="ok">${-lateF}일</em> 먼저 끝납니다.`;
  const al = $('#evAlert');
  if (lateF > 0) { al.className = 'ev-alert bad'; al.innerHTML = `<span>⚠ 예상 지체상금 ${won(penF)} · SPI ${SPI.toFixed(2)} · 실적이 계획보다 ${Math.max(0, Math.round(s - S.ES))}일 뒤처짐</span><button class="btn" type="button" id="evRecBtn">남은 공정 만회안 계산</button>`; }
  else { al.className = 'ev-alert ok'; al.innerHTML = `<span>✓ 계약 공기 안에 끝나는 추세입니다 · SPI ${SPI.toFixed(2)} · CPI ${CPI.toFixed(2)}</span>`; }
  const rb = $('#evRecBtn'); if (rb) rb.onclick = () => { evRec = evRecovery(S); drawEvRec(S); $('#evRecBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  if (evRec && lateF > 0) { evRec = evRecovery(S); drawEvRec(S); } else if (lateF <= 0) { evRec = null; $('#evRecBox').hidden = true; }
  drawEvS(S, EAC, C);
  drawEvTbl(S);
}
function drawEvS(S, EAC, C) {
  const { p, s, PV, BAC } = S, box = $('#evS'), Wd = box.clientWidth || 800, H = box.clientHeight || 300, L = 62, R = 18, Tp = 16, B = 30;
  const tMax = Math.max(S.Tf, p.T, p.c.contract, 1) * 1.04, yMax = Math.max(BAC, EAC, 1) * 1.08;
  const X = t => L + (Wd - L - R) * t / tMax, Y = v => Tp + (H - Tp - B) * (1 - v / yMax);
  let g = ''; const st = niceStep(yMax, 4);
  for (let v = 0; v <= yMax; v += st) g += `<line x1="${L}" x2="${Wd - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.line}"/><text x="${L - 6}" y="${Y(v) + 4}" font-size="10" fill="${C.mut}" text-anchor="end">${v ? won(v).replace('만원', '만').replace('억원', '억') : '0'}</text>`;
  const ts = niceStep(tMax, Wd < 520 ? 3 : 6); for (let t = 0; t <= tMax; t += ts) g += `<text x="${X(t)}" y="${H - 9}" font-size="10" fill="${C.mut}" text-anchor="middle">${t}일</text>`;
  const N = 90, path = (f, t1) => Array.from({ length: N + 1 }, (_, k) => { const t = t1 * k / N; return X(t) + ',' + Y(f(t)); }).join(' ');
  // history of EV / AC with the same site factors (overrides only touch today)
  const evAt = t => S.m.acts.reduce((a, x, i) => a + S.bud[i] * S.actualPct(i, t), 0);
  const acAt = t => S.m.acts.reduce((a, x, i) => a + S.bud[i] * S.actualPct(i, t) * factors(x).cf, 0);
  g += `<rect x="${X(s)}" y="${Tp}" width="${Math.max(0, X(tMax) - X(s))}" height="${H - Tp - B}" fill="${C.soft}" opacity=".6"/>`;
  g += `<polyline fill="none" stroke="${C.gl}" stroke-width="2.4" points="${path(PV, p.T)}"/>`;
  g += `<polyline fill="none" stroke="${C.blue}" stroke-width="3" points="${path(evAt, s)}"/>`;
  g += `<polyline fill="none" stroke="${C.red}" stroke-width="2.4" stroke-dasharray="6 4" points="${path(acAt, s)}"/>`;
  g += `<line x1="${X(s)}" y1="${Y(S.AC)}" x2="${X(S.Tf)}" y2="${Y(EAC)}" stroke="${C.red}" stroke-width="1.6" stroke-dasharray="2 5" stroke-linecap="round"/><circle cx="${X(S.Tf)}" cy="${Y(EAC)}" r="5" fill="${C.card}" stroke="${C.red}" stroke-width="2.5"/>`;
  g += `<line x1="${X(s)}" y1="${Y(S.EV)}" x2="${X(S.Tf)}" y2="${Y(BAC)}" stroke="${C.blue}" stroke-width="1.6" stroke-dasharray="2 5" stroke-linecap="round"/>`;
  const vl = (t, col, lab, dash, anc) => `<line x1="${X(t)}" x2="${X(t)}" y1="${Tp}" y2="${H - B}" stroke="${col}" stroke-width="1.6" ${dash ? 'stroke-dasharray="4 4"' : ''}/><text x="${X(t) + (anc === 'end' ? -6 : 6)}" y="${Tp + 12}" font-size="11" font-weight="700" fill="${col}" text-anchor="${anc}">${lab}</text>`;
  g += vl(s, C.ink, '기준일 ' + s + '일', false, s > tMax * .8 ? 'end' : 'start');
  g += Math.abs(X(p.c.contract) - X(s)) > 110 ? vl(p.c.contract, C.ink, '계약 ' + p.c.contract + '일', true, 'end') : vl(p.c.contract, C.ink, '', true, 'end');
  g += `<circle cx="${X(s)}" cy="${Y(S.EV)}" r="5.5" fill="${C.blue}" stroke="${C.card}" stroke-width="2"/><circle cx="${X(s)}" cy="${Y(S.PVs)}" r="4.5" fill="${C.gl}" stroke="${C.card}" stroke-width="2"/><circle cx="${X(s)}" cy="${Y(S.AC)}" r="4.5" fill="${C.red}" stroke="${C.card}" stroke-width="2"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" style="${FONT}" role="img" aria-label="기성 S커브, 계획 기성 ${won(S.PVs)}, 실적 기성 ${won(S.EV)}">${g}</svg>`;
}
function drawEvTbl(S) {
  const { m, p, s, pct, ac, plannedPct } = S;
  const all = m.order.slice().sort((a, b) => S.r.ES[a] - S.r.ES[b]);
  const rows = all.filter(i => (pct[i] < .999 && (S.r.ES[i] <= s + 30 || pct[i] > 0)) || (pct[i] >= .999 && S.r.EF[i] >= s - 25));
  const doneOld = all.filter(i => pct[i] >= .999 && !rows.includes(i)).length, later = all.length - rows.length - doneOld;
  $('#evTbl').innerHTML = '<thead><tr><th>공정</th><th>상태</th><th style="text-align:right">계획</th><th style="min-width:160px">실적 (끌어서 입력)</th><th style="text-align:right">실투입비 (만원)</th></tr></thead><tbody>' +
    rows.map(i => {
      const a = m.acts[i], pp = plannedPct(i, s), q = pct[i];
      const st = q >= .999 ? '<span class="st done">완료</span>' : q <= 0 ? (pp > 0 ? '<span class="st late">미착수 · 지연</span>' : '<span class="st wait">대기</span>') : q < pp - .05 ? '<span class="st late">진행 · 지연</span>' : '<span class="st prog">진행</span>';
      return `<tr data-id="${esc(a.id)}"><td style="padding:8px 6px;font-weight:${S.r.crit[i] ? 700 : 400}">${esc(a.name)}</td><td style="padding:8px 6px">${st}</td><td class="num" style="text-align:right;padding:8px 6px">${Math.round(pp * 100)}%</td>
      <td style="padding:6px"><div style="display:flex;gap:8px;align-items:center"><input class="mini-rng ${q < pp - .05 ? 'red' : ''}" type="range" min="0" max="100" step="1" value="${Math.round(q * 100)}" data-k="pct" aria-label="${esc(a.name)} 실적 공정률" style="--p:${q * 100}%"><b class="num" style="min-width:38px;text-align:right">${Math.round(q * 100)}%</b></div></td>
      <td style="padding:6px"><input class="in" data-k="ac" inputmode="decimal" value="${Math.round(ac[i]).toLocaleString('ko-KR')}" aria-label="${esc(a.name)} 실투입비"></td></tr>`;
    }).join('') + (doneOld || later ? `<tr class="evmore"><td colspan="5">${doneOld ? `앞서 끝난 공정 ${doneOld}개` : ''}${doneOld && later ? ' · ' : ''}${later ? `한 달 뒤 착수 예정 ${later}개` : ''}는 접어 두었습니다 · 기준일을 옮기면 나타납니다</td></tr>` : '') + '</tbody>';
}
function drawEvRec(S) {
  const box = $('#evRecBox'), R = evRec; if (!R) { box.hidden = true; return; } box.hidden = false;
  const { m, p } = S, best = R.best, tgt = R.hit || best;
  const pick = R.hit || R.tot[R.tot.length - 1];
  const t = tally(R.steps, pick.k);
  const base = R.tot[0];
  $('#evRecTitle').innerHTML = R.hit ? `남은 공정 ${t.size}개를 합쳐 <em>${pick.k}일</em> 당기면 계약 공기를 지킵니다.` : `남은 공정을 최대로 당겨도 <em>${Math.ceil(pick.T) - p.c.contract}일</em> 늦습니다.`;
  $('#evRecSub').innerHTML = `단축 비용 <b>${won(pick.cum)}</b> vs 그대로 두면 지체상금 <b style="color:var(--red)">${won(base.pen)}</b> · 총비용이 가장 작은 지점은 ${best.k}일 단축 (${won(best.total)})`;
  $('#evRecTbl').innerHTML = '<thead><tr><th>공정</th><th style="text-align:right">당길 일수</th><th style="text-align:right">하루 비용</th><th style="text-align:right">비용</th></tr></thead><tbody>' +
    [...t.entries()].map(([key, n]) => { const i = +key.slice(1), a = m.acts[i]; return `<tr><td style="padding:8px 6px">${esc(a.name)}</td><td class="num" style="text-align:right;padding:8px 6px;font-weight:700;color:var(--red)">−${n}일</td><td class="num" style="text-align:right;padding:8px 6px">${won(a.slope)}</td><td class="num" style="text-align:right;padding:8px 6px">${won(a.slope * n)}</td></tr>`; }).join('') + '</tbody>';
  box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
}
RENDER.evm = renderEvm;
{
  const sl = $('#evDay');
  sl.addEventListener('input', () => { evDay = +sl.value; evOv.clear(); setP(sl); cancelAnimationFrame(evPlay); $('#evPlay').textContent = '▶'; renderEvm(); });
  $('#evPreset').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; evPreset = b.dataset.v; evOv.clear(); $$('#evPreset button').forEach(x => x.classList.toggle('on', x === b)); renderEvm(); });
  $('#evPlay').onclick = () => {
    const btn = $('#evPlay');
    if (btn.textContent === '❚❚') { cancelAnimationFrame(evPlay); btn.textContent = '▶'; return; }
    btn.textContent = '❚❚'; evOv.clear(); const T = +sl.max; if (evDay >= T) evDay = 0; let last = performance.now(), acc = evDay;
    const st = now => { acc += (now - last) / 1000 * T / 9; last = now; evDay = Math.min(T, Math.round(acc)); renderEvm(); if (evDay < T) evPlay = requestAnimationFrame(st); else btn.textContent = '▶'; };
    evPlay = requestAnimationFrame(st);
  };
  $('#evTbl').addEventListener('input', e => {
    const t = e.target, tr = t.closest('tr'); if (!tr) return; const id = tr.dataset.id, cur = evOv.get(id) || {};
    const S = evState(), i = S.m.acts.findIndex(a => a.id === id);
    if (t.dataset.k === 'pct') { const v = +t.value / 100; t.style.setProperty('--p', t.value + '%'); t.nextElementSibling.textContent = t.value + '%'; evOv.set(id, { pct: v, ac: cur.ac != null ? cur.ac : null }); }
    else if (t.dataset.k === 'ac') { const v = +String(t.value).replace(/[^\d.]/g, ''); evOv.set(id, { pct: cur.pct != null ? cur.pct : S.pct[i], ac: isFinite(v) ? v : 0 }); }
    clearTimeout(tr._t); tr._t = setTimeout(() => { const keep = document.activeElement; const sel = keep && keep.closest && keep.closest('tr') ? [keep.closest('tr').dataset.id, keep.dataset.k] : null; renderEvm(); if (sel) { const el = document.querySelector(`#evTbl tr[data-id="${CSS.escape(sel[0])}"] [data-k="${sel[1]}"]`); if (el) el.focus(); } }, t.dataset.k === 'pct' ? 30 : 400);
  });
}

/* ============================================================
   4. 지연 시나리오
   ============================================================ */
const REASONS = [['rain', '🌧', '장마·우천'], ['mat', '🚚', '자재 반입 지연'], ['permit', '📄', '인허가 지연'], ['design', '✏️', '설계 변경'], ['civil', '📢', '민원·공사 중지'], ['safety', '⛑', '안전 사고']];
let scnLast = null, evSeen = false;
let scnEv = [], scnReason = 'rain', scnOn = { crash: true, ovl: false, ot: false }, scnOvl = { link: '', days: 5, cost: 250 }, scnOt = { act: -1, days: 5, cost: 450 };
function scnInit() {
  if (!FL.net || !FL.net.acts.length) return;
  const acts = FL.net.acts, ids = new Set(acts.map(a => a.id));
  scnEv = scnEv.filter(e => ids.has(e.id));
  $('#scnAct').innerHTML = acts.map((a, i) => `<option value="${esc(a.id)}">${esc(a.id)} · ${esc(a.name)}</option>`).join('');
  const p0 = FL.snaps[0].r; const cp = acts.find(a => p0.crit[a.i] && a.dn >= 20) || acts[0]; $('#scnAct').value = cp.id;
}
function scnDur(base, m) { const d = Float64Array.from(base); scnEv.forEach(e => { const i = m.acts.findIndex(a => a.id === e.id); if (i >= 0) d[i] += e.days; }); return d; }
function scnCritLinks(m, r) { const out = []; m.acts.forEach((a, j) => a.pi.forEach(i => { if (r.crit[i] && r.crit[j] && Math.abs(r.EF[i] - r.ES[j]) < 1e-6) out.push([i, j]); })); return out; }
function renderScn() {
  if (!FL.net || !FL.net.acts.length) return;
  const m = model(), p = P(), C = COL();
  const d1 = scnDur(p.d, m), r0 = sched(m, p.d), r1 = sched(m, d1);
  // option lists
  // only links / activities that sit on every critical path can move the finish by themselves
  const ps = drivePaths(m, r1), onAll = i => ps.every(P => P.includes(i));
  const linkAll = ([i, j]) => ps.every(P => { const k = P.indexOf(i); return k >= 0 && P[k + 1] === j; });
  const links = scnCritLinks(m, r1).sort((a, b) => (linkAll(b) - linkAll(a)) || Math.min(d1[b[0]], d1[b[1]]) - Math.min(d1[a[0]], d1[a[1]]));
  const lsel = $('#ovlLink'), keepL = scnOvl.link;
  lsel.innerHTML = links.map(([i, j]) => `<option value="${i}_${j}">${esc(m.acts[i].name)} → ${esc(m.acts[j].name)}${linkAll([i, j]) ? '' : ' (병행 경로 있음)'}</option>`).join('') || '<option value="">겹칠 수 있는 주공정 연결이 없습니다</option>';
  if (links.some(([i, j]) => `${i}_${j}` === keepL)) lsel.value = keepL; else if (links.length) { scnOvl.link = links[0].join('_'); lsel.value = scnOvl.link; } else scnOvl.link = '';
  const osel = $('#otAct'), cpActs = m.order.filter(i => r1.crit[i] && d1[i] >= 5).sort((a, b) => (onAll(b) - onAll(a)) || d1[b] - d1[a]);
  osel.innerHTML = cpActs.map(i => `<option value="${i}">${esc(m.acts[i].name)}${onAll(i) ? '' : ' (병행 경로 있음)'}</option>`).join('');
  if (!cpActs.includes(scnOt.act)) scnOt.act = cpActs.length ? cpActs[0] : -1; osel.value = scnOt.act;
  { const L = scnOvl.link ? scnOvl.link.split('_').map(Number) : null; const mx = L ? Math.max(1, Math.floor(Math.min(d1[L[0]], d1[L[1]]) / 2)) : 1; const el = $('#ovlDays'); el.max = mx; scnOvl.days = Math.min(scnOvl.days, mx); el.value = scnOvl.days; setP(el); $('#ovlDaysOut').textContent = scnOvl.days + '일'; }
  { const mx = scnOt.act >= 0 ? Math.max(1, Math.floor(d1[scnOt.act] * .25)) : 1; const el = $('#otDays'); el.max = mx; scnOt.days = Math.min(scnOt.days, mx); el.value = scnOt.days; setP(el); $('#otDaysOut').textContent = scnOt.days + '일'; }
  $$('.recard').forEach(c => c.classList.toggle('on', !!scnOn[c.dataset.k]));
  // event list
  $('#scnList').innerHTML = scnEv.length ? scnEv.map((e, k) => { const a = m.acts.find(x => x.id === e.id), R = REASONS.find(x => x[0] === e.reason) || REASONS[0];
    return `<div class="evc" data-k="${k}"><span class="ic">${R[1]}</span><span><b>${esc(a ? a.name : e.id)} +${e.days}일</b><small>${R[2]}</small></span><button class="x" type="button" data-del="${k}" aria-label="사건 삭제">×</button><input class="mini-rng red" type="range" min="1" max="40" step="1" value="${e.days}" style="--p:${(e.days - 1) / 39 * 100}%" aria-label="지연일"></div>`; }).join('') : '<p class="hint" style="margin:6px 0 0">아직 사건이 없습니다. 위에서 공정과 사유를 고르고 추가하세요.</p>';
  // waterfall: plan → each event's marginal effect → result
  const wf = [{ lab: '계획 공기', v: r0.T, base: 0, kind: 'base' }]; let prev = r0.T; const acc = Float64Array.from(p.d);
  scnEv.forEach(e => { const i = m.acts.findIndex(a => a.id === e.id); if (i < 0) return; acc[i] += e.days; const T = sched(m, acc).T; const R = REASONS.find(x => x[0] === e.reason) || REASONS[0]; wf.push({ lab: `${R[1]} ${m.acts[i].name} +${e.days}`, v: T - prev, base: prev, kind: T - prev > 0 ? 'up' : 'zero', ev: e.days }); prev = T; });
  wf.push({ lab: '지연 후 공기', v: r1.T, base: 0, kind: 'res' });
  const box = $('#scnW'), Wd = box.clientWidth || 600, rowH = 34, H = 14 + wf.length * rowH + 24, L = Wd < 520 ? 140 : 210;
  box.style.height = H + 'px';
  const lo = Math.max(0, Math.min(r0.T, p.c.contract) - 25), hi = Math.max(r1.T, p.c.contract) + 6;
  const X = v => L + (Wd - L - 52) * (v - lo) / (hi - lo);
  let g = `<line x1="${X(p.c.contract)}" x2="${X(p.c.contract)}" y1="6" y2="${H - 20}" stroke="${C.ink}" stroke-dasharray="4 4"/><text x="${X(p.c.contract)}" y="${H - 6}" font-size="11" font-weight="700" fill="${C.ink}" text-anchor="middle">계약 ${p.c.contract}일</text>`;
  wf.forEach((w, k) => {
    const y = 10 + k * rowH;
    g += `<text x="${L - 10}" y="${y + 19}" font-size="12" fill="${C.ink}" font-weight="${w.kind === 'base' || w.kind === 'res' ? 700 : 500}" text-anchor="end">${esc(w.lab.length > 22 ? w.lab.slice(0, 21) + '…' : w.lab)}</text>`;
    if (w.kind === 'base' || w.kind === 'res') { g += `<rect x="${X(lo)}" y="${y + 6}" width="${X(w.v) - X(lo)}" height="18" rx="4" fill="${w.kind === 'res' && w.v > p.c.contract ? C.red : C.blue}" opacity="${w.kind === 'res' ? 1 : .55}"/><text x="${X(w.v) + 6}" y="${y + 19}" font-size="12" font-weight="700" fill="${C.ink}">${w.v}일</text>`; }
    else if (w.kind === 'up') { g += `<rect x="${X(w.base)}" y="${y + 6}" width="${Math.max(3, X(w.base + w.v) - X(w.base))}" height="18" rx="4" fill="${C.red}"/><text x="${X(w.base + w.v) + 6}" y="${y + 19}" font-size="12" font-weight="700" fill="${C.red}">+${w.v}일</text>`; }
    else { const rt = X(w.base) > Wd - 170; g += `<circle cx="${X(w.base)}" cy="${y + 15}" r="5" fill="${C.card}" stroke="${C.gl}" stroke-width="2"/><text x="${X(w.base) + (rt ? -10 : 10)}" y="${y + 19}" font-size="12" font-weight="600" fill="${C.mut}" text-anchor="${rt ? 'end' : 'start'}">0일 · 여유로 흡수</text>`; }
  });
  box.innerHTML = `<svg viewBox="0 0 ${Wd} ${H}" style="${FONT}" role="img" aria-label="지연 사건별 공기 영향">${g}</svg>`;
  // recovery options
  const late1 = Math.max(0, Math.ceil(r1.T) - p.c.contract), pen1 = late1 * p.pen;
  const elems = { crash: [], ovl: [], ot: [] };
  m.acts.forEach((a, i) => { if (!isFinite(a.slope)) return; const cap = Math.max(0, p.d[i] - a.dc); if (cap > 0) elems.crash.push({ key: 'a' + i, type: 'act', i, slope: a.slope, cap }); });
  if (scnOvl.link) { const [i, j] = scnOvl.link.split('_').map(Number); elems.ovl.push({ key: 'l' + i + '_' + j, type: 'link', i, j, slope: +scnOvl.cost || 0, cap: scnOvl.days }); }
  if (scnOt.act >= 0) elems.ot.push({ key: 'o' + scnOt.act, type: 'act', i: scnOt.act, slope: +scnOt.cost || 0, cap: scnOt.days });
  const evalSet = list => {
    const st = crashG(m, d1, list);
    const tot = st.map((s, k) => ({ k, T: s.T, cum: s.cum, pen: Math.max(0, Math.ceil(s.T - 1e-9) - p.c.contract) * p.pen }));
    tot.forEach(x => x.total = x.cum + x.pen + p.c.indirect * x.T);
    const best = tot.reduce((b, x) => x.total < b.total - 1e-9 ? x : b, tot[0]);
    return { st, best, tally: tally(st, best.k) };
  };
  const opts = [['조치 없음', [], 'none']];
  if (scnOn.crash) opts.push(['최소비용 크래싱', elems.crash, 'crash']);
  if (scnOn.ovl && elems.ovl.length) opts.push(['공정 겹치기', elems.ovl, 'ovl']);
  if (scnOn.ot && elems.ot.length) opts.push(['야간·휴일 작업', elems.ot, 'ot']);
  const on = [scnOn.crash && elems.crash, scnOn.ovl && elems.ovl, scnOn.ot && elems.ot].filter(x => x && x.length);
  if (on.length > 1) opts.push(['켜 둔 수단 모두 조합', on.flat(), 'all']);
  const res = opts.map(([lab, list, key]) => ({ lab, key, ...evalSet(list) }));
  const bestRow = res.reduce((b, x) => x.best.total < b.best.total - 1e-9 ? x : b, res[0]);
  scnLast = { rows: res.map(x => ({ lab: x.lab, T: x.best.T, cum: x.best.cum, pen: x.best.pen, total: x.best.total, best: x === bestRow })) };
  const desc = t => [...t.entries()].map(([k, n]) => k[0] === 'a' ? `${m.acts[+k.slice(1)].name} −${n}` : k[0] === 'l' ? `겹치기 ${n}일` : `야간 ${m.acts[+k.slice(1)].name} −${n}`).join(' · ') || '—';
  $('#scnT').innerHTML = '<thead><tr><th>만회 방법</th><th style="text-align:right">공기</th><th style="text-align:right">만회</th><th style="text-align:right">조치 비용</th><th style="text-align:right">남는 지체상금</th><th style="text-align:right">총비용</th></tr></thead><tbody>' +
    res.map(x => `<tr class="${x === bestRow ? 'best' : ''}"><td style="padding:10px 6px"><b>${x.lab}</b>${x === bestRow ? ' <span class="tag red">추천</span>' : ''}<br><small style="color:var(--mut)">${esc(desc(x.tally))}</small></td><td class="num" style="text-align:right;padding:10px 6px">${Math.round(x.best.T)}일</td><td class="num" style="text-align:right;padding:10px 6px;color:var(--red);font-weight:700">${x.best.k ? '−' + Math.round(r1.T - x.best.T) + '일' : '—'}</td><td class="num" style="text-align:right;padding:10px 6px">${won(x.best.cum)}</td><td class="num" style="text-align:right;padding:10px 6px">${won(x.best.pen)}</td><td class="num" style="text-align:right;padding:10px 6px;font-weight:700">${won(x.best.total)}</td></tr>`).join('') + '</tbody>';
  const dT = Math.round(r1.T - r0.T), rec = Math.round(r1.T - bestRow.best.T);
  $('#scnTitle').innerHTML = !scnEv.length ? '지연 사건을 넣으면 준공일과 지체상금이 어떻게 바뀌는지 보여드립니다.' : dT <= 0 ? `사건 ${scnEv.length}건이 모두 <em class="ok">여유 안에서 흡수</em>됩니다.` : `사건 ${scnEv.length}건으로 준공이 <em>${dT}일</em> 밀립니다. ${rec ? `${ro(bestRow.lab)} <em class="ok">${rec}일</em> 되찾는 게 가장 쌉니다.` : '만회보다 지체상금을 내는 편이 쌉니다.'}`;
  $('#scnKpis').innerHTML = [['계획 공기', r0.T + '일'], ['지연 후 공기', r1.T + '일', r1.T > p.c.contract ? 'red' : ''], ['지체상금 (조치 없음)', won(pen1), pen1 ? 'red' : ''], ['추천안 총비용', won(bestRow.best.total), 'blue']].map(x => `<div><p>${x[0]}</p><b class="num ${x[2] || ''}">${x[1]}</b></div>`).join('');
  // timeline bars: plan, delayed, recovered
  const tb = $('#scnB'), W2 = tb.clientWidth || 600, H2 = 132, L2 = 96, hi2 = Math.max(r1.T, p.c.contract, r0.T) * 1.06;
  const X2 = v => L2 + (W2 - L2 - 60) * v / hi2;
  const bars = [['계획', r0.T, C.blue, .55], ['지연 후', r1.T, C.red, 1], ['만회 후', bestRow.best.T, C.blue, 1]];
  let g2 = `<line x1="${X2(p.c.contract)}" x2="${X2(p.c.contract)}" y1="4" y2="${H2 - 18}" stroke="${C.ink}" stroke-dasharray="4 4"/><text x="${X2(p.c.contract)}" y="${H2 - 4}" font-size="11" font-weight="700" fill="${C.ink}" text-anchor="middle">계약 ${p.c.contract}일</text>`;
  bars.forEach(([lab, v, col, op], k) => { const y = 8 + k * 36; g2 += `<text x="${L2 - 10}" y="${y + 17}" font-size="13" font-weight="700" fill="${C.ink}" text-anchor="end">${lab}</text><rect x="${L2}" y="${y + 4}" width="${X2(v) - L2}" height="18" rx="5" fill="${col}" opacity="${op}"/><text x="${X2(v) + 8}" y="${y + 18}" font-size="13" font-weight="700" fill="${C.ink}">${Math.round(v)}일</text>`; });
  tb.innerHTML = `<svg viewBox="0 0 ${W2} ${H2}" style="${FONT}" role="img" aria-label="계획, 지연 후, 만회 후 공기 비교">${g2}</svg>`;
}
RENDER.scn = renderScn;
{
  $('#scnReason').innerHTML = REASONS.map(([k, ic, lab]) => `<button type="button" data-v="${k}" class="${k === scnReason ? 'on' : ''}">${ic} ${lab}</button>`).join('');
  $('#scnReason').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; scnReason = b.dataset.v; $$('#scnReason button').forEach(x => x.classList.toggle('on', x === b)); });
  const dd = $('#scnDays'); setP(dd); dd.addEventListener('input', () => { setP(dd); $('#scnDaysOut').textContent = dd.value + '일'; });
  $('#scnAdd').onclick = () => { scnEv.push({ id: $('#scnAct').value, days: +dd.value, reason: scnReason }); renderScn(); };
  $('#scnPreset').onclick = () => {
    const acts = FL.net.acts, by = re => (acts.find(a => re.test(a.name)) || {}).id;
    const r0 = FL.snaps[FL.k].r, cps = acts.filter(a => r0.crit[a.i]).map(a => a.id), nonCp = acts.filter(a => !r0.crit[a.i]).map(a => a.id);
    scnEv = [];
    const e1 = by(/터파기|토공/) || cps[1], e2 = by(/철골 세우기|골조/) || cps[2], e3 = by(/커튼월|외장/) || nonCp[0];
    if (e1) scnEv.push({ id: e1, days: 6, reason: 'rain' }); if (e2) scnEv.push({ id: e2, days: 8, reason: 'mat' }); if (e3) scnEv.push({ id: e3, days: 5, reason: 'design' });
    scnOn = { crash: true, ovl: true, ot: true }; scnOvl.link = ''; scnOt.act = -1; scnOvl.days = 5; scnOt.days = 6; $('#onCrash').checked = $('#onOvl').checked = $('#onOt').checked = true;
    renderScn();
  };
  $('#scnClear').onclick = () => { scnEv = []; renderScn(); };
  $('#scnList').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; scnEv.splice(+b.dataset.del, 1); renderScn(); });
  let t = 0;
  $('#scnList').addEventListener('input', e => { const c = e.target.closest('.evc'); if (!c) return; const k = +c.dataset.k; scnEv[k].days = +e.target.value; setP(e.target); c.querySelector('b').textContent = c.querySelector('b').textContent.replace(/\+\d+일/, '+' + e.target.value + '일'); clearTimeout(t); t = setTimeout(() => { const y = scrollY; renderScn(); scrollTo(0, y); }, 60); });
  $('#onCrash').addEventListener('change', e => { scnOn.crash = e.target.checked; renderScn(); });
  $('#onOvl').addEventListener('change', e => { scnOn.ovl = e.target.checked; renderScn(); });
  $('#onOt').addEventListener('change', e => { scnOn.ot = e.target.checked; renderScn(); });
  $('#ovlLink').addEventListener('change', e => { scnOvl.link = e.target.value; renderScn(); });
  $('#otAct').addEventListener('change', e => { scnOt.act = +e.target.value; renderScn(); });
  const od = $('#ovlDays'), ot = $('#otDays');
  od.addEventListener('input', () => { scnOvl.days = +od.value; setP(od); $('#ovlDaysOut').textContent = od.value + '일'; renderScn(); });
  ot.addEventListener('input', () => { scnOt.days = +ot.value; setP(ot); $('#otDaysOut').textContent = ot.value + '일'; renderScn(); });
  $('#ovlCost').addEventListener('input', e => { scnOvl.cost = +e.target.value || 0; clearTimeout(t); t = setTimeout(renderScn, 300); });
  $('#otCost').addEventListener('input', e => { scnOt.cost = +e.target.value || 0; clearTimeout(t); t = setTimeout(renderScn, 300); });
}

/* resize: redraw what is visible */
const rsz = new ResizeObserver(() => { if (!FL.net || !FL.net.acts.length) return; if (tab === 'cal') renderCal(); else if (tab === 'evm') renderEvm(); else if (tab === 'scn') renderScn(); else if (tab === 'risk' && riskRes) { drawRisk(riskRes.Ts, riskRes.critC, riskRes.N, riskRes.N, P(), model()); renderRiskCurve(); } });
['#calSc', '#mcHist', '#evS', '#scnW'].forEach(s => rsz.observe($(s)));
// first data may already be there
if (FL.net && FL.net.acts.length) { scnInit(); evInit(); onPlan(); }
$$('.tile.go').forEach(t => t.addEventListener('click', () => { loadDemo(); setTimeout(() => { const g = t.dataset.go; if (g === 'scn' && !scnEv.length) $('#scnPreset').click(); showTab(g, true); if (g === 'risk') setTimeout(() => renderRisk(true), 500); }, 60); }));

/* ============================================================
   보고서 내보내기 — an A4 review report (print → PDF) and an Excel workbook
   built from whatever the analysis currently shows
   ============================================================ */
const REP_SECS = [['cond', '검토 조건'], ['concl', '검토 결론'], ['alt', '대안 비교'], ['curve', '총비용 곡선'], ['steps', '단축 순서'], ['cpm', '주공정·CPM표'],
  ['cal', '달력 일정'], ['risk', '공기 위험도'], ['evm', '진도관리'], ['scn', '지연 시나리오'], ['sign', '결재란']];
const repOn = new Set(REP_SECS.map(s => s[0]));
const ymd = (t = Date.now()) => { const z = new Date(t); return `${z.getFullYear()}.${String(z.getMonth() + 1).padStart(2, '0')}.${String(z.getDate()).padStart(2, '0')}`; };
const n1 = v => (Math.round(v * 10) / 10).toLocaleString('ko-KR');
function repData() {
  const m = model(), sn = FL.snaps, ev = FL.ev, c = FL.cfg(), pen = c.amount * 10000 * c.rate / 1000, opt = FL.opt, cur = FL.k, K = sn.length - 1;
  const kc = ev.findIndex(e => e.late === 0);
  const alts = [[0, '현 공정 유지 (단축 없음)'], [opt, '권고안 · 총비용 최소']];
  if (kc >= 0 && kc !== opt && kc !== 0) alts.push([kc, '계약 공기 준수안']);
  if (cur !== opt && cur !== 0 && cur !== kc) alts.push([cur, '검토안 · 화면에서 선택']);
  if (K !== opt && K !== kc && K !== cur) alts.push([K, '최대 단축안']);
  alts.sort((a, b) => a[0] - b[0]);
  const upto = Math.max(opt, cur);
  const steps = []; for (let k = 1; k <= upto; k++) steps.push({ k, T: sn[k].r.T, acts: sn[k].set.map(i => m.acts[i]), cost: sn[k].cost, cum: sn[k].cum });
  const rOpt = sn[opt].r, paths = drivePaths(m, rOpt).slice(0, 3);
  return { m, sn, ev, c, pen, opt, cur, K, kc, alts, steps, rOpt, paths };
}
function repCurve(D) {
  const { ev, opt, K } = D, W = 640, H = 210, L = 62, R = 14, T = 14, B = 26;
  const vals = ev.flatMap(e => [e.total, e.cum, e.pen]); const mx = Math.max(...vals) * 1.08 || 1;
  const X = k => L + (W - L - R) * k / Math.max(1, K), Y = v => T + (H - T - B) * (1 - v / mx);
  let g = ''; const st = niceStep(mx, 4);
  for (let v = 0; v <= mx; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#E3E6EC"/><text x="${L - 6}" y="${Y(v) + 3.5}" font-size="9" fill="#6B7280" text-anchor="end">${v ? won(v) : '0'}</text>`;
  const tk = Math.max(1, Math.ceil(K / 10)); for (let k = 0; k <= K; k += tk) g += `<text x="${X(k)}" y="${H - 8}" font-size="9" fill="#6B7280" text-anchor="middle">${k}일</text>`;
  const pl = (f, col, w, dash) => `<polyline fill="none" stroke="${col}" stroke-width="${w}" ${dash ? 'stroke-dasharray="4 3"' : ''} stroke-linejoin="round" points="${ev.map((e, k) => X(k) + ',' + Y(f(e))).join(' ')}"/>`;
  g += pl(e => e.pen, '#9CA3AF', 1.5, 1) + pl(e => e.cum, '#E5484D', 1.8) + pl(e => e.total, '#111827', 2.4);
  g += `<line x1="${X(opt)}" x2="${X(opt)}" y1="${T}" y2="${H - B}" stroke="#E5484D" stroke-dasharray="3 3"/><circle cx="${X(opt)}" cy="${Y(ev[opt].total)}" r="4.5" fill="#fff" stroke="#E5484D" stroke-width="2.2"/><text x="${X(opt) + 7}" y="${Y(ev[opt].total) - 7}" font-size="10" font-weight="700" fill="#E5484D">최적 ${opt}일</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="rp-svg">${g}</svg><div class="rp-leg"><span><i style="background:#111827"></i>총비용</span><span><i style="background:#E5484D"></i>단축 비용(누적)</span><span><i style="background:#9CA3AF"></i>지체상금</span></div>`;
}
function repRisk(D) {
  const m = model(), n = m.n, R = 3000, d = D.sn[D.opt].d, G = sampleG(R, 271828 + Math.round(riskU * 1000) + (riskWx ? 1 : 0)), EF = new Float64Array(n), Ts = new Float64Array(R);
  let on = 0, pe = 0; for (let r = 0; r < R; r++) { const T = fwdT(m, d, G, r * n, EF); Ts[r] = T; if (T <= D.c.contract + 1e-9) on++; pe += Math.max(0, Math.ceil(T - 1e-9) - D.c.contract); }
  Ts.sort(); const q = f => Ts[Math.min(R - 1, Math.floor(f * R))];
  return { P: on / R, p50: q(.5), p80: q(.8), ePen: pe / R * D.pen, R };
}
function repHTML() {
  const D = repData(), { m, sn, ev, c, pen, opt, alts, steps, rOpt } = D, e0 = ev[0], eo = ev[opt], on = k => repOn.has(k);
  const name = ($('#projName') || {}).textContent || 'FASTLINE 분석 현장';
  const crit = m.acts.filter((a, i) => rOpt.crit[i]).length;
  const W = workdays(c.start, Math.max(eo.T, c.contract, e0.T) + 60), dOf = w => W[Math.max(0, Math.min(W.length - 1, Math.ceil(w) - 1))];
  const tr = rows => rows.map(r => `<tr>${r.map((x, j) => `<td${j ? ' class="r"' : ''}>${x}</td>`).join('')}</tr>`).join('');
  const sec = (k, no, title, body) => on(k) ? `<section class="rp-sec"><h3><b>${no}</b>${title}</h3>${body}</section>` : '';
  let no = 0; const N = () => ++no;
  const saving = e0.total - eo.total;
  const head = `<header class="rp-head"><div><p>FASTLINE · 공기단축 검토 보고서</p><h1>${esc(name)}</h1></div><dl><div><dt>작성일</dt><dd>${ymd()}</dd></div><div><dt>문서번호</dt><dd>FL-${ymd().replace(/\./g, '')}</dd></div><div><dt>공정 수</dt><dd>${m.n}개</dd></div></dl></header>`;
  const p1 = [
    sec('cond', N(), '검토 조건', `<table class="rp-kv">${tr([['착공일', c.start.replace(/-/g, '.')], ['계약 공기', c.contract + '일'], ['계약금액', n1(c.amount) + '억원'], ['지체상금률', `${c.rate}/1,000 (하루 ${won(pen)})`], ['간접비', c.indirect ? won(c.indirect) + ' / 일' : '반영 안 함'], ['정상 공기 · 주공정', `${e0.T}일 · 주공정 공정 ${m.acts.filter((a, i) => sn[0].r.crit[i]).length}개`]])}</table>`),
    sec('concl', N(), '검토 결론', `<div class="rp-concl"><p class="big">${opt ? `<b>${opt}일 단축</b>하여 공기 ${eo.T}일로 시공할 것을 권고합니다.` : '<b>단축하지 않는 것</b>이 총비용 기준으로 가장 유리합니다.'}</p>
      <ul><li>총비용 ${won(e0.total)} → <b>${won(eo.total)}</b> (${saving > 0 ? won(saving) + ' 절감' : '변화 없음'})</li><li>단축 비용 ${won(eo.cum)} · 남는 지체상금 ${won(eo.pen)}${eo.late ? ` (${eo.late}일 지연)` : ' (계약 공기 준수)'}</li>
      <li>예상 준공일 ${fmtD(dOf(eo.T))} · 계약 준공일 ${fmtD(dOf(c.contract))} <span class="mut">(주 ${calMode === 7 ? 7 : calMode}일 근무${calHol ? ', 공휴일 휴무' : ''} 기준)</span></li></ul></div>`),
    sec('alt', N(), '대안 비교', `<table class="rp-t"><thead><tr><th>대안</th><th class="r">단축</th><th class="r">공기</th><th class="r">단축 비용</th><th class="r">지체상금</th>${c.indirect ? '<th class="r">간접비</th>' : ''}<th class="r">총비용</th></tr></thead><tbody>${alts.map(([k, lab]) => { const e = ev[k]; return `<tr class="${k === opt ? 'best' : ''}"><td>${lab}</td><td class="r">${k}일</td><td class="r">${e.T}일</td><td class="r">${won(e.cum)}</td><td class="r">${won(e.pen)}</td>${c.indirect ? `<td class="r">${won(e.ind)}</td>` : ''}<td class="r b">${won(e.total)}</td></tr>`; }).join('')}</tbody></table>`),
    sec('curve', N(), '단축일수별 비용', repCurve(D)),
  ].join('');
  const p2 = [
    sec('steps', N(), '단축 순서 (최소비용 크래싱)', steps.length ? `<table class="rp-t"><thead><tr><th class="r">단계</th><th>단축 공정</th><th class="r">공기</th><th class="r">이번 단계 비용</th><th class="r">누적</th></tr></thead><tbody>${steps.map(s => `<tr class="${s.k === opt ? 'best' : ''}"><td class="r">${s.k}</td><td>${s.acts.map(a => esc(a.id + ' ' + a.name)).join(' + ')}</td><td class="r">${s.T}일</td><td class="r">${won(s.cost)}</td><td class="r">${won(s.cum)}</td></tr>`).join('')}</tbody></table>` : '<p class="mut">단축 단계 없음</p>'),
  ].join('');
  const p2b = [
    sec('cpm', N(), `주공정 및 일정표 (권고안 ${eo.T}일 기준)`, `<p class="path">${D.paths.map(p => p.map(i => esc(m.acts[i].id)).join(' → ')).join('<br>')}</p>
      <table class="rp-t sm"><thead><tr><th>ID</th><th>공정</th><th class="r">정상</th><th class="r">권고</th><th class="r">ES</th><th class="r">EF</th><th class="r">여유</th><th class="r">비용경사</th></tr></thead><tbody>${m.order.slice().sort((a, b) => rOpt.ES[a] - rOpt.ES[b]).map(i => { const a = m.acts[i], dd = sn[opt].d[i]; return `<tr class="${rOpt.crit[i] ? 'cp' : ''}"><td>${esc(a.id)}</td><td>${esc(a.name)}</td><td class="r">${a.dn}</td><td class="r">${dd < a.dn ? `<b>${dd}</b>` : dd}</td><td class="r">${Math.round(rOpt.ES[i])}</td><td class="r">${Math.round(rOpt.EF[i])}</td><td class="r">${rOpt.crit[i] ? '주공정' : Math.round(rOpt.TF[i])}</td><td class="r">${isFinite(a.slope) ? won(a.slope) : '—'}</td></tr>`; }).join('')}</tbody></table>`),
  ].join('');
  let p3 = '';
  if (on('cal')) { const late = Math.round((dOf(eo.T) - dOf(c.contract)) / DAY);
    p3 += sec('cal', N(), '달력 일정', `<table class="rp-kv">${tr([['근무 조건', `주 ${calMode === 7 ? '7' : calMode}일${calHol ? ' · 공휴일·대체공휴일 휴무' : ' · 공휴일 작업'}`], ['착공일', fmtD(pd(c.start))], ['예상 준공일 (권고안)', fmtD(dOf(eo.T))], ['계약 준공일', fmtD(dOf(c.contract))], ['차이', late > 0 ? `${late}일 지연` : late < 0 ? `${-late}일 여유` : '계약 준공일과 같음']])}</table>`); }
  if (on('risk')) { const r = repRisk(D);
    p3 += sec('risk', N(), '공기 위험도 (몬테카를로)', `<table class="rp-kv">${tr([['계약 공기 내 준공 확률', `<b>${Math.round(r.P * 100)}%</b>`], ['P50 · P80 공기', `${Math.round(r.p50)}일 · ${Math.round(r.p80)}일`], ['기대 지체상금', won(r.ePen)], ['가정', `불확실성 ${riskU < .34 ? '낮음' : riskU < .67 ? '보통' : '높음'}${riskWx ? ', 날씨 민감 공정 가중' : ''} · PERT-베타 분포 ${r.R.toLocaleString('ko-KR')}회`]])}</table>`); }
  if (on('evm') && evSeen) { const S = evState(), SPI = S.PVs ? S.EV / S.PVs : 1, CPI = S.AC ? S.EV / S.AC : 1, lateF = Math.ceil(S.Tf - 1e-9) - c.contract, pl = { plan: '계획대로 가는 현장', late: '공정이 밀린 현장', cost: '원가가 새는 현장' }[evPreset];
    p3 += sec('evm', N(), `진도관리 (기준일 ${S.s}일차)`, `<table class="rp-kv">${tr([['SPI · CPI', `${SPI.toFixed(2)} · ${CPI.toFixed(2)}`], ['계획 기성 · 실적 기성 · 실투입비', `${won(S.PVs)} · ${won(S.EV)} · ${won(S.AC)}`], ['추세 기준 예상 준공', `${Math.ceil(S.Tf)}일 (${lateF > 0 ? lateF + '일 지연' : -lateF + '일 여유'})`], ['실적 입력', evOv.size ? `공정 ${evOv.size}개 직접 입력` : `가정 시나리오 '${pl}'`]])}</table>`); }
  if (on('scn') && scnLast && scnEv.length) { const L = scnLast;
    p3 += sec('scn', N(), '지연 시나리오', `<p class="mut" style="margin:0 0 6px">${scnEv.map(e => { const a = m.acts.find(x => x.id === e.id), R = REASONS.find(x => x[0] === e.reason) || REASONS[0]; return `${R[2]}: ${esc(a ? a.name : e.id)} +${e.days}일`; }).join(' · ')}</p>
      <table class="rp-t"><thead><tr><th>만회 방법</th><th class="r">공기</th><th class="r">조치 비용</th><th class="r">지체상금</th><th class="r">총비용</th></tr></thead><tbody>${L.rows.map(x => `<tr class="${x.best ? 'best' : ''}"><td>${x.lab}</td><td class="r">${Math.round(x.T)}일</td><td class="r">${won(x.cum)}</td><td class="r">${won(x.pen)}</td><td class="r b">${won(x.total)}</td></tr>`).join('')}</tbody></table>`); }
  if (on('sign')) p3 += `<section class="rp-sec rp-sign"><table><tr><th>작성</th><th>검토</th><th>승인</th></tr><tr><td></td><td></td><td></td></tr></table></section>`;
  const foot = pg => `<footer class="rp-foot"><span>FASTLINE · fastline-wheat.vercel.app</span><span>최소비용 크래싱(CPM) 자동 계산 · 계약 조건은 검토자 확인 필요</span><span>${pg}</span></footer>`;
  const pages = [head + p1, p2, p2b, p3].filter((h, i) => i === 0 || h.trim());
  return pages.map((h, i) => `<div class="pg">${i ? `<div class="rp-run">${esc(name)} · 공기단축 검토 보고서</div>` : ''}${h}${foot(`${i + 1} / ${pages.length}`)}</div>`).join('');
}
function repXlsx() {
  if (!window.XLSX) return;
  const D = repData(), { m, sn, ev, c, pen, opt, rOpt } = D, wb = XLSX.utils.book_new();
  const add = (name, aoa, cols) => { const ws = XLSX.utils.aoa_to_sheet(aoa); if (cols) ws['!cols'] = cols.map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, name); };
  add('요약', [['FASTLINE 공기단축 검토', ''], ['현장', ($('#projName') || {}).textContent || ''], ['작성일', ymd()], [], ['착공일', c.start], ['계약 공기 (일)', c.contract], ['계약금액 (억원)', c.amount], ['지체상금률 (1/1,000)', c.rate], ['하루 지체상금 (만원)', pen], ['간접비 (만원/일)', c.indirect], [],
    ['정상 공기 (일)', ev[0].T], ['권고 단축 (일)', opt], ['권고 공기 (일)', ev[opt].T], ['단축 비용 (만원)', ev[opt].cum], ['지체상금 (만원)', ev[opt].pen], ['총비용 (만원)', ev[opt].total], ['총비용 절감 (만원)', ev[0].total - ev[opt].total]], [22, 40]);
  add('단축일별 비용', [['단축 (일)', '공기 (일)', '단축 공정', '이번 단계 비용 (만원)', '누적 단축 비용 (만원)', '지연 (일)', '지체상금 (만원)', '간접비 (만원)', '총비용 (만원)']].concat(ev.map((e, k) => [k, e.T, sn[k].set.map(i => m.acts[i].id).join('+'), sn[k].cost || 0, e.cum, e.late, e.pen, e.ind, e.total])), [9, 9, 18, 18, 18, 9, 14, 12, 14]);
  add('CPM (권고안)', [['ID', '공정', '선행', '정상 기간', '단축 한계', '권고 기간', 'ES', 'EF', 'LS', 'LF', '여유', '주공정', '비용경사 (만원/일)']].concat(m.order.map(i => { const a = m.acts[i]; return [a.id, a.name, a.pi.map(j => m.acts[j].id).join(','), a.dn, a.dc, sn[opt].d[i], rOpt.ES[i], rOpt.EF[i], rOpt.LS[i], rOpt.LF[i], rOpt.TF[i], rOpt.crit[i] ? 'Y' : '', isFinite(a.slope) ? Math.round(a.slope * 10) / 10 : '']; })), [6, 24, 10, 9, 9, 9, 7, 7, 7, 7, 7, 7, 16]);
  const W = workdays(c.start, ev[opt].T + 5), r = rOpt;
  add('달력 일정', [['ID', '공정', '착수일', '완료일', '작업일']].concat(m.order.slice().sort((a, b) => r.ES[a] - r.ES[b]).map(i => [m.acts[i].id, m.acts[i].name, dk(W[Math.floor(r.ES[i])]), dk(W[Math.max(0, Math.ceil(r.EF[i]) - 1)]), sn[opt].d[i]])), [6, 24, 12, 12, 8]);
  XLSX.writeFile(wb, `FASTLINE_공기단축검토_${ymd().replace(/\./g, '')}.xlsx`);
}
{
  const modal = $('#repModal'), body = $('#repBody');
  $('#repSecs').innerHTML = REP_SECS.map(([k, lab]) => `<label class="rp-chip"><input type="checkbox" data-k="${k}" checked><span>${lab}</span></label>`).join('');
  const draw = () => { body.innerHTML = repHTML(); };
  $('#repSecs').addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; e.target.checked ? repOn.add(k) : repOn.delete(k); draw(); });
  $('#repBtn').onclick = () => { if (!FL.net || !FL.net.acts.length) return; draw(); modal.hidden = false; document.documentElement.classList.add('rp-open'); $('#repPdf').focus(); };
  const close = () => { modal.hidden = true; document.documentElement.classList.remove('rp-open'); };
  $('#repClose').onclick = close; modal.addEventListener('click', e => { if (e.target === modal) close(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) close(); });
  $('#repPdf').onclick = () => { const t = document.title; document.title = `FASTLINE_공기단축검토_${ymd().replace(/\./g, '')}`; addEventListener('afterprint', () => { document.title = t; }, { once: true }); window.print(); };
  $('#repXls').onclick = repXlsx;
}

window.FLPRO = { showTab, loadDemo, crashG, sched, model };
})();
