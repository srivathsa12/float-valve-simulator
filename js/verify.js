/* =====================================================================
   LAYER 3: VERIFICATION. Runs the same kernel and solver as the live
   display and compares them with answers worked out by hand formulas.
   In the browser console: Verify.runAll()
   ===================================================================== */
const Verify = (() => {
  const P = o => ({ ...FV.DEFAULTS, ...o }), DEG = 180 / Math.PI;
  const finite = y => y.every(Number.isFinite);
  const level = (y, p) => y[0] / FV.area(p);

  const tests = [
    ['Ball volume under water', () => {
      const R = 0.05, full = 4 / 3 * Math.PI * R ** 3;
      const e = Math.max(Math.abs(FV.vSub(R, 2 * R) / full - 1), Math.abs(FV.vSub(R, R) / (full / 2) - 1), FV.vSub(R, -1));
      return [e < 1e-12, 'Dry, half-sunk and fully sunk volumes match the sphere formula'];
    }],
    ['Shut-off depth matches torque balance', () => {
      let worst = 0;
      for (const o of [{}, { rho: 1150 }, { Ps: 200e3, c: 1 }, { R: 0.045, mf: 0.15 }]) {
        const p = P(o), hs = FV.shutoff(p), y = FV.start(p, hs - 0.02);
        Solver.run(y, p, 90); worst = Math.max(worst, Math.abs(level(y, p) - hs));
      }
      return [worst < 1e-3, `Largest error over 4 set-ups: ${worst < 1e-6 ? 'under 0.001' : (worst * 1000).toFixed(3)} mm (limit 1 mm)`];
    }],
    ['Net torque is zero once shut', () => {
      const p = P(), y = FV.start(p, FV.shutoff(p) - 0.02); Solver.run(y, p, 90);
      const f = FV.forces(y, p), r = Math.abs(f.tNet) / f.tB;
      return [r < 1e-3, `Leftover torque is ${(r * 100).toExponential(1)}% of the buoyancy torque`];
    }],
    ['Water volume is conserved', () => {
      const p = P({ drain: 0.5 }), y = FV.start(p, 0.1), v0 = y[0]; Solver.run(y, p, 60);
      const e = Math.abs(y[0] - v0 - (y[5] - y[6])) / y[5];
      return [e < 1e-9, `Volume in − volume out = change in tank, to ${e.toExponential(1)} of the inflow`];
    }],
    ['Free bobbing matches theory', () => {
      const p = P({ Ps: 0, c: 0.02 }), y = FV.start(p, 0.22), th0 = y[1];
      const d = FV.forces(y, p).d, I = FV.inertia(p);
      const k = p.rho * FV.G * Math.PI * d * (2 * p.R - d) * (p.L * Math.cos(th0)) ** 2;
      const wn = Math.sqrt(k / I), z = p.c / (2 * Math.sqrt(k * I)), T = 2 * Math.PI / (wn * Math.sqrt(1 - z * z));
      y[1] += 0.01; const peaks = []; let a = y[1], b = a;
      Solver.run(y, p, 4, (t, y) => { if (b > a && b >= y[1] && b - th0 > 1e-4) peaks.push([t, b - th0]); a = b; b = y[1]; });
      const n = Math.min(4, peaks.length - 1), Ts = (peaks[n][0] - peaks[0][0]) / n, dl = Math.log(peaks[0][1] / peaks[n][1]) / n;
      const zs = dl / Math.hypot(2 * Math.PI, dl);
      return [Math.abs(Ts / T - 1) < 0.03 && Math.abs(zs / z - 1) < 0.05,
        `Period ${Ts.toFixed(3)} s (theory ${T.toFixed(3)} s), damping ratio ${zs.toFixed(3)} (theory ${z.toFixed(3)})`];
    }],
    ['More damping stops the bobbing', () => {
      const count = c => { const p = P({ Ps: 0, c }), y = FV.start(p, 0.22), th0 = y[1]; y[1] += 0.05; let n = 0, s = 1;
        Solver.run(y, p, 5, (t, y) => { const e = y[1] - th0; if (Math.abs(e) > 1e-4 && Math.sign(e) != s) { s = -s; n++; } }); return n; };
      const lo = count(0.02), mid = count(0.1), hi = count(0.6);
      return [lo > mid && mid > hi && hi == 0, `Swings past rest: ${lo} (c = 0.02), ${mid} (c = 0.1), ${hi} (c = 0.6)`];
    }],
    ['Chatter appears only with low damping', () => {
      const swing = c => { const p = P({ Ps: 300e3, ratio: 6, drain: 0.3, c }), y = FV.start(p, FV.shutoff(p) - 0.003); let a = 1e9, b = 0;
        Solver.run(y, p, 20, (t, y) => { if (t > 15) { a = Math.min(a, y[4]); b = Math.max(b, y[4]); } }); return (b - a) / 1e3; };
      const lo = swing(0.02), hi = swing(0.8);
      return [lo > 50 && hi < 1, `Nozzle pressure swing: ${lo.toFixed(0)} kPa (c = 0.02), ${hi.toFixed(2)} kPa (c = 0.8)`];
    }],
    ['Holding limit matches theory', () => {
      const o = { R: 0.04, ratio: 4, c: 1 }, pm = FV.maxPressure(P(o)), end = k => { const p = P({ ...o, Ps: pm * k }), y = FV.start(p, 0.28); Solver.run(y, p, 120); return level(y, p); };
      const a = end(0.9), b = end(1.1), Ht = FV.DEFAULTS.Ht;
      return [a < Ht && b > Ht, `Limit ${(pm / 1e3).toFixed(0)} kPa. At 90% it holds (${(a * 100).toFixed(1)} cm). At 110% the tank overflows`];
    }],
    ['2015 paper law is coded correctly', () => {
      const p = P({ law: 1 }); let e = 0;
      for (const [x, want] of [[1, 0.985952], [0.5, 0.817769], [0.1, 0.093057]]) { const th = Math.asin(x * Math.sin(p.thMin)); e = Math.max(e, Math.abs(FV.openArea(p, th) / FV.boreArea(p.dn) - want)); }
      const y = FV.start(p, 0.27); Solver.run(y, p, 60); const gapMm = (FV.shutoff(p) - level(y, p)) * 1000;
      return [e < 1e-5 && gapMm > 0 && gapMm < 10, `Matches tanh(2.5x)·tanh(4x) worked out by hand at 3 points. The last bit closes slowly: ${gapMm.toFixed(1)} mm left after 60 s`];
    }],
    ['Extreme inputs stay finite', () => {
      const bad = [];
      const cases = { 'zero density': { rho: 0 }, 'zero pressure': { Ps: 0, drain: 1 }, 'closed drain': { drain: 0 }, 'no damping': { c: 0, Ps: 600e3 }, 'heavy ball': { mf: 2 }, 'paper law': { law: 1, Ps: 600e3, c: 0.02 }, 'empty tank': { Ps: 0, drain: 1, h0: 0 } };
      for (const n in cases) { const p = P(cases[n]), y = FV.start(p, cases[n].h0 ?? 0.2), o = new Float64Array(7); let ok = true;
        Solver.run(y, p, 20, (t, y) => { if (!finite(y) || Math.abs(y[1]) > 1 || y[0] < -1e-6 || y[0] > FV.area(p) * 0.45) ok = false; });
        if (!ok || !finite(FV.deriv(y, p, o))) bad.push(n); }
      const p = P(), y = FV.start(p, 0.28); let ok = true; // sudden demand
      Solver.run(y, p, 20, (t, y) => { p.drain = t > 5 && t < 12 ? 1 : 0; if (!finite(y)) ok = false; }); if (!ok) bad.push('demand spike');
      return [!bad.length, bad.length ? 'Failed: ' + bad.join(', ') : 'Zero density, zero pressure, empty tank, demand spike and 4 more: no NaN or Infinity'];
    }],
    ['Smaller time step gives the same answer', () => {
      // ball kicked while filling: compared 0.3 s later, while it is still moving fast
      const go = dt => { const p = P({ c: 0.02 }), y = FV.start(p, 0.25); y[2] = -3; Solver.run(y, p, 0.3, null, dt); return y; };
      const a = go(Solver.DT), b = go(Solver.DT / 8), e = Math.abs(a[1] - b[1]) * DEG;
      return [e < 0.01 && Math.abs(b[2]) > 0.05, `A step 8 times smaller moves the arm angle by ${e.toExponential(1)}°, checked mid-swing`];
    }],
    ['Runs repeat exactly', () => {
      const go = () => { const p = P({ Ps: 300e3, ratio: 6, drain: 0.3, c: 0.02 }), y = FV.start(p, 0.28); Solver.run(y, p, 10); return y.join(); };
      return [go() === go(), 'Two chatter runs agree to the last digit'];
    }]
  ];
  const run = i => { try { const [pass, detail] = tests[i][1](); return { name: tests[i][0], pass: !!pass, detail }; } catch (e) { return { name: tests[i][0], pass: false, detail: String(e) }; } };
  const runAll = () => tests.map((_, i) => run(i));
  return { count: tests.length, run, runAll };
})();
