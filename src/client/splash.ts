import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import { dayKey, makePond, type Pond, type Vec } from '../shared/pond';
import { pointAt, simulate, type ThrowResult } from '../shared/sim';
import { fetchInit } from './api';
import { createRenderer, type Ripple, type Scene } from './render';

const get = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node;
};

const canvas = get('pond');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing canvas');
const renderer = createRenderer(canvas, { view: 'close' });
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let pond = makePond(dayKey(new Date()));

// The poster shows a stone going by: a throw that passes near the buoy
// without landing on it, replayed for as long as the post is on screen.
const pickDemo = (p: Pond): ThrowResult | null => {
  let best: ThrowResult | null = null;
  let bestScore = Infinity;
  for (let angle = -0.6; angle <= 0.6; angle += 0.04) {
    for (let power = 0.45; power <= 1; power += 0.05) {
      const result = simulate(p, angle, power);
      if (result.end !== 'sink' || result.skips < 3) continue;
      const score = Math.abs(result.dist - 7);
      if (score < bestScore) {
        bestScore = score;
        best = result;
      }
    }
  }
  return best;
};

let demo = pickDemo(pond);
let started = performance.now() / 1000;
let hopsDone = 0;
let ripples: Ripple[] = [];
let trail: Vec[] = [];
let contacts: Vec[] = [];
let rest: Scene['rest'] = null;

// Skip the run-up: join the throw shortly before it comes into the picture.
const leadIn = (): { t: number; hops: number } => {
  let t = 0;
  let hops = 0;
  if (!demo) return { t, hops };
  for (const hop of demo.hops) {
    if (hop.to.y > pond.buoy.y - 30) break;
    t += hop.t;
    hops++;
  }
  return { t, hops };
};

const restart = (at: number): void => {
  const lead = leadIn();
  started = at - lead.t;
  hopsDone = lead.hops;
  trail = [];
  contacts = [];
  rest = null;
};

const step = (time: number): Scene['stone'] => {
  if (!demo || reduced) return null;
  let t = time - started;
  if (t < 0) return null;
  let index = 0;
  for (; index < demo.hops.length; index++) {
    const hop = demo.hops[index];
    if (!hop || t < hop.t) break;
    t -= hop.t;
  }
  while (hopsDone < Math.min(index, demo.hops.length)) {
    const hop = demo.hops[hopsDone];
    if (hop) {
      const dir = Math.atan2(-hop.vel.y, hop.vel.x);
      trail.push(hop.to);
      if (hop.end === 'skip') {
        contacts.push(hop.to);
        ripples.push({ x: hop.to.x, y: hop.to.y, born: time, size: 0.55 + hop.t * 0.5, kind: 'skip', dir });
      } else if (hop.end === 'sink') {
        ripples.push({ x: hop.to.x, y: hop.to.y, born: time, size: 1.5, kind: 'sink', dir });
      }
    }
    hopsDone++;
  }
  const current = demo.hops[index];
  if (!current) {
    if (!rest) rest = { x: demo.rest.x, y: demo.rest.y, kind: demo.end, born: time };
    if (t > 4.5) restart(time + 0.8);
    return null;
  }
  const p = pointAt(current, pond.wind, t);
  const u = t / current.t;
  const last = trail[trail.length - 1];
  if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1.2) trail.push(p);
  return {
    x: p.x,
    y: p.y,
    h: 4 * (0.5 + current.t * 2.4) * u * (1 - u),
    since: index === 0 ? 1 : t,
    dir: Math.atan2(-(current.vel.y + pond.wind.y * t), current.vel.x + pond.wind.x * t),
  };
};

const frame = (): void => {
  const time = performance.now() / 1000;
  const stone = step(time);
  ripples = ripples.filter((r) => time - r.born < 3.9);
  renderer.draw({
    pond,
    time,
    stone,
    rest,
    trail,
    ripples,
    aim: null,
    marks: null,
    me: null,
    ready: false,
    contacts,
    dist: null,
  });
  window.requestAnimationFrame(frame);
};

const shortDate = (): string =>
  new Date(`${pond.day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const showMeta = (): void => {
  const parts = [`No. ${pond.no}`, shortDate()];
  if (pond.condition.note) parts.push(pond.condition.name);
  get('meta-pond').textContent = parts.join(' · ');
};

const showFacts = (stones: number | null): void => {
  get('fact-date').textContent = `Pond · ${shortDate()}`;
  get('fact-pond').textContent = `No. ${pond.no}`;
  get('fact-wind').textContent = Math.hypot(pond.wind.x, pond.wind.y).toFixed(1);
  get('fact-stones').textContent = stones === null ? '–' : String(stones);
};

showFacts(null);
showMeta();
restart(performance.now() / 1000);
window.addEventListener('resize', renderer.resize);
window.requestAnimationFrame(frame);

const play = get('play');
play.addEventListener('click', (event) => {
  try {
    requestExpandedMode(event, 'game');
  } catch {
    window.location.href = 'game.html' + window.location.search;
  }
});

void fetchInit()
  .then((init) => {
    if (init.day !== pond.day) {
      pond = makePond(init.day);
      demo = pickDemo(pond);
      ripples = [];
      restart(performance.now() / 1000);
    }
    showMeta();
    if (init.yesterday && !init.mine) {
      get('pitch').textContent = `Yesterday u/${init.yesterday.name} sank a stone ${init.yesterday.dist.toFixed(2)}\u00a0m from the buoy. Your turn`;
    }
    const n = init.throwers;
    showFacts(n);
    get('meta-throwers').textContent = n === 0 ? 'Be the first' : `${n} thrown`;
    const stats: string[] = [];
    if (init.streak >= 1) stats.push(`Streak ${init.streak}`);
    if (init.best !== null) stats.push(`Best ${init.best.toFixed(2)} m`);
    get('foot-stats').textContent = stats.join(' · ');
    if (init.mine) {
      get('pitch').textContent = `Your stone came to rest ${init.mine.dist.toFixed(2)}\u00a0m from the buoy`;
      play.textContent = "See everyone's stones";
    }
  })
  .catch(() => {
    showMeta();
  });
