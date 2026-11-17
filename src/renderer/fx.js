'use strict';

// Esfera neural JARVIS/Sexta-Feira — canvas 2D puro.
// Layout: esfera de duas cascas (76 neurônios externos + 28 internos),
// dendritos ramificados em 3 níveis, axônios curvos (Bézier) com impulsos
// elétricos percorrendo, poeira luminosa, núcleo que pulsa 1x a cada ~3s,
// moldura em formato de olho, tudo girando devagar e ondulando ~3%.

(function () {
  const canvas = document.getElementById('fx-orb');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  let W = 0;
  let H = 0;

  function resize() {
    const DPR = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.parentElement.clientWidth;
    H = canvas.parentElement.clientHeight;
    canvas.width = Math.max(1, Math.floor(W * DPR));
    canvas.height = Math.max(1, Math.floor(H * DPR));
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);

  // ---------- PRNG determinístico ----------
  let seed = 20261117;
  function rand() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  }
  const TAU = Math.PI * 2;

  // ---------- Geometria dos neurônios ----------
  // Casca externa: 76 neurônios na circunferência (círculo bem redondo)
  // Casca interna: 28 neurônios no disco interno
  const OUTER = 76;
  const INNER = 28;
  const NEURONS = [];

  for (let i = 0; i < OUTER; i += 1) {
    const angle = (i / OUTER) * TAU + (rand() - 0.5) * 0.03;
    const rr = 1.0 + (rand() - 0.5) * 0.018;
    NEURONS.push({
      anchorAngle: angle,
      anchorR: rr,
      size: 2.6 + rand() * 2.6,
      tw: rand() * TAU,
      spd: 0.5 + rand() * 1.0,
      orbitR: 10 + rand() * 12,          // órbita individual 10–22px
      orbitSpeed: (0.4 + rand() * 0.6) * (rand() > 0.5 ? 1 : -1),
      orbitPhase: rand() * TAU,
    });
  }
  for (let i = 0; i < INNER; i += 1) {
    const angle = rand() * TAU;
    const rr = Math.sqrt(rand()) * 0.58;
    NEURONS.push({
      anchorAngle: angle,
      anchorR: rr,
      size: 2.0 + rand() * 2.3,
      tw: rand() * TAU,
      spd: 0.5 + rand() * 1.1,
      orbitR: 10 + rand() * 12,
      orbitSpeed: (0.4 + rand() * 0.6) * (rand() > 0.5 ? 1 : -1),
      orbitPhase: rand() * TAU,
    });
  }

  // Posição base de cada neurônio (em fração do raio da esfera, antes da órbita)
  function anchorPos(n, t, rot, unit) {
    const a = n.anchorAngle + rot;
    const wobble = 1 + 0.03 * Math.sin(t * 0.0009 + n.anchorAngle * 3.1); // ondulação ~3%
    const r = n.anchorR * unit * wobble;
    return { ax: Math.cos(a) * r, ay: Math.sin(a) * r };
  }

  // Posição de render (com a órbita individual, seguindo o giro global)
  function renderPos(n, t, rot, unit, cx, cy) {
    const { ax, ay } = anchorPos(n, t, rot, unit);
    const oa = n.orbitPhase + t * 0.001 * n.orbitSpeed * 2.2;
    const px = ax + Math.cos(oa) * n.orbitR;
    const py = ay + Math.sin(oa) * n.orbitR;
    return { x: cx + px, y: cy + py };
  }

  // ---------- Dendritos (3 níveis, afilando) — coords locais do neurônio ----------
  const DEND_LEVELS = [0.055, 0.033, 0.02]; // fração do raio
  for (const n of NEURONS) {
    n.dendrites = [];
    const branches = 5 + Math.floor(rand() * 2); // 5–6 galhos primários
    for (let b = 0; b < branches; b += 1) {
      const baseAngle = rand() * TAU;
      // nível 1
      const l1 = DEND_LEVELS[0] * (0.7 + rand() * 0.6);
      const a1 = baseAngle;
      const tip1 = { a: a1, l: l1 };
      n.dendrites.push({ level: 1, angle: a1, len: l1, width: 1.6 });
      // nível 2 (2–3 sub-galhos por ponta)
      const sub2 = 2 + (rand() > 0.5 ? 1 : 0);
      for (let s2 = 0; s2 < sub2; s2 += 1) {
        const a2 = a1 + (rand() - 0.5) * 1.1;
        const l2 = DEND_LEVELS[1] * (0.7 + rand() * 0.6);
        n.dendrites.push({ level: 2, angle: a2, len: l1 + l2, width: 0.9, from: l1 });
        // nível 3
        const sub3 = 2;
        for (let s3 = 0; s3 < sub3; s3 += 1) {
          const a3 = a2 + (rand() - 0.5) * 1.2;
          const l3 = DEND_LEVELS[2] * (0.7 + rand() * 0.7);
          n.dendrites.push({ level: 3, angle: a3, len: l1 + l2 + l3, width: 0.5, from: l1 + l2 });
        }
      }
    }
  }

  // ---------- Axônios: ligar cada neurônio aos 3 vizinhos mais próximos ----------
  const edgesSet = new Set();
  const edges = [];
  const anchorCache = NEURONS.map((n) => ({ x: Math.cos(n.anchorAngle) * n.anchorR, y: Math.sin(n.anchorAngle) * n.anchorR }));
  for (let i = 0; i < NEURONS.length; i += 1) {
    const dists = [];
    for (let j = 0; j < NEURONS.length; j += 1) {
      if (i === j) continue;
      dists.push({ j, d: Math.hypot(anchorCache[i].x - anchorCache[j].x, anchorCache[i].y - anchorCache[j].y) });
    }
    dists.sort((a, b) => a.d - b.d);
    for (let k = 0; k < Math.min(3, dists.length); k += 1) {
      const j = dists[k].j;
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (edgesSet.has(key)) continue;
      edgesSet.add(key);
      edges.push({ a: i, b: j, curve: (rand() - 0.5) * 0.5 });
    }
  }

  // Impulsos elétricos viajando pelos axônios (1 a cada ~2 axônios)
  const impulses = [];
  for (let i = 0; i < edges.length; i += 1) {
    if (i % 2 === 0 && impulses.length < 90) {
      impulses.push({
        e: i,
        t: rand(),
        speed: 0.16 + rand() * 0.22,
        size: 1.4 + rand() * 1.6,
        delay: rand() * 2,
      });
    }
  }

  // ---------- Poeira luminosa (fundo) ----------
  const DUST = 90;
  const dust = [];
  for (let i = 0; i < DUST; i += 1) {
    dust.push({
      x: rand(),
      y: rand(),
      r: 0.4 + rand() * 1.5,
      alpha: 0.12 + rand() * 0.4,
      vx: (rand() - 0.5) * 0.008,
      vy: (rand() - 0.5) * 0.008,
      tw: rand() * TAU,
      spd: 0.4 + rand() * 1.2,
    });
  }

  let rot = 0;
  let last = 0;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    if (!reduceMotion) rot += dt * 0.028; // giro "bem devagar" no próprio plano

    ctx.clearRect(0, 0, W, H);

    const cx = W / 2;
    const cy = H / 2;
    const unit = Math.min(W, H) * 0.40;   // raio da esfera neural
    const R = unit;

    // ===== Fundo: brilho radial laranja escuro no centro =====
    let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, unit * 1.35);
    g.addColorStop(0, 'rgba(80,32,6,0.55)');
    g.addColorStop(0.45, 'rgba(35,15,4,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // ===== Poeira luminosa =====
    for (const d of dust) {
      if (!reduceMotion) {
        d.x += d.vx * dt * 10;
        d.y += d.vy * dt * 10;
        if (d.x < 0) d.x = 1; if (d.x > 1) d.x = 0;
        if (d.y < 0) d.y = 1; if (d.y > 1) d.y = 0;
      }
      const tw = 0.6 + 0.4 * Math.sin(now * 0.001 * d.spd + d.tw);
      ctx.beginPath();
      ctx.fillStyle = `rgba(255,190,110,${(d.alpha * tw).toFixed(3)})`;
      ctx.arc(d.x * W, d.y * H, d.r, 0, TAU);
      ctx.fill();
    }

    // Posições renderizadas de todos os neurônios
    const P = NEURONS.map((n) => renderPos(n, now, rot, unit, cx, cy));

    // ===== Axônios (curvas Bézier) =====
    ctx.globalCompositeOperation = 'lighter';
    for (const e of edges) {
      const a = P[e.a];
      const b = P[e.b];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const off = e.curve * len * 0.35;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx + nx * off, my + ny * off, b.x, b.y);
      ctx.strokeStyle = 'rgba(255,140,30,0.22)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,190,80,0.10)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }

    // ===== Impulsos elétricos (pontinhos com rastro) =====
    if (!reduceMotion) {
      for (const imp of impulses) {
        imp.t += imp.speed * dt;
        if (imp.t >= 1) {
          imp.t = 0;
          imp.delay = 0.4 + Math.random() * 2.2;
        }
        if (imp.delay > 0) {
          imp.delay -= dt;
          continue;
        }
        const e = edges[imp.e];
        const a = P[e.a];
        const b = P[e.b];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const dxn = b.x - a.x;
        const dyn = b.y - a.y;
        const len = Math.hypot(dxn, dyn) || 1;
        const nx = -dyn / len;
        const ny = dxn / len;
        const off = e.curve * len * 0.35;

        // Ponto do pulso sobre a Bézier (aproximação por amostragem)
        const bez = (t) => {
          const mt = 1 - t;
          return {
            x: mt * mt * a.x + 2 * mt * t * (mx + nx * off) + t * t * b.x,
            y: mt * mt * a.y + 2 * mt * t * (my + ny * off) + t * t * b.y,
          };
        };
        const head = bez(imp.t);
        const tailT = Math.max(0, imp.t - 0.07);
        const tail = bez(tailT);

        const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
        grad.addColorStop(0, 'rgba(255,150,40,0)');
        grad.addColorStop(1, 'rgba(255,225,140,0.9)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = imp.size;
        ctx.beginPath();
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(head.x, head.y);
        ctx.stroke();

        ctx.shadowBlur = 8;
        ctx.shadowColor = 'rgba(255,220,130,0.9)';
        ctx.fillStyle = 'rgba(255,240,190,0.95)';
        ctx.beginPath();
        ctx.arc(head.x, head.y, imp.size * 0.8, 0, TAU);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    // ===== Neurônios: dendritos + corpo celular =====
    for (let i = 0; i < NEURONS.length; i += 1) {
      const n = NEURONS[i];
      const P0 = P[i];
      const tw = 0.72 + 0.28 * Math.sin(now * 0.0011 * n.spd + n.tw);

      // Dendritos (3 níveis, afilando)
      for (const d of n.dendrites) {
        const a = d.angle + rot;  // acompanha o giro global
        const from = d.from || 0;
        const len0 = from * unit;
        const len1 = d.len * unit;
        const x0 = P0.x + Math.cos(a) * len0;
        const y0 = P0.y + Math.sin(a) * len0;
        const x1 = P0.x + Math.cos(a) * len1;
        const y1 = P0.y + Math.sin(a) * len1;
        ctx.strokeStyle = `rgba(255,150,45,${(0.34 + 0.3 * tw).toFixed(3)})`;
        ctx.lineWidth = d.width;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      // Corpo celular: halo + núcleo brilhante
      const bodyR = n.size * (0.8 + 0.4 * tw);
      ctx.shadowBlur = 12 * tw;
      ctx.shadowColor = 'rgba(255,166,60,0.95)';
      ctx.fillStyle = `rgba(255,214,130,${(0.75 + 0.25 * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(P0.x, P0.y, bodyR, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = `rgba(255,255,235,${(0.5 + 0.5 * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(P0.x, P0.y, bodyR * 0.45, 0, TAU);
      ctx.fill();
    }

    // ===== Núcleo central (pulso único a cada ~3s, sem anéis) =====
    const PHASE = (now % 3000) / 3000;
    const bump = Math.exp(-Math.pow(PHASE * 3.4, 2.6));  // gaussiana suave, 1x/3s
    const coreGain = 1 + 0.26 * bump;
    const coreR = R * 0.26 * coreGain;

    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,246,200,0.98)');
    g.addColorStop(0.42, 'rgba(255,205,90,0.88)');
    g.addColorStop(0.72, 'rgba(255,140,30,0.4)');
    g.addColorStop(1, 'rgba(255,110,10,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, TAU);
    ctx.fill();

    // Halo amplo do núcleo
    g = ctx.createRadialGradient(cx, cy, coreR * 0.5, cx, cy, R * 0.62);
    g.addColorStop(0, `rgba(255,205,95,${0.32 + 0.22 * bump})`);
    g.addColorStop(0.55, 'rgba(255,140,35,0.12)');
    g.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.62, 0, TAU);
    ctx.fill();

    ctx.globalCompositeOperation = 'source-over';

    // ===== Moldura "olho" em volta =====
    ctx.globalCompositeOperation = 'lighter';
    // Anel fino principal
    ctx.beginPath();
    ctx.ellipse(cx, cy, R * 1.045, R * 0.97, 0, 0, TAU);
    ctx.strokeStyle = 'rgba(255,170,60,0.5)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Segundo anel mais apagado por fora
    ctx.beginPath();
    ctx.ellipse(cx, cy, R * 1.11, R * 1.03, 0, 0, TAU);
    ctx.strokeStyle = 'rgba(255,150,45,0.16)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Marquinhas pequenas como a íris (ticks)
    const TICKS = 56;
    for (let i = 0; i < TICKS; i += 1) {
      const a = (i / TICKS) * TAU;
      const long = i % 7 === 0;
      const r1 = R * (1.045 + 0.035);
      const r2 = R * (1.045 + (long ? 0.075 : 0.05));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.928);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2 * 0.928);
      ctx.strokeStyle = `rgba(255,180,80,${long ? 0.5 : 0.3})`;
      ctx.lineWidth = long ? 1.8 : 1.1;
      ctx.stroke();
    }
    // Dois arcos mais marcados nas laterais (pálpebra)
    for (const side of [-1, 1]) {
      const a0 = side < 0 ? Math.PI * 0.62 : Math.PI * 1.62;
      ctx.beginPath();
      ctx.ellipse(cx, cy, R * 1.06, R * 0.985, 0, a0 - 0.42, a0 + 0.42);
      ctx.strokeStyle = 'rgba(255,190,80,0.85)';
      ctx.lineWidth = 4.4;
      ctx.shadowBlur = 14;
      ctx.shadowColor = 'rgba(255,160,60,0.9)';
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  requestAnimationFrame(frame);
})();
