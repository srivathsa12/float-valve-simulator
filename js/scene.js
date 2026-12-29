/* =====================================================================
   3D SCENE. Draws the solver state in metres. It never changes the physics.
   Ripples, bubbles and lighting are for looks only.
   ===================================================================== */
function makeScene(stage, canvas) {
  const T = THREE, V = (x, y, z) => new T.Vector3(x, y, z), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const R = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
  R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = .9; R.setClearColor(0, 0);
  const sc = new T.Scene(), cam = new T.PerspectiveCamera(16, 1, .05, 40);

  /* ---- studio lighting: softboxes reflected in metal and glass ---- */
  { const e = new T.Scene(); e.background = new T.Color('#b4b9be');
    const box = (c, i, w, h, x, y, z) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(i), side: 2 })); m.position.set(x, y, z); m.lookAt(0, 0, 0); e.add(m); };
    box('#ffffff', 9, 6, 2.2, 1, 8, 1); box('#fff1dc', 7, 1.6, 7, -7, 2.5, 4); box('#dcefff', 6, 1.2, 7, 7.5, 2, 2); box('#9fd0ff', 3, 7, 1, 0, 3, -8); box('#84898e', 1, 16, 16, 0, -4, 0);
    const g = new T.PMREMGenerator(R); sc.environment = g.fromScene(e, .02).texture; }
  sc.add(new T.HemisphereLight('#ffffff', '#aeb3b8', .55));
  const key = new T.DirectionalLight('#ffffff', 2.4); key.position.set(-.9, 1.8, 1.3); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -.8, right: .8, top: .8, bottom: -.8, near: .3, far: 5 }); key.shadow.bias = -.0003; key.shadow.normalBias = .003; key.shadow.radius = 6; sc.add(key);
  const rim = new T.DirectionalLight('#ffffff', .8); rim.position.set(1.2, .9, -1.6); sc.add(rim);

  /* ---- materials ---- */
  const M = (color, rough = .5, metal = 0, o = {}) => new T.MeshPhysicalMaterial({ color, roughness: rough, metalness: metal, ...o });
  const brass = M('#b8954f', .34, 1), brass2 = M('#b8954f', .4, 1, { side: 2 }), steel = M('#c4ccd0', .28, 1), alu = M('#b4babf', .42, 1), dark = M('#858d95', .62), nylon = M('#f2efe6', .42), rubber = M('#1b1e20', .85),
    cut = M('#ffcf73', .55, .2, { side: 2 }), cutN = M('#ddd8c8', .7, 0, { side: 2 }), white2 = M('#f6f4ed', .45, 0, { side: 2 }), red = M('#d2401a', .4), orange = M('#d8430f', .42, 0, { envMapIntensity: .5 }),
    hoseM = M('#30363c', .6, 0, { envMapIntensity: .5 }), wet = M('#2fb2ea', .04, 0, { transparent: true, opacity: .72, depthWrite: false }), bore = M('#2f9fe0', .1, 0, { transparent: true, opacity: .85, emissive: '#0b5b94', emissiveIntensity: .5 });
  const add = (g, m, x = 0, y = 0, z = 0, p = sc, sh = true) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = sh; p.add(o); return o; };
  const cyl = (r, l, ax = 'y', r2 = r, n = 48) => { const g = new T.CylinderGeometry(r2, r, l, n); if (ax == 'x') g.rotateZ(-Math.PI / 2); if (ax == 'z') g.rotateX(Math.PI / 2); return g; };
  const box = (a, b, c) => new T.BoxGeometry(a, b, c);
  const slab = (w, h, d, r = .012, bev = .003) => { const s = new T.Shape(), x = w / 2 - bev, y = d / 2 - bev; s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y); s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
    const g = new T.ExtrudeGeometry(s, { depth: h - 2 * bev, bevelSize: bev, bevelThickness: bev, bevelSegments: 4, curveSegments: 10 }); g.rotateX(-Math.PI / 2); g.translate(0, bev, 0); return g; };
  const tex = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };

  /* ---- water shaders ---- */
  const U = { uT: { value: 0 }, uTop: { value: .2 }, uH: { value: .4 }, uJet: { value: V(0, 0, 0) }, uJ: { value: 0 }, uBall: { value: V(0, 0, 0) }, uB: { value: 0 }, uF: { value: 0 } };
  const end = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
  const bodyM = new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false,
    vertexShader: 'varying vec3 vP,vN,vW;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vP=vec3(position.x,position.y,position.z);vN=normal;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `uniform float uT,uTop,uH;varying vec3 vP,vN,vW;
      uniform float uF;vec3 vir(float t){vec3 a=vec3(.2777,.0054,.3341),b=vec3(.1051,1.4046,1.3846),d=vec3(-.3309,.2148,.0951),e=vec3(-4.6342,-5.7991,-19.3324),f=vec3(6.2283,14.1799,56.6906),g=vec3(4.7764,-13.7451,-65.3530),h=vec3(-5.4355,4.6459,26.3124);return clamp(a+t*(b+t*(d+t*(e+t*(f+t*(g+t*h))))),0.,1.);}
      void main(){vec3 v=normalize(cameraPosition-vW);float up=vW.y/uH;float d=clamp((uTop-vP.y*uTop)/uH,0.,1.);if(uF>.5){gl_FragColor=vec4(vir(d),.78);return;}
      vec3 c=mix(vec3(.10,.46,.70),vec3(.02,.20,.44),smoothstep(0.,.9,d));
      float fr=pow(1.-abs(dot(vN,v)),3.);c+=vec3(.05,.22,.30)*fr;gl_FragColor=vec4(c,clamp(mix(.40,.62,d)+fr*.10,0.,.8));${end}}` });
  const surfM = new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, side: 2,
    vertexShader: `uniform float uT,uJ,uB;uniform vec3 uJet,uBall;varying vec3 vN,vW;
      float H(vec2 p){float r=distance(p,uJet.xz),b=distance(p,uBall.xz);
        return uJ*.0016*sin(r*150.-uT*14.)*exp(-r*11.)+uB*.0014*sin(b*130.-uT*12.)*exp(-b*10.)+(.0002+.0003*uJ)*(sin(p.x*41.+uT*2.3)*sin(p.y*53.-uT*1.9)+.6*sin(p.x*87.-uT*3.1+p.y*61.));}
      void main(){vec4 w=modelMatrix*vec4(position,1.);vec2 p=w.xz;float e=.0015,h=H(p);w.y+=h;vN=normalize(vec3(h-H(p+vec2(e,0.)),e,h-H(p+vec2(0.,e))));vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `uniform float uF;varying vec3 vN,vW;void main(){if(uF>.5){gl_FragColor=vec4(.267,.005,.329,.55);return;}vec3 v=normalize(cameraPosition-vW),n=normalize(vN);if(dot(n,v)<0.)n=-n;
      float f=.03+.97*pow(1.-max(dot(n,v),0.),4.);vec3 r=reflect(-v,n);
      vec3 sky=mix(vec3(.35,.62,.80),vec3(.72,.88,1.),smoothstep(0.,.9,r.y));sky+=vec3(2.2)*smoothstep(.86,.93,r.y)*smoothstep(.45,.2,abs(r.x));
      float s=pow(max(dot(n,normalize(v+normalize(vec3(-.9,1.8,1.3)))),0.),220.);
      vec3 c=mix(vec3(.10,.44,.68),sky,f)+vec3(1.,.95,.85)*s*1.6;gl_FragColor=vec4(c,clamp(.46+f*.4+s,0.,.97));${end}}` });

  /* ---- floor shadow, so the model stands in an endless studio ---- */
  const fl = add(new T.PlaneGeometry(6, 6), new T.ShadowMaterial({ opacity: .16, color: '#000000' }), 0, 0, 0); fl.rotation.x = -Math.PI / 2; fl.castShadow = false;
  const Y0 = .125, K = new T.Group(); K.position.y = Y0; sc.add(K);      // K: origin on the tank floor, middle of the tank

  /* ---- valve, built around the pivot for a 45 mm short arm, then scaled ---- */
  const S0 = .045, VG = new T.Group(); K.add(VG);
  const AY = S0, loop = p => [...p, p[0]], half = (pts, mat, cap, x0) => {
    const q = new T.LatheGeometry(pts.map(p => new T.Vector2(p[1], p[0])), 64, Math.PI / 2, Math.PI); q.rotateZ(-Math.PI / 2); const g = new T.Group(); add(q, mat, 0, 0, 0, g);
    for (const k of [1, -1]) add(new T.ShapeGeometry(new T.Shape(pts.map(p => new T.Vector2(p[0], p[1] * k)))), cap, 0, 0, .0002, g, false);
    g.position.set(x0, AY, 0); VG.add(g); };
  half(loop([[-.055, .0095], [.028, .0095], [.028, .022], [.115, .022], [.115, .0295], [.113, .032], [.107, .032], [.105, .0305], [.03, .0305], [.028, .032], [.022, .032], [.018, .027], [.018, .016], [-.055, .016]]), brass2, cut, -.095);
  half(loop([[.028, .0045], [.052, .0045], [.054, .006], [.054, .0075], [.051, .010], [.036, .012], [.036, .0218], [.028, .0218]]), white2, cutN, -.095);
  const SEAT = -.041;
  for (let i = 0; i < 9; i++) { const t = add(new T.TorusGeometry(.016, .0011, 8, 40), brass, -.147 + i * .0036, AY, 0, VG); t.rotation.y = Math.PI / 2; }
  for (const x of [-.0975, -.0735]) { add(cyl(.029, .011, 'x', .029, 6), brass, x, AY, 0, VG); add(cyl(.0305, .003, 'x'), rubber, x + (x < -.08 ? .0075 : -.0075), AY, 0, VG); }
  const pis = new T.Group(); VG.add(pis); pis.position.y = AY;
  add(cyl(.0165, .006, 'x'), rubber, .003, 0, 0, pis); add(cyl(.0205, .011, 'x'), nylon, .0115, 0, 0, pis); add(cyl(.0205, .012, 'x'), nylon, .052, 0, 0, pis); add(cyl(.0125, .032, 'x'), nylon, .031, 0, -.004, pis);
  for (const x of [.0105, .053]) { const o = add(new T.TorusGeometry(.0203, .0011, 8, 48), rubber, x, 0, 0, pis); o.rotation.y = Math.PI / 2; }
  for (const z of [-1, 1]) { add(box(.022, .038, .005), brass, 0, .007, z * .0125, VG); add(cyl(.011, .005, 'z'), brass, 0, -.011, z * .0125, VG); }
  add(cyl(.0042, .04, 'z'), steel, 0, 0, 0, VG); for (const z of [-1, 1]) add(cyl(.0075, .003, 'z', .0075, 6), steel, 0, 0, z * .019, VG);
  const crank = new T.Group(); VG.add(crank); add(cyl(.0085, .017, 'z'), brass, 0, 0, 0, crank); add(box(.0095, S0 + .006, .009), brass, 0, (S0 + .006) / 2, 0, crank); add(cyl(.0062, .0095, 'z'), brass, 0, S0, 0, crank); add(cyl(.0072, .022, 'x'), brass, .014, 0, 0, crank);
  const OX = SEAT + .007, OB = AY - .082;
  add(new T.CylinderGeometry(.0095, .0095, .05, 40, 1, true, Math.PI / 2, Math.PI), brass2, OX, AY - .057, 0, VG); for (const k of [-1, 1]) add(box(.0022, .05, .0004), cut, OX + k * .0088, AY - .057, .0002, VG, false);
  add(cyl(.0093, .11, 'x'), bore, -.098, AY, 0, VG, false); add(cyl(.0043, .026, 'x'), bore, SEAT - .013, AY, 0, VG, false);
  const jet = add(cyl(1, 1, 'x', 1.9, 24), wet, 0, AY, 0, VG, false);

  /* ---- long arm and ball ---- */
  const arm = new T.Group(); K.add(arm);
  const rod = add(cyl(.0028, 1, 'x'), brass, .5, 0, 0, arm), ball = new T.Group(); arm.add(ball);
  add(new T.SphereGeometry(1, 96, 64), orange, 0, 0, 0, ball); const seam = add(new T.TorusGeometry(1, .022, 12, 120), orange, 0, 0, 0, ball); seam.rotation.x = Math.PI / 2;
  const boss = new T.Group(); arm.add(boss); add(cyl(.0095, .014, 'x'), orange, -.004, 0, 0, boss); add(cyl(.0075, .005, 'x', .0075, 6), brass, -.0135, 0, 0, boss);

  /* ---- drain tap, gauge, moving water ---- */
  const drain = new T.Group(); K.add(drain);
  add(cyl(.0105, .05, 'x'), brass, .022, 0, 0, drain); add(cyl(.016, .008, 'x', .016, 6), brass, .006, 0, 0, drain); add(new T.SphereGeometry(.0165, 32, 24), brass, .036, 0, 0, drain); add(cyl(.0085, .034), brass, .058, -.012, 0, drain); add(new T.SphereGeometry(.0105, 24, 16), brass, .058, .002, 0, drain); add(cyl(.0045, .026), steel, .036, .022, 0, drain);
  const lever = new T.Group(); lever.position.set(.036, .036, 0); drain.add(lever); add(slab(.058, .006, .013, .005, .001), red, .02, 0, 0, lever); add(cyl(.007, .004, 'y', .007, 6), steel, 0, .008, 0, lever);
  const gauge = new T.Group(); K.add(gauge); add(cyl(.036, .016, 'z'), steel, 0, 0, 0, gauge); add(new T.TorusGeometry(.0345, .0028, 16, 80), steel, 0, 0, .008, gauge); add(cyl(.0055, .03), brass, 0, -.047, 0, gauge); add(cyl(.009, .009, 'y', .009, 6), brass, 0, -.041, 0, gauge);
  add(new T.CircleGeometry(.0325, 64), new T.MeshBasicMaterial({ toneMapped: false, map: tex(512, 512, (c, w) => { c.fillStyle = '#f7f9f9'; c.fillRect(0, 0, w, w); c.translate(256, 256); c.fillStyle = c.strokeStyle = '#14191b'; c.textAlign = 'center'; c.textBaseline = 'middle'; for (let i = 0; i <= 40; i++) { const a = (-225 + i * 270 / 40) * Math.PI / 180, b = i % 5 == 0; c.lineWidth = b ? 9 : 4; c.beginPath(); c.moveTo(Math.cos(a) * 228, Math.sin(a) * 228); c.lineTo(Math.cos(a) * (b ? 186 : 206), Math.sin(a) * (b ? 186 : 206)); c.stroke(); if (b) { c.font = '700 56px sans-serif'; c.fillText(i / 5, Math.cos(a) * 144, Math.sin(a) * 144); } } c.font = '600 44px sans-serif'; c.fillText('bar', 0, 140); }) }), 0, 0, .0085, gauge, false);
  const needle = new T.Group(); needle.position.z = .0095; gauge.add(needle); add(box(.031, .0024, .001), new T.MeshBasicMaterial({ color: '#d2401a', toneMapped: false }), .01, 0, 0, needle, false); add(cyl(.004, .003, 'z'), dark, 0, 0, 0, needle, false);
  const fall = add(cyl(1, 1, 'y', 1.15, 32), wet, 0, 0, 0, K, false), dfall = add(cyl(1, 1, 'y', 1.15, 32), wet, 0, 0, 0, K, false), sheet = add(box(1, 1, 1), wet, 0, 0, 0, K, false);
  const N = 170, drops = new T.InstancedMesh(new T.SphereGeometry(1, 8, 6), M('#ffffff', .08, 0, { transparent: true, opacity: .85 }), N); drops.frustumCulled = false; K.add(drops);
  const seed = Array.from({ length: N }, (_, i) => ({ u: (i * .618) % 1, a: i * 2.4, r: (i * .37) % 1, q: (i * .71) % 1 })), mt = new T.Matrix4();

  /* ---- force arrows: length is proportional to newtons ---- */
  const mkArrow = c => { const g = new T.Group(), m = new T.MeshBasicMaterial({ color: c, toneMapped: false, depthTest: false, transparent: true }); const s = new T.Mesh(cyl(.0032, 1), m), h = new T.Mesh(new T.ConeGeometry(.0095, .022, 24), m); s.renderOrder = h.renderOrder = 20; g.add(s, h); K.add(g); return { g, set(x, y, z, dx, dy, L) { g.visible = L > .006; const l = Math.max(.001, L - .02); g.position.set(x, y, z); g.quaternion.setFromUnitVectors(V(0, 1, 0), V(dx, dy, 0)); s.scale.y = l; s.position.y = l / 2; h.position.y = l + .011; } }; };
  const aB = mkArrow('#0969DA'), aW = mkArrow('#1F2328'), aP = mkArrow('#CF222E');

  /* ---- parts whose size depends on the tank: rebuilt when sizes change ---- */
  let TG = null, sig = '', k = 1, PX = 0, body, surf, mk1, mk2, trayW, Lx = 0;
  function rebuild(p) {
    if (TG) { TG.traverse(o => o.geometry?.dispose()); K.remove(TG); }
    TG = new T.Group(); K.add(TG); const W = p.W, D = p.D, H = p.Ht, t = .006;
    k = p.L / p.ratio / S0; PX = -W / 2 + .085 * k; Lx = W / 2;
    VG.scale.setScalar(k); VG.position.set(PX, p.Hp, 0); arm.position.set(PX, p.Hp, 0);
    rod.scale.x = p.L - p.R; rod.position.x = (p.L - p.R) / 2; rod.scale.y = rod.scale.z = Math.max(.75, Math.min(1.5, k * 1.5)); ball.position.x = p.L; ball.scale.setScalar(p.R); boss.position.x = p.L - p.R;
    const gl = M('#cfe6fb', .03, 0, { transparent: true, opacity: .1, depthWrite: false, side: 2, envMapIntensity: 1.1 }), edge = M('#5fb4d8', .15, 0, { transparent: true, opacity: .14, emissive: '#2f8fc0', emissiveIntensity: 0, depthWrite: false });
    for (const z of [-1, 1]) add(box(W + 2 * t, H, t), gl, 0, H / 2, z * (D / 2 + t / 2), TG, false).renderOrder = z > 0 ? 7 : 1;
    for (const x of [-1, 1]) add(box(t, H, D), gl, x * (W / 2 + t / 2), H / 2, 0, TG, false).renderOrder = 2;
    for (const x of [-1, 1]) for (const z of [-1, 1]) add(box(t, H, t), edge, x * (W / 2 + t / 2), H / 2, z * (D / 2 + t / 2), TG, false).renderOrder = 8;
    for (const z of [-1, 1]) add(box(W + 2 * t, .0025, t), edge, 0, H, z * (D / 2 + t / 2), TG, false).renderOrder = 8; for (const x of [-1, 1]) add(box(t, .0025, D), edge, x * (W / 2 + t / 2), H, 0, TG, false).renderOrder = 8;
    add(slab(W + .05, .014, D + .05), alu, 0, -.014, 0, TG); add(slab(W + .02, Y0 - .014, D + .02, .016, .004), dark, 0, -Y0, 0, TG);
    const em = new T.LineBasicMaterial({ color: '#57606A' }), wire = (g, x, y, z) => { const l = new T.LineSegments(new T.EdgesGeometry(g, 30), em); l.position.set(x, y, z); TG.add(l); };
    wire(box(W + 2 * t, H, D + 2 * t), 0, H / 2, 0); wire(slab(W + .05, .014, D + .05), 0, -.014, 0);
    const cm = Math.round(H * 100);
    add(new T.PlaneGeometry(.04, H), new T.MeshBasicMaterial({ toneMapped: false, transparent: true, map: tex(128, 1280, (c, w, h) => { c.fillStyle = '#f7f9f9e6'; c.fillRect(0, 0, w, h); c.fillStyle = '#14191b'; c.font = '600 40px sans-serif'; c.textBaseline = 'middle'; for (let i = 0; i <= cm; i++) { const y = h - i / cm * h, b = i % 5 == 0; c.fillRect(0, y - 1.5, b ? 44 : 22, b ? 4 : 3); if (b && i && i < cm) c.fillText(i, 54, y); } }) }), W / 2 - .035, H / 2, -D / 2 + .002, TG, false);
    const mark = c => { const g = new T.Group(), m = new T.MeshBasicMaterial({ color: c, toneMapped: false }), n = Math.floor((W - .06) / .024); for (let i = 0; i < n; i++) add(box(.014, .0022, .001), m, -W / 2 + .02 + i * .024, 0, -D / 2 + .003, g, false); TG.add(g); return g; };
    mk1 = mark('#1F2328'); mk2 = mark('#57606A');
    const none = new T.MeshBasicMaterial({ visible: false }), bg = box(W - .0006, 1, D - .0006); bg.translate(0, .5, 0); body = add(bg, [bodyM, bodyM, none, bodyM, bodyM, bodyM], 0, 0, 0, TG, false); body.renderOrder = 4;
    const sg = new T.PlaneGeometry(W - .0006, D - .0006, 150, 90); sg.rotateX(-Math.PI / 2); surf = add(sg, surfM, 0, 0, 0, TG, false); surf.renderOrder = 5; surf.frustumCulled = false;
    // supply hose and gauge
    const y = p.Hp + p.L / p.ratio, xo = -W / 2 - .062 * k, hr = Math.max(.009, .0155 * k); add(cyl(hr * 1.35, .03, 'x'), brass, xo, y, 0, TG); add(cyl(hr * 1.15, .034, 'x'), steel, xo - .03, y, 0, TG);
    for (let i = 0; i < 3; i++) { const o = add(new T.TorusGeometry(hr * 1.16, .0012, 8, 40), steel, xo - .02 - i * .01, y, 0, TG); o.rotation.y = Math.PI / 2; }
    const path = new T.CatmullRomCurve3([V(xo - .03, y, 0), V(xo - .055, y, 0), V(xo - .095, y - .03, .004), V(xo - .108, y - .11, .01), V(xo - .10, y * .45, .012), V(xo - .104, 0, .006), V(xo - .104, -Y0 + .02, 0)]);
    add(new T.TubeGeometry(path, 140, hr, 28), hoseM, 0, 0, 0, TG);
    add(slab(.075, .02, .075, .012, .003), dark, xo - .104, -Y0, 0, TG); add(cyl(hr * 1.4, .03, 'y', hr * 1.2), brass, xo - .104, -Y0 + .034, 0, TG);
    gauge.position.set(xo, y + .062 + hr, 0);
    // drain and tray
    drain.position.set(W / 2 + t, .02, 0);
    const tw = .13, tx = W / 2 + .03 + tw / 2, th = .045, td = D + .02; add(slab(tw, .006, td, .01, .002), alu, tx, -Y0, 0, TG); for (const z of [-1, 1]) add(box(tw - .008, th, .004), alu, tx, -Y0 + th / 2, z * (td / 2 - .004), TG); for (const x of [-1, 1]) add(box(.004, th, td - .008), alu, tx + x * (tw / 2 - .004), -Y0 + th / 2, 0, TG);
    trayW = add(box(tw - .012, .002, td - .012), M('#5b9fc0', .05, 0, { transparent: true, opacity: .8 }), tx, -Y0 + .03, 0, TG, false);
  }

  /* ---- camera ---- */
  const C = { az: .4, el: .2, d: 1.6, t: V(0, .3, 0) }, goal = { az: .4, el: .2, d: 1.6, t: V(0, .3, 0) }; let cur = 'tank', last = null;
  function setView(v, snap) { cur = v; const p = last, W = p.W; const g = v == 'tank' ? { az: .42, el: .17, d: Math.max((p.Ht + Y0) * 2.95, W * 3.2), t: V(-.01, (Y0 + p.Ht) * .5 + .005, 0) } : v == 'valve' ? { az: .2, el: .1, d: .52 * k + .02, t: V(PX - .004 * k, Y0 + p.Hp + .022 * k, 0) } : { az: .36, el: .12, d: Math.max(.5, p.L * 2.9), t: V(PX + p.L * .62, Y0 + p.Hp - .025, 0) };
    Object.assign(goal, g); if (snap) Object.assign(C, g, { t: g.t.clone() }); }
  const zoom = f => goal.d = Math.min(3.4, Math.max(.12, goal.d * f)), turn = (x, y) => { goal.az = Math.min(1.5, Math.max(-1.5, goal.az + x)); goal.el = Math.min(1.35, Math.max(.01, goal.el + y)); };
  const pts = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', e => { pts.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); pinch = 0; });
  canvas.addEventListener('pointermove', e => { const q = pts.get(e.pointerId); if (!q) return; const dx = e.clientX - q[0], dy = e.clientY - q[1]; q[0] = e.clientX; q[1] = e.clientY; if (pts.size == 2) { const [a, b] = [...pts.values()], m = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / m); pinch = m; } else turn(-dx * .007, dy * .006); });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { pts.delete(e.pointerId); pinch = 0; });
  canvas.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(e.deltaY > 0 ? 1.1 : .9); } }, { passive: false });
  let again = null, w = 0, h = 0; const size = () => { w = stage.clientWidth; h = stage.clientHeight; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }; const ro = new ResizeObserver(() => { size(); again?.(); }); ro.observe(stage); size();

  let ph = 0, agit = 0; const panel = document.getElementById('panel'); const lead = stage.querySelector('#lead'), tags = stage.querySelector('#tags'); let tagK = '';
  function draw(dt, y, p, f, o) {
    last = p; const s0 = [p.W, p.D, p.Ht, p.Hp, p.L, p.ratio, p.R].join(); if (s0 != sig) { const first = !sig; sig = s0; rebuild(p); setView(cur, first); }
    const th = y[1], cos = Math.cos(th), sin = Math.sin(th), run = o.on && !calm ? dt : 0; ph += run;
    crank.rotation.z = arm.rotation.z = th; pis.position.x = SEAT + S0 * Math.max(0, -sin);
    const top = Math.max(.001, f.h), bx = PX + p.L * cos, by = p.Hp + p.L * sin, qi = f.Qin * 6e4, open = pis.position.x - SEAT;
    body.scale.y = top; surf.position.y = top; U.uT.value = ph; U.uTop.value = top; U.uH.value = p.Ht; U.uF.value = o.field ? 1 : 0;
    agit += (Math.min(1.5, Math.abs(y[2]) * 1.2) - agit) * Math.min(1, dt * 3);
    const jx = PX + OX * k, jy = p.Hp + (OB + .012) * k, over = f.Qov * 6e4, qo = f.Qout * 6e4;
    U.uJet.value.set(jx, 0, 0); U.uJ.value = jy > top ? Math.min(1, qi / 9) : 0; U.uBall.value.set(bx, 0, 0); U.uB.value = Math.min(1, agit) * (Math.abs(by - top) < p.R ? 1 : 0);
    const hs = o.shut; mk1.visible = !!hs; if (hs) mk1.position.y = hs; mk2.position.y = o.start ?? 0; mk2.visible = !!hs && o.start > .01;
    needle.rotation.z = (225 - Math.min(8.2, Math.max(0, y[4] / 1e5)) * 270 / 8) * Math.PI / 180; lever.rotation.y = -(1 - p.drain) * Math.PI / 2;
    const fl = jy - top; fall.visible = qi > .03 && fl > .002; const fr = .0085 * k * Math.sqrt(Math.min(1.2, qi / 10)); fall.scale.set(fr, Math.max(.001, fl), fr); fall.position.set(jx, top + fl / 2, 0);
    jet.visible = qi > .03 && open > .0002; const jr = .0043 * Math.min(1, .3 + qi / 10); jet.scale.set(Math.max(.0002, open), jr, jr); jet.position.x = SEAT + open / 2;
    const dx = p.W / 2 + .006 + .058, dt0 = -.009, dt1 = -Y0 + .031, dr = .0062 * Math.sqrt(Math.min(1.3, qo / 6)); dfall.visible = qo > .03; dfall.scale.set(dr, dt0 - dt1, dr); dfall.position.set(dx, (dt0 + dt1) / 2, 0);
    sheet.visible = over > .02; sheet.scale.set(.0018 + .0012 * Math.min(1, over / 10), p.Ht + Y0 - .03, p.D * .96); sheet.position.set(p.W / 2 + .009, (p.Ht - Y0 + .03) / 2, 0); trayW.visible = qo > .03 || over > .02;
    const nOn = qi > .03 ? Math.round(110 * Math.min(1, .15 + qi / 12)) : 0;
    for (let i = 0; i < N; i++) { const e = seed[i]; let X = 0, Y = 0, Z = 0, z = 0;
      if (i < nOn) { e.u = (e.u + run * (.3 + .05 * qi)) % 1; const u = e.u;
        if (u < .45) { const g = u / .45, x = -.15 + (SEAT + .15) * g, n = Math.min(1, Math.max(0, (x - SEAT + .03) / .01)), rr = (.0078 - .0045 * n) * e.r; X = PX + x * k; Y = p.Hp + (AY + rr * Math.cos(e.a)) * k; Z = rr * Math.sin(e.a) * k; z = .0009 * k; }
        else if (u < .58) { const g = (u - .45) / .13, rr = .007 * e.r; X = PX + (SEAT + (OX - SEAT) * g + Math.sin(g * 3.14) * open * .5) * k; Y = p.Hp + (AY - g * g * .05 + rr * Math.cos(e.a) * (1 - g)) * k; Z = rr * Math.sin(e.a) * k; z = .001 * k; }
        else if (fl > .002) { const g = (u - .58) / .42; X = jx + fr * .8 * e.r * Math.cos(e.a); Z = fr * .8 * e.r * Math.sin(e.a); Y = jy - fl * g * g; z = .0011 * k; } }
      else if (i >= 110 && qi > .3 && fl > .002) { e.u = (e.u + run * (.6 + e.q)) % 1; const g = e.u, dep = Math.min(top * .8, .02 + .06 * e.q); X = jx + Math.cos(e.a) * (.004 + .022 * e.r * g); Z = Math.sin(e.a) * (.004 + .022 * e.r * g); Y = top - dep * Math.sin(g * 3.14); z = (.0008 + .0014 * e.r) * Math.sin(g * 3.14) * Math.min(1, qi / 6); }
      mt.makeScale(z, z, z); mt.setPosition(X, Y, Z); drops.setMatrixAt(i, mt); } drops.instanceMatrix.needsUpdate = true;
    gauge.visible = cur == 'tank'; // in close-ups it sits behind the toolbar
    // forces
    const u = .042, z1 = p.R + .004; for (const a of [aB, aW, aP]) a.g.visible = false; const lb = Math.min(.15, f.Fb * u), lw = Math.min(.15, f.Fg * u), lp = f.Fp > .02 ? Math.min(.075, .034 + f.Fp * .004) * k : 0;
    if (o.vec) { aB.set(bx - .008, by, z1, 0, 1, lb); aW.set(bx + .008, by, z1, 0, -1, lw); if (cur == 'valve') { aP.g.scale.setScalar(k); aP.set(PX + SEAT * k, p.Hp + AY * k, .024 * k, 1, 0, lp / k); } }
    // camera
    const e = calm ? 1 : Math.min(1, dt * 4.5); C.az += (goal.az - C.az) * e; C.el += (goal.el - C.el) * e; C.d += (goal.d - C.d) * e; C.t.lerp(goal.t, e);
    const LENS = 1.774, pad = getComputedStyle(panel).position == 'absolute' ? panel.offsetWidth + 20 : 0, R1 = w - pad; // the console covers the right side
    const low = 10, vh = 10, free = Math.max(.35, (h - low - vh * .6) / h), dd = LENS * C.d * Math.max(1 / free * .92, (w < 520 ? 1.07 : 1.18) * h / (w - pad));
    cam.position.set(C.t.x + dd * Math.sin(C.az) * Math.cos(C.el), Math.max(.03, C.t.y + dd * Math.sin(C.el)), C.t.z + dd * Math.cos(C.az) * Math.cos(C.el)); cam.lookAt(C.t); cam.setViewOffset(w, h, pad / 2, (low - vh) / 2, w, h); cam.updateMatrixWorld();
    R.render(sc, cam);
    // labels: text, point, pixel offset
    const L = !o.names ? [] : cur == 'tank' ? [!o.vec && ['Float ball', V(bx, by - p.R * .8, p.R * .5), -40, 62], ['Float valve', V(PX, p.Hp + AY * k + .03 * k, 0), 34, -58], ['Pressure gauge', V(gauge.position.x - .03, gauge.position.y, .01), -92, 34], hs && ['Shut-off depth', V(p.W / 2 - .07, hs, -p.D / 2), 46, -48], !o.vec && hs && o.start > .03 && ['Closing starts', V(p.W / 2 - .07, o.start, -p.D / 2), 60, 44], !o.vec && ['Tap', V(p.W / 2 + .046, .052, 0), 92, w < 520 ? 34 : -22]]
      : cur == 'valve' ? [['Water in', V(PX - .118 * k, p.Hp + AY * k, .009 * k), 4, -104], ['Nozzle', V(PX + (SEAT - .008) * k, p.Hp + (AY + .008) * k, 0), -20, -150], ['Plug', V(PX + (pis.position.x + .012) * k, p.Hp + (AY + .012) * k, .015 * k), 52, -122], ['Pivot', V(PX, p.Hp, .02 * k), 26, 86], ['Water out', V(PX + OX * k, p.Hp + (OB + .012) * k, .008 * k), -92, 30], ['Arm to ball', V(PX + .075 * k * cos, p.Hp + .075 * k * sin, 0), 84, o.vec ? 58 : -44]]
      : [['Float ball', V(bx, by + p.R * .9, 0), 56, -44], !o.vec && ['Lever arm', V(PX + p.L * .45 * cos, p.Hp + p.L * .45 * sin, 0), 0, -84], ['Pivot', V(PX, p.Hp, .02 * k), -44, 66]];
    if (o.vec) { if (cur != 'valve') L.push([`Buoyancy ${f.Fb.toFixed(2)} N`, V(bx - .008, by + lb, z1), -96, -26, 'f'], [`Weight ${f.Fg.toFixed(2)} N`, V(bx + .008, by - lw, z1), 78, 26, 'f']); else L.push([`Plug load ${f.Fp.toFixed(2)} N`, V(PX + SEAT * k + lp, p.Hp + AY * k, .024 * k), 128, 6, 'f']); }
    if (o.few && cur == 'tank') { for (let i = L.length; i--;) if (L[i] && /gauge|Closing/.test(L[i][0])) L.splice(i, 1); for (const x of L) if (x && x[0] == 'Shut-off depth') x[0] = 'Valve shuts here'; }
    const set = L.filter(Boolean), key2 = set.map(x => x[0]).join('|') + cur; if (key2 != tagK) { const same = tags.children.length == set.length && tagK.endsWith(cur); tagK = key2; if (same) set.forEach((x, i) => { const el = tags.children[i], c = 'tag ' + (x[4] || ''); if (el.textContent != x[0]) el.textContent = x[0]; if (el.className != c) el.className = c; }); else { tags.innerHTML = set.map(x => `<div class="tag ${x[4] || ''}">${x[0]}</div>`).join(''); lead.innerHTML = set.map(() => '<line/><circle r="1.75"/>').join(''); } }
    const m = w < 520 ? .55 : .72; set.forEach((x, i) => { const q = x[1].clone(); q.y += Y0; q.project(cam); const X = (q.x + 1) / 2 * w, Y = (1 - q.y) / 2 * h, el = tags.children[i], ew = el.offsetWidth, eh = el.offsetHeight, vis = X > 2 && X < R1 - 2 && Y > vh - 10 && Y < h - low + 6, ln = lead.children[i * 2], ci = lead.children[i * 2 + 1];
      el.style.display = ln.style.display = ci.style.display = vis ? '' : 'none'; if (!vis) return; const lx = Math.min(R1 - ew / 2 - 6, Math.max(ew / 2 + 6, X + x[2] * m)), ly = Math.min(h - low - eh / 2 - 4, Math.max(vh + eh / 2 + 4, Y + x[3] * m));
      el.style.transform = `translate(${lx - ew / 2}px,${ly - eh / 2}px)`; ln.setAttribute('x1', X); ln.setAttribute('y1', Y); ln.setAttribute('x2', lx); ln.setAttribute('y2', ly); ci.setAttribute('cx', X); ci.setAttribute('cy', Y); });
  }
  const ax = new T.Vector3();
  return { draw(...q) { draw(...q); q[0] = 0; again = () => draw(...q); }, setView, zoom, turn, orient(a, e) { goal.az = a; goal.el = e; }, // screen directions of the model axes, for the orientation triad
    axes: () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => { ax.set(...v).transformDirection(cam.matrixWorldInverse); return [ax.x, -ax.y, ax.z]; }), get view() { return cur; } };
}
