'use strict';

// Esfera neural animada (canvas 2D, sem assets) — o "cérebro" da Sexta-Feira.
// Nós no volume de uma esfera, arestas por proximidade, rotação constante,
// núcleo incandescente pulsante, composição aditiva ('lighter') para o brilho.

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

  const N = 150;
  const nodes = [];
  for (let i = 0; i < N; i += 1) {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const rr = Math.cbrt(Math.random());
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    nodes.push({
      x: rr * s * Math.cos(theta),
      y: rr * s * Math.sin(theta),
      z: rr * u,
      size: 1.2 + Math.random() * 2.3,
      tw: Math.random() * Math.PI * 2,
      spd: 0.6 + Math.random() * 1.2,
    });
  }

  // Arestas: pares próximos (pré-calculadas uma única vez)
  const LINK = 0.42;
  const edges = [];
  for (let i = 0; i < N; i += 1) {
    for (let j = i + 1; j < N; j += 1) {
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dz = nodes[i].z - nodes[j].z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < LINK) edges.push([i, j, d]);
    }
  }

  let rotY = 0;
  let rotXBase = 0.34;
  let pulse = 0;
  let last = 0;

  function project(n, cx, cy, rad, rotX) {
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

  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - last) / 1000 || 0.016);
    last = t;
    pulse += dt * 1.15;
    rotY += dt * 0.2;
    rotXBase = 0.34 + Math.sin(t * 0.00032) * 0.16;

    ctx.clearRect(0, 0, W, H);

    const cx = W / 2;
    const cy = H * 0.46;
    const rad = Math.min(W, H) * 0.335;

    // Halo externo da esfera
    const rim = ctx.createRadialGradient(cx, cy, rad * 0.7, cx, cy, rad * 1.04);
    rim.addColorStop(0, 'rgba(255,150,40,0)');
    rim.addColorStop(0.78, 'rgba(255,150,50,0.10)');
    rim.addColorStop(0.96, 'rgba(255,180,80,0.24)');
    rim.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, W, H);

    // Aro da esfera
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.985, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,185,95,0.12)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    const proj = nodes.map((n) => project(n, cx, cy, rad, rotXBase));

    // Modo aditivo: arestas + nós + núcleo
    ctx.globalCompositeOperation = 'lighter';

    // Arestas
    for (const [i, j, d] of edges) {
      const a = proj[i];
      const b = proj[j];
      const depth = (a.z + b.z) * 0.5;
      const depthT = (depth + 1) / 2;
      const alpha = Math.max(0, 0.78 - d * 0.75) * (0.42 + 0.58 * depthT);
      ctx.strokeStyle = `rgba(255,150,52,${(alpha * 0.62).toFixed(3)})`;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Nós
    for (let i = 0; i < nodes.length; i += 1) {
      const p = proj[i];
      const tw = 0.7 + 0.3 * Math.sin(pulse * nodes[i].spd + nodes[i].tw);
      const depthT = (p.z + 1) / 2;
      const r = nodes[i].size * (0.72 + 0.62 * p.persp) * tw;
      ctx.shadowBlur = 10 * tw;
      ctx.shadowColor = 'rgba(255,166,60,0.9)';
      ctx.fillStyle = `rgba(255,196,112,${(0.28 + 0.72 * depthT * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Núcleo incandescente
    const corePulse = 0.88 + 0.12 * Math.sin(pulse * 1.55);
    const coreR = rad * 0.31 * corePulse;
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    core.addColorStop(0, 'rgba(255,255,255,0.98)');
    core.addColorStop(0.2, 'rgba(255,240,170,0.95)');
    core.addColorStop(0.44, 'rgba(255,178,60,0.85)');
    core.addColorStop(0.75, 'rgba(255,116,20,0.32)');
    core.addColorStop(1, 'rgba(255,100,10,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    const halo = ctx.createRadialGradient(cx, cy, coreR * 0.55, cx, cy, rad * 0.66);
    halo.addColorStop(0, 'rgba(255,192,82,0.34)');
    halo.addColorStop(0.5, 'rgba(255,140,35,0.12)');
    halo.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.66, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
  }

  requestAnimationFrame(frame);
})();
