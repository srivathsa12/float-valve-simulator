/* =====================================================================
   LAYER 4: INTERFACE. Reads the solver state and draws it.
   It sends parameters in and reads results out. It never alters the physics.
   ===================================================================== */
{
const $ = i => document.getElementById(i), DEG = 180 / Math.PI, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), id = v => v;
const D = FV.DEFAULTS, BLUE = '#0969DA', OR = '#BC4C00', INK = '#1F2328', SOFT = '#57606A', GRID = '#E3E7EB', FONT = '12px Geist,system-ui,sans-serif';
const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;

/* ---------- scenarios ---------- */
const PRE = {
  nominal: { name: 'Fill the tank', p: {}, h0: 0.20, speed: 5 },
  spike:   { name: 'Open the tap', p: {}, near: 0.0002, speed: 5, events: [[5, 'drain', 0.8], [35, 'drain', 0]] },
  over:    { name: 'High pressure', p: { Ps: 600e3, ratio: 4, R: 0.04 }, h0: 0.28, speed: 5 },
  chatter: { name: 'Shaking valve', p: { Ps: 300e3, ratio: 6, c: 0.02, drain: 0.3 }, near: 0.003, speed: 1 }
};
const WIN = { 0.1: 2, 1: 10, 5: 60, 20: 180 };
let cur = 'nominal', p, y, t = 0, on = true, speed = 1, win = 60, debt = 0, ev = [], nstep = 0, V0 = 0, log, frames, pc, ref = null, msgs = [], mine = {}, eng = false, vec = false, names = true, field = false, flo = true;
let rp = null;                                // index of the frame being replayed, or null when live
const COL = ['t', 'h', 'ang', 'Qin', 'Qout', 'tau', 'Pv', 'gap'], N_EVERY = 10, F_EVERY = 100; // log row each 5 ms, replay frame each 50 ms
function record() {
  const f = FV.forces(y, p), row = [t, f.h * 100, -y[1] * DEG, f.Qin * 6e4, (f.Qout + f.Qov) * 6e4, f.tNet, y[4] / 1e3, Math.max(0, -Math.sin(y[1])) * p.L / p.ratio * 1e3];
  for (let i = 0; i < 8; i++) log[COL[i]].push(row[i]);
  if (log.t.length > 200000) for (const k of COL) log[k].splice(0, 50000);
}
const keep = () => { frames.push({ t, y: Float64Array.from(y), p: pc }); if (frames.length > 20000) frames.splice(0, 5000); };
const live = () => ({ t, y, p: pc }), now = () => rp == null ? live() : frames[rp];
function advance(n) {
  for (let i = 0; i < n; i++) {
    while (ev.length && t >= ev[0][0]) { p[ev[0][1]] = ev[0][2]; note('SET', `Tap opening ${(ev[0][2] * 100).toFixed(0)} %`); ev.shift(); sync(); }
    Solver.step(y, p); nstep++; t = nstep * Solver.DT;
    if (nstep % N_EVERY == 0) record(); if (nstep % F_EVERY == 0) keep();
  }
}
function fixSizes() { // the ball must fit between the walls, and the lip sits 10 cm above the pivot
  p.Ht = p.Hp + 0.10; const need = 0.085 * p.L / p.ratio / 0.045 + p.L + p.R + 0.006; if (p.W < need) p.W = Math.ceil(need * 100) / 100; if (p.D < 2 * p.R + 0.02) p.D = 2 * p.R + 0.02;
}
function load(k, keepSet, h0) {
  const s = PRE[k]; cur = k; rp = null;
  if (!keepSet) { p = { ...D, ...mine, ...s.p }; speed = s.speed; win = WIN[speed]; } else for (const e of s.events || []) p[e[1]] = s.p[e[1]] ?? D[e[1]];
  fixSizes(); const hs = FV.shutoff(p), scale = p.Hp / D.Hp;
  y = FV.start(p, h0 != null ? h0 : s.h0 ? s.h0 * scale : (hs ?? 0.28 * scale) - s.near);
  t = 0; nstep = 0; debt = 0; V0 = y[0]; ev = (s.events || []).map(e => [...e]); log = Object.fromEntries(COL.map(c => [c, []])); frames = []; lastState = ''; sync(); record(); keep();
  note('RUN', `${s.name}, start depth ${(y[0] / FV.area(p) * 100).toFixed(1)} cm`);
}
function note(a, b) { msgs.push([t, a, b]); if (msgs.length > 300) msgs.shift(); }

/* ---------- what theory predicts for a set of parameters ---------- */
const memo = new WeakMap();
function theory(q) {
  let m = memo.get(q); if (m) return m; const hs = FV.shutoff(q), I = FV.inertia(q); m = { hs, hb: null, Pmax: FV.maxPressure(q), fh: 0, z: null, fn: null };
  if (hs) { let a = 0, b = hs; for (let i = 0; i < 40; i++) { const c = (a + b) / 2; if (FV.restAngle(q, c) <= q.thMin + 1e-6) a = c; else b = c; } m.hb = a;
    const d = hs - q.Hp + q.R, k = q.rho * FV.G * Math.PI * d * (2 * q.R - d) * q.L ** 2; if (k > 0) { m.fn = Math.sqrt(k / I) / 2 / Math.PI; m.z = q.c / 2 / Math.sqrt(k * I); } }
  m.fh = Math.sqrt(q.Khose / Math.max(q.rho, 50)) / (2 * Math.PI * q.lp);          // hose water mass against hose stretch
  memo.set(q, m); return m;
}

/* ---------- parameters: one definition, shown in the Run tab and in the model tree ---------- */
// key, label, slider min, max, step, slider->SI, SI->slider, [display factor, decimals, unit, min, max]
const CTL = [
  ['Ps', 'Water pressure', 0, 600, 5, v => v * 1e3, v => v / 1e3, [1e-5, 2, 'bar', 0, 6]],
  ['drain', 'Tap opening', 0, 100, 1, v => v / 100, v => v * 100, [100, 0, '%', 0, 100]],
  ['c', 'Hinge friction', -3, 0.3, 0.01, v => 10 ** v, v => Math.log10(Math.max(v, 1e-3)), [1, 3, 'N·m·s', 0.001, 2]],
  ['L', 'Arm length', 8, 30, 0.5, v => v / 100, v => v * 100, [100, 1, 'cm', 8, 30]],
  ['R', 'Ball diameter', 5, 14, 0.2, v => v / 200, v => v * 200, [200, 1, 'cm', 5, 14]],
  ['mf', 'Ball mass', 10, 300, 5, v => v / 1e3, v => v * 1e3, [1e3, 0, 'g', 10, 300]],
  ['dn', 'Nozzle bore', 2, 10, 0.5, v => v / 1e3, v => v * 1e3, [1e3, 1, 'mm', 2, 10]],
  ['ratio', 'Lever ratio', 4, 20, 0.5, id, id, [1, 1, ':1', 4, 20]],
  ['Hp', 'Pivot height', 12, 40, 1, v => v / 100, v => v * 100, [100, 1, 'cm', 12, 40]],
  ['W', 'Length', 15, 60, 1, v => v / 100, v => v * 100, [100, 1, 'cm', 15, 60]],
  ['D', 'Width', 10, 40, 1, v => v / 100, v => v * 100, [100, 1, 'cm', 10, 40]],
  ['rho', 'Density', 0, 1300, 10, id, id, [1, 0, 'kg/m³', 0, 1300]]
], C = Object.fromEntries(CTL.map(c => [c[0], c]));
const GEO = ['W', 'D', 'Hp', 'L', 'R', 'ratio'], shown = c => (p[c[0]] * c[7][0]).toFixed(c[7][1]);
const row = c => `<div class="par"><label>${c[1]}</label><input type="number" data-n="${c[0]}" aria-label="${c[1]}, ${c[7][2]}" min="${c[7][3]}" max="${c[7][4]}" step="any" inputmode="decimal"><span>${c[7][2]}</span><input type="range" data-r="${c[0]}" aria-label="${c[1]}" min="${c[2]}" max="${c[3]}" step="${c[4]}"></div>`;
function setPar(c, si) {
  if (rp != null) rp = null; p[c[0]] = si; if (c[0] == 'drain') ev = [];
  if (!['Ps', 'drain', 'c'].includes(c[0])) { fixSizes(); mine[c[0]] = p[c[0]]; if (GEO.includes(c[0])) { load(cur, true); } }
  sync();
}
const said = c => note('SET', `${c[1]} ${shown(c)} ${c[7][2]}`);
$('panel').addEventListener('input', e => { const k = e.target.dataset.r; if (k) setPar(C[k], C[k][5](+e.target.value)); });
$('panel').addEventListener('change', e => { const k = e.target.dataset.n, r = e.target.dataset.r; if (r) said(C[r]);
  if (k) { const c = C[k], v = parseFloat(e.target.value); if (Number.isFinite(v)) { setPar(c, clamp(v, c[7][3], c[7][4]) / c[7][0]); said(c); } e.target.value = shown(c); } });
$('panel').addEventListener('keydown', e => { if (e.target.dataset.n) { if (e.key == 'Enter') e.target.blur(); if (e.key == 'Escape') { e.target.value = shown(C[e.target.dataset.n]); e.target.blur(); } } });
$('c0').innerHTML = ['Ps', 'drain', 'c'].map(k => row(C[k])).join('');

/* ---------- model tree ---------- */
const TREE = {
  model:  ['Results', [], q => { const T = theory(q); return [['Valve shuts at', T.hs ? (T.hs * 100).toFixed(2) + ' cm' : 'cannot shut'], ['Starts closing at', T.hs ? (T.hb * 100).toFixed(2) + ' cm' : 'n/a'], ['Highest safe pressure', (T.Pmax / 1e5).toFixed(2) + ' bar'], ['Damping ratio', T.z == null ? 'n/a' : T.z.toFixed(2)], ['Hose resonance', T.fh.toFixed(2) + ' Hz']]; }],
  supply: ['Supply', ['Ps'], q => [['Hose length', q.lp.toFixed(1) + ' m'], ['Hose bore', (q.dp * 1e3).toFixed(0) + ' mm'], ['Hose stiffness', (q.Khose / 1e6).toFixed(1) + ' MPa'], ['Resonance', theory(q).fh.toFixed(2) + ' Hz']]],
  valve:  ['Valve', ['dn', 'ratio'], q => [['Flow coefficient', q.Cd.toFixed(2)], ['Full travel', (q.L / q.ratio * Math.sin(-q.thMin) * 1e3).toFixed(1) + ' mm'], ['Pressure load', (q.Ps * FV.boreArea(q.dn)).toFixed(2) + ' N']]],
  ball:   ['Ball and arm', ['L', 'R', 'mf', 'c'], q => [['Full buoyancy', (q.rho * FV.G * FV.vSub(q.R, 2 * q.R)).toFixed(2) + ' N'], ['Inertia', (FV.inertia(q) * 1e3).toFixed(2) + ' g·m²'], ['Damping ratio', theory(q).z == null ? 'n/a' : theory(q).z.toFixed(2)]]],
  tank:   ['Tank', ['W', 'D', 'Hp'], q => [['Overflow lip', (q.Ht * 100).toFixed(1) + ' cm'], ['Floor area', (FV.area(q) * 1e4).toFixed(0) + ' cm²'], ['Volume to lip', (FV.area(q) * q.Ht * 1e3).toFixed(1) + ' L']]],
  fluid:  ['Liquid', ['rho'], q => [['Gravity', FV.G + ' m/s²'], ['Pressure at floor', (q.rho * FV.G * Math.max(0, y[0]) / FV.area(q) / 1e3).toFixed(2) + ' kPa']]]
};
let node = 'tank';
$('tree').innerHTML = Object.keys(TREE).map(k => `<button data-t="${k}">${TREE[k][0]}</button>`).join('');
$('tree').onclick = e => { const b = e.target.closest('button'); if (b) { node = b.dataset.t; prop(); sync(); } };
function prop() {
  for (const b of $('tree').children) b.setAttribute('aria-pressed', b.dataset.t == node);
  $('prop').innerHTML = `${TREE[node][1].length ? `<div class="pars">${TREE[node][1].map(k => row(C[k])).join('')}</div>` : ''}${node == 'valve' ? '<div><h3>Flow law</h3><div class="seg" id="law"><button data-l="0">Valve shape</button><button data-l="1">2015 paper</button></div></div>' : ''}${node == 'ball' ? '<button id="kick" class="wide" title="Changes arm speed by 2 rad/s">Push ball down</button>' : ''}<dl class="kv" id="derived"></dl>`;
}
$('prop').onclick = e => { const l = e.target.dataset.l; if (l != null) { p.law = mine.law = +l; load(cur, true); said2(`Flow law ${+l ? '2015 paper' : 'valve shape'}`); } if (e.target.id == 'kick') { rp = null; y[2] -= 2; note('SET', 'Ball pushed, arm speed changed by -2 rad/s'); setOn(true); } };
const said2 = m => note('SET', m), kv = a => a.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
const pick = (box, attr, v, state = 'aria-pressed') => { for (const b of $(box).querySelectorAll(`[data-${attr}]`)) b.setAttribute(state, b.dataset[attr] == v); };

function sync() {
  pc = { ...p }; const T = theory(pc);
  for (const e of document.querySelectorAll('#panel [data-r]')) { e.value = C[e.dataset.r][6](p[e.dataset.r]); e.style.setProperty('--p', (e.value - e.min) / (e.max - e.min) * 100 + '%'); }
  for (const e of document.querySelectorAll('#panel [data-n]')) if (document.activeElement != e) e.value = shown(C[e.dataset.n]);
  pick('presets', 'k', cur); pick('speed', 'v', speed); if ($('law')) pick('law', 'l', p.law);
  $('derived').innerHTML = kv(TREE[node][2](pc)); if (dtab == 'map') mapText();
}

/* ---------- transport and top bar ---------- */
$('presets').innerHTML = Object.keys(PRE).map(k => `<button data-k="${k}">${PRE[k].name}</button>`).join('');
$('presets').onclick = e => { const b = e.target.closest('button'); if (b) { endTour(); load(b.dataset.k); setOn(true); } };
$('speed').innerHTML = [[0.1, 'Slow'], [1, '1×'], [5, '5×'], [20, '20×']].map(v => `<button data-v="${v[0]}">${v[1]}</button>`).join('');
$('speed').onclick = e => { const b = e.target.closest('button'); if (b) { speed = +b.dataset.v; win = WIN[speed]; pick('speed', 'v', speed); } };
function setOn(v) { on = v; if (v) rp = null; $('play').innerHTML = icon(v ? 'pause' : 'play') + `<span>${v ? 'Pause' : 'Play'}</span>`; }
$('play').onclick = () => setOn(!on);
$('stepb').onclick = () => { setOn(false); rp = null; advance(N_EVERY); };
$('reset').onclick = () => { load(cur, true); setOn(true); };
$('defaults').onclick = () => { endTour(); mine = {}; ref = null; holdText(); load('nominal'); setOn(true); };
$('scrub').oninput = e => { const v = +e.target.value; setOn(false); rp = v >= frames.length - 1 ? null : v; };
const flag = (b, f) => $(b).onclick = () => $(b).setAttribute('aria-pressed', f());
flag('vec', () => vec = !vec); flag('names', () => names = !names); flag('field', () => { field = !field; $('legend').hidden = !field; legend(); return field; });
$('mode').onclick = () => { setMode(!eng); };
function setMode(v) { eng = v; document.body.classList.toggle('eng', v); $('mode').textContent = v ? 'Less detail' : 'More detail'; itab('run'); if (!v) { if (rp != null) { rp = null; setOn(true); } if (field) $('field').click(); if (vec) $('vec').click(); if (!names) $('names').click(); } sayT = 0; }
function itab(k) { for (const n of ['run', 'model']) $(n).hidden = n != k; pick('it', 'i', k, 'aria-selected'); }
$('it').onclick = e => { const b = e.target.closest('button'); if (b) itab(b.dataset.i); };
$('dopen').onclick = () => { $('docs').hidden = false; $('dclose').focus(); }; $('dclose').onclick = () => { $('docs').hidden = true; $('dopen').focus(); };

/* ---------- CSV ---------- */
function csvText() {
  const L = ['# Float valve dynamics lab (simulated data)', '# ' + Object.entries(p).map(([k, v]) => k + '=' + +(+v).toPrecision(6)).join(' ') + ' (SI units, values at export)',
    'time_s,depth_cm,opening_deg,inflow_L_per_min,outflow_L_per_min,net_torque_Nm,nozzle_pressure_kPa,valve_gap_mm'];
  for (let i = 0; i < log.t.length; i += 2) L.push(COL.map(c => +log[c][i].toPrecision(7)).join(','));
  return L.join('\n');
}
$('csv').onclick = async () => {
  const b = $('csv'), done = m => { b.textContent = m; setTimeout(() => b.textContent = 'Save data', 2500); };
  try {
    { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvText()], { type: 'text/csv' })); a.download = 'float_valve_run.csv'; a.click(); }
    done('Exported');
  } catch (e) { done('Not saved'); }
};



/* ---------- results dock ---------- */
let dtab = 'trend', lastState = '';
function dock(k) { dtab = k; for (const n of ['trend', 'map', 'law']) $('d-' + n).hidden = n != k; pick('dt', 'd', k, 'aria-selected'); if (k == 'map') { if (!map) mapStart(); mapText(); } }
$('dt').onclick = e => { const b = e.target.closest('button'); if (b) dock(b.dataset.d); };
$('hold').onclick = () => { if (ref) ref = null; else { ref = { name: PRE[cur].name, log: Object.fromEntries(COL.map(c => [c, log[c].slice()])) }; note('HOLD', `${ref.name} run kept for comparison`); } holdText(); };
const holdText = () => { $('hold').textContent = ref ? 'Stop comparing' : 'Compare'; $('hold').setAttribute('aria-pressed', !!ref); };

/* trends */
const PL = [
  { k: 'h', n: 'Depth', u: 'cm', s: [['h', BLUE, '']], span: 1, dp: 2, set: q => theory(q).hs && theory(q).hs * 100 },
  { k: 'Q', n: 'Flow', u: 'L/min', s: [['Qin', BLUE, 'In'], ['Qout', OR, 'Out']], span: 1, dp: 2 },
  { k: 'Pv', n: 'Pressure', u: 'bar', s: [['Pv', BLUE, '']], span: 0.2, dp: 2, f: .01 }
];
let hov = null;
$('d-trend').innerHTML = PL.map((q, i) => `<div class="plot" data-p="${q.k}"><div><b>${q.n}${q.s.length > 1 ? `, ${q.u}` : ''}</b>${q.s.map((s, j) => `<span>${s[2] ? `<i style="background:${s[1]}"></i>${s[2]} ` : ''}<output id="v${i}${j}"></output>${q.s.length == 1 ? ' ' + q.u : ''}</span>`).join('')}</div><canvas id="g${i}"></canvas></div>`).join('');
PL.forEach((q, i) => { const c = $('g' + i), at = e => clamp((e.offsetX - 40) / (c.clientWidth - 46), 0, 1);
  c.onpointermove = e => { hov = at(e); if (e.buttons) c.onpointerdown(e); }; c.onpointerleave = () => hov = null;
  c.onpointerdown = e => { const v = tw[0] + at(e) * win; setOn(false); const i = Math.round((v - frames[0].t) / .05); rp = i >= frames.length - 1 ? null : Math.max(0, i); }; }); // press on a graph to see the model at that moment
function fit(c) { const r = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight; if (c.width != Math.round(w * r) || c.height != Math.round(h * r)) { c.width = w * r; c.height = h * r; } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h]; }
const find = (a, v) => { let l = 0, r = a.length - 1; while (l < r) { const m = (l + r) >> 1; if (a[m] < v) l = m + 1; else r = m; } return l; };
let tw = [0, 60];
function trends() {
  const S = now(), end = Math.max(win, rp != null && S.t < t - win ? S.t + win / 2 : t), t0 = end - win; tw = [t0, end]; const n = log.t.length, i0 = Math.max(0, find(log.t, t0) - 1), i1 = Math.min(n, find(log.t, end) + 1);
  const tc = hov != null ? t0 + hov * win : S.t, ih = Math.min(n - 1, find(log.t, tc));
  PL.forEach((q, i) => {
    const c = $('g' + i); if (c.parentNode.hidden) return; const [g, w, h] = fit(c), l = 40, r = w - 6, top = 4, b = h - 16, F = q.f || 1; if (h < 24) return;
    let lo = 1e9, hi = -1e9; const scan = (a, x, z) => { for (let k = x; k < z; k++) { const v = a[k] * F; if (v < lo) lo = v; if (v > hi) hi = v; } }; for (const s of q.s) scan(log[s[0]], i0, i1);
    let r0 = 0, r1 = 0; if (ref) { r0 = Math.max(0, find(ref.log.t, t0) - 1); r1 = Math.min(ref.log.t.length, find(ref.log.t, end) + 1); for (const s of q.s) scan(ref.log[s[0]], r0, r1); }
    const sp = q.set?.(S.p); if (sp && sp - hi < 12) { lo = Math.min(lo, sp); hi = Math.max(hi, sp); }
    if (hi - lo < q.span) { const m = (hi + lo) / 2; lo = m - q.span / 2; hi = m + q.span / 2; } const pad = (hi - lo) * .08; lo -= pad; hi += pad;
    const X = v => l + (v - t0) / win * (r - l), Y = v => b - (v - lo) / (hi - lo) * (b - top); g.font = FONT; g.textBaseline = 'middle'; g.lineWidth = 1;
    const raw = (hi - lo) / Math.max(2, Math.min(5, h / 38)), e = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].find(m => m * e >= raw) * e, dg = Math.max(0, -Math.floor(Math.log10(st) + 1e-9));
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) { g.strokeStyle = GRID; g.beginPath(); g.moveTo(l, Math.round(Y(v)) + .5); g.lineTo(r, Math.round(Y(v)) + .5); g.stroke(); g.fillStyle = SOFT; g.textAlign = 'right'; g.fillText((Math.abs(v) < st / 1e6 ? 0 : v).toFixed(dg), l - 5, clamp(Y(v), 6, b - 3)); }
    const ts = [.5, 1, 2, 5, 10, 20, 30, 60].find(m => win / m <= Math.max(2, w / 58)) || 60; g.textAlign = 'center';
    for (let v = Math.ceil(t0 / ts) * ts; v <= end + 1e-6; v += ts) { const x = Math.round(X(v)) + .5; g.strokeStyle = GRID; g.beginPath(); g.moveTo(x, top); g.lineTo(x, b); g.stroke(); g.fillStyle = SOFT; g.textAlign = x > r - 16 ? 'right' : x < l + 8 ? 'left' : 'center'; g.fillText(+v.toFixed(1) + ' s', x, h - 7); }
    g.strokeStyle = '#8C959F'; g.beginPath(); g.moveTo(l + .5, top); g.lineTo(l + .5, b + .5); g.lineTo(r, b + .5); g.stroke();
    if (sp) { g.setLineDash([5, 4]); g.strokeStyle = INK; g.beginPath(); g.moveTo(l, Y(sp)); g.lineTo(r, Y(sp)); g.stroke(); g.setLineDash([]); g.fillStyle = INK; g.textAlign = 'right'; g.fillText('valve shuts', r - 2, clamp(Y(sp) + (Y(sp) < 20 ? 9 : -8), 8, b - 6)); }
    const curve = (T, a, x0, x1, col, lw) => { // lowest and highest value in each pixel column, so fast chatter is never hidden
      g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.beginPath(); let px = -1, mn, mx, first = true; const flush = () => { if (px >= 0) { first ? g.moveTo(px, Y(mn)) : g.lineTo(px, Y(mn)); if (mx > mn) g.lineTo(px, Y(mx)); first = false; } };
      for (let k = x0; k < x1; k++) { const x = clamp(Math.round(X(T[k])), l, r), v = a[k] * F; if (x != px) { flush(); px = x; mn = mx = v; } else { if (v < mn) mn = v; if (v > mx) mx = v; } } flush(); g.stroke(); };
    if (ref) for (const s of q.s) curve(ref.log.t, ref.log[s[0]], r0, r1, '#AFB8C1', 1.5);
    for (const s of q.s) curve(log.t, log[s[0]], i0, i1, s[1], 1.5);
    if (hov != null || rp != null) { const x = X(Math.min(tc, t)); g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.moveTo(x, top); g.lineTo(x, b); g.stroke(); }
    q.s.forEach((s, j) => $('v' + i + j).textContent = (log[s[0]][ih] * F).toFixed(q.dp).replace(/^-(0\.?0*)$/, '$1'));
  });
}

/* closing law */
function lawChart() {
  const S = now(), q = S.p, [g, w, h] = fit($('law2')), l = 48, r = w - 14, b = h - 32, tp = 10, X = v => r - v * (r - l), Y = v => b - v * (b - tp); g.font = FONT; g.textBaseline = 'middle';
  for (const v of [0, .25, .5, .75, 1]) { g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(l, Y(v)); g.lineTo(r, Y(v)); g.moveTo(X(v), tp); g.lineTo(X(v), b); g.stroke(); g.fillStyle = SOFT; g.textAlign = 'right'; g.fillText(v * 100 + '%', l - 6, Y(v)); g.textAlign = v == 1 ? 'left' : v == 0 ? 'right' : 'center'; g.fillText(v * 100 + '%', X(v), b + 10); }
  g.textAlign = 'center'; g.fillText('How far the valve is open', (l + r) / 2, h - 7); const area = (law, x) => { const z = { ...q, law }; return FV.openArea(z, Math.asin(x * Math.sin(q.thMin))) / FV.openArea(z, q.thMin); };
  [[0, BLUE, 'Valve shape'], [1, OR, '2015 paper']].forEach(([law, c, m], i) => { g.strokeStyle = c; g.lineWidth = q.law == law ? 2 : 1; g.beginPath(); for (let i = 0; i <= 160; i++) { const x = 1 - i / 160; i ? g.lineTo(X(x), Y(area(law, x))) : g.moveTo(X(x), Y(area(law, x))); } g.stroke(); g.fillStyle = c; g.fillRect(l + 12, b - 34 + i * 16, 16, 2); g.fillStyle = INK; g.textAlign = 'left'; g.fillText(m + (q.law == law ? ' (in use)' : ''), l + 34, b - 33 + i * 16); });
  const x = clamp(Math.sin(S.y[1]) / Math.sin(q.thMin), 0, 1); g.fillStyle = INK; g.beginPath(); g.arc(X(x), Y(area(q.law, x)), 4.5, 0, 7); g.fill();
}

/* stability map: a real parameter study, one headless solver run per cell */
let map = null; const MP = Array.from({ length: 12 }, (_, i) => (i + 1) * 50e3), MC = Array.from({ length: 10 }, (_, i) => 10 ** (-2.7 + i * 0.33)), MT = 16;
const mapKey = () => JSON.stringify(['L', 'R', 'mf', 'dn', 'ratio', 'Hp', 'W', 'D', 'rho', 'law'].map(k => +p[k].toPrecision(6)).concat(p.drain > 0 ? p.drain : .3));
function mapStart() { map = { key: mapKey(), base: { ...p, drain: p.drain > 0 ? p.drain : .3 }, v: [], i: 0 }; note('STUDY', `Stability map started, ${MP.length * MC.length} runs`); }
function mapStep() { // one cell
  const q = { ...map.base, Ps: MP[map.i % 12], c: MC[Math.floor(map.i / 12)] }, hs = FV.shutoff(q); let v = NaN;
  if (hs) { const s = FV.start(q, hs - .003); let a = 1e12, b = -1e12; const N = MT / Solver.DT; for (let i = 0; i < N; i++) { Solver.step(s, q); if (i > N * 13 / 16) { if (s[4] < a) a = s[4]; if (s[4] > b) b = s[4]; } } v = (b - a) / 1e5; }
  map.v.push(v); if (++map.i == 120) note('STUDY', `Stability map done, ${map.v.filter(x => x > .25).length} of 120 cells shake`); mapText();
}
const shade = f => { const a = [246, 248, 250], b = [84, 174, 255], c = [3, 47, 98], m = f < .5 ? [a, b, f * 2] : [b, c, f * 2 - 1]; return `rgb(${m[0].map((v, i) => Math.round(v + (m[1][i] - v) * m[2]))})`; };
let mh = null; const cell = e => { const w = $('mapc').clientWidth, h = $('mapc').clientHeight, i = Math.floor((e.offsetX - 58) / ((w - 128) / 12)), j = 9 - Math.floor((e.offsetY - 8) / ((h - 44) / 10)); return i >= 0 && i < 12 && j >= 0 && j < 10 ? [i, j] : null; };
$('mapc').onpointermove = e => { mh = cell(e); mapText(); }; $('mapc').onpointerleave = () => { mh = null; mapText(); };
$('mapc').onclick = e => { const m = cell(e); if (!m || !map) return; p.Ps = MP[m[0]]; p.c = MC[m[1]]; p.drain = map.base.drain; ev = []; const hs = FV.shutoff(p); said(C.Ps); said(C.c); load(cur, true, hs ? hs - .003 : null); p.drain = map.base.drain; ev = []; speed = 1; win = 10; sync(); setOn(true); };
$('mapr').onclick = mapStart;
function mapText() {
  if (!map) return; const old = map.key != mapKey(), run = map.i < 120; $('mapt').textContent = `Each cell is a ${MT} s solver run started 3 mm below shut-off, tap ${(map.base.drain * 100).toFixed(0)}% open. Darker means more shaking. Click a cell to run it.`;
  $('mapr').textContent = run ? `Running ${map.i}/120` : old ? 'Settings changed, run again' : 'Run again'; $('mapr').disabled = run;
  const i = mh && mh[1] * 12 + mh[0]; $('maph').textContent = mh && i < map.i ? `${(MP[mh[0]] / 1e5).toFixed(1)} bar, ${MC[mh[1]].toPrecision(2)} N·m·s: ${Number.isNaN(map.v[i]) ? 'cannot shut' : 'swing ' + map.v[i].toFixed(2) + ' bar'}` : '';
}
function mapDraw() {
  const [g, w, h] = fit($('mapc')), l = 58, t0 = 8, cw = (w - 128) / 12, ch = (h - 44) / 10, mx = Math.max(1, ...map.v.filter(v => v == v)); g.font = FONT; g.textBaseline = 'middle';
  for (let i = 0; i < map.i; i++) { const x = l + i % 12 * cw, y0 = t0 + (9 - Math.floor(i / 12)) * ch, v = map.v[i]; g.fillStyle = v == v ? shade(v / mx) : '#D0D7DE'; g.fillRect(x, y0, cw + .5, ch + .5); if (v != v) { g.strokeStyle = '#8C959F'; g.beginPath(); g.moveTo(x, y0 + ch); g.lineTo(x + cw, y0); g.stroke(); } }
  g.strokeStyle = '#8C959F'; g.strokeRect(l + .5, t0 + .5, cw * 12, ch * 10); if (mh) { g.strokeStyle = INK; g.strokeRect(l + mh[0] * cw + .5, t0 + (9 - mh[1]) * ch + .5, cw, ch); }
  g.fillStyle = SOFT; g.textAlign = 'center'; for (let i = 1; i < 12; i += 2) g.fillText((MP[i] / 1e5).toFixed(0), l + (i + .5) * cw, h - 28); g.fillText('Water pressure (bar)', l + cw * 6, h - 11); g.textAlign = 'right'; for (let j = 0; j < 10; j += 3) g.fillText(MC[j].toPrecision(2), l - 5, t0 + (9.5 - j) * ch);
  g.save(); g.translate(9, t0 + ch * 5); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('Friction (N·m·s)', 0, 0); g.restore();
  const X = l + clamp(p.Ps / 50e3 - .5, 0, 12) * cw, Y = t0 + clamp(9.5 - (Math.log10(p.c) + 2.7) / .33, 0, 10) * ch; g.strokeStyle = '#CF222E'; g.lineWidth = 2; g.beginPath(); g.arc(X, Y, 5, 0, 7); g.moveTo(X - 9, Y); g.lineTo(X + 9, Y); g.moveTo(X, Y - 9); g.lineTo(X, Y + 9); g.stroke(); g.lineWidth = 1;
  const x = w - 58, n = 40, H = ch * 10 - 14; for (let i = 0; i < n; i++) { g.fillStyle = shade(1 - i / n); g.fillRect(x, t0 + 14 + i * H / n, 12, H / n + .6); } g.fillStyle = SOFT; g.textAlign = 'left'; g.fillText('bar', x, t0 + 4); g.fillText(mx.toFixed(1), x + 16, t0 + 18); g.fillText((mx / 2).toFixed(1), x + 16, t0 + 14 + H / 2); g.fillText('0', x + 16, t0 + 10 + H);
}

/* ---------- pressure legend and axis triad ---------- */
const VIR = [[.2777, .0054, .3341], [.1051, 1.4046, 1.3846], [-.3309, .2148, .0951], [-4.6342, -5.7991, -19.3324], [6.2283, 14.1799, 56.6906], [4.7764, -13.7451, -65.353], [-5.4355, 4.6459, 26.3124]];
const vir = f => `rgb(${[0, 1, 2].map(i => Math.round(255 * clamp(VIR.reduceRight((s, c) => s * f + c[i], 0), 0, 1)))})`; let lk = '';
function legend() { const m = p.rho * FV.G * p.Ht / 1e3, k = m.toFixed(3); if (!field || k == lk) return; lk = k; const c = $('legend').querySelector('canvas'), [g, , h] = [c.getContext('2d')], r = Math.min(2, devicePixelRatio || 1); c.width = 76 * r; c.height = 130 * r; g.scale(r, r); for (let i = 0; i < 120; i++) { g.fillStyle = vir(i / 119); g.fillRect(0, 5 + i, 14, 1.5); } g.font = FONT; g.fillStyle = INK; g.textBaseline = 'middle'; for (let i = 0; i <= 4; i++) { g.fillRect(14, 5 + i * 29.75, 4, 1); g.fillText((m * i / 4).toFixed(2), 22, 6 + i * 29.75); } }

/* ---------- flat drawing, used only if 3D cannot start ---------- */
let ph = 0;
function draw2D(dt) {
  const [g, w, h] = fit($('flat')), f = FV.forces(y, p), th = y[1], small = w < 520;
  const K = small ? Math.min((w - 24) / 0.46, (h - 300) / 0.40) : Math.min((w - 246) / 0.44, (h - 50) / 0.46), x0 = (small ? (w - K * 0.46) / 2 : 14) + 0.07 * K, yB = h - 130; // pixels per metre
  const X = m => x0 + m * K, Y = m => yB - m * K, PX = 0.06, s = p.L / p.ratio;
  if (on) ph += dt;
  g.lineCap = 'round'; g.lineJoin = 'round'; g.font = `600 ${small ? 13 : 15}px Geist,system-ui,sans-serif`; g.textBaseline = 'middle';
  const line = (pts, c, lw) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); pts.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.stroke(); };
  const text = (m, x, y, al = 'left', c = INK) => { g.textAlign = al; const tw = g.measureText(m).width; g.fillStyle = '#ffffffdd'; g.fillRect(al == 'left' ? x - 4 : al == 'right' ? x - tw - 4 : x - tw / 2 - 4, y - 10, tw + 8, 20); g.fillStyle = c; g.fillText(m, x, y); };
  const arrow = (x, y, dx, dy, c, lw = 4) => { const L = Math.hypot(dx, dy); if (L < 5) return; const ux = dx / L, uy = dy / L, a = Math.min(11, L * .6); line([[x, y], [x + dx - ux * a * .6, y + dy - uy * a * .6]], c, lw); g.fillStyle = c; g.beginPath(); g.moveTo(x + dx, y + dy); g.lineTo(x + dx - ux * a - uy * a * .62, y + dy - uy * a + ux * a * .62); g.lineTo(x + dx - ux * a + uy * a * .62, y + dy - uy * a - ux * a * .62); g.fill(); };
  // water, tank, shut-off mark
  const yb = f.yb, bx = PX + p.L * Math.cos(th);
  g.fillStyle = '#8fd3ee'; g.fillRect(X(0), Y(f.h), p.W * K, f.h * K); line([[X(0), Y(f.h)], [X(p.W), Y(f.h)]], BLUE, 2.5);
  if (shut) { g.setLineDash([7, 6]); line([[X(0), Y(shut)], [X(p.W), Y(shut)]], '#1F2328', 1.5); g.setLineDash([]); }
  line([[X(0) - 3, Y(p.Ht)], [X(0) - 3, Y(0) + 3], [X(p.W) + 3, Y(0) + 3], [X(p.W) + 3, Y(p.Ht)]], '#c3cfd3', 6);
  // supply pipe and falling water
  const pipeY = Y(p.Hp + s), pw = Math.max(9, 0.012 * K);
  line([[X(-0.07), pipeY], [X(PX - 0.016), pipeY]], '#c3cfd3', pw + 5); line([[X(-0.07), pipeY], [X(PX - 0.016), pipeY]], BLUE, pw);
  const qi = clamp(f.Qin / 2.5e-4, 0, 1);
  const stream = (x, a, b, q, lw) => { if (q < .004 || b <= a) return; line([[x, a], [x, b]], '#5db1f5', lw * Math.sqrt(q) + 1); if (flo) { g.setLineDash([5, 13]); g.lineDashOffset = -ph * 90; line([[x, a], [x, b]], '#e8f5ff', 2.5); g.setLineDash([]); } };
  stream(X(PX - 0.022), pipeY + 8, Y(f.h), qi, 11);
  // drain and overflow
  const qo = clamp(f.Qout / 2e-4, 0, 1);
  line([[X(p.W) + 2, Y(0.018)], [X(p.W + 0.035), Y(0.018)]], '#c3cfd3', 13); line([[X(p.W) + 2, Y(0.018)], [X(p.W + 0.035), Y(0.018)]], p.drain > 0 ? '#5db1f5' : '#3a4549', 7);
  stream(X(p.W + 0.035), Y(0.018), h, qo, 10); if (f.Qov > 1e-7) stream(X(p.W) + 8, Y(p.Ht) - 3, h, clamp(f.Qov / 2e-4, .1, 1), 12);
  // arm and ball
  line([[X(PX), Y(p.Hp)], [X(bx), Y(yb)]], '#e2c271', 6);
  line([[X(PX), Y(p.Hp)], [X(PX - s * Math.sin(th)), Y(p.Hp + s * Math.cos(th))]], '#e2c271', 6);
  const r = p.R * K; g.fillStyle = OR; g.beginPath(); g.arc(X(bx), Y(yb), r, 0, 7); g.fill();
  g.save(); g.beginPath(); g.arc(X(bx), Y(yb), r, 0, 7); g.clip(); g.fillStyle = '#0c3c6666'; g.fillRect(X(bx) - r, Y(f.h), 2 * r, 2 * r + 400); g.restore(); // wet part
  g.strokeStyle = '#ffc7a8'; g.lineWidth = 2; g.beginPath(); g.arc(X(bx), Y(yb), r, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(X(PX), Y(p.Hp), 5, 0, 7); g.fill();
  if (vec) { const u = small ? 20 : 30;
    const lb = Math.min(110, f.Fb * u), lg = Math.min(110, f.Fg * u);
    arrow(X(bx) - 9, Y(yb), 0, -lb, BLUE, 5); arrow(X(bx) + 9, Y(yb), 0, lg, INK, 5);
    if (lb > 5) text(`Buoyancy ${f.Fb.toFixed(2)} N`, X(bx) - 18, Y(yb) - lb * .75 - 4, 'right', BLUE);
    text(`Weight ${f.Fg.toFixed(2)} N`, X(bx) + 9, Y(yb) + lg + 14, 'center');
  }
  // enlarged valve, scaled so the short arm is always the same length on screen
  const bw = small ? 190 : 212, bh = small ? 140 : 180, ox = w - bw - 10, oy = 10, z = (bh - 90) / s, cx = ox + bw * .56, py = oy + bh - 18, ny = py - z * s;
  g.fillStyle = '#ffffff'; g.strokeStyle = '#5a686e'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(ox, oy, bw, bh, 8); g.fill(); g.stroke(); g.save(); g.clip();
  const gap = Math.max(0, -Math.sin(th)) * s, tipx = cx - z * s * Math.sin(th), tipy = py - z * s * Math.cos(th), nx = cx - 26;
  line([[ox + 4, ny], [nx - 10, ny]], '#c3cfd3', 24); g.fillStyle = BLUE; g.fillRect(ox + 2, ny - 8, nx - ox - 4, 16); g.fillStyle = '#c3cfd3'; g.fillRect(nx - 12, ny - 14, 12, 8); g.fillRect(nx - 12, ny + 6, 12, 8);
  if (flo && qi > .004) for (const d of [-1, 1]) { g.setLineDash([5, 7]); g.lineDashOffset = -ph * 60; const m = nx + Math.max(1, gap * z) / 2; line([[nx - 8, ny + d * 3], [m, ny + d * 5], [m, ny + d * 20]], BLUE, 2 + 3 * qi); g.setLineDash([]); }
  const plx = tipx - 26 ; g.fillStyle = '#2f3a3f'; g.strokeStyle = INK; g.lineWidth = 1.5; g.fillRect(plx, ny - 15, 11, 30); g.strokeRect(plx, ny - 15, 11, 30);
  line([[plx + 11, ny], [tipx, ny], [tipx, tipy], [cx, py]], '#e2c271', 5); line([[cx, py], [cx + 60 * Math.cos(th), py - 60 * Math.sin(th)]], '#e2c271', 5); g.fillStyle = '#fff'; g.beginPath(); g.arc(cx, py, 4.5, 0, 7); g.fill();
  g.textAlign = 'left'; g.fillStyle = INK; g.fillText(`Valve gap ${(gap * 1e3).toFixed(2)} mm`, ox + 10, oy + 14);
  g.fillStyle = SOFT; g.textAlign = 'left';
  if (vec) g.fillText(f.Fseat > .01 ? `Seat force ${f.Fseat.toFixed(2)} N` : `Push on plug ${f.Fp.toFixed(2)} N`, ox + 10, oy + 32);
  g.restore();
  if (flo) { text(`In ${(f.Qin * 6e4).toFixed(1)} L/min`, 10, 20); text(`Out ${((f.Qout + f.Qov) * 6e4).toFixed(1)} L/min`, X(p.W) - 12, Y(0.018), 'right'); }
  text(`${(f.h * 100).toFixed(1)} cm deep`, X(0) + 12, Math.min(Y(f.h) + 18, yB - 14));
}


/* ---------- guided tour ---------- */
const TOUR = [
  ['A tank that must not overflow', 'Water comes in through the hose. Nobody watches the tank, so the valve has to stop the water by itself.', () => { load('nominal', false, .10); show('tank'); }, 0],
  ['Low water: valve open', 'We cut the valve in half so you can see inside. The ball hangs down, the plug is away from the nozzle, and water flows.', () => { load('nominal', false, .15); show('valve'); }, 0],
  ['The ball floats up', 'Water lifts the hollow ball. This push is called buoyancy. The arm turns about its pivot like a see-saw.', () => { load('nominal', false, .235); speed = 1; show('ball'); }, 1],
  ['The plug shuts the nozzle', 'The short end of the arm pushes the plug onto the nozzle. The long arm makes the small push of the ball much stronger.', () => { load('nominal', false, .272); speed = 1; show('valve'); }, 1],
  ['Use water and it opens again', 'The tap opens after 5 seconds. The water drops, the ball follows, and the valve lets in new water.', () => { load('spike'); show('tank'); }, 0],
  ['When the pressure is too high', 'Here the water pushes harder than this small ball can. The valve cannot shut and the tank overflows.', () => { load('over', false, .36); show('tank'); }, 1]];
let ti = -1, kept = {}, view = 'tank', scene = null;
const show = (v, snap) => { view = v; for (const b of document.querySelectorAll('.views [data-v]')) b.setAttribute('aria-pressed', b.dataset.v == v); scene?.setView(v, snap); };
for (const b of document.querySelectorAll('.views [data-v]')) b.onclick = () => show(b.dataset.v);
$('zin').onclick = () => scene?.zoom(.8); $('zout').onclick = () => scene?.zoom(1.25);
function tourTo(i) {
  if (i < 0) return; if (i >= TOUR.length) { endTour(); load('nominal'); show('tank'); setOn(true); return; }
  if (ti < 0) kept = mine; ti = i; if (field) $('field').click(); mine = {}; TOUR[i][2](); vec = !!TOUR[i][3]; $('vec').setAttribute('aria-pressed', vec); win = WIN[speed]; sync(); setOn(true); // the tour uses example sizes, then gives yours back
  $('tb').hidden = false; document.body.classList.add('touring'); $('tn').textContent = `Step ${i + 1} of ${TOUR.length}`; $('tt').textContent = TOUR[i][0]; $('tx2').textContent = TOUR[i][1]; $('tk').disabled = !i; $('tx').textContent = i == TOUR.length - 1 ? 'Finish' : 'Next';
}
function endTour() { if (ti < 0) return; ti = -1; mine = kept; $('tb').hidden = true; document.body.classList.remove('touring'); vec = false; $('vec').setAttribute('aria-pressed', false); }
$('tour').onclick = () => { tourTo(0); $('tx').focus({ preventScroll: true }); }; $('tx').onclick = () => tourTo(ti + 1); $('tk').onclick = () => tourTo(ti - 1); $('te').onclick = endTour;
addEventListener('keydown', e => {
  if (/INPUT/.test(e.target.tagName)) return; const k = e.key; if (k == 'Escape' && !$('docs').hidden) return $('dclose').onclick();
  if (ti >= 0) { if (k == 'ArrowRight' || k == 'PageDown') { e.preventDefault(); tourTo(ti + 1); } if (k == 'ArrowLeft' || k == 'PageUp') { e.preventDefault(); tourTo(ti - 1); } if (k == 'Escape') endTour(); }
  else if (e.target == $('gl')) { const m = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] }[k]; if (m) { e.preventDefault(); scene?.turn(...m); } if (k == '+' || k == '=') scene?.zoom(.85); if (k == '-') scene?.zoom(1.18); }
  if (k == ' ' && !/BUTTON/.test(e.target.tagName)) { e.preventDefault(); setOn(!on); }
});

/* ---------- state line and solver figures ---------- */
let sayT = 0, rtf = 0;
function say() {
  const S = now(), y = S.y, p = S.p, T = theory(p), f = FV.forces(y, p), e = rp == null ? log.t.length : find(log.t, S.t) + 1, k = Math.max(0, e - 240); let lo = 1e9, hi = -1e9, gp = 0;
  for (let i = k; i < e; i++) { gp += log.gap[i] / (e - k); lo = Math.min(lo, log.Pv[i]); hi = Math.max(hi, log.Pv[i]); }
  const m = (lo + hi) / 2; let cr = 0; for (let i = k + 1; i < e; i++) if ((log.Pv[i] > m) != (log.Pv[i - 1] > m)) cr++;
  const hz = Math.round(cr / 2 / Math.max(.1, log.t[e - 1] - log.t[k])), sw = ((hi - lo) / 100).toFixed(1); let a, b, d, c = '';   // name, plain words, technical words; colour only when something is wrong
  if (f.h > p.Ht) [a, b, d, c] = ['Overflowing', T.hs ? 'The water is above the top of the tank.' : 'The water pushes harder than the ball can, so the valve cannot close.', T.hs ? 'Level is above the tank lip' : 'Supply force is greater than float force', 'var(--bad)'];
  else if (cr >= 8 && hi - lo > 25) [a, b, d, c] = ['Shaking', `The valve opens and closes about ${hz} times every second.`, `${hz} Hz, pressure swings by ${sw} bar`, 'var(--warn)'];
  else if (f.Qin * 6e4 < .05) [a, b, d] = p.Ps < 1 ? ['No water', 'The water pressure is zero, so nothing flows in.', 'Supply pressure is zero'] : ['Full', 'The ball has closed the valve. No more water comes in.', 'Plug is on its seat'];
  else if (!T.hs && y[1] < p.thMin + .01) [a, b, d, c] = ['Cannot close', 'The water pushes harder than the ball can.', 'Float is too weak to close the valve', 'var(--warn)'];
  else if (Math.abs(f.Qin - f.Qout) < 2e-6) [a, b, d] = ['Steady', 'The same amount of water comes in and goes out.', 'Inflow equals outflow'];
  else if (f.Qin > f.Qout) [a, b, d] = y[1] < p.thMin + .01 ? ['Filling', 'The water is low, so the valve is fully open.', 'Valve is fully open'] : ['Filling', 'The water lifts the ball, and the ball is closing the valve.', 'Valve is closing'];
  else [a, b, d] = ['Emptying', 'The ball drops and opens the valve to let in more water.', 'Valve is opening'];
  if (rp == null && a != lastState && t > .3) { lastState = a; note(a, `${b}, depth ${(f.h * 100).toFixed(2)} cm`); }
  const line = (rp == null ? '' : 'Replay: ') + a, sub = eng ? d : b; if ($('st').textContent != line) $('st').textContent = line; if ($('sd').textContent != sub) $('sd').textContent = sub; $('st').style.color = c;
  $('rh').textContent = (f.h * 100).toFixed(1) + ' cm'; $('rq').textContent = Math.round(clamp(a == 'Shaking' ? gp / (p.L / p.ratio * Math.sin(-p.thMin) * 1e3) : Math.sin(y[1]) / Math.sin(p.thMin), 0, 1) * 100) + '%';
  $('s1').textContent = `${nstep.toLocaleString('en-IN')} steps`; const er = Math.abs(live().y[0] - V0 - (live().y[5] - live().y[6])) / Math.max(1e-6, live().y[5]); $('s2').textContent = `volume error ${er < 1e-15 ? '0' : er.toExponential(0)}`;
  if (node == 'fluid') $('derived').innerHTML = kv(TREE.fluid[2](pc));
}

/* ---------- verification panel ---------- */
let vi = -1, vr = [];
function check() { vi = 0; vr = []; $('vl').innerHTML = ''; }
function checkNext() {
  const r = Verify.run(vi++); vr.push(r);
  const li = document.createElement('li'), b = document.createElement('b'), e = document.createElement('em'), s = document.createElement('span');
  b.textContent = r.name; e.textContent = (r.pass ? 'PASS' : 'FAIL') + ' '; if (!r.pass) e.className = 'no'; s.textContent = r.detail; s.className = 'soft'; li.append(b, e, s); $('vl').append(li);
  const ok = vr.filter(x => x.pass).length;
  if (vi >= Verify.count) { vi = -1; $('badge').textContent = `${ok} of ${Verify.count} checks pass`; $('badge').style.color = ok == Verify.count ? 'var(--ok)' : 'var(--bad)'; }
}
$('again').onclick = check;


/* ---------- loop: solver steps are counted, never tied to frame length ---------- */
let last = performance.now();
function tick(dt) {
  if (on) { debt += dt * speed; const n = Math.floor(debt / Solver.DT + 1e-9); debt -= n * Solver.DT; advance(n); rtf += (n * Solver.DT / Math.max(dt, 1e-3) - rtf) * .1; }
  const S = now(), T = theory(S.p === p ? pc : S.p), q = S.p === p ? pc : S.p;
  if (scene) { scene.draw(dt, S.y, q, FV.forces(S.y, q), { on, vec, names, field, few: !eng, shut: T.hs, start: eng ? T.hb : 0 }); } else draw2D(dt); if (field) legend();
  if (eng) { if (dtab == 'trend') trends(); else if (dtab == 'law') lawChart(); else if (dtab == 'map' && map) { mapDraw(); } }
  if (map && map.i < 120) mapStep();
  $('scrub').max = frames.length - 1; if (document.activeElement != $('scrub') || rp == null) $('scrub').value = rp ?? frames.length - 1; $('scrub').style.setProperty('--p', $('scrub').value / Math.max(1, frames.length - 1) * 100 + '%'); $('clk').textContent = S.t.toFixed(1) + ' s';
  sayT -= dt; if (sayT <= 0) { say(); sayT = .2; }
}
function frame(n) { const dt = Math.min(.05, (n - last) / 1000); last = n; if (vi >= 0) checkNext(); if (!window.__hold) tick(dt); requestAnimationFrame(frame); }
let shut = null;
function boot() {
  prop(); load('nominal'); setMode(false); holdText();
  try { scene = makeScene($('stage'), $('gl')); const T = theory(pc); scene.draw(0, y, pc, FV.forces(y, p), { on, vec, names, field, few: !eng, shut: T.hs, start: eng ? T.hb : 0 }); }
  catch (e) { console.error(e); scene = null; $('gl').hidden = true; $('flat').hidden = false; }
  setOn(!matchMedia('(prefers-reduced-motion:reduce)').matches); say(); check(); requestAnimationFrame(frame);
}
boot();
window.__app = { tick, load, setOn, show, tourTo, setMode, dock, itab, csvText, get scene() { return scene; }, get s() { return { t, y: [...y], p, log, frames: frames.length, rp, map, theory: theory(pc) }; }, setVec: v => vec = v };
}
