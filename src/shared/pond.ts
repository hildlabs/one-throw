// The pond of a given day, generated from the date alone so that the client
// and the server always agree on it.

export type Vec = { x: number; y: number };
export type Circle = { x: number; y: number; r: number };

// What makes a day different from the one before.
export type Condition = {
  key: 'fair' | 'still' | 'breeze' | 'lilies' | 'rocks' | 'long' | 'short';
  name: string;
  note: string; // empty on a fair day
};

const FAIR: Condition = { key: 'fair', name: 'Fair day', note: '' };

const CONDITIONS: Condition[] = [
  { key: 'still', name: 'Still water', note: 'Hardly any wind today' },
  { key: 'breeze', name: 'Stiff breeze', note: 'Strong wind today, aim well off' },
  { key: 'lilies', name: 'Lily bloom', note: 'The pond is full of lily pads today' },
  { key: 'rocks', name: 'Rock garden', note: 'More rocks than usual today' },
  { key: 'long', name: 'Long water', note: 'The buoy sits far out today' },
  { key: 'short', name: 'Short water', note: 'The buoy sits close in today' },
];

// Ponds before this day were already played, so they keep their plain layout.
const CONDITIONS_FROM = '2026-12-01';

export type Pond = {
  day: string; // YYYY-MM-DD (UTC)
  condition: Condition;
  no: number; // Pond #1 is launch day
  buoy: Vec;
  wind: Vec; // acceleration on a flying stone, m/s²
  pads: Circle[];
  rocks: Circle[];
};

// Pond bounds in metres. The thrower stands at (0, 0) on the near shore.
export const HALF_WIDTH = 30;
export const LENGTH = 100;
export const LAUNCH_DAY = '2026-11-29';

const DAY_MS = 86_400_000;

export const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

export const isDayKey = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

export const shiftDay = (day: string, by: number): string =>
  dayKey(new Date(Date.parse(day) + by * DAY_MS));

export const pondNumber = (day: string): number =>
  Math.round((Date.parse(day) - Date.parse(LAUNCH_DAY)) / DAY_MS) + 1;

export const msUntilNextPond = (now: Date): number =>
  Date.parse(shiftDay(dayKey(now), 1)) - now.getTime();

const hash = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export const makeRng = (seed: string): (() => number) => {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

export const makePond = (day: string): Pond => {
  const rng = makeRng(`one-throw:${day}`);
  const between = (lo: number, hi: number): number => lo + rng() * (hi - lo);

  // The condition has its own dice, so the base layout of a day never shifts.
  let condition = FAIR;
  if (day >= CONDITIONS_FROM) {
    const pick = makeRng(`one-throw:condition:${day}`)();
    const index = Math.floor(pick * (CONDITIONS.length + 3)); // 3 in 9 days are fair
    condition = CONDITIONS[index] ?? FAIR;
  }

  const buoy: Vec = { x: round2(between(-16, 16)), y: round2(between(44, 80)) };
  if (condition.key === 'long') buoy.y = round2(70 + ((buoy.y - 44) / 36) * 12);
  if (condition.key === 'short') buoy.y = round2(26 + ((buoy.y - 44) / 36) * 14);

  // Mostly a cross wind: that is what makes aiming interesting.
  const windAngle = between(0, Math.PI * 2);
  let windForce = between(0.5, 3.6);
  if (condition.key === 'still') windForce = round2(0.1 + windForce * 0.1);
  if (condition.key === 'breeze') windForce = round2(3.4 + windForce * 0.45);
  const wind: Vec = {
    x: round2(Math.cos(windAngle) * windForce),
    y: round2(Math.sin(windAngle) * windForce * 0.5),
  };

  const placed: Circle[] = [];
  const place = (count: number, rMin: number, rMax: number): Circle[] => {
    const out: Circle[] = [];
    let tries = 0;
    while (out.length < count && tries < 400) {
      tries++;
      const c: Circle = {
        x: round2(between(-HALF_WIDTH + 5, HALF_WIDTH - 5)),
        y: round2(between(14, LENGTH - 7)),
        r: round2(between(rMin, rMax)),
      };
      const nearBuoy = Math.hypot(c.x - buoy.x, c.y - buoy.y) < c.r + 2.5;
      const overlaps = placed.some(
        (o) => Math.hypot(c.x - o.x, c.y - o.y) < c.r + o.r + 1.5
      );
      if (nearBuoy || overlaps) continue;
      placed.push(c);
      out.push(c);
    }
    return out;
  };

  const padCount = 3 + Math.floor(rng() * 4);
  const pads = place(condition.key === 'lilies' ? padCount + 5 : padCount, 2.2, 3.6);
  const rockCount = 2 + Math.floor(rng() * 3);
  const rocks = place(condition.key === 'rocks' ? rockCount + 4 : rockCount, 1.6, 2.8);

  return { day, condition, no: pondNumber(day), buoy, wind, pads, rocks };
};

export const windLabel = (wind: Vec): { speed: string; from: string } => {
  const force = Math.hypot(wind.x, wind.y);
  // Screen "up" is away from the thrower, so a wind blowing to +x blows to the right.
  const names = ['left', 'far left', 'far side', 'far right', 'right', 'near right', 'near side', 'near left'];
  const angle = Math.atan2(wind.y, wind.x); // direction it blows towards
  const fromAngle = angle + Math.PI;
  const index = ((Math.round((Math.PI - fromAngle) / (Math.PI / 4)) % 8) + 8) % 8;
  return { speed: force.toFixed(1), from: names[index] ?? 'left' };
};
