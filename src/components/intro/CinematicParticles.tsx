import React, { useEffect, useRef } from 'react';

interface CinematicParticlesProps {
  /** Trigger an expanding champagne-and-ivory dissolve burst when exiting into the dashboard */
  bursting?: boolean;
  /** Dark mode tone for subtle contrast shifting */
  darkProgressRef?: React.MutableRefObject<number>;
  className?: string;
}

interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  hue: 'gold' | 'burgundy' | 'ivory';
  angle: number;
  speed: number;
}

/**
 * Lightweight 2D ambient dust & transition dissolve particle canvas.
 * Gracefully settles under prefers-reduced-motion.
 */
export const CinematicParticles: React.FC<CinematicParticlesProps> = ({
  bursting = false,
  darkProgressRef,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const burstingRef = useRef(bursting);

  useEffect(() => {
    burstingRef.current = bursting;
  }, [bursting]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let prefersReduced = Boolean(motionQuery?.matches);
    const onMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const count = width < 640 ? 38 : 68;
    const motes: Mote[] = [];
    for (let i = 0; i < count; i++) {
      const pick = Math.random();
      motes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.22,
        vy: -0.08 - Math.random() * 0.22,
        r: 1.0 + Math.random() * 2.4,
        alpha: 0.16 + Math.random() * 0.36,
        phase: Math.random() * Math.PI * 2,
        hue: pick < 0.65 ? 'gold' : pick < 0.85 ? 'ivory' : 'burgundy',
        angle: Math.random() * Math.PI * 2,
        speed: 1.8 + Math.random() * 6.5,
      });
    }

    let burstT = 0;
    let frameId = 0;
    let disposed = false;
    let lastMs = performance.now();

    const draw = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      lastMs = now;
      const t = now / 1000;

      ctx.clearRect(0, 0, width, height);
      const darkAmt = darkProgressRef ? darkProgressRef.current : 0;

      if (burstingRef.current && !prefersReduced) {
        burstT = Math.min(1, burstT + dt * 1.45);
      }

      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        if (!prefersReduced) {
          if (burstingRef.current) {
            const accel = 1 + burstT * 10;
            m.x += Math.cos(m.angle) * m.speed * accel;
            m.y += Math.sin(m.angle) * m.speed * accel;
          } else {
            m.x += m.vx + Math.sin(t * 0.4 + m.phase) * 0.14;
            m.y += m.vy;
            if (m.y < -12) {
              m.y = height + 12;
              m.x = Math.random() * width;
            }
            if (m.x < -12) m.x = width + 12;
            if (m.x > width + 12) m.x = -12;
          }
        }

        const twinkle = prefersReduced ? 0.72 : 0.6 + Math.sin(t * 1.2 + m.phase) * 0.4;
        const opacity = burstingRef.current
          ? Math.min(0.92, (m.alpha * 1.9 + burstT * 0.4) * (1 - burstT * 0.3))
          : m.alpha * twinkle * (darkAmt > 0.5 ? 0.55 : 1);

        let rgb = '176, 135, 73'; // champagne gold
        if (m.hue === 'ivory') {
          rgb = darkAmt > 0.5 ? '250, 238, 212' : '255, 250, 240';
        } else if (m.hue === 'burgundy') {
          rgb = darkAmt > 0.5 ? '184, 95, 84' : '110, 48, 41';
        }

        const rad = burstingRef.current ? m.r * (1 + burstT * 2.2) : m.r;
        const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, rad * 3.1);
        grad.addColorStop(0, `rgba(${rgb}, ${opacity})`);
        grad.addColorStop(0.5, `rgba(${rgb}, ${opacity * 0.35})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(m.x, m.y, rad * 3.1, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!prefersReduced || burstingRef.current) {
        frameId = window.requestAnimationFrame(draw);
      }
    };

    draw();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resize);
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, [darkProgressRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-[15] ${className}`}
    />
  );
};
