// Deterministic throw simulation. The server runs the same code on the two
// numbers a player sends (angle and power), so results cannot be made up.

import { HALF_WIDTH, LENGTH, type Circle, type Pond, type Vec } from './pond';

export type HopEnd = 'skip' | 'rock' | 'pad' | 'sink' | 'shore';

export type Hop = {
  from: Vec;
  to: Vec;
  vel: Vec; // velocity when leaving `from`
  t: number; // seconds in the air
  end: HopEnd;
};

export type ThrowResult = {
  hops: Hop[];
  rest: Vec;
  dist: number; // metres from the buoy, 2 decimals
  skips: number;
  end: 'sink' | 'pad' | 'shore';
};

export const MAX_ANGLE = 0.65; // radians either side of straight ahead
export const MIN_POWER = 0.15;

const MIN_SPEED = 10;
const SPEED_RANGE = 28;
const SKIP_KEEP = 0.74;
const ROCK_KEEP = 0.85;
const SINK_SPEED = 5;

export const clampThrow = (angle: number, power: number): { angle: number; power: number } => ({
  angle: Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle)),
  power: Math.max(MIN_POWER, Math.min(1, power)),
});

const airTime = (speed: number): number => 0.2 + 0.02 * speed;

export const pointAt = (hop: Hop, wind: Vec, time: number): Vec => ({
  x: hop.from.x + hop.vel.x * time + 0.5 * wind.x * time * time,
  y: hop.from.y + hop.vel.y * time + 0.5 * wind.y * time * time,
});

const inside = (p: Vec): boolean =>
  p.x > -HALF_WIDTH && p.x < HALF_WIDTH && p.y > 0 && p.y < LENGTH;

const hit = (p: Vec, circles: Circle[]): Circle | undefined =>
  circles.find((c) => Math.hypot(p.x - c.x, p.y - c.y) <= c.r);

const round2 = (n: number): number => Math.round(n * 100) / 100;

export const simulate = (pond: Pond, rawAngle: number, rawPower: number): ThrowResult => {
  const { angle, power } = clampThrow(rawAngle, rawPower);
  const speed0 = MIN_SPEED + SPEED_RANGE * power;
  let pos: Vec = { x: 0, y: 0 };
  let vel: Vec = { x: Math.sin(angle) * speed0, y: Math.cos(angle) * speed0 };
  const hops: Hop[] = [];
  let skips = 0;
  let end: ThrowResult['end'] = 'sink';

  for (let i = 0; i < 40; i++) {
    const t = airTime(Math.hypot(vel.x, vel.y));
    const hop: Hop = { from: pos, to: pos, vel, t, end: 'skip' };
    let to = pointAt(hop, pond.wind, t);

    if (!inside(to)) {
      // Find where the stone leaves the pond and stop it there.
      let lo = 0;
      let hi = t;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        if (inside(pointAt(hop, pond.wind, mid))) lo = mid;
        else hi = mid;
      }
      hop.t = Math.max(lo, 0.05);
      hop.to = pointAt(hop, pond.wind, lo);
      hop.end = 'shore';
      hops.push(hop);
      pos = hop.to;
      end = 'shore';
      break;
    }

    let next: Vec = { x: vel.x + pond.wind.x * t, y: vel.y + pond.wind.y * t };

    if (hit(to, pond.pads)) {
      hop.to = to;
      hop.end = 'pad';
      hops.push(hop);
      pos = to;
      end = 'pad';
      break;
    }

    const rock = hit(to, pond.rocks);
    if (rock) {
      const d = Math.hypot(to.x - rock.x, to.y - rock.y) || 1;
      const n: Vec = { x: (to.x - rock.x) / d, y: (to.y - rock.y) / d };
      const dot = next.x * n.x + next.y * n.y;
      if (dot < 0) next = { x: next.x - 2 * dot * n.x, y: next.y - 2 * dot * n.y };
      next = { x: next.x * ROCK_KEEP, y: next.y * ROCK_KEEP };
      to = { x: rock.x + n.x * (rock.r + 0.05), y: rock.y + n.y * (rock.r + 0.05) };
      hop.to = to;
      hop.end = 'rock';
      hops.push(hop);
      pos = to;
      vel = next;
      continue;
    }

    const speed = Math.hypot(next.x, next.y) * SKIP_KEEP;
    hop.to = to;
    pos = to;
    if (speed < SINK_SPEED) {
      hop.end = 'sink';
      hops.push(hop);
      break;
    }
    hops.push(hop);
    skips++;
    vel = { x: next.x * SKIP_KEEP, y: next.y * SKIP_KEEP };
  }

  const rest: Vec = { x: round2(pos.x), y: round2(pos.y) };
  const dist = round2(Math.hypot(rest.x - pond.buoy.x, rest.y - pond.buoy.y));
  return { hops, rest, dist, skips, end };
};
