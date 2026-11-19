'use strict';

// Esfera neural 3D — portada de /home/mathdev/Downloads/JARVIS.html (mesma
// renderização 3D: câmara com perspectiva, neurônios em duas cascas Fibonacci,
// dendritos em 3 níveis, axônios Bézier com impulsos, bloom offscreen).
// Diferenças vs. a referência: canvas dimensiona para o viewport (não fixo),
// poeira um pouco maior, e o painel/HUD são do app (IDs diferentes).

(function () {
  var c = document.getElementById('fx-orb');
  if (!c) return;
  var x = c.getContext('2d');

  // Canvas raiz dimensionado pela menor dimensão do viewport (square, centrado pelo CSS)
  var W = 0;
  function fit() {
    var m = Math.min(window.innerWidth, window.innerHeight);
    var size = Math.max(96, Math.min(1400, Math.floor(m)));
    W = size;
    c.width = size;
    c.height = size;
    off.width = size;
    off.height = size;
    layout();
  }
  function layout() {
    cx = W / 2;
    cy = W / 2;
  }

  var cx = 0, cy = 0;

  // Offscreen: toda a cena é desenhada aqui e depois compuesta direto
  var off = document.createElement('canvas');
  var o = off.getContext('2d');

  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function R(a, b) { return a + Math.random() * (b - a); }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function nz(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function rv() { var a = R(0, 6.283), z = R(-1, 1), r = Math.sqrt(1 - z * z); return [r * Math.cos(a), r * Math.sin(a), z]; }
  function add(a, b, k) { return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; }

  var BP = [], NP = 0, OA = [], OB = [];
  function addPt(p, a, b) { BP.push(p[0], p[1], p[2]); OA.push(a === undefined ? -1 : a); OB.push(b === undefined ? (a === undefined ? -1 : a) : b); return NP++; }

  // Sprite de brilho (glow de cada ponto de luz)
  var spr = document.createElement('canvas'); spr.width = spr.height = 64; var sg = spr.getContext('2d');
  var gg = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
  gg.addColorStop(0, 'rgba(255,236,185,1)'); gg.addColorStop(.2, 'rgba(255,165,55,.75)'); gg.addColorStop(.55, 'rgba(255,100,10,.2)'); gg.addColorStop(1, 'rgba(255,80,0,0)');
  sg.fillStyle = gg; sg.fillRect(0, 0, 64, 64);

  // Neurônios distribuídos em cascas esféricas (Fibonacci): externa e interna
  var neurons = [];
  var OUTER_R = 430;
  var INNER_R = 235;

  function shell(n, rad, inner) {
    for (var i = 0; i < n; i += 1) {
      var y = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - y * y), th = i * 2.39996;
      var jt = inner ? .1 : .04;
      var d = nz([Math.cos(th) * r + R(-jt, jt), y + R(-jt, jt), Math.sin(th) * r + R(-jt, jt)]);
      var rr = rad * (inner ? R(.94, 1.06) : R(.985, 1.015));
      var id = neurons.length, ou = rv(), ov = nz(cross(ou, rv()));
      var p = [d[0] * rr, d[1] * rr, d[2] * rr];
      var nr = {
        id: id, d: d, p: p, inner: inner, r: rr,
        soma: addPt(p, id),
        lv: [[], [], []],
        u: ou, v: ov,
        A: R(10, 22), w: R(.35, .7) * (Math.random() < .5 ? 1 : -1), ph: R(0, 6.283),
      };
      var roots = inner ? 4 : 5;
      for (var k = 0; k < roots; k += 1) {
        var sgn = Math.random() < (inner ? .5 : .2) ? 1 : -1;
        var dir = nz(add(rv(), d, sgn * R(.2, .9)));
        mk(nr.soma, p, dir, inner ? R(40, 65) : R(45, 80), 0, nr);
      }
      neurons.push(nr);
    }
  }

  function mk(i0, p0, d, len, lv, nr) {
    var d1 = nz(add(d, rv(), .45));
    var c1 = add(p0, d1, len * .5);
    var ic = addPt(c1, nr.id);
    var d2 = nz(add(d1, rv(), .55));
    var e = add(c1, d2, len * .5);
    var ie = addPt(e, nr.id);
    nr.lv[lv].push([i0, ic, ie]);
    if (lv < 2) {
      mk(ie, e, nz(add(d2, rv(), .7)), len * .72, lv + 1, nr);
      mk(ie, e, nz(add(d2, rv(), .7)), len * .72, lv + 1, nr);
    }
  }

  shell(76, OUTER_R, false);
  shell(28, INNER_R, true);

  // Axônios: curvas Bézier entre neurônios próximos
  var axons = [], seen = {};
  function dist(a, b) { return Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]); }
  function link(ia, ib) {
    var key = Math.min(ia, ib) * 1000 + Math.max(ia, ib);
    if (seen[key]) return;
    seen[key] = 1;
    var a = neurons[ia], b = neurons[ib], c1, c2;
    if (a.inner === b.inner) {
      var m = add(a.p, b.p, 1), mo = nz(m), rr = (a.r + b.r) / 2 * 1.1;
      var mp = [mo[0] * rr, mo[1] * rr, mo[2] * rr];
      c1 = add(add(a.p, add(mp, a.p, -1), .6), rv(), 14);
      c2 = add(add(b.p, add(mp, b.p, -1), .6), rv(), 14);
    } else {
      var dv = add(b.p, a.p, -1);
      c1 = add(add(a.p, dv, .33), rv(), 32);
      c2 = add(add(a.p, dv, .66), rv(), 32);
    }
    axons.push({
      i: [a.soma, addPt(c1, ia, ib), addPt(c2, ia, ib), b.soma],
      n: Math.random() < .55 ? (Math.random() < .4 ? 2 : 1) : 0,
      sp: R(.1, .3),
      ph: R(0, 1),
    });
  }
  neurons.forEach(function (a, ia) {
    var cand = [];
    neurons.forEach(function (b, ib) {
      if (ia !== ib && a.inner === b.inner) cand.push([dist(a, b), ib]);
    });
    cand.sort(function (m, n) { return m[0] - n[0]; });
    link(ia, cand[0][1]); link(ia, cand[1][1]);
    if (a.inner) {
      var best = null, bd = 1e9;
      neurons.forEach(function (b, ib) {
        if (!b.inner) { var dd = dist(a, b); if (dd < bd) { bd = dd; best = ib; } }
      });
      link(ia, best);
    }
  });
  for (var q = 0; q < 8; q += 1) {
    var ia = Math.floor(R(0, 76)), ib = Math.floor(R(0, 76));
    if (ia !== ib) link(ia, ib);
  }

  // Poeira luminosa (profundidade)
  var dust = [];
  for (var q2 = 0; q2 < 220; q2 += 1) {
    var dd = rv(), rd = R(60, 500);
    dust.push({ i: addPt([dd[0] * rd, dd[1] * rd, dd[2] * rd]), z: R(.7, 1.8), al: R(.25, .8), r: rd });
  }

  // ---------- Pré-processamento: buffers planos ----------
  var BX = new Float32Array(NP), BY = new Float32Array(NP), BZ = new Float32Array(NP);
  for (var k0 = 0; k0 < NP; k0 += 1) { BX[k0] = BP[k0 * 3]; BY[k0] = BP[k0 * 3 + 1]; BZ[k0] = BP[k0 * 3 + 2]; }
  var OWA = new Int16Array(OA), OWB = new Int16Array(OB);
  var NOX = new Float32Array(neurons.length), NOY = new Float32Array(neurons.length), NOZ = new Float32Array(neurons.length);
  var OX = new Float32Array(NP), OY = new Float32Array(NP), OZ = new Float32Array(NP), OK = new Float32Array(NP);

  function col(l, al) {
    l = Math.max(0, l);
    var g = Math.min(255, 115 + l * 40), b = Math.min(200, 12 + l * 40);
    return 'rgba(255,' + (g | 0) + ',' + (b | 0) + ',' + Math.min(1, al * (.55 + l * .5)).toFixed(3) + ')';
  }
  function dp(z) { return Math.min(1, Math.max(0, (z + 480) / 960)); }
  function glow(px, py, s, a) { o.globalAlpha = a; o.drawImage(spr, px - s / 2, py - s / 2, s, s); }

  // Amplitude da fala → núcleo pulsa (0..1, setado pelo renderer via analisador de áudio)
  var ampSmooth = 0;
  // Flash curto no núcleo quando ela "presta atenção" (pensar/falar)
  var eyeFlash = 0;
  window.JarvisEyePulse = function () { eyeFlash = 1; };

  // ---------- Loop principal ----------
  function frame(ms) {
    var t = still ? 1 : ms / 1000;
    var ampRaw = 0;
    try {
      var a = window.__jarvisSpeechAmp;
      ampRaw = (typeof a === 'number' && isFinite(a)) ? Math.min(1, Math.max(0, a)) : 0;
    } catch { ampRaw = 0; }
    ampSmooth += (ampRaw - ampSmooth) * .18;
    var amp = ampSmooth;
    eyeFlash = Math.max(0, eyeFlash - .016);
    var CY = 3.2, p = (t % CY) / CY, B = Math.exp(-Math.pow((p - .1) / .045, 2)) + eyeFlash * .85, rs = 1 + .03 * B + amp * .09;
    var wR = (p - .08) * 1100, wA = Math.max(0, 1 - p * 1.2);

    var gy = .3, gx = .18, gz = t * .05;
    var cY = Math.cos(gy), sY = Math.sin(gy), cX = Math.cos(gx), sX = Math.sin(gx), cZ = Math.cos(gz), sZ = Math.sin(gz);
    // Matriz 3D (rotY ∘ rotX) e pequenas deformações senoidais por eixo
    var m0 = cY, m1 = 0, m2 = sY, m3 = sX * sY, m4 = cX, m5 = -sX * cY, m6 = -cX * sY, m7 = sX, m8 = cX * cY;
    var ex = 1 + .02 * Math.sin(t * .5), ey = 1 + .02 * Math.sin(t * .43 + 2), ez = 1 + .02 * Math.sin(t * .37 + 4);

    // Órbita individual de cada soma
    for (var k = 0; k < neurons.length; k += 1) {
      var nr = neurons[k], an = nr.w * t + nr.ph, ca = Math.cos(an), sa = Math.sin(an);
      NOX[k] = nr.A * (ca * nr.u[0] + sa * nr.v[0]);
      NOY[k] = nr.A * (ca * nr.u[1] + sa * nr.v[1]);
      NOZ[k] = nr.A * (ca * nr.u[2] + sa * nr.v[2]);
    }

    // Projeta todos os pontos (posição + perspectiva)
    for (var k = 0; k < NP; k += 1) {
      var x0 = BX[k], y0 = BY[k], z0 = BZ[k];
      var r = Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0) + 1e-6, dx = x0 / r, dy = y0 / r, dz = z0 / r;
      var f = rs * (1 + .03 * Math.sin(dx * 2.3 + t * .7) + .028 * Math.sin(dy * 2.9 - t * .55 + 1.3) + .025 * Math.sin(dz * 2.6 + t * .45 + 2.1) + .015 * Math.sin((dx + dy) * 3.1 + t * .9));
      var ox, oy, oz, a1 = OWA[k];
      if (a1 >= 0) { var b1 = OWB[k]; ox = (NOX[a1] + NOX[b1]) * .5; oy = (NOY[a1] + NOY[b1]) * .5; oz = (NOZ[a1] + NOZ[b1]) * .5; }
      else { var a2 = t * .3 + k; ox = 7 * Math.cos(a2); oy = 7 * Math.sin(a2); oz = 0; }
      var wx = x0 * f * ex + ox, wy = y0 * f * ey + oy, wz = z0 * f * ez + oz;
      var X0 = m0 * wx + m1 * wy + m2 * wz, Y0 = m3 * wx + m4 * wy + m5 * wz, Z = m6 * wx + m7 * wy + m8 * wz;
      var kk = 2200 / (2200 - Z);
      var X = X0 * cZ - Y0 * sZ, Y = X0 * sZ + Y0 * cZ;
      OX[k] = cx + X * kk * scale(); OY[k] = cy + Y * kk * scale(); OZ[k] = Z * scale(); OK[k] = kk;
    }

    function lit(r0) { var q2 = (r0 - wR) / 90; return .5 + B * .4 + Math.exp(-q2 * q2) * wA * .5; }
    function scale() { return W / 1200; }

    // ===== Render no offscreen (composição aditiva) =====
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.clearRect(0, 0, W, W);
    o.globalCompositeOperation = 'lighter';
    o.lineCap = 'round';
    o.lineJoin = 'round';

    var S = W / 1200; // escala geral

    // Poeira
    dust.forEach(function (d) {
      var d1 = dp(OZ[d.i]);
      o.fillStyle = col(lit(d.r), d.al * (.2 + .8 * d1));
      var s = d.z * OK[d.i] * (.6 + d1 * .6) * S;
      o.fillRect(OX[d.i] - s / 2, OY[d.i] - s / 2, s, s);
    });

    // Axônios + impulsos elétricos
    axons.forEach(function (a) {
      var i0 = a.i[0], i1 = a.i[1], i2 = a.i[2], i3 = a.i[3];
      var d1 = dp((OZ[i0] + OZ[i3]) / 2);
      var L = lit(Math.hypot(BX[i0], BY[i0], BZ[i0]));
      o.beginPath();
      o.moveTo(OX[i0], OY[i0]);
      o.bezierCurveTo(OX[i1], OY[i1], OX[i2], OY[i2], OX[i3], OY[i3]);
      o.strokeStyle = col(L, .5 * (.2 + .9 * d1));
      o.lineWidth = (.6 + d1 * .6) * S;
      o.stroke();
      for (var s = 0; s < a.n; s += 1) {
        var u = (t * a.sp + a.ph + s * .5) % 1;
        for (var tl = 0; tl < 4; tl += 1) {
          var uu = u - tl * .018;
          if (uu < 0) continue;
          var w = 1 - uu, b0 = w * w * w, b1 = 3 * w * w * uu, b2 = 3 * w * uu * uu, b3 = uu * uu * uu;
          var px = b0 * OX[i0] + b1 * OX[i1] + b2 * OX[i2] + b3 * OX[i3];
          var py = b0 * OY[i0] + b1 * OY[i1] + b2 * OY[i2] + b3 * OY[i3];
          glow(px, py, (12 - tl * 2.4) * (.6 + d1) * S, (.95 - tl * .2) * (.35 + .65 * d1));
        }
      }
    });
    o.globalAlpha = 1;

    // Dendritos (ramificações por neurônio, 3 níveis)
    neurons.forEach(function (nr) {
      var d1 = dp(OZ[nr.soma]), L = lit(nr.r);
      for (var lv = 0; lv < 3; lv += 1) {
        o.beginPath();
        nr.lv[lv].forEach(function (b) {
          o.moveTo(OX[b[0]], OY[b[0]]);
          o.quadraticCurveTo(OX[b[1]], OY[b[1]], OX[b[2]], OY[b[2]]);
        });
        o.strokeStyle = col(L, (.62 - lv * .1) * (.2 + .9 * d1));
        o.lineWidth = (1.5 - lv * .4) * (.55 + d1 * .7) * S;
        o.stroke();
      }
    });

    // Corpos celulares
    neurons.forEach(function (nr) {
      var s = nr.soma, d1 = dp(OZ[s]), k = OK[s], L = lit(nr.r);
      glow(OX[s], OY[s], (nr.inner ? 32 : 26) * k * (1 + B * .1) * S, (.5 + .5 * d1) * Math.min(1, .6 + L * .4));
      o.globalAlpha = 1;
      o.fillStyle = col(L + .8, .9 * (.4 + .6 * d1));
      o.beginPath();
      o.arc(OX[s], OY[s], (nr.inner ? 3.2 : 2.5) * k * S, 0, 6.283);
      o.fill();
    });
    o.globalAlpha = 1;

    // Núcleo maior — pulsa BRADO no batimento e PELA FALA do Jarvis
    var cr = (105 + B * 26 + amp * 36) * S;
    var cg = o.createRadialGradient(cx, cy, 0, cx, cy, cr * 2.4);
    cg.addColorStop(0, 'rgba(255,240,200,' + Math.min(1, .92 + B * .08 + amp * .4).toFixed(3) + ')');
    cg.addColorStop(.16, 'rgba(255,170,60,.85)');
    cg.addColorStop(.5, 'rgba(255,100,0,.28)');
    cg.addColorStop(1, 'rgba(255,80,0,0)');
    o.fillStyle = cg;
    o.beginPath();
    o.arc(cx, cy, cr * 2.4, 0, 6.283);
    o.fill();

    var dr = (62 + B * 10 + amp * 20) * S;
    var dg = o.createRadialGradient(cx, cy, 0, cx, cy, dr);
    dg.addColorStop(0, 'rgba(255,250,235,1)');
    dg.addColorStop(.55, 'rgba(255,190,90,.9)');
    dg.addColorStop(1, 'rgba(255,120,20,0)');
    o.fillStyle = dg;
    o.beginPath();
    o.arc(cx, cy, dr, 0, 6.283);
    o.fill();

    // Borda discreta em formato de olho
    o.globalAlpha = 1;
    o.lineCap = 'butt';
    var R1 = 485 * S, R2 = 497 * S;
    o.lineWidth = 1.2 * S;
    o.strokeStyle = 'rgba(255,140,40,' + Math.min(1, .22 + B * .1 + amp * .28).toFixed(3) + ')';
    o.beginPath(); o.arc(cx, cy, R1, 0, 6.283); o.stroke();
    o.lineWidth = .8 * S;
    o.strokeStyle = 'rgba(255,120,30,.12)';
    o.beginPath(); o.arc(cx, cy, R2, 0, 6.283); o.stroke();
    o.lineWidth = 1 * S;
    o.strokeStyle = 'rgba(255,150,50,.2)';
    o.beginPath();
    for (var tk = 0; tk < 90; tk += 1) {
      var ta = tk * Math.PI / 45 + t * .05, tl = (tk % 5 === 0 ? 12 : 6) * S, tc = Math.cos(ta), ts = Math.sin(ta);
      o.moveTo(cx + tc * (R1 - tl), cy + ts * (R1 - tl));
      o.lineTo(cx + tc * R1, cy + ts * R1);
    }
    o.stroke();
    o.lineWidth = 2.4 * S;
    o.strokeStyle = 'rgba(255,170,70,' + (.3 + B * .1).toFixed(3) + ')';
    o.beginPath(); o.arc(cx, cy, R1, -.38, .38); o.stroke();
    o.beginPath(); o.arc(cx, cy, R1, Math.PI - .38, Math.PI + .38); o.stroke();
    o.lineCap = 'round';

    // ===== Composição final com bloom =====
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, W, W);
    x.globalCompositeOperation = 'lighter';
    var bg = x.createRadialGradient(cx, cy, 10, cx, cy, 540 * S);
    bg.addColorStop(0, 'rgba(255,110,10,' + Math.min(1, .15 + B * .1 + amp * .2).toFixed(3) + ')');
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = bg;
    x.fillRect(0, 0, W, W);
    x.drawImage(off, 0, 0);

    if (!still) requestAnimationFrame(frame);
  }

  fit();
  window.addEventListener('resize', fit);
  requestAnimationFrame(frame);
})();
