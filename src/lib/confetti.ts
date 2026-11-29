/**
 * Lightweight, zero-dependency HTML5 canvas confetti bursts for task completions
 * and daily Bandwidth goal celebrations. Respects prefers-reduced-motion.
 */

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  vRot: number;
  life: number;
  maxLife: number;
  shape: 'rect' | 'circle';
}

const PALETTE = ['#1a73e8', '#1e8e3e', '#f9ab00', '#e37400', '#a142f4', '#e52592', '#00acc1'];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function runBurst(particles: Particle[]) {
  if (typeof document === 'undefined' || prefersReducedMotion() || particles.length === 0) return;

  const canvas = document.createElement('canvas');
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100vw';
  canvas.style.height = '100vh';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '9999';

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.scale(dpr, dpr);

  const animate = () => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let alive = 0;

    for (const p of particles) {
      p.life += 1;
      if (p.life >= p.maxLife) continue;
      alive++;

      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.24; // gentle gravity
      p.vx *= 0.985;
      p.rotation += p.vRot;

      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6);
      }
      ctx.restore();
    }

    if (alive > 0) {
      requestAnimationFrame(animate);
    } else {
      canvas.remove();
    }
  };

  requestAnimationFrame(animate);
}

/** Small celebratory confetti pop at the checkbox when completing a task */
export function fireMiniConfetti(originX?: number, originY?: number): void {
  if (typeof window === 'undefined') return;
  const cx = originX ?? window.innerWidth * 0.5;
  const cy = originY ?? window.innerHeight * 0.45;
  const particles: Particle[] = [];

  for (let i = 0; i < 24; i++) {
    const angle = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.35;
    const speed = 2.4 + Math.random() * 4.2;
    particles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.6,
      size: 5 + Math.random() * 4,
      color: PALETTE[i % PALETTE.length],
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.28,
      life: 0,
      maxLife: 44 + Math.floor(Math.random() * 20),
      shape: i % 3 === 0 ? 'circle' : 'rect',
    });
  }

  runBurst(particles);
}

/** Twin-cannon festive confetti burst when completing daily Bandwidth goal */
export function fireGoalConfetti(): void {
  if (typeof window === 'undefined') return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const particles: Particle[] = [];

  const origins = [
    { x: w * 0.2, y: h * 0.35, dir: 1 },
    { x: w * 0.8, y: h * 0.35, dir: -1 },
  ];

  for (const origin of origins) {
    for (let i = 0; i < 32; i++) {
      const spread = (Math.random() - 0.5) * 1.1;
      const angle = (origin.dir > 0 ? -0.9 : -2.24) + spread;
      const speed = 4 + Math.random() * 6.5;
      particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        size: 6 + Math.random() * 5,
        color: PALETTE[i % PALETTE.length],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.32,
        life: 0,
        maxLife: 70 + Math.floor(Math.random() * 35),
        shape: i % 4 === 0 ? 'circle' : 'rect',
      });
    }
  }

  runBurst(particles);
}
