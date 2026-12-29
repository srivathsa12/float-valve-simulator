/* =====================================================================
   LAYER 1: PHYSICS KERNEL. Pure maths in SI units. No screen code here.
   State y = [V, th, w, Qp, Pv, Vin, Vout]
     V   water volume in tank, m3
     th  arm angle, rad (0 = plug on seat, negative = ball hanging down)
     w   arm angular speed, rad/s
     Qp  flow in the supply pipe, m3/s
     Pv  gauge pressure just before the nozzle, Pa
     Vin, Vout  running totals, used only to check the volume balance
   ===================================================================== */
const FV = (() => {
  const G = 9.81;
  const DEFAULTS = {
    rho: 1000,        // fluid density, kg/m3
    Ps: 100e3,        // supply gauge pressure, Pa
    L: 0.20,          // pivot to ball centre, m
    ratio: 10,        // long arm / short arm
    R: 0.05,          // ball radius, m
    mf: 0.10,         // ball mass, kg
    ma: 0.05,         // arm mass, kg (uniform rod)
    c: 0.5,           // lumped damping: hinge friction + water drag, N m s/rad
    drain: 0.0,       // drain opening, 0 to 1
    W: 0.35, D: 0.20, // tank inside width and depth, m
    Ht: 0.40,         // overflow lip height, m
    Hp: 0.30,         // pivot height, m
    dn: 0.005,        // nozzle bore, m
    dd: 0.010,        // drain bore, m
    Cd: 0.62,         // discharge coefficient, sharp orifice
    thMin: -Math.PI / 6, // lower stop, rad
    kStop: 400, cStop: 0.6, // seat and stop spring-damper, N m/rad and N m s/rad
    lp: 1.0, dp: 0.012,     // supply hose length and bore, m
    Khose: 2.5e6,           // effective stiffness of soft hose + water, Pa
    fric: 0.03,             // Darcy friction factor
    law: 0                  // 0 = flow from valve shape, 1 = De Marchis et al. (2015) tanh law
  };
  const RHO_MIN = 50;   // floor for the FLOW equations only, so rho = 0 stays finite
  const P_SMOOTH = 500; // Pa, rounds off sqrt(P) near P = 0

  // Submerged volume of a sphere for wet depth d (spherical cap)
  const vSub = (R, d) => { d = Math.min(2 * R, Math.max(0, d)); return Math.PI * d * d * (3 * R - d) / 3; };
  const area = p => p.W * p.D;
  const boreArea = d => Math.PI * d * d / 4;
  // sqrt(P) with a finite slope at zero; no flow for negative pressure
  const softSqrt = P => P <= 0 ? 0 : P / Math.sqrt(Math.sqrt(P * P + P_SMOOTH * P_SMOOTH));
  // Moment of inertia: ball + rod + water moved by a half-sunk ball (added mass = half displaced mass)
  const inertia = p => (p.mf + p.ma / 3 + 0.5 * p.rho * vSub(p.R, p.R)) * p.L * p.L;
  // Flow area: the ring-shaped gap (pi d x) in series with the nozzle bore
  const openArea = (p, th) => {
    if (p.law) { // paper: x = share of the closing travel still left, Q ~ tanh(2.5x) tanh(4x)
      const x = Math.min(1, Math.max(0, Math.sin(th) / Math.sin(p.thMin)));
      return boreArea(p.dn) * Math.tanh(2.5 * x) * Math.tanh(4 * x);
    }
    const x = Math.max(0, -Math.sin(th)) * p.L / p.ratio, gap = Math.PI * p.dn * x, bore = boreArea(p.dn);
    return gap <= 0 ? 0 : gap * bore / Math.sqrt(gap * gap + bore * bore);
  };

  const scratch = {}; // reused inside the solver so a run creates no garbage
  // All forces, torques and flows for one state. Every other function uses this.
  function forces(y, p, r = {}) {
    const h = Math.max(0, y[0]) / area(p), th = y[1], w = y[2], cos = Math.cos(th), s = p.L / p.ratio;
    const yb = p.Hp + p.L * Math.sin(th);          // ball centre height
    const d = Math.min(2 * p.R, Math.max(0, h - (yb - p.R)));
    const Fb = p.rho * G * vSub(p.R, d);           // Archimedes
    const Fg = p.mf * G;
    const Fp = Math.max(0, y[4]) * boreArea(p.dn); // water pushing the plug open
    const tB = Fb * p.L * cos, tG = (p.mf * p.L + p.ma * p.L / 2) * G * cos, tP = Fp * s * cos, tD = p.c * w;
    let tS = 0;                                    // stops can push but never pull
    if (th > 0) tS = Math.min(0, -p.kStop * th - p.cStop * w);
    else if (th < p.thMin) tS = Math.max(0, p.kStop * (p.thMin - th) - p.cStop * w);
    const rq = Math.max(p.rho, RHO_MIN);
    const Av = openArea(p, th);
    const Qin = p.Cd * Av * Math.sqrt(2 / rq) * softSqrt(y[4]);
    const Qout = p.Cd * boreArea(p.dd) * p.drain * Math.sqrt(2 * G) * softSqrt(h * 1e5) / Math.sqrt(1e5);
    const over = Math.max(0, h - p.Ht), Qov = 1.7 * p.D * Math.pow(over, 1.5); // weir formula at the lip
    r.h = h; r.yb = yb; r.d = d; r.Fb = Fb; r.Fg = Fg; r.Fp = Fp; r.Fseat = th > 0 ? -tS / s : 0;
    r.tB = tB; r.tG = tG; r.tP = tP; r.tD = tD; r.tS = tS; r.tNet = tB - tG - tP - tD + tS;
    r.Av = Av; r.Qin = Qin; r.Qout = Qout; r.Qov = Qov; r.rq = rq;
    return r;
  }

  function deriv(y, p, o) {
    const f = forces(y, p, scratch), Ap = boreArea(p.dp), Qp = y[3];
    const v = Qp / Ap, dPf = p.fric * p.lp / p.dp * f.rq * v * Math.abs(v) / 2;
    o[0] = f.Qin - f.Qout - f.Qov;                 // tank continuity
    o[1] = y[2];
    o[2] = f.tNet / inertia(p);                    // rotation about the pivot
    o[3] = (p.Ps - y[4] - dPf) * Ap / (f.rq * p.lp); // water column in the hose (Newton's 2nd law)
    o[4] = (Qp - f.Qin) * p.Khose / (Ap * p.lp);   // hose stretch stores volume
    o[5] = f.Qin; o[6] = f.Qout + f.Qov;
    return o;
  }

  // Exact shut-off depth: solve buoyancy torque = gravity + pressure torque at th = 0
  function shutoff(p) {
    const need = ((p.mf * p.L + p.ma * p.L / 2) * G + p.Ps * boreArea(p.dn) * p.L / p.ratio) / (Math.max(1e-9, p.rho) * G * p.L);
    if (need > vSub(p.R, 2 * p.R)) return null;    // ball too weak: valve can never seal
    let a = 0, b = 2 * p.R;
    for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (vSub(p.R, m) < need) a = m; else b = m; }
    return p.Hp - p.R + a;
  }
  // Highest supply pressure a fully sunk ball can hold
  const maxPressure = p => Math.max(0, (p.rho * G * vSub(p.R, 2 * p.R) - p.mf * G - p.ma * G / 2) * p.ratio / boreArea(p.dn));

  function start(p, h0) {
    const y = new Float64Array(7); y[0] = h0 * area(p); y[4] = p.Ps;
    // ball rests on the water, limited by the two stops
    const Vn = (p.mf + p.ma / 2) / Math.max(1e-9, p.rho); let a = 0, b = 2 * p.R;
    for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (vSub(p.R, m) < Vn) a = m; else b = m; }
    y[1] = Math.max(p.thMin, Math.asin(Math.max(-1, Math.min(0, (h0 + p.R - a - p.Hp) / p.L))));
    y[3] = Math.min(p.Cd * openArea(p, y[1]) * Math.sqrt(2 * p.Ps / Math.max(p.rho, RHO_MIN)), 1);
    return y;
  }
  // Slow filling: arm angle at which all torques balance for a given depth
  function restAngle(p, h) {
    const y = [h * area(p), 0, 0, 0, p.Ps]; let a = p.thMin, b = 0;
    const net = th => { y[1] = th; const f = forces(y, p); return f.tB - f.tG - f.tP; };
    if (net(a) <= 0) return a; if (net(b) >= 0) return b;
    for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (net(m) > 0) a = m; else b = m; }
    return a;
  }
  return { G, DEFAULTS, restAngle, vSub, area, boreArea, inertia, openArea, forces, deriv, shutoff, maxPressure, start };
})();

/* =====================================================================
   LAYER 2: NUMERICAL INTEGRATOR. Classic RK4 with a fixed time step.
   It never sees the screen frame rate, so runs repeat exactly.
   ===================================================================== */
const Solver = (() => {
  const DT = 5e-4; // s
  const k1 = new Float64Array(7), k2 = new Float64Array(7), k3 = new Float64Array(7), k4 = new Float64Array(7), q = new Float64Array(7);
  function step(y, p, dt = DT) {
    FV.deriv(y, p, k1);
    for (let i = 0; i < 7; i++) q[i] = y[i] + dt / 2 * k1[i]; FV.deriv(q, p, k2);
    for (let i = 0; i < 7; i++) q[i] = y[i] + dt / 2 * k2[i]; FV.deriv(q, p, k3);
    for (let i = 0; i < 7; i++) q[i] = y[i] + dt * k3[i]; FV.deriv(q, p, k4);
    for (let i = 0; i < 7; i++) y[i] += dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }
  function run(y, p, T, each, dt = DT) {
    const n = Math.round(T / dt);
    for (let i = 1; i <= n; i++) { step(y, p, dt); if (each) each(i * dt, y); }
    return y;
  }
  return { DT, step, run };
})();
