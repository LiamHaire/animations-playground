import { useEffect, useRef } from "react";
import type { ClipProps } from "../play";

// The text stays smooth until it blasts. Each letter turns to pixels at the instant it blasts apart (the pixels start
// exactly where the glyph was, so the swap is hidden by the motion), then the pixels fall into a heap under that letter.
// Everything below is in "units": the stage is 1000 units wide, and as tall as its aspect makes it.
//
// Timings (ms, before speed). The blast of letter i starts at hold + i * letterGap.
export const PIXEL_CRUMBLE = {
  hold: 900, // smooth text on screen
  letterGap: 45, // each letter blasts this long after the one before
  tail: 800, // held still after the last pixel lands
  drag: 2.2, // sideways air drag, 1/s: how far the blast carries pixels sideways before they drop
  spread: [0.05, 0.3], // sideways blast speed range, as a fraction of the stage width per second
  repose: 1, // steepest the heap gets: cells of height difference allowed between neighbouring columns
  // The heap can't hold more pixels than the text had, so it can only get lower by getting wider (the stage caps that)
  // or by holding fewer pixels. This share of the pixels lands in the heap; the rest shrink away just above it.
  keep: 0.5,
};

type CrumbleProps = ClipProps & {
  text?: string;
  size?: number; // font size in cqw
  cell?: number; // pixel size in units (1000 = stage width)
  colors?: [string, string]; // top and bottom of the text gradient, any CSS colour. Defaults to the connectors yellow and orange
  fontFamily?: string;
};

type Particle = {
  col: string;
  gone: boolean; // shrinks away just above the heap instead of joining it
  x0: number; y0: number; // start (top-left), where the text put it
  vx: number; vy: number; // launch velocity (units/s)
  tb: number; // blast time (ms)
  ti: number; // impact time (ms)
  xi: number; yi: number; // where it hit the heap
  xs: number; ys: number; // where it ends up after rolling down the heap
  roll: number; // ms to roll from impact to its slot
  hop: number; // units it bounces on impact
};

type Scene = {
  W: number; H: number; cell: number; floorY: number; total: number; g: number;
  text: string; fu: number; x0: number; baseline: number; font: string;
  particles: Particle[]; letterTb: number[];
  paintText: (c: CanvasRenderingContext2D) => void; paintLetter: (c: CanvasRenderingContext2D, i: number) => void;
};

const SS = 4; // offscreen samples per cell edge
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => 1 - (1 - v) ** 3;
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function build(H: number, text: string, size: number, cell: number, family: string, colA: string, colB: string): Scene {
  const T = PIXEL_CRUMBLE;
  const W = 1000;
  const fu = size * 10;
  const font = `900 ${fu}px ${family}`;
  const snap = (v: number) => Math.round(v / cell) * cell;
  const g = H * 3.2;

  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = font;
  const prefix = [...text].map((_, i) => measure.measureText(text.slice(0, i)).width);
  const tw = measure.measureText(text).width;
  prefix.push(tw);
  const x0 = snap((W - tw) / 2);
  const baseline = snap(H * 0.42 + fu * 0.36);
  const floorY = baseline;

  const setInk = (c: CanvasRenderingContext2D) => {
    const grad = c.createLinearGradient(0, baseline - fu * 0.75, 0, baseline);
    grad.addColorStop(0.1, colA);
    grad.addColorStop(0.95, colB);
    c.font = font;
    c.textBaseline = "alphabetic";
    c.fillStyle = grad;
  };
  const paintText = (c: CanvasRenderingContext2D) => {
    setInk(c);
    c.fillText(text, x0, baseline);
  };
  const paintLetter = (c: CanvasRenderingContext2D, i: number) => {
    setInk(c);
    c.fillText(text[i], x0 + prefix[i], baseline);
  };
  const letterTb = [...text].map((_, i) => T.hold + i * T.letterGap);

  // Sample the text into a grid of cells, keeping each cell's colour.
  const cols = Math.ceil(tw / cell) + 4;
  const rows = Math.ceil((fu * 1.5) / cell) + 2;
  const ox = x0 - 2 * cell;
  const oy = baseline - Math.ceil((fu * 1.05) / cell) * cell;
  const off = document.createElement("canvas");
  off.width = cols * SS;
  off.height = rows * SS;
  const octx = off.getContext("2d", { willReadFrequently: true })!;
  const f = SS / cell;
  octx.setTransform(f, 0, 0, f, -ox * f, -oy * f);
  paintText(octx);
  const data = octx.getImageData(0, 0, off.width, off.height).data;

  const rand = rng(7);
  const letterCy = baseline - fu * 0.36;
  const particles: Particle[] = [];
  const blast0 = T.hold;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let a = 0, r = 0, gg = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const k = ((gy * SS + sy) * off.width + gx * SS + sx) * 4;
          const al = data[k + 3];
          a += al; r += data[k] * al; gg += data[k + 1] * al; b += data[k + 2] * al;
        }
      }
      if (a / (SS * SS) < 0.45 * 255) continue;
      const px = ox + gx * cell;
      const py = oy + gy * cell;
      const cx = px + cell / 2 - x0;
      let li = 0;
      while (li < prefix.length - 2 && cx >= prefix[li + 1]) li++;
      const lcx = x0 + (prefix[li] + prefix[li + 1]) / 2;
      let dx = px + cell / 2 - lcx;
      let dy = py + cell / 2 - letterCy;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const sp = (T.spread[0] + rand() * (T.spread[1] - T.spread[0])) * W;
      particles.push({
        gone: rand() >= T.keep,
        col: `rgb(${Math.round(r / a)},${Math.round(gg / a)},${Math.round(b / a)})`,
        x0: px, y0: py,
        vx: dx * sp + (rand() - 0.5) * 0.04 * W,
        vy: -(0.35 + rand() * 0.75) * H + dy * sp * 0.6,
        tb: blast0 + li * T.letterGap,
        ti: 0, xi: 0, yi: 0, xs: 0, ys: 0, roll: 0, hop: 0,
      });
    }
  }

  // Step the blast at a fixed rate. A pixel that reaches the top of its column lands there, then rolls down while the
  // heap is steeper than one cell per column. Slots are handed out in landing order, so later pixels pile on earlier ones.
  const ncols = Math.ceil(W / cell) + 1;
  const h = new Int32Array(ncols);
  const step = 1000 / 240;
  let left = particles.length;
  let end = 0;
  for (let t = blast0; left > 0 && t < blast0 + 10000; t += step) {
    for (const p of particles) {
      if (p.ti || t < p.tb) continue;
      const s = (t - p.tb) / 1000;
      const x = p.x0 + (p.vx * (1 - Math.exp(-T.drag * s))) / T.drag;
      const y = p.y0 + p.vy * s + 0.5 * g * s * s;
      let c = Math.min(ncols - 1, Math.max(0, Math.floor((x + cell / 2) / cell)));
      const top = floorY - h[c] * cell - cell;
      // Only falling pixels land: ones that start below the baseline (descenders, round overshoot) rise through it first.
      if (y < top || p.vy + g * s < 0) continue;
      if (p.gone) {
        p.ti = t;
        left--;
        end = Math.max(end, t);
        continue;
      }
      const c0 = c;
      for (;;) {
        const hl = c > 0 ? h[c - 1] : Infinity;
        const hr = c < ncols - 1 ? h[c + 1] : Infinity;
        const l = h[c] - hl > T.repose;
        const rr = h[c] - hr > T.repose;
        if (l && rr) c += hl < hr || (hl === hr && rand() < 0.5) ? -1 : 1;
        else if (l) c--;
        else if (rr) c++;
        else break;
      }
      p.ti = t;
      p.xi = x;
      p.yi = top;
      p.xs = c * cell;
      p.ys = floorY - (h[c] + 1) * cell;
      p.roll = 90 + 22 * Math.abs(c - c0);
      p.hop = cell * (0.4 + 0.8 * clamp01((p.vy + g * s) / H));
      h[c]++;
      left--;
      end = Math.max(end, t + p.roll);
    }
  }
  return { W, H, cell, floorY, g, total: end + T.tail, text, fu, x0, baseline, font, particles, letterTb, paintText, paintLetter };
}

export function PixelCrumble({
  runKey, speed, reduced, text = "Crumble", size = 14, cell = 5, colors, fontFamily = '"Geist Variable", ui-sans-serif, system-ui, sans-serif',
}: CrumbleProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const T = PIXEL_CRUMBLE;
    const css = getComputedStyle(canvas);
    const fg = css.color;
    const colA = colors?.[0] ?? (css.getPropertyValue("--connectors-yellow").trim() || fg);
    const colB = colors?.[1] ?? (css.getPropertyValue("--connectors-orange").trim() || fg);
    let scene: Scene | null = null;
    let clock: Animation | null = null;
    let lastT = -1;
    let raf = 0;
    let dead = false;
    const total = (s: Scene) => (reduced ? T.hold + 300 + 600 : s.total);

    const layout = () => {
      const w = canvas.clientWidth;
      const hpx = canvas.clientHeight;
      if (!w || !hpx || dead) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hpx * dpr);
      scene = build((1000 * hpx) / w, text, size, cell, fontFamily, colA, colB);
      const duration = total(scene) / speed;
      if (clock) clock.effect!.updateTiming({ duration });
      else clock = canvas.animate([{ opacity: 1 }, { opacity: 1 }], { duration, fill: "forwards" });
      lastT = -1;
    };

    const draw = (t: number) => {
      const s = scene!;
      const k = canvas.width / s.W;
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.clearRect(0, 0, s.W, s.H);
      const sq = s.cell * 0.92;

      ctx.globalAlpha = 0.22 * clamp01((t - (T.hold - 300)) / 300);
      ctx.fillStyle = fg;
      ctx.fillRect(0, s.floorY, s.W, 1.5);
      ctx.globalAlpha = 1;

      if (reduced) {
        const a = clamp01((t - T.hold) / 300);
        ctx.globalAlpha = 1 - a;
        s.paintText(ctx);
        ctx.globalAlpha = a;
        for (const p of s.particles) {
          if (p.gone) continue;
          ctx.fillStyle = p.col;
          ctx.fillRect(p.xs, p.ys, sq, sq);
        }
        ctx.globalAlpha = 1;
        return;
      }

      // Letters stay smooth until their own blast; their pixels take over on that same frame.
      s.letterTb.forEach((tb, i) => {
        if (t < tb) s.paintLetter(ctx, i);
      });

      for (const p of s.particles) {
        if (t < p.tb) continue;
        const sec = (t - p.tb) / 1000;
        let x: number;
        let y: number;
        let size = sq + (s.cell + 0.4 - sq) * (1 - clamp01((t - p.tb) / 200)); // starts solid so the grid has no seams, gap opens in flight
        if (p.ti && t >= p.ti) {
          if (p.gone) continue;
          const u = clamp01((t - p.ti) / p.roll);
          x = p.xi + (p.xs - p.xi) * ease(u);
          y = p.yi + (p.ys - p.yi) * u - p.hop * Math.sin(Math.PI * u);
        } else {
          x = p.x0 + (p.vx * (1 - Math.exp(-T.drag * sec))) / T.drag;
          y = p.y0 + p.vy * sec + 0.5 * s.g * sec * sec;
          if (p.gone) {
            const shrink = clamp01((p.ti - t) / 150);
            x += (size * (1 - shrink)) / 2;
            y += (size * (1 - shrink)) / 2;
            size *= shrink;
          }
        }
        ctx.fillStyle = p.col;
        if (sec < 0.03) {
          // Just after the swap the pixels still form the glyph: snap edges to whole device pixels so neighbours meet exactly.
          const l = Math.round(x * k);
          const tp = Math.round(y * k);
          ctx.fillRect(l / k, tp / k, (Math.round((x + s.cell) * k) - l) / k, (Math.round((y + s.cell) * k) - tp) / k);
        } else {
          ctx.fillRect(x, y, size, size);
        }
      }
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!scene || !clock || clock.currentTime == null) return;
      const t = Math.min(Number(clock.currentTime) * speed, total(scene));
      if (t === lastT) return;
      lastT = t;
      draw(t);
    };

    const ro = new ResizeObserver(layout);
    ro.observe(canvas);
    document.fonts.load(`900 ${size * 10}px ${fontFamily}`, text).then(() => {
      if (dead) return;
      layout();
      raf = requestAnimationFrame(tick);
    });
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      clock?.cancel();
    };
  }, [runKey, speed, reduced, text, size, cell, colors, fontFamily]);

  return (
    <div className="absolute inset-0" style={{ color: "var(--stage-fg)" }}>
      <span className="sr-only">{text}</span>
      <canvas ref={ref} aria-hidden className="size-full" />
    </div>
  );
}
