import type { Mark } from '../shared/api';
import { HALF_WIDTH, LENGTH, makeRng, type Pond, type Vec } from '../shared/pond';
import { buildSheet, INK, lens, PAPER, POST_X, POST_Y, RED, SHORELINE, type View } from './print';

export type RippleKind = 'skip' | 'sink' | 'rock' | 'pad' | 'shore';
export type Ripple = { x: number; y: number; born: number; size: number; kind?: RippleKind; dir?: number };

export type Scene = {
  pond: Pond;
  time: number; // seconds, for idle animation
  stone: { x: number; y: number; h: number; since?: number; dir?: number } | null; // in the air
  rest: { x: number; y: number; kind: 'sink' | 'pad' | 'shore'; born?: number } | null;
  trail: Vec[];
  ripples: Ripple[];
  aim: { path: Vec[]; power: number; angle: number } | null;
  marks: Mark[] | null;
  me: string | null;
  ready: boolean; // stone waiting on the shore
  contacts?: Vec[]; // where the stone touched the water
  marksAt?: number; // when the crowd was revealed
  release?: { angle: number; power: number; at: number } | null;
  dist?: number | null; // metres, shown on the measuring line
  coach?: boolean; // first view: show the gesture and name what is in the pond
  // On a narrow screen a slip covers the foot of the sheet: the picture moves
  // so that the landing sits in the window that is left (screen pixels).
  focus?: { top: number; bottom: number; kind: 'result' | 'gallery' } | null;
};

export const WIDE_QUERY = '(min-width: 620px) and (min-aspect-ratio: 5/4)';

export type Renderer = {
  resize: () => void;
  draw: (scene: Scene) => void;
  toWorld: (sx: number, sy: number) => Vec;
  scale: () => number;
};

type Options = { view?: 'full' | 'close' };
type Cam = { s: number; ox: number; oy: number };
type Disc = { x: number; y: number; r: number }; // metres

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const clamp01 = (n: number): number => clamp(n, 0, 1);
const easeOut = (t: number): number => 1 - (1 - t) ** 3;
const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const backOut = (t: number): number => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
const MONO = '"Geist Mono Variable", ui-monospace, monospace';

// A thrown stone is never round: a fixed, slightly lopsided outline.
const STONE = [1.14, 1.0, 0.86, 0.96, 1.1, 0.94, 0.8, 0.92];

export const createRenderer = (canvas: HTMLCanvasElement, options: Options = {}): Renderer => {
  const maybe = canvas.getContext('2d');
  if (!maybe) throw new Error('Canvas is not available');
  const ctx: CanvasRenderingContext2D = maybe;
  const close = options.view === 'close';
  let w = 0;
  let h = 0;
  let dpr = 1;
  let ui = 1;
  // The camera in use this frame.
  let s = 1; // pixels per metre
  let ox = 0;
  let oy = 0;
  let base: Cam = { s: 1, ox: 0, oy: 0 };
  let from: Cam = base;
  let target: Cam = base;
  let targetKey = '';
  let tweenAt = -9;
  let maskTop = 0;
  let baseSheet: HTMLCanvasElement | null = null;
  let baseSheetKey = '';
  let focusSheet: HTMLCanvasElement | null = null;
  let focusSheetKey = '';
  let closeBuoy: Vec | null = null;
  let spotKey = '';
  const spots = new Map<string, number>();
  let taken: Disc[] = [];
  let pebbles = new Map<string, number[]>();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wide = window.matchMedia(WIDE_QUERY);

  const layout = (): void => {
    if (close) {
      // A crop of the pond around the buoy, used as the poster picture.
      const cs = Math.max(w, h) / 46;
      const b = closeBuoy ?? { x: 0, y: 60 };
      // Keep the crop inside the banks so the picture is water edge to edge.
      const halfW = w / cs / 2;
      const room = HALF_WIDTH - 0.8 - halfW;
      const cx = room > 0 ? clamp(b.x, -room, room) : 0;
      base = { s: cs, ox: w * 0.5 - cx * cs, oy: Math.min(h * 0.4 + b.y * cs, (LENGTH - 0.8) * cs) };
      return;
    }
    const root = document.documentElement.style;
    if (wide.matches) {
      // Pond on the left, one broad column of type on the right, the two set as one block.
      const top = 18;
      // The shore is deep enough to take the stone at full pull.
      const bs = Math.max(1, Math.min((h - top - 14) / (LENGTH + 9.6), (w * 0.44) / (HALF_WIDTH * 2)));
      const bottom = Math.max(50, 9.6 * bs + 14);
      const pondW = HALF_WIDTH * 2 * bs;
      const reeds = 2.8 * bs;
      const gutter = reeds + clamp(w * 0.03, 20, 44);
      const margin = clamp(w * 0.03, 18, 44);
      const col = Math.max(240, Math.min(w - pondW - reeds - gutter - margin * 2, Math.max(320, h * 0.78)));
      const left = Math.max(margin, (w - (reeds + pondW + gutter + col)) / 2);
      base = { s: bs, ox: left + reeds + pondW / 2, oy: h - bottom };
      // On a tall window the type is enlarged as a whole; its measures are given in its own units.
      ui = clamp(h / 660, 1, 1.8);
      root.setProperty('--col-left', `${Math.round((left + reeds + pondW + gutter) / ui)}px`);
      root.setProperty('--col', `${Math.round(col / ui)}px`);
      root.setProperty('--shore', `${Math.round(bottom / ui)}px`);
    } else {
      const top = 62;
      const bottom = h < 560 ? 132 : 158; // a short window drops the second line of the instruction
      ui = 1;
      const bs = Math.max(1, Math.min((w - 24) / (HALF_WIDTH * 2), (h - top - bottom) / LENGTH));
      base = { s: bs, ox: w / 2, oy: h - bottom };
      root.setProperty('--shore', `${bottom}px`);
    }
    root.setProperty('--ui', ui.toFixed(3));
    root.setProperty('--pond-mid', `${Math.round(base.ox / ui)}px`);
    root.setProperty('--pond-top', `${Math.round((base.oy - LENGTH * base.s) / ui)}px`);
  };

  const resize = (): void => {
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    layout();
    targetKey = ''; // snap to the new layout
    baseSheetKey = '';
    focusSheetKey = '';
  };

  const X = (x: number): number => ox + x * s;
  const Y = (y: number): number => oy - y * s;
  const weight = (): number => Math.max(1.6, 0.3 * s); // the standard line of the key block

  // The poster crop leaves out anything the frame would slice through.
  const posterPond = (pond: Pond): Pond => {
    const x0 = (0 - base.ox) / base.s;
    const x1 = (w - base.ox) / base.s;
    const y0 = (base.oy - h) / base.s;
    const y1 = base.oy / base.s;
    const whole = (c: { x: number; y: number; r: number }): boolean => {
      const m = c.r + 1.4;
      const inside = c.x - m > x0 && c.x + m < x1 && c.y - m > y0 && c.y + m < y1;
      const outside = c.x + m < x0 || c.x - m > x1 || c.y + m < y0 || c.y - m > y1;
      return inside || outside;
    };
    return { ...pond, rocks: pond.rocks.filter(whole), pads: pond.pads.filter(whole) };
  };

  const viewOf = (cam: Cam): View => ({ w, h, s: cam.s, ox: cam.ox, oy: cam.oy, dpr });

  const ensureBase = (pond: Pond): HTMLCanvasElement => {
    const key = `${pond.day}:${w}:${h}:${dpr}:${base.s}:${base.ox}:${base.oy}`;
    if (!baseSheet || key !== baseSheetKey) {
      baseSheet = buildSheet(close ? posterPond(pond) : pond, viewOf(base), close);
      baseSheetKey = key;
    }
    return baseSheet;
  };

  const ensureFocus = (pond: Pond, cam: Cam): HTMLCanvasElement => {
    const key = `${pond.day}:${w}:${h}:${dpr}:${cam.s}:${cam.ox}:${cam.oy}`;
    if (!focusSheet || key !== focusSheetKey) {
      focusSheet = buildSheet(pond, viewOf(cam));
      focusSheetKey = key;
    }
    return focusSheet;
  };

  // Where the picture should sit for this scene.
  const wanted = (scene: Scene): { cam: Cam; key: string } => {
    const f = scene.focus;
    if (close || wide.matches || !f || !scene.rest) return { cam: base, key: 'base' };
    const b = scene.pond.buoy;
    const far = Math.hypot(scene.rest.x - b.x, scene.rest.y - b.y);
    const winH = Math.max(80, f.bottom - f.top);
    const winW = w - 24;
    let cx = b.x;
    let cy = b.y;
    let half = clamp(far + 5, 15, 34);
    let most = 1.9;
    if (f.kind === 'result') {
      cx = (b.x + scene.rest.x) / 2;
      cy = (b.y + scene.rest.y) / 2;
      half = Math.max(far / 2 + 6.5, 10.5);
      most = 2.6;
    }
    const cs = clamp(Math.min(winW, winH) / (2 * half), base.s, base.s * most);
    const pondW = HALF_WIDTH * 2 * cs;
    const cox = pondW <= w - 24 ? w / 2 : clamp(w / 2 - cx * cs, w - 12 - HALF_WIDTH * cs, 12 + HALF_WIDTH * cs);
    // Never pull the far bank down into the window, never lift the near bank above its foot.
    const coy = clamp(f.top + winH / 2 + cy * cs, f.bottom + SHORELINE * cs, f.top + LENGTH * cs);
    const cam = { s: cs, ox: Math.round(cox), oy: Math.round(coy) };
    return { cam, key: `${f.kind}:${f.top}:${f.bottom}:${cam.s.toFixed(3)}:${cam.ox}:${cam.oy}` };
  };

  const clipWater = (): void => {
    ctx.beginPath();
    ctx.rect(X(-HALF_WIDTH), Y(LENGTH), HALF_WIDTH * 2 * s, (LENGTH - SHORELINE) * s);
    ctx.clip();
  };

  // --- Placing labels where there is room ------------------------------------

  const discsOf = (scene: Scene): Disc[] => [
    ...scene.pond.rocks.map((c) => ({ x: c.x, y: c.y, r: c.r + 0.4 })),
    ...scene.pond.pads.map((c) => ({ x: c.x, y: c.y, r: c.r + 0.4 })),
    { x: scene.pond.buoy.x, y: scene.pond.buoy.y, r: 1.8 },
  ];

  // Chooses a direction from an anchor for a label of the given half size (pixels),
  // judged in the picture as it will finally sit. Remembered until the scene changes.
  const spot = (id: string, anchor: Vec, reach: number, halfW: number, halfH: number, avoid: Disc[], scene: Scene, prefer?: number): Vec => {
    const t = target;
    let angle = spots.get(id);
    if (angle === undefined) {
      const ax = t.ox + anchor.x * t.s;
      const ay = t.oy - anchor.y * t.s;
      const top = Math.max(t.oy - LENGTH * t.s + 5, (scene.focus && targetKey !== 'base' ? scene.focus.top : 0) + 5);
      const bottom = Math.min(t.oy - 5 * t.s, scene.focus && targetKey !== 'base' ? scene.focus.bottom - 4 : h);
      const left = Math.max(4, t.ox - HALF_WIDTH * t.s + 5);
      const right = Math.min(w - 4, t.ox + HALF_WIDTH * t.s - 5);
      let best = -Infinity;
      angle = -Math.PI / 2;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const cx = ax + Math.cos(a) * (reach + halfW * Math.abs(Math.cos(a)));
        const cy = ay + Math.sin(a) * (reach + halfH * Math.abs(Math.sin(a)));
        let score = 0;
        if (cx - halfW < left || cx + halfW > right || cy - halfH < top || cy + halfH > bottom) score -= 1000;
        let room = 60;
        for (const d of [...avoid, ...taken]) {
          const dx = Math.max(Math.abs(t.ox + d.x * t.s - cx) - halfW, 0);
          const dy = Math.max(Math.abs(t.oy - d.y * t.s - cy) - halfH, 0);
          room = Math.min(room, Math.hypot(dx, dy) - d.r * t.s);
        }
        score += Math.min(room, 26);
        if (prefer !== undefined) score += Math.cos(a - prefer) * 5;
        if (score > best) {
          best = score;
          angle = a;
        }
      }
      spots.set(id, angle);
    }
    const px = X(anchor.x) + Math.cos(angle) * (reach + halfW * Math.abs(Math.cos(angle)));
    const py = Y(anchor.y) + Math.sin(angle) * (reach + halfH * Math.abs(Math.sin(angle)));
    // Later labels keep clear of this one.
    taken.push({ x: (px - ox) / s, y: (oy - py) / s, r: Math.max(halfW, halfH) / s });
    return { x: px, y: py };
  };

  const chipFont = (big = false): number => (big ? clamp(2.4 * s, 12.5, 16 * ui) : clamp(1.9 * s, 10.5, 13 * ui));

  const chipSize = (text: string, big = false): { hw: number; hh: number } => {
    const size = chipFont(big);
    ctx.font = `700 ${size}px ${MONO}`;
    return { hw: (ctx.measureText(text).width + size * 0.9) / 2, hh: size * 0.78 };
  };

  // A slip of paper with a key line, or a block of ink with the letters knocked out.
  const chip = (text: string, x: number, y: number, style: 'paper' | 'ink' | 'bare', big = false): void => {
    const size = chipFont(big);
    const { hw, hh } = chipSize(text, big);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = clamp(x, hw + 4, w - hw - 4);
    ctx.fillStyle = style === 'ink' ? INK : PAPER;
    ctx.fillRect(cx - hw, y - hh, hw * 2, hh * 2);
    if (style === 'paper') {
      ctx.strokeStyle = INK;
      ctx.lineWidth = big ? 2 : 1.5;
      ctx.strokeRect(cx - hw, y - hh, hw * 2, hh * 2);
    }
    ctx.fillStyle = style === 'ink' ? PAPER : INK;
    ctx.fillText(text, cx, y + size * 0.06);
  };

  const leader = (x0: number, y0: number, x1: number, y1: number): void => {
    ctx.lineCap = 'butt';
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = weight() * 0.8 + 3;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = weight() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };

  // --- Things on the water -----------------------------------------------------

  // Wind: a few small arrows sliding over the water in the direction it blows.
  const drawWind = (scene: Scene): void => {
    const rng = makeRng(`streaks:${scene.pond.day}`);
    const wind = scene.pond.wind;
    const force = Math.hypot(wind.x, wind.y);
    const dirX = wind.x / (force || 1);
    const dirY = wind.y / (force || 1);
    const drift = reduced ? 0 : scene.time * (1.4 + force * 2);
    const wrap = (v: number, lo: number, span: number): number => lo + ((((v - lo) % span) + span) % span);
    const blockers = [...scene.pond.rocks, ...scene.pond.pads, { ...scene.pond.buoy, r: 5 }];
    const ux = dirX * s;
    const uy = -dirY * s;
    for (let i = 0; i < 7; i++) {
      const bx = rng() * 72 - 36;
      const by = rng() * 96 + 4;
      const len = 3 + rng() * 1.6 + force * 0.7;
      const px = wrap(bx + dirX * drift, -36, 72);
      const py = wrap(by + dirY * drift, 6, 92);
      const mx = px + (dirX * len) / 2;
      const my = py + (dirY * len) / 2;
      if (Math.abs(mx) > HALF_WIDTH - len / 2 - 2.5 || blockers.some((c) => Math.hypot(c.x - mx, c.y - my) < c.r + len / 2 + 0.8)) continue;
      const hx = X(px + dirX * len);
      const hy = Y(py + dirY * len);
      const arrow = (grow: number): void => {
        lens(ctx, X(px), Y(py), hx, hy, 0.24 * s + grow);
        ctx.beginPath();
        ctx.moveTo(hx + ux * (0.75 + grow / s), hy + uy * (0.75 + grow / s));
        ctx.lineTo(hx - ux * 0.9 - uy * (0.72 + grow / s) - ux * (grow / s), hy - uy * 0.9 + ux * (0.72 + grow / s) - uy * (grow / s));
        ctx.lineTo(hx - ux * 0.9 + uy * (0.72 + grow / s) - ux * (grow / s), hy - uy * 0.9 - ux * (0.72 + grow / s) - uy * (grow / s));
        ctx.closePath();
        ctx.fill();
      };
      ctx.fillStyle = PAPER;
      arrow(Math.max(1.6, 0.34 * s));
      ctx.fillStyle = INK;
      arrow(0);
    }
  };

  const drawBuoy = (scene: Scene, pulse: boolean): void => {
    const b = scene.pond.buoy;
    const cx = X(b.x);
    const cy = Y(b.y);
    const bob = reduced || !pulse ? 0 : Math.sin(scene.time * 2) * 0.04;
    const r = 1.4 * s * (1 + bob);
    const slip = Math.max(1, 0.22 * s);
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.arc(cx, cy, r + Math.max(1.5, 0.3 * s), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(cx + slip, cy + slip * 0.6, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.arc(cx + slip, cy + slip * 0.6, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(cx + slip, cy + slip * 0.6, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = weight() * 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  };

  // Ripples are cut, not drawn: a few bold broken arcs that open out and break up.
  const drawRipples = (scene: Scene): void => {
    ctx.save();
    clipWater();
    ctx.lineCap = 'butt';
    const line = weight();
    for (const ripple of scene.ripples) {
      const age = scene.time - ripple.born;
      if (age < 0) continue;
      const kind = ripple.kind ?? 'skip';
      const cx = X(ripple.x);
      const cy = Y(ripple.y);

      if (kind === 'skip' || kind === 'sink' || kind === 'pad') {
        const life = kind === 'sink' ? 2.4 : 1.5;
        const count = kind === 'pad' ? 1 : 2;
        const pieces = kind === 'sink' ? 4 : 3;
        for (let ring = 0; ring < count; ring++) {
          const a = age - ring * 0.17;
          if (a <= 0 || a >= life) continue;
          const k = a / life;
          const radius = ((kind === 'sink' ? 2.5 : 0.9) + easeOut(k) * (3.6 * ripple.size + 0.6)) * s;
          // A ring never thins to a hairline: its pieces shorten until nothing is left.
          const left = 1 - k;
          const span = ((Math.PI * 2) / pieces) * 0.82 * left ** 0.85;
          if (span * radius < line * 1.5) continue;
          if (left > 0.4) {
            ctx.strokeStyle = PAPER;
            ctx.lineWidth = line * 2.6;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.strokeStyle = INK;
          ctx.lineWidth = line * (k < 0.8 ? 1 : 0.8);
          const turn = ring * 0.9 + ripple.x * 0.7 + ripple.y * 0.3;
          for (let p = 0; p < pieces; p++) {
            const mid = turn + (p / pieces) * Math.PI * 2;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, mid - span / 2, mid + span / 2);
            ctx.stroke();
          }
        }
      }

      // Spray: short bold ticks thrown out at the moment of contact.
      const burst = kind === 'sink' ? 0.46 : 0.3;
      if (age < burst) {
        const k = age / burst;
        const dir = ripple.dir ?? -Math.PI / 2;
        const ticks = kind === 'sink' ? 9 : kind === 'skip' ? 5 : 6;
        const fan = kind === 'skip' ? 1.9 : Math.PI * 2;
        const reach = (kind === 'sink' ? 2.8 : 2) * ripple.size + 0.9;
        ctx.strokeStyle = INK;
        ctx.lineWidth = Math.max(1.2, (1 - k * 0.7) * line);
        for (let i = 0; i < ticks; i++) {
          const a = dir + (i / (fan > 6 ? ticks : ticks - 1) - (fan > 6 ? 0 : 0.5)) * fan;
          const r0 = (1 + easeOut(k) * reach) * s;
          const r1 = r0 + (1 - k) * 1.3 * s;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  };

  const blob = (radius: number, shape: number[], squat = 0.84): void => {
    const n = shape.length;
    const at = (i: number): Vec => {
      const a = (i / n) * Math.PI * 2;
      const r = radius * (shape[((i % n) + n) % n] ?? 1);
      return { x: Math.cos(a) * r, y: Math.sin(a) * r * squat };
    };
    ctx.beginPath();
    const first = at(0);
    const second = at(1);
    ctx.moveTo((first.x + second.x) / 2, (first.y + second.y) / 2);
    for (let i = 1; i <= n; i++) {
      const p = at(i);
      const q = at(i + 1);
      ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
    }
    ctx.closePath();
  };

  // Your stone: the only other thing on the sheet printed in vermilion.
  // The red is pulled a touch out of register with its key line.
  const drawStone = (px: number, py: number, radius: number, turn = -0.3, squashX = 1, squashY = 1, key: string = INK): void => {
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(squashX, squashY);
    ctx.rotate(turn);
    const slip = Math.max(0.9, radius * 0.14);
    if (key === INK) {
      ctx.fillStyle = PAPER;
      blob(radius + Math.max(1.5, radius * 0.22), STONE);
      ctx.fill();
    }
    ctx.save();
    ctx.rotate(-turn);
    ctx.translate(slip, slip * 0.6);
    ctx.rotate(turn);
    ctx.fillStyle = RED;
    blob(radius, STONE);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = PAPER;
    lens(ctx, -radius * 0.6, -radius * 0.2, radius * 0.3, -radius * 0.44, radius * 0.15, -radius * 0.1);
    ctx.strokeStyle = key;
    ctx.lineWidth = Math.max(1.5, radius * 0.2);
    ctx.lineJoin = 'round';
    blob(radius, STONE);
    ctx.stroke();
    ctx.restore();
  };

  const stoneR = (): number => Math.max(9, 1.6 * s);

  const drawTrail = (scene: Scene): void => {
    if (scene.trail.length > 1) {
      ctx.fillStyle = INK;
      const r = Math.max(1.3, 0.22 * s);
      for (let i = 1; i < scene.trail.length; i++) {
        const p = scene.trail[i];
        if (!p || p.y < 4.6) continue;
        ctx.beginPath();
        ctx.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (scene.contacts) {
      for (const p of scene.contacts) {
        ctx.fillStyle = PAPER;
        ctx.beginPath();
        ctx.arc(X(p.x), Y(p.y), 0.95 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = weight() * 0.9;
        ctx.beginPath();
        ctx.arc(X(p.x), Y(p.y), 0.66 * s, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  };

  // --- The sling ---------------------------------------------------------------

  const band = (bx: number, by: number, thickness: number): void => {
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(X(-POST_X), Y(POST_Y));
    ctx.lineTo(X(bx), Y(by));
    ctx.lineTo(X(POST_X), Y(POST_Y));
    ctx.stroke();
  };

  const chevron = (cy: number, half: number, thickness: number): void => {
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    ctx.moveTo(X(-half), Y(cy + half * 0.55));
    ctx.lineTo(X(0), Y(cy - half * 0.55));
    ctx.lineTo(X(half), Y(cy + half * 0.55));
    ctx.stroke();
  };

  const drawAim = (scene: Scene): void => {
    const aim = scene.aim;
    if (!aim) return;
    const back = 2 + aim.power * 5.5;
    const strain = aim.power > 0.88 && !reduced ? Math.sin(scene.time * 64) * (aim.power - 0.88) * 1.3 : 0;
    const bx = -Math.sin(aim.angle) * back + strain;
    const by = -Math.cos(aim.angle) * back;

    // First hop only: the rest is yours to judge.
    const steps = aim.path.length;
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass === 0 ? PAPER : INK;
      aim.path.forEach((p, i) => {
        if (i === 0 || i === steps - 1) return;
        const r = Math.max(2.6, (0.36 + (i / steps) * 0.36) * s) + (pass === 0 ? Math.max(1.8, 0.34 * s) : 0);
        ctx.beginPath();
        ctx.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    const last = aim.path[steps - 1];
    if (last) {
      const lx = X(last.x);
      const ly = Y(last.y);
      const r = Math.max(8, 1.9 * s);
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      ctx.arc(lx, ly, r + weight() * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = weight() * 1.25;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(lx + Math.cos(a) * r * 0.62, ly + Math.sin(a) * r * 0.62);
        ctx.lineTo(lx + Math.cos(a) * r * 1.38, ly + Math.sin(a) * r * 1.38);
        ctx.stroke();
      }
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(lx, ly, Math.max(1.8, 0.36 * s), 0, Math.PI * 2);
      ctx.fill();
    }

    // The sling stretches thinner the further it is pulled.
    band(bx, by, Math.max(2.2, (0.72 - aim.power * 0.3) * s));
    // The stone squeezes in the pouch as the pull grows.
    drawStone(X(bx), Y(by), stoneR() * 1.2, -aim.angle, 1 - aim.power * 0.12, 1 + aim.power * 0.14, PAPER);
  };

  const drawReady = (scene: Scene): void => {
    band(0, 0, Math.max(2.2, 0.62 * s));
    const thin = Math.max(1.6, 0.34 * s);
    if (scene.coach && !reduced) {
      // A ghost of the gesture: the stone drawn back with an arrow under it, held, gone.
      const loop = (scene.time % 2.8) / 2.8;
      if (loop < 0.66) {
        const pull = easeOut(clamp01(loop / 0.44)) * 4.3;
        band(0, -pull, Math.max(1.2, 0.26 * s));
        ctx.strokeStyle = PAPER;
        ctx.lineWidth = Math.max(1.6, 0.3 * s);
        ctx.setLineDash([Math.max(3, 0.7 * s), Math.max(2.5, 0.55 * s)]);
        ctx.beginPath();
        ctx.arc(X(0), Y(-pull), stoneR() * 1.15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        chevron(-pull - 3.3, 1.5, thin * 1.6);
      }
    } else {
      const lit = reduced ? -1 : Math.floor((scene.time * 2.4) % 4);
      [-3.8, -5.3].forEach((cy, i) => chevron(cy, 1.5, i === lit ? thin * 1.9 : thin));
    }
    const breathe = reduced ? 0 : Math.sin(scene.time * 2.6) * 0.04;
    drawStone(X(0), Y(0), stoneR() * 1.25 * (1 + breathe), -0.3, 1, 1, PAPER);
  };

  const drawRelease = (scene: Scene): void => {
    const release = scene.release;
    if (!release) return;
    const age = scene.time - release.at;
    if (age < 0 || age > 0.5) return;
    const back = 2 + release.power * 5.5;
    const swing = reduced ? 0 : Math.cos(age * 34) * Math.exp(-age * 9) * back * 0.55;
    band(Math.sin(release.angle) * -swing, 0.4 + Math.cos(release.angle) * -swing, Math.max(2.2, 0.6 * s));
  };

  // --- Labels on the sheet -----------------------------------------------------

  const drawRangeLabels = (scene: Scene): void => {
    if (close) return;
    const b = scene.pond.buoy;
    const avoid = discsOf(scene).slice(0, -1);
    if (scene.rest) {
      // Keep off the measuring line.
      for (let i = 0; i <= 6; i++) avoid.push({ x: b.x + ((scene.rest.x - b.x) * i) / 6, y: b.y + ((scene.rest.y - b.y) * i) / 6, r: 1.6 });
    }
    for (const radius of [5, 10]) {
      const text = `${radius} m`;
      const { hw, hh } = chipSize(text);
      const here = avoid.map((d) => ({ ...d }));
      // Along the ring itself: try directions, the label sits on the line.
      const id = `range:${radius}`;
      let angle = spots.get(id);
      if (angle === undefined) {
        const t = target;
        let best = -Infinity;
        angle = Math.PI / 2;
        const home = Math.atan2(b.y, -b.x); // screen direction away from the thrower's line
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          const wx = b.x + Math.cos(a) * radius;
          const wy = b.y - Math.sin(a) * radius;
          let score = Math.cos(a - Math.PI / 2) * 3 - Math.abs(Math.cos(a - home)) * 2;
          // The whole chip stays on the water, clear of the bank line.
          if (Math.abs(wx) + hw / t.s > HALF_WIDTH - 3.4 || Math.abs(wx) > HALF_WIDTH - 3.5 || wy > LENGTH - 2.5 || wy < 6) score -= 1000;
          const top = scene.focus && targetKey !== 'base' ? scene.focus.top : 0;
          const bottom = scene.focus && targetKey !== 'base' ? scene.focus.bottom : h;
          const sy = t.oy - wy * t.s;
          if (sy - hh < top + 4 || sy + hh > bottom - 4) score -= 500;
          let room = 40;
          for (const d of [...here, ...taken]) room = Math.min(room, (Math.hypot(d.x - wx, d.y - wy) - d.r) * t.s - hw);
          score += Math.min(room, 18);
          if (score > best) {
            best = score;
            angle = a;
          }
        }
        spots.set(id, angle);
      }
      const px = X(b.x + Math.cos(angle) * radius);
      const py = Y(b.y - Math.sin(angle) * radius);
      taken.push({ x: (px - ox) / s, y: (oy - py) / s, r: hw / s });
      chip(text, px, py, 'bare');
    }
  };

  // First view: the three things in the pond are named where they stand.
  const drawCoach = (scene: Scene): void => {
    const b = scene.pond.buoy;
    const discs = discsOf(scene);
    const nearLine = (c: Vec): number => {
      // Distance from the straight line between the thrower and the buoy.
      const len = Math.hypot(b.x, b.y) || 1;
      const along = clamp((c.x * b.x + c.y * b.y) / (len * len), 0, 1);
      return Math.hypot(c.x - b.x * along, c.y - b.y * along);
    };
    const pick = <T extends Vec>(list: T[]): T | undefined => [...list].sort((p, q) => nearLine(p) - nearLine(q))[0];
    const notes: { text: string; at: Vec; r: number }[] = [{ text: 'AIM HERE', at: b, r: 4.2 }];
    const pad = pick(scene.pond.pads);
    if (pad) notes.push({ text: 'PAD CATCHES', at: pad, r: pad.r + 0.5 });
    const rock = pick(scene.pond.rocks);
    if (rock) notes.push({ text: 'ROCK KICKS', at: rock, r: rock.r + 0.5 });
    for (const note of notes) {
      const { hw, hh } = chipSize(note.text);
      const reach = note.r * s + 10;
      const at = spot(`coach:${note.text}`, note.at, reach, hw, hh, discs, scene, -Math.PI / 2);
      const dx = at.x - X(note.at.x);
      const dy = at.y - Y(note.at.y);
      const len = Math.hypot(dx, dy) || 1;
      leader(X(note.at.x) + (dx / len) * (note.r * s - 2), Y(note.at.y) + (dy / len) * (note.r * s - 2), at.x, at.y);
      chip(note.text, at.x, at.y, 'paper');
    }
  };

  // --- Everyone's stones --------------------------------------------------------

  const pebbleOf = (name: string): number[] => {
    let shape = pebbles.get(name);
    if (!shape) {
      const rng = makeRng(`pebble:${name}`);
      shape = Array.from({ length: 6 }, () => 0.78 + rng() * 0.44);
      shape.push(rng() * Math.PI); // how it lies
      pebbles.set(name, shape);
    }
    return shape;
  };

  const pebble = (cx: number, cy: number, r: number, shape: number[]): void => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(shape[6] ?? 0);
    blob(r, shape.slice(0, 6), 0.86);
    ctx.restore();
  };

  // One pebble each. Closer than you: solid ink. Further out: an outline that
  // gets smaller with distance. The podium is larger and numbered.
  const drawMarks = (scene: Scene): void => {
    const marks = scene.marks;
    if (!marks) return;
    const age = scene.marksAt === undefined ? 9 : scene.time - scene.marksAt;
    const total = marks.length;
    const mine = scene.rest && scene.dist !== undefined && scene.dist !== null ? scene.dist : null;
    const b = scene.pond.buoy;
    ctx.save();
    clipWater();
    if (mine !== null) {
      // Your own distance swept round the buoy: every stone inside it beat you.
      const radius = mine * s;
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = weight() * 2.6;
      ctx.beginPath();
      ctx.arc(X(b.x), Y(b.y), radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = weight() * 1.1;
      ctx.beginPath();
      ctx.arc(X(b.x), Y(b.y), radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    const unit = Math.max(4.2, 0.95 * s);
    const edge = Math.max(1.3, 0.24 * s);
    // Far stones first, so the near ones sit on top.
    for (let i = total - 1; i >= 0; i--) {
      const mark = marks[i];
      if (!mark || mark.name === scene.me) continue;
      const delay = (1 - i / Math.max(1, total)) * 0.3;
      const k = reduced ? 1 : clamp01((age - delay) / 0.16);
      if (k <= 0) continue;
      const podium = i < 3;
      const inside = mine === null || mark.dist <= mine;
      const r = unit * (podium ? 1.3 : 1.02 - 0.42 * clamp01(mark.dist / 50)) * backOut(k);
      const cx = clamp(X(mark.x), X(-HALF_WIDTH) + r + 3, X(HALF_WIDTH) - r - 3);
      const cy = clamp(Y(mark.y), Y(LENGTH) + r + 3, Y(0.6));
      const shape = pebbleOf(mark.name);
      ctx.lineJoin = 'round';
      if (inside) {
        ctx.strokeStyle = PAPER;
        ctx.lineWidth = edge * 2;
        pebble(cx, cy, r, shape);
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.fill();
      } else {
        ctx.fillStyle = PAPER;
        ctx.strokeStyle = INK;
        ctx.lineWidth = edge;
        pebble(cx, cy, r, shape);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
    // The podium gets numbered, each number on a short lead. The places are
    // settled at once so that other labels keep clear; the numbers follow the stones.
    const shown = age >= 0.36 || reduced;
    const avoid: Disc[] = [...marks.map((m) => ({ x: m.x, y: m.y, r: 1.1 })), { x: b.x, y: b.y, r: 2 }];
    if (scene.rest) avoid.push({ x: scene.rest.x, y: scene.rest.y, r: 3 });
    for (let i = 0; i < Math.min(3, total); i++) {
      const mark = marks[i];
      if (!mark || mark.name === scene.me) continue;
      const text = String(i + 1);
      const { hw, hh } = chipSize(text, true);
      const out = Math.atan2(-(mark.y - b.y), mark.x - b.x);
      const at = spot(`podium:${i}`, mark, unit * 1.3 + 9, hw, hh, avoid.filter((d) => d.x !== mark.x || d.y !== mark.y), scene, out);
      if (!shown) continue;
      leader(X(mark.x), Y(mark.y), at.x, at.y);
      ctx.fillStyle = INK;
      pebble(X(mark.x), Y(mark.y), unit * 1.3, pebbleOf(mark.name));
      ctx.fill();
      chip(text, at.x, at.y, 'ink', true);
    }
  };

  const drawRest = (scene: Scene): void => {
    const rest = scene.rest;
    if (!rest) return;
    const b = scene.pond.buoy;
    const age = rest.born === undefined || reduced ? 9 : scene.time - rest.born;
    const rx = X(rest.x);
    const ry = Y(rest.y);
    const line = weight();

    // The measuring line is drawn out after a held beat: a tape with a tick every metre.
    const drawn = easeOut(clamp01((age - 0.8) / 0.5));
    const dx = X(b.x) - rx;
    const dy = Y(b.y) - ry;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    if (drawn > 0) {
      const reach = Math.max(0, len - 1.4 * s) * drawn;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = line * 3.2;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + ux * reach, ry + uy * reach);
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = line * 1.2;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + ux * reach, ry + uy * reach);
      ctx.stroke();
      const every = s >= 4.4 ? 1 : 5;
      ctx.lineWidth = Math.max(1.2, line * 0.7);
      for (let m = every; m * s < reach; m += every) {
        const tick = (m % 5 === 0 ? 0.95 : 0.5) * s;
        const tx = rx + ux * (len - m * s);
        const ty = ry + uy * (len - m * s);
        if (len - m * s > reach || len - m * s < 1.9 * s) continue;
        ctx.beginPath();
        ctx.moveTo(tx - uy * tick, ty + ux * tick);
        ctx.lineTo(tx + uy * tick, ty - ux * tick);
        ctx.stroke();
      }
    }

    const mark = Math.max(7, 1.75 * s);
    if (rest.kind === 'sink') {
      const plunge = clamp01(age / 0.5);
      if (plunge < 1) {
        // Going under: the stone tips over and shrinks into its own ring.
        ctx.fillStyle = PAPER;
        ctx.beginPath();
        ctx.arc(rx, ry, mark * (0.6 + plunge * 0.6), 0, Math.PI * 2);
        ctx.fill();
        drawStone(rx, ry, (1 - easeOut(plunge) * 0.6) * stoneR(), -0.3 + plunge * 2.4, 1, 1 - plunge * 0.3);
      } else {
        const settle = reduced ? 1 : 1 + Math.exp(-(age - 0.5) * 8) * Math.cos((age - 0.5) * 22) * 0.22;
        ctx.fillStyle = PAPER;
        ctx.beginPath();
        ctx.arc(rx, ry, mark * settle + line, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = line * 1.1;
        ctx.beginPath();
        ctx.arc(rx, ry, mark * settle, 0, Math.PI * 2);
        ctx.stroke();
        drawStone(rx, ry, mark * 0.56, -0.3, 1, 1, RED);
      }
    } else {
      const settle = reduced ? 1 : 1 + Math.exp(-age * 9) * Math.cos(age * 30) * 0.3;
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = line * 2.8;
      ctx.beginPath();
      ctx.arc(rx, ry, mark * 1.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = line * 1.1;
      ctx.beginPath();
      ctx.arc(rx, ry, mark * 1.1, 0, Math.PI * 2);
      ctx.stroke();
      drawStone(rx, ry, stoneR() * 0.74, -0.3, settle, 2 - settle);
    }

    if (close) return;
    const avoid = discsOf(scene);
    if (scene.marks) {
      const text = 'YOU';
      const { hw, hh } = chipSize(text, true);
      const out = Math.atan2(-(rest.y - b.y), rest.x - b.x);
      const crowd = scene.marks.filter((m) => m.name !== scene.me).map((m) => ({ x: m.x, y: m.y, r: 1 }));
      const at = spot('you', rest, mark * 1.1 + 10, hw, hh, [...avoid, ...crowd], scene, out);
      const lx = at.x - rx;
      const ly = at.y - ry;
      const ll = Math.hypot(lx, ly) || 1;
      leader(rx + (lx / ll) * mark * 1.1, ry + (ly / ll) * mark * 1.1, at.x, at.y);
      chip(text, at.x, at.y, 'paper', true);
    } else if (drawn >= 1 && scene.dist !== undefined && scene.dist !== null) {
      const text = `${scene.dist.toFixed(2)} m`;
      const { hw, hh } = chipSize(text, true);
      // Beside the middle of the tape, on whichever side has room.
      const mid = { x: (rest.x + b.x) / 2, y: (rest.y + b.y) / 2 };
      for (let i = 0; i <= 8; i++) avoid.push({ x: rest.x + ((b.x - rest.x) * i) / 8, y: rest.y + ((b.y - rest.y) * i) / 8, r: i === 0 || i === 8 ? 2.4 : 0.9 });
      const at = spot('dist', len > 9 * s ? mid : rest, len > 9 * s ? 6 : mark + 8, hw, hh, avoid, scene, Math.atan2(ux, -uy));
      chip(text, at.x, at.y, 'paper', true);
    }
  };

  const drawFlying = (scene: Scene): void => {
    if (!scene.stone) return;
    const { x, y, h: height } = scene.stone;
    const since = scene.stone.since ?? 1;
    const dir = scene.stone.dir ?? 0;
    const radius = stoneR() * (1 + height * 0.13);
    // A hard cut shadow, thrown further from the stone the higher it flies.
    const lift = height * s * 1.2;
    if (y > 3.6) {
      ctx.fillStyle = INK;
      ctx.save();
      ctx.translate(X(x) + lift * 0.35 + radius * 0.25, Y(y) + lift * 0.1 + radius * 0.4);
      blob(stoneR() * Math.max(0.55, 0.92 - height * 0.05), STONE, 0.6);
      ctx.fill();
      ctx.restore();
    }
    // Flat on contact, long in the air.
    const hit = reduced ? 0 : Math.exp(-since * 26);
    const stretch = reduced ? 0 : Math.min(0.14, height * 0.035);
    ctx.save();
    ctx.translate(X(x), Y(y) - lift);
    ctx.rotate(dir);
    ctx.scale(1 - hit * 0.24 + stretch, 1 + hit * 0.36 - stretch * 0.4);
    ctx.rotate(-dir);
    drawStone(0, 0, radius, reduced ? -0.3 : scene.time * 9);
    ctx.restore();
  };

  // --- One frame ------------------------------------------------------------------

  const draw = (scene: Scene): void => {
    if (close && (!closeBuoy || closeBuoy.x !== scene.pond.buoy.x || closeBuoy.y !== scene.pond.buoy.y)) {
      closeBuoy = scene.pond.buoy;
      layout();
      targetKey = '';
    }
    const want = wanted(scene);
    if (want.key !== targetKey) {
      const snap = targetKey === '' || reduced;
      from = snap ? want.cam : { s, ox, oy };
      target = want.cam;
      targetKey = want.key;
      tweenAt = snap ? -9 : scene.time;
    }
    const k = easeInOut(clamp01((scene.time - tweenAt) / 0.8));
    s = from.s + (target.s - from.s) * k;
    ox = from.ox + (target.ox - from.ox) * k;
    oy = from.oy + (target.oy - from.oy) * k;
    if (scene.focus) maskTop = scene.focus.top;

    const key = `${targetKey}:${scene.pond.day}:${w}:${h}:${scene.rest?.x ?? ''}:${scene.rest?.y ?? ''}:${scene.marks ? 1 : 0}`;
    if (key !== spotKey) {
      spotKey = key;
      spots.clear();
      if (pebbles.size > 400) pebbles = new Map();
    }
    taken = [];

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const moved = targetKey !== 'base' || k < 1;
    if (!moved) {
      ctx.drawImage(ensureBase(scene.pond), 0, 0, w, h);
    } else if (k >= 1) {
      ctx.drawImage(ensureFocus(scene.pond, target), 0, 0, w, h);
    } else {
      // In between, the full sheet is slid and scaled; the sharp one follows when it stops.
      const zoom = s / base.s;
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(ensureBase(scene.pond), ox - base.ox * zoom, oy - base.oy * zoom, w * zoom, h * zoom);
    }

    // A knock through the whole sheet on every contact.
    let shake = 0;
    if (!reduced) {
      for (const ripple of scene.ripples) {
        const age = scene.time - ripple.born;
        if (age >= 0 && age < 0.16) shake = Math.max(shake, (1 - age / 0.16) * Math.min(2.6, 1 + ripple.size));
      }
    }
    ctx.save();
    if (shake > 0) ctx.translate(Math.sin(scene.time * 90) * shake * 0.6, Math.cos(scene.time * 70) * shake);

    const quiet = Boolean(scene.rest && !scene.rest.born) || Boolean(scene.marks);
    if (!quiet && !close) {
      ctx.save();
      clipWater();
      drawWind(scene);
      ctx.restore();
    }
    drawBuoy(scene, !scene.rest && !scene.marks);
    drawRipples(scene);
    drawTrail(scene);
    drawMarks(scene);
    drawRest(scene);
    if (scene.rest || scene.marks) drawBuoy(scene, false);
    if (scene.ready && !scene.aim && scene.coach && !close && s >= 3.6) drawCoach(scene);
    drawRangeLabels(scene);
    drawRelease(scene);
    drawAim(scene);
    if (scene.ready && !scene.aim) drawReady(scene);
    drawFlying(scene);
    ctx.restore();

    if (moved && !close) {
      // The picture slides under the masthead: keep that strip clean paper.
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, w, maskTop);
      ctx.fillStyle = INK;
      ctx.fillRect(0, maskTop - 2, w, 2);
      // And the slip sits on the same block of ink the thrower stood on.
      if (scene.focus) {
        const edge = makeRng('slab');
        const top = scene.focus.bottom;
        const rise = easeOut(k);
        ctx.beginPath();
        ctx.moveTo(-2, h + 2);
        for (let x = -2; x <= w + 26; x += 26) ctx.lineTo(x, top + (1 - rise) * (h - top) + (edge() - 0.5) * 4);
        ctx.lineTo(w + 2, h + 2);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  resize();
  return {
    resize,
    draw,
    toWorld: (sx, sy) => ({ x: (sx - ox) / s, y: (oy - sy) / s }),
    scale: () => s,
  };
};
