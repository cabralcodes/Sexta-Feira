'use strict';

// Olho/núcleo neural animado (canvas 2D) — o "cérebro" da Sexta-Feira.
// Anatomia: íris com fibras radiais orgânicas + teia neural tênue + núcleo
// incandescente. Pulso único na abertura; pulsa de novo só quando houver evento
// de voz (renderer chama window.SextaEyePulse()).

(function () {
  const canvas = document.getElementById('fx-orb');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  let W = 0;
  let H = 0;

  function resize() {
    const stage = canvas.parentElement;
    const DPR = Math.min(2, window.devicePixelRatio || 1);
    W = stage.clientWidth;
    H = stage.clientHeight;
    canvas.width = Math.max(1, Math.floor(W * DPR));
    canvas.height = Math.max(1, Math.floor(H * DPR));
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);

  // ---------- Geometria determinística por seed ----------
  let seed = 987123;
  function rand() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  }

  // Fibras da íris: ~150 traços radiais curvos (como criptas reais)
  const fibers = [];
  for (let i = 0; i < 150; i += 1) {
    fibers.push({
      a: rand() * Math.PI * 2,
      r0: 0.3 + rand() * 0.16,
      r1: 0.68 + rand() * 0.3,
      w: 0.5 + rand() * 2.1,
      alpha: 0.1 + rand() * 0.32,
      bow: (rand() - 0.5) * 0.38,
      warm: rand() > 0.35,
    });
  }

  // Anéis concêntricos sutis (camadas da íris)
  const rings = [];
  for (let i = 0; i < 7; i += 1) {
    rings.push({
      r: 0.34 + i * 0.09 + rand() * 0.02,
      w: 0.8 + rand() * 1.7,
      alpha: 0.05 + rand() * 0.13,
    });
  }

  // Nós da teia neural (pontos de energia)
  const N = 54;
  const nodes = [];
  for (let i = 0; i < N; i += 1) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const rr = Math.cbrt(rand());
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    nodes.push({
      x: rr * s * Math.cos(theta),
      y: rr * s * Math.sin(theta),
      z: rr * u,
      size: 0.8 + rand() * 1.7,
      tw: rand() * Math.PI * 2,
      spd: 0.5 + rand() * 1.1,
    });
  }
  const LINK = 0.42;
  const edges = [];
  for (let i = 0; i < N; i += 1) {
    for (let j = i + 1; j < N; j += 1) {
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y, nodes[i].z - nodes[j].z);
      if (d < LINK) edges.push([i, j, d]);
    }
  }

  const born = performance.now();
  let pulseStart = born;
  let rotY = 0.6;
  let rotX = 0.4;
  let last = 0;

  // Envelope do pulso único de abertura: 1 → 1.22 → 0.95 → 1 (~2.4s)
  function pulseGain(now) {
    const e = (now - pulseStart) / 2400;
    if (e >= 1) return 1;
    const decay = Math.pow(1 - e, 1.7);
    return 1 + 0.21 * Math.sin(e * Math.PI * 3.1) * decay;
  }

  window.SextaEyePulse = function triggerPulse() {
    pulseStart = performance.now();
  };

  function project(n, cx, cy, rad) {
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const x1 = n.x * cosY + n.z * sinY;
    const z1 = -n.x * sinY + n.z * cosY;
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const y2 = n.y * cosX - z1 * sinX;
    const z2 = n.y * sinX + z1 * cosX;
    const persp = 1 / (1.9 - z2 * 0.55);
    return { x: cx + x1 * rad * persp, y: cy + y2 * rad * persp, z: z2, persp };
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    rotY += dt * 0.16;   // rotação lenta e contínua
    rotX = 0.4 + Math.sin(now * 0.00027) * 0.1;

    ctx.clearRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H * 0.47;
    const rad = Math.min(W, H) * 0.405;
    const gain = pulseGain(now);

    // ===== 1) Sombra/auréola exterior (profundidade) =====
    let g = ctx.createRadialGradient(cx, cy, rad * 0.55, cx, cy, rad * 1.12);
    g.addColorStop(0, 'rgba(60,20,5,0)');
    g.addColorStop(0.82, 'rgba(52,16,4,0.55)');
    g.addColorStop(0.97, 'rgba(24,7,2,0.9)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 1.12, 0, Math.PI * 2);
    ctx.fill();

    // ===== 2) Corpo da íris (base) =====
    g = ctx.createRadialGradient(cx - rad * 0.12, cy - rad * 0.14, rad * 0.08, cx, cy, rad);
    g.addColorStop(0, '#ffe9a6');
    g.addColorStop(0.12, '#ffc94e');
    g.addColorStop(0.3, '#f2a026');
    g.addColorStop(0.48, '#d06a10');
    g.addColorStop(0.68, '#8a3c06');
    g.addColorStop(0.84, '#46200a');
    g.addColorStop(0.95, '#1c0d04');
    g.addColorStop(1, '#050201');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();

    // ===== 3) Fibras radiais (o "tecido" da íris) =====
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.985, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(rotY * 0.55);
    for (const f of fibers) {
      const a = f.a;
      const r0 = f.r0 * rad * gain;
      const r1 = f.r1 * rad * gain;
      const mx = Math.cos(a + f.bow * 0.5) * ((r0 + r1) / 2);
      const my = Math.sin(a + f.bow * 0.5) * ((r0 + r1) / 2);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.quadraticCurveTo(mx, my, Math.cos(a + f.bow) * r1, Math.sin(a + f.bow) * r1);
      ctx.strokeStyle = f.warm
        ? `rgba(255,214,120,${f.alpha})`
        : `rgba(255,150,60,${f.alpha})`;
      ctx.lineWidth = f.w;
      ctx.stroke();
    }
    // Anéis concêntricos sutis
    for (const ring of rings) {
      ctx.beginPath();
      ctx.arc(0, 0, ring.r * rad * gain, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(46,17,4,${ring.alpha + 0.06})`;
      ctx.lineWidth = ring.w;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, ring.r * rad * gain + ring.w * 0.7, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,205,110,${ring.alpha})`;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();

    // ===== 4) Teia neural tênue (energia fluindo) =====
    const proj = nodes.map((n) => project(n, cx, cy, rad * 0.82));
    ctx.globalCompositeOperation = 'lighter';
    for (const [i, j, d] of edges) {
      const a = proj[i];
      const b = proj[j];
      const depthT = (a.z + b.z + 2) / 4;
      const alpha = Math.max(0, 0.6 - d * 0.85) * (0.25 + 0.75 * depthT);
      ctx.strokeStyle = `rgba(255,170,60,${(alpha * 0.5).toFixed(3)})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let i = 0; i < nodes.length; i += 1) {
      const p = proj[i];
      const depthT = (p.z + 1) / 2;
      const tw = 0.72 + 0.28 * Math.sin(now * 0.0016 * nodes[i].spd + nodes[i].tw);
      ctx.shadowBlur = 7 * tw;
      ctx.shadowColor = 'rgba(255,190,80,0.9)';
      ctx.fillStyle = `rgba(255,216,130,${(0.25 + 0.65 * depthT * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, nodes[i].size * (0.72 + 0.5 * p.persp) * tw, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.globalCompositeOperation = 'source-over';

    // ===== 5) Núcleo/pupila incandescente =====
    const coreR = rad * 0.30 * gain;
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.14, 'rgba(255,250,214,0.98)');
    g.addColorStop(0.3, 'rgba(255,225,120,0.92)');
    g.addColorStop(0.55, 'rgba(255,175,60,0.75)');
    g.addColorStop(0.8, 'rgba(255,110,25,0.3)');
    g.addColorStop(1, 'rgba(255,100,15,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // Sombreamento da borda interna da íris (profundidade/3D)
    g = ctx.createRadialGradient(cx, cy, rad * 0.62, cx, cy, rad * 0.985);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.75, 'rgba(20,6,1,0.22)');
    g.addColorStop(1, 'rgba(8,2,0,0.75)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.985, 0, Math.PI * 2);
    ctx.fill();

    // Brilho especular superior-esquerdo (vidro húmido)
    g = ctx.createRadialGradient(cx - rad * 0.38, cy - rad * 0.4, 0, cx - rad * 0.38, cy - rad * 0.4, rad * 0.5);
    g.addColorStop(0, 'rgba(255,235,190,0.4)');
    g.addColorStop(0.4, 'rgba(255,220,160,0.12)');
    g.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx - rad * 0.2, cy - rad * 0.25, rad * 0.52, rad * 0.34, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Reflexo fino inferior-direito
    g = ctx.createRadialGradient(cx + rad * 0.3, cy + rad * 0.42, 0, cx + rad * 0.3, cy + rad * 0.42, rad * 0.34);
    g.addColorStop(0, 'rgba(255,140,60,0.18)');
    g.addColorStop(1, 'rgba(255,140,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx + rad * 0.28, cy + rad * 0.35, rad * 0.34, rad * 0.22, 0.5, 0, Math.PI * 2);
    ctx.fill();

    // Aro exterior com leve brilho
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.99, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,190,100,0.28)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 1.02, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(70,30,8,0.9)';
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }

  requestAnimationFrame(frame);
})();
