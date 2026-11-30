import { useEffect, useRef, useState } from 'react';
import spiderImgUrl from '../assets/images/by_monta_spider_icon_1795906724322.jpg';

export function IntroOverlay() {
  const [hidden, setHidden] = useState(() => {
    if (typeof window === 'undefined') return true;
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  });
  const [exiting, setExiting] = useState(false);
  const [processedSpiderUrl, setProcessedSpiderUrl] = useState<string>(spiderImgUrl);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const finishedRef = useRef(false);

  const finishIntro = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    window.setTimeout(() => setHidden(true), 700);
  };

  useEffect(() => {
    if (hidden) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const timer = window.setTimeout(finishIntro, prefersReduced ? 350 : 3200);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        finishIntro();
      }
    };
    document.addEventListener('keydown', onKey, { once: true });

    let rafId = 0;
    const canvas = canvasRef.current;
    if (canvas && !prefersReduced) {
      const ctx = canvas.getContext('2d');
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const particles = Array.from({ length: 48 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: Math.random() * 1.6 + 0.4,
        vx: (Math.random() - 0.5) * 0.28,
        vy: -(Math.random() * 0.35 + 0.08),
        alpha: Math.random() * 0.45 + 0.15,
        isRed: Math.random() > 0.45,
      }));
      const tick = () => {
        if (!ctx || finishedRef.current) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const p of particles) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y < -10) p.y = canvas.height + 10;
          if (p.x < -10) p.x = canvas.width + 10;
          if (p.x > canvas.width + 10) p.x = -10;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = p.isRed
            ? `rgba(229, 9, 20, ${p.alpha})`
            : `rgba(255, 255, 255, ${p.alpha * 0.65})`;
          ctx.fill();
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    // Knock out black background to clean alpha PNG via Blob URL (strict CSP friendly)
    let createdBlobUrl: string | null = null;
    const img = new Image();
    img.src = spiderImgUrl;
    img.onload = () => {
      try {
        const off = document.createElement('canvas');
        off.width = img.naturalWidth;
        off.height = img.naturalHeight;
        const octx = off.getContext('2d');
        if (!octx || !off.width || !off.height) return;
        octx.drawImage(img, 0, 0);
        const imgData = octx.getImageData(0, 0, off.width, off.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
          if (lum < 26) {
            d[i + 3] = 0;
          } else if (lum < 120) {
            d[i + 3] = Math.round(((lum - 26) / 94) * 255);
            d[i] = d[i + 1] = d[i + 2] = 255;
          } else {
            d[i] = d[i + 1] = d[i + 2] = 255;
            d[i + 3] = 255;
          }
        }
        octx.putImageData(imgData, 0, 0);
        off.toBlob((blob) => {
          if (blob) {
            createdBlobUrl = URL.createObjectURL(blob);
            setProcessedSpiderUrl(createdBlobUrl);
          }
        }, 'image/png');
      } catch {
        // Fallback to mix-blend-screen
      }
    };

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [hidden]);

  if (hidden) return null;

  return (
    <div
      id="intro-overlay"
      aria-label="Animación de entrada BY MONTA"
      onClick={finishIntro}
      className={`fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-[#040406] select-none cursor-pointer ${
        exiting ? 'intro-exiting' : ''
      }`}
    >
      <div className="intro-beam intro-beam-left" aria-hidden="true" />
      <div className="intro-beam intro-beam-right" aria-hidden="true" />
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />

      <div className="relative z-10 flex flex-col items-center justify-center px-6 text-center">
        <div
          className="intro-center-halo absolute w-72 h-72 sm:w-96 sm:h-96 rounded-full pointer-events-none"
          aria-hidden="true"
        />
        <div className="intro-lockup relative flex flex-col items-center gap-3 sm:gap-4">
          <img
            src={processedSpiderUrl}
            alt="Emblema BY MONTA"
            className="intro-spider-emblem w-20 h-20 sm:w-28 sm:h-28 object-contain"
          />
          <div className="relative overflow-hidden px-4 py-1">
            <span className="intro-wordmark-svg font-display text-5xl sm:text-7xl md:text-8xl tracking-[0.14em] text-[#e50914] leading-none block">
              BY MONTA
            </span>
            <div
              className="intro-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent -skew-x-12"
              aria-hidden="true"
            />
          </div>
          <div className="intro-flare-line w-48 sm:w-72" aria-hidden="true" />
        </div>
      </div>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          finishIntro();
        }}
        className="absolute bottom-6 right-6 z-20 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/15 text-xs font-medium text-zinc-200 transition-colors"
      >
        Saltar intro
      </button>
    </div>
  );
}
