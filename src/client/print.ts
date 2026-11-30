// The printed pond: everything that does not move is pulled once onto an
// offscreen sheet, the way a two-colour screen print is built up.
//   paper    warm off-white, left bare wherever nothing is printed
//   block 1  indigo: water cut as long horizontal gouges that swell at the
//            banks and bend round whatever stands in the pond, plus the key
//            shapes (banks, rocks, reeds, pad veins, the thrower's shore)
//   block 2  vermilion, kept for the buoy and your own stone (drawn live)
import { HALF_WIDTH, LENGTH, makeRng, type Circle, type Pond, type Vec } from '../shared/pond';

export const INK = '#1b2362';
export const PAPER = '#f1e9d8';
export const RED = '#df4320';

export const SHORELINE = -1.8; // the water runs a little past the thrower's feet
export const POST_X = 5.3; // the two pegs the sling is tied to
export const POST_Y = 0.7;

// The spit of bank the thrower stands on, cut with a few straight strokes.
export const MOUND: Vec[] = [
  { x: -10.4, y: SHORELINE - 0.4 },
  { x: -7.6, y: 1.5 },
  { x: -4.7, y: 3.3 },
  { x: -1.1, y: 4.1 },
  { x: 2.7, y: 3.8 },
  { x: 5.6, y: 2.9 },
  { x: 7.9, y: 1.1 },
  { x: 10.4, y: SHORELINE - 0.4 },
];

export type View = {
  w: number;
  h: number;
  s: number; // pixels per metre
  ox: number;
  oy: number;
  dpr: number;
};

type G = CanvasRenderingContext2D;

// A gouge mark: pointed at both ends, fattest in the middle.
export const lens = (g: G, x0: number, y0: number, x1: number, y1: number, width: number, bend = 0): void => {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = -(y1 - y0) / len;
  const ny = (x1 - x0) / len;
  g.beginPath();
  g.moveTo(x0, y0);
  g.quadraticCurveTo(mx + nx * (bend + width), my + ny * (bend + width), x1, y1);
  g.quadraticCurveTo(mx + nx * (bend - width), my + ny * (bend - width), x0, y0);
  g.fill();
};

// The same cut, bent round a centre.
export const arcCut = (g: G, cx: number, cy: number, r: number, a0: number, a1: number, width: number): void => {
  const n = Math.max(6, Math.ceil((Math.abs(a1 - a0) * r) / 5));
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + (a1 - a0) * t;
    const rr = r + (Math.sin(Math.PI * t) * width) / 2;
    if (i === 0) g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    else g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    const a = a0 + (a1 - a0) * t;
    const rr = r - (Math.sin(Math.PI * t) * width) / 2;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
};

// The pond edge, cut by hand: nearly a rectangle, never quite straight.
const pondOutline = (day: string): Vec[] => {
  const rng = makeRng(`bank:${day}`);
  const j = (): number => (rng() - 0.5) * 0.7;
  const pts: Vec[] = [];
  const chamfer = 3.2;
  for (let y = SHORELINE - 1; y < LENGTH - chamfer - 3; y += 6.5) pts.push({ x: -HALF_WIDTH + j(), y });
  pts.push({ x: -HALF_WIDTH + 0.1, y: LENGTH - chamfer });
  pts.push({ x: -HALF_WIDTH + chamfer, y: LENGTH + 0.1 });
  for (let x = -HALF_WIDTH + chamfer + 6; x < HALF_WIDTH - chamfer - 3; x += 6.5) pts.push({ x, y: LENGTH + j() });
  pts.push({ x: HALF_WIDTH - chamfer, y: LENGTH - 0.1 });
  pts.push({ x: HALF_WIDTH - 0.1, y: LENGTH - chamfer });
  for (let y = LENGTH - chamfer - 6; y > SHORELINE - 1; y -= 6.5) pts.push({ x: HALF_WIDTH + j(), y });
  pts.push({ x: HALF_WIDTH, y: SHORELINE - 1 });
  return pts;
};

export const rockPoints = (rock: Circle): Vec[] => {
  const rng = makeRng(`rock:${rock.x}:${rock.y}`);
  const points = 7;
  const turn = rng() * Math.PI;
  const out: Vec[] = [];
  for (let i = 0; i < points; i++) {
    const a = turn + (i / points) * Math.PI * 2;
    const rr = rock.r * (0.84 + rng() * 0.28);
    out.push({ x: rock.x + Math.cos(a) * rr, y: rock.y + Math.sin(a) * rr });
  }
  return out;
};

const smooth = (t: number): number => t * t * (3 - 2 * t);
const step01 = (lo: number, hi: number, v: number): number => smooth(Math.max(0, Math.min(1, (v - lo) / (hi - lo))));

export const buildSheet = (pond: Pond, v: View, poster = false): HTMLCanvasElement => {
  const sheet = document.createElement('canvas');
  sheet.width = Math.max(1, Math.round(v.w * v.dpr));
  sheet.height = Math.max(1, Math.round(v.h * v.dpr));
  const maybe = sheet.getContext('2d');
  if (!maybe) return sheet;
  const g: G = maybe;
  g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);

  const { s } = v;
  const X = (x: number): number => v.ox + x * s;
  const Y = (y: number): number => v.oy - y * s;
  const weight = Math.max(1.6, 0.3 * s); // the standard line of the key block

  const outline = pondOutline(pond.day);
  const tracePond = (grow = 0): void => {
    g.beginPath();
    outline.forEach((p, i) => {
      const dx = p.x;
      const dy = p.y - LENGTH / 2;
      const len = Math.hypot(dx, dy) || 1;
      const px = X(p.x + (dx / len) * grow);
      const py = Y(p.y + (dy / len) * grow);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.closePath();
  };

  // --- Paper ---------------------------------------------------------------
  g.fillStyle = PAPER;
  g.fillRect(0, 0, v.w, v.h);

  // --- Water: rows of gouges ------------------------------------------------
  g.save();
  tracePond();
  g.clip();

  type Blocker = { x: number; y: number; r: number; a: number; shade: boolean };
  const blockers: Blocker[] = [
    ...pond.rocks.map((c) => ({ x: c.x, y: c.y, r: c.r, a: c.r + 0.85, shade: true })),
    ...pond.pads.map((c) => ({ x: c.x, y: c.y, r: c.r, a: c.r + 0.6, shade: true })),
    { x: pond.buoy.x, y: pond.buoy.y, r: 4.3, a: 4.5, shade: false },
  ];
  const gap = Math.max(1.32, 6.6 / s);
  const stride = 0.55;
  const water = makeRng(`water:${pond.day}`);
  const table = (n: number): number[] => Array.from({ length: n }, () => water());
  const noise = (t: number[], x: number, span: number): number => {
    const f = (x + HALF_WIDTH + 4) / span;
    const i = Math.max(0, Math.floor(f));
    const a = t[i % t.length] ?? 0;
    const b = t[(i + 1) % t.length] ?? 0;
    return a + (b - a) * smooth(f - i);
  };

  g.fillStyle = INK;
  let mood = water() * 6;
  for (let y0 = SHORELINE + gap * 0.4; y0 < LENGTH + 0.5; y0 += gap) {
    const widths = table(14);
    const breaks = table(12);
    const swell = table(9);
    const ph1 = water() * 6.3;
    const ph2 = water() * 6.3;
    let lastY = NaN;
    const lift = (water() - 0.5) * gap * 0.3;
    mood += 0.5 + water() * 0.5;
    const calm = 0.5 + 0.5 * Math.sin(mood); // some rows are cut almost unbroken, some hardly at all
    const top: number[] = [];
    const bot: number[] = [];
    const flush = (): void => {
      if (top.length >= 6) {
        g.beginPath();
        g.moveTo(top[0] ?? 0, top[1] ?? 0);
        for (let i = 2; i < top.length; i += 2) g.lineTo(top[i] ?? 0, top[i + 1] ?? 0);
        for (let i = bot.length - 2; i >= 0; i -= 2) g.lineTo(bot[i] ?? 0, bot[i + 1] ?? 0);
        g.closePath();
        g.fill();
      }
      top.length = 0;
      bot.length = 0;
    };
    for (let x = -HALF_WIDTH - 1; x <= HALF_WIDTH + 1; x += stride) {
      // Small waves ride on a slow swell; some stretches are almost flat.
      let y = y0 + lift + Math.sin(x * 0.95 + ph1) * (0.05 + 0.2 * noise(swell, x, 11)) + Math.sin(x * 0.11 + ph2) * 0.16;
      for (const o of blockers) {
        const dx = x - o.x;
        if (Math.abs(dx) > o.a * 3.2) continue;
        const d0 = y - o.y;
        const u = Math.abs(d0) / (1.9 * o.a);
        if (u >= 1) continue;
        y += (d0 >= 0 ? 1 : -1) * o.a * Math.exp(-(dx * dx) / (2 * (1.05 * o.a) ** 2)) * (1 - u) ** 1.5;
      }
      let extra = 0;
      let dead = false;
      for (const o of blockers) {
        const d = Math.hypot(x - o.x, y - o.y);
        if (d < o.r + 0.25) dead = true;
        // The lee side of a rock or pad is cut heavier, like a cast shadow.
        else if (o.shade && d < o.a + 1.5 && y < o.y + o.r * 0.2 && x > o.x - o.r * 0.9) extra += 0.26 * (1 - (d - o.r) / (o.a + 1.5 - o.r));
      }
      const bank = Math.max(0, Math.min(HALF_WIDTH - Math.abs(x), y - SHORELINE, LENGTH - y));
      const edge = Math.exp(-bank / 4.6);
      const open = 0.6 - calm * 0.26 - edge * 0.85;
      const cut = dead ? 0 : step01(open, open + 0.13, noise(breaks, x, 6.2));
      const grainy = noise(widths, x, 5.5);
      const wd = gap * (0.07 + 0.2 * grainy * grainy + 0.36 * edge + extra) * cut;
      // A line never jumps: where it would (passing a rock on the other side), the cut is lifted.
      const jump = Math.abs(y - lastY) > gap * 0.7;
      lastY = y;
      if (wd < gap * 0.035 || jump) {
        flush();
        continue;
      }
      top.push(X(x), Y(y) - (wd * s) / 2);
      bot.push(X(x), Y(y) + (wd * s) / 2);
    }
    flush();
  }

  // One broken ring of still water round each rock and pad.
  for (const c of [...pond.rocks, ...pond.pads]) {
    const rr = makeRng(`still:${c.x}:${c.y}`);
    g.fillStyle = PAPER;
    g.beginPath();
    g.arc(X(c.x), Y(c.y), (c.r + 1.05) * s, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = INK;
    let a = rr() * Math.PI * 2;
    const end = a + Math.PI * 2;
    while (a < end - 0.4) {
      const span = Math.min(end - a - 0.2, 0.7 + rr() * 1.3);
      arcCut(g, X(c.x), Y(c.y), (c.r + 0.72) * s, a, a + span, 0.3 * s);
      a += span + 0.3 + rr() * 0.5;
    }
  }

  // Cut rings round the buoy: the target the whole sheet points at.
  const ringRng = makeRng(`ring:${pond.day}`);
  [1.95, 2.85, 3.75].forEach((radius, i) => {
    let a = ringRng() * Math.PI * 2;
    const end = a + Math.PI * 2;
    while (a < end - 0.3) {
      const span = Math.min(end - a - 0.16, 0.8 + ringRng() * 1.5);
      arcCut(g, X(pond.buoy.x), Y(pond.buoy.y), radius * s, a, a + span, (0.44 - i * 0.08) * s);
      a += span + 0.2 + ringRng() * 0.25;
    }
  });

  // Distance rings round the buoy, dashed like a chart, with the paper cleared under them.
  if (!poster) {
    g.lineCap = 'butt';
    for (const radius of [5, 10]) {
      g.strokeStyle = PAPER;
      g.lineWidth = Math.max(3, 0.74 * s);
      g.beginPath();
      g.arc(X(pond.buoy.x), Y(pond.buoy.y), radius * s, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = INK;
      g.lineWidth = Math.max(1.3, 0.24 * s);
      g.setLineDash([0.7 * s, 0.62 * s]);
      g.beginPath();
      g.arc(X(pond.buoy.x), Y(pond.buoy.y), radius * s, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
  }
  g.restore();

  // --- Key shapes -------------------------------------------------------------
  g.fillStyle = INK;
  g.strokeStyle = INK;
  g.lineJoin = 'miter';

  // Reeds: tufts of cut blades on both banks.
  const reeds = makeRng(`reeds:${pond.day}`);
  for (let i = 0; i < 30; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const baseY = 5 + reeds() * (LENGTH - 13);
    const baseX = side * (HALF_WIDTH + 0.8 + reeds() * 1.5);
    const blades = 2 + Math.floor(reeds() * 3);
    for (let b = 0; b < blades; b++) {
      const bx = baseX + (b - blades / 2) * 0.55;
      const len = 1.8 + reeds() * 2.6;
      const lean = (reeds() - 0.5) * 1.3 + side * 0.2;
      g.beginPath();
      g.moveTo(X(bx - 0.26), Y(baseY));
      g.lineTo(X(bx + lean), Y(baseY + len));
      g.lineTo(X(bx + 0.26), Y(baseY));
      g.closePath();
      g.fill();
    }
  }

  // The bank: a line that swells and thins as the knife wandered.
  const bankRng = makeRng(`bankline:${pond.day}`);
  g.beginPath();
  outline.forEach((p, i) => {
    if (i === 0) g.moveTo(X(p.x), Y(p.y));
    else g.lineTo(X(p.x), Y(p.y));
  });
  g.closePath();
  outline.forEach((p, i) => {
    const dx = p.x;
    const dy = p.y - LENGTH / 2;
    const len = Math.hypot(dx, dy) || 1;
    const grow = 0.34 + bankRng() * 0.62;
    const px = X(p.x + (dx / len) * grow);
    const py = Y(p.y + (dy / len) * grow);
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  });
  g.closePath();
  g.fill('evenodd');
  g.lineWidth = Math.max(1, 0.14 * s);
  tracePond();
  g.stroke();

  // Rocks: solid ink, a few facets gouged out.
  for (const rock of pond.rocks) {
    const pts = rockPoints(rock);
    const trace = (): void => {
      g.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) g.moveTo(X(p.x), Y(p.y));
        else g.lineTo(X(p.x), Y(p.y));
      });
      g.closePath();
    };
    g.fillStyle = INK;
    trace();
    g.fill();
    g.save();
    trace();
    g.clip();
    g.fillStyle = PAPER;
    const r = rock.r * s;
    const cx = X(rock.x);
    const cy = Y(rock.y);
    for (let i = 0; i < 3; i++) {
      const k = -0.5 + i * 0.3;
      lens(g, cx - r * 0.85, cy + r * k - r * 0.25, cx + r * (0.1 - i * 0.22), cy + r * k - r * 0.62, r * 0.11);
    }
    g.restore();
  }

  // Lily pads: bare paper inside a key line, veins cut from the centre.
  const notchOf = (pad: Circle): number => makeRng(`pad:${pad.x}:${pad.y}`)() * Math.PI * 2;
  pond.pads.forEach((pad, index) => {
    const notch = notchOf(pad);
    const r = pad.r * s;
    const cx = X(pad.x);
    const cy = Y(pad.y);
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, r, notch + 0.24, notch + Math.PI * 2 - 0.24);
    g.closePath();
    g.fillStyle = PAPER;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = weight;
    g.stroke();
    g.fillStyle = INK;
    for (let i = 1; i < 7; i++) {
      const a = notch + (i * Math.PI * 2) / 7;
      lens(g, cx + Math.cos(a) * r * 0.16, cy + Math.sin(a) * r * 0.16, cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8, r * 0.07);
    }
    if (index % 2 === 0) {
      const a = notch + Math.PI;
      const fx = cx + Math.cos(a) * r * 0.5;
      const fy = cy + Math.sin(a) * r * 0.5;
      const fr = Math.max(2.4, 0.62 * s);
      g.fillStyle = PAPER;
      g.beginPath();
      g.arc(fx, fy, fr * 1.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = INK;
      for (let p = 0; p < 6; p++) {
        const pa = (p * Math.PI * 2) / 6;
        lens(g, fx, fy, fx + Math.cos(pa) * fr * 1.35, fy + Math.sin(pa) * fr * 1.35, fr * 0.42);
      }
      g.fillStyle = PAPER;
      g.beginPath();
      g.arc(fx, fy, fr * 0.3, 0, Math.PI * 2);
      g.fill();
    }
  });

  // The near shore: one solid block of ink across the foot of the sheet.
  const shore = makeRng('shore');
  const shoreTop = Y(SHORELINE);
  if (shoreTop < v.h + 4 * s) {
    g.fillStyle = INK;
    g.beginPath();
    g.moveTo(-4, v.h + 4);
    const leftEdge = (-4 - v.ox) / s;
    const rightEdge = (v.w + 4 - v.ox) / s;
    for (let x = leftEdge; x < rightEdge + 5; x += 5) {
      const outside = Math.max(0, Math.abs(x) - HALF_WIDTH);
      const rise = Math.min(1.4, outside * 0.12) + (Math.abs(x) < 11 ? 0 : (shore() - 0.5) * 0.5);
      g.lineTo(X(x), Y(SHORELINE + rise));
    }
    g.lineTo(v.w + 4, v.h + 4);
    g.closePath();
    g.fill();

    g.beginPath();
    MOUND.forEach((p, i) => {
      if (i === 0) g.moveTo(X(p.x), Y(p.y));
      else g.lineTo(X(p.x), Y(p.y));
    });
    g.closePath();
    g.fill();

    // The two pegs of the sling.
    g.fillStyle = PAPER;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.arc(X(side * POST_X), Y(POST_Y), Math.max(2.6, 0.5 * s), 0, Math.PI * 2);
      g.fill();
    }

    // Ink-starved patches: where the squeegee ran dry the paper shows through.
    const dry = makeRng('dry');
    const blockH = Math.max(1, v.h - shoreTop);
    const patches = Math.ceil(v.w / 150);
    g.fillStyle = PAPER;
    for (let p = 0; p < patches; p++) {
      const px = dry() * v.w;
      const py = shoreTop + 10 + dry() * blockH;
      const spread = 30 + dry() * 70;
      const marks = 40 + Math.floor(dry() * 60);
      for (let i = 0; i < marks; i++) {
        const mx = px + (dry() + dry() + dry() - 1.5) * spread * 1.6;
        const my = py + (dry() + dry() - 1) * spread * 0.4;
        if (my < shoreTop + 4 || Math.abs(mx - v.ox) < 13 * s) continue;
        g.globalAlpha = 0.25 + dry() * 0.4;
        g.fillRect(mx, my, dry() < 0.25 ? 3 + dry() * 9 : 1.2, dry() < 0.7 ? 1 : 1.6);
      }
    }
    g.globalAlpha = 1;
  }

  // --- Grain: pinholes in the ink and dust on the paper ----------------------
  const grain = makeRng('grain');
  const specks = Math.floor((v.w * v.h) / 520);
  g.fillStyle = PAPER;
  g.globalAlpha = 0.3;
  for (let i = 0; i < specks; i++) {
    const size = grain() < 0.8 ? 1 : 1.5;
    g.fillRect(grain() * v.w, grain() * v.h, size, size);
  }
  g.fillStyle = INK;
  g.globalAlpha = 0.1;
  for (let i = 0; i < specks; i++) g.fillRect(grain() * v.w, grain() * v.h, 1, 1);
  g.globalAlpha = 1;

  return sheet;
};
