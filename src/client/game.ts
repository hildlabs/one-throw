import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './index.css';

import { canRunAsUser, navigateTo } from '@devvit/web/client';
import type { InitResponse, MyThrow, Standing } from '../shared/api';
import { makePond, msUntilNextPond, shiftDay, type Pond, type Vec } from '../shared/pond';
import { MAX_ANGLE, MIN_POWER, pointAt, simulate, type ThrowResult } from '../shared/sim';
import { fetchInit, sendComment, sendJoin, sendThrow } from './api';
import { isMuted, playPad, playReeds, playRelease, playRock, playSink, playSkip, playStamp, setMuted, wake } from './sound';
import { createRenderer, WIDE_QUERY, type Ripple, type Scene } from './render';

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

const canvas = el<HTMLCanvasElement>('pond');
const hint = el('hint');
const hintSub = el('hint-sub');
const readout = el('readout');
const ledger = el('ledger');
const card = el('card');
const modeTag = el('mode-tag');
const practiceBtn = el<HTMLButtonElement>('practice-btn');
const seeBtn = el<HTMLButtonElement>('see-btn');
const shareBtn = el<HTMLButtonElement>('share-btn');
const backBtn = el<HTMLButtonElement>('back-btn');
const bar = el('bar');

const renderer = createRenderer(canvas);

type Phase = 'loading' | 'aim' | 'flying' | 'settled' | 'result' | 'gallery';
type Mode = 'real' | 'practice';

let init: InitResponse | null = null;
let todayPond: Pond = makePond('2026-11-29');
let practicePond: Pond = todayPond;
let mode: Mode = 'real';
let phase: Phase = 'loading';
let mine: MyThrow | null = null;
let standing: Standing | null = null;

let aim: { angle: number; power: number } | null = null;
let dragStart: Vec | null = null;
const keyAim = { angle: 0, power: 0.6 };

let flight: { result: ThrowResult; started: number; hop: number } | null = null;
let stone: Scene['stone'] = null;
let rest: Scene['rest'] = null;
let trail: Vec[] = [];
let ripples: Ripple[] = [];
// Presentation only: none of this feeds back into the throw.
let contacts: Vec[] = [];
let release: { angle: number; power: number; at: number } | null = null;
let marksAt = 0;
let shownDist: number | null = null;
let freshResult = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wideScreen = window.matchMedia(WIDE_QUERY);
let coached = false; // the first pull ends the lesson
let focus: { top: number; bottom: number; kind: 'result' | 'gallery' } | null = null;
let readoutKey = '';

const now = (): number => performance.now() / 1000;
const pond = (): Pond => (mode === 'practice' ? practicePond : todayPond);

// The instruction line. A loud one is set as a headline, one phrase to a line.
const setHint = (text: string, sub = '', loud = false): void => {
  hint.textContent = '';
  if (loud) {
    const parts = text.split(', ');
    parts.forEach((part, i) => {
      const span = document.createElement('span');
      span.textContent = i < parts.length - 1 ? `${part}, ` : part;
      hint.append(span);
    });
  } else {
    hint.textContent = text;
  }
  hint.classList.toggle('loud', loud);
  hint.classList.toggle('quiet', text === '');
  hintSub.textContent = sub;
};

// The big figure beside the pond: pull, skips, distance.
const setReadout = (kind: string, label: string, value: string, unit: string, note: string, gauge: number | null): void => {
  const key = `${kind}|${label}|${value}|${unit}|${note}|${gauge === null ? '' : Math.round(gauge * 100)}`;
  if (key === readoutKey) return;
  const bump = kind === 'skips' && readoutKey.startsWith('skips|') && !reducedMotion;
  readoutKey = key;
  readout.hidden = kind === '';
  document.body.classList.toggle('reading', kind !== '');
  if (kind === '') return;
  readout.dataset.kind = kind;
  el('readout-label').textContent = label;
  el('readout-unit').textContent = unit;
  el('readout-note').textContent = note;
  const figure = el('readout-value');
  figure.textContent = value;
  el('gauge').hidden = gauge === null;
  if (gauge !== null) {
    el('gauge-fill').style.transform = `scaleX(${gauge.toFixed(3)})`;
    readout.classList.toggle('full', gauge >= 0.995);
  } else {
    readout.classList.remove('full');
  }
  if (bump) {
    figure.classList.remove('bump');
    void figure.offsetWidth;
    figure.classList.add('bump');
  }
};

const refreshReadout = (): void => {
  if (phase === 'aim' && aim) {
    const weak = aim.power < MIN_POWER;
    setReadout('power', 'Power', String(Math.round(aim.power * 100)), '%', weak ? 'Pull further back' : 'Let go to throw', aim.power);
  } else if (phase === 'flying' || (phase === 'settled' && mode === 'real')) {
    setReadout('skips', 'Skips', String(contacts.length), '', '', null);
  } else if (phase === 'settled' && shownDist !== null) {
    const where = rest?.kind === 'pad' ? 'On a lily pad' : rest?.kind === 'shore' ? 'In the reeds' : 'Practice throw';
    setReadout('dist', 'From the buoy', shownDist.toFixed(2), 'm', where, null);
  } else {
    setReadout('', '', '', '', '', null);
  }
};

const ordinalWord = (n: number): string => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

// On a phone the slip covers the foot of the sheet; the renderer is told what is left.
const refreshFocus = (): void => {
  if (wideScreen.matches || (phase !== 'result' && phase !== 'gallery')) {
    focus = null;
    return;
  }
  const slip = phase === 'result' ? card : ledger;
  const top = window.innerHeight - 10 - slip.offsetHeight;
  focus = { top: 62, bottom: Math.max(180, top - 8), kind: phase };
};

const kicker = (t: MyThrow): string => {
  if (t.end === 'pad') return 'Parked on a lily pad';
  if (t.end === 'shore') return 'Into the reeds';
  if (t.dist < 1) return 'Right on the buoy';
  if (t.dist < 3) return 'So close';
  if (t.dist < 10) return 'A solid throw';
  if (t.dist < 25) return 'In the pond, at least';
  return 'The buoy is safe from you';
};

const countdown = (): string => {
  const total = Math.max(0, Math.floor(msUntilNextPond(new Date()) / 60000));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
};

const refreshCard = (): void => {
  if (!mine || !standing || !init) return;
  el('card-kicker').textContent = kicker(mine);
  el('card-dist').textContent = mine.dist.toFixed(2);
  card.classList.toggle('long', mine.dist >= 100);
  el('stat-rank').textContent = ordinalWord(standing.rank);
  el('stat-of').textContent = `of ${standing.throwers}`;
  el('stamp').setAttribute('aria-label', `Rank ${standing.rank} of ${standing.throwers}`);
  card.classList.toggle('podium', standing.rank <= 3);
  el('stat-skips').textContent = String(mine.skips);
  el('stat-streak').textContent = standing.streak === 1 ? '1 day' : `${standing.streak} days`;
  el('stat-best').textContent = `${(standing.best ?? mine.dist).toFixed(2)} m`;
  const next = el('card-next');
  next.textContent = '';
  if (init.day === init.today) {
    next.textContent = `Next pond in ${countdown()}`;
  } else {
    next.textContent = "An older pond. Today's is in the newest post";
  }
  refreshJoin();
};

// A tap in the hand on each contact, where the device has one to give.
const buzz = (ms: number): void => {
  if (reducedMotion || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(ms);
  } catch {
    // Not allowed here; the throw goes on without it.
  }
};

// The number on the card runs up to the distance, like a tape being pulled out.
const countUp = (target: number): void => {
  const node = el('card-dist');
  if (reducedMotion) return;
  const started = performance.now();
  const tick = (): void => {
    const k = Math.min(1, (performance.now() - started - 180) / 620);
    if (phase !== 'result') return;
    node.textContent = (target * (1 - (1 - Math.max(0, k)) ** 3)).toFixed(2);
    if (k < 1) window.requestAnimationFrame(tick);
    else node.textContent = target.toFixed(2);
  };
  tick();
};

const ordinal = (n: number): string => String(n).padStart(2, '0');

const refreshLedger = (): void => {
  if (!standing || !init) return;
  const me = init.username;
  const n = standing.throwers;
  el('ledger-head').textContent = `${n} stone${n === 1 ? '' : 's'} in the pond`;
  const list = el('ledger-list');
  list.textContent = '';
  const mineInTop = standing.rank <= 7;
  const rows = standing.marks.slice(0, mineInTop ? 8 : 7).map((mark, i) => ({ rank: i + 1, name: mark.name, dist: mark.dist, avatar: mark.avatar }));
  if (!mineInTop && mine && me) rows.push({ rank: standing.rank, name: me, dist: mine.dist, avatar: standing.marks.find((mark) => mark.name === me)?.avatar });
  const shortList = standing.rank <= 3 ? [1, 2, 3] : [1, 2, standing.rank];
  for (const row of rows) {
    const li = document.createElement('li');
    const isMe = row.name === me;
    if (isMe) li.classList.add('me');
    if (!shortList.includes(row.rank)) li.classList.add('extra');
    const no = document.createElement('span');
    no.className = 'no';
    no.textContent = ordinal(row.rank);
    const who = document.createElement('span');
    who.className = 'who';
    if (row.avatar) {
      const face = document.createElement('img');
      face.className = 'face';
      face.alt = '';
      face.src = row.avatar;
      face.addEventListener('error', () => face.remove());
      who.append(face);
    }
    who.append(isMe ? 'You' : row.name);
    const far = document.createElement('span');
    far.className = 'far';
    far.textContent = `${row.dist.toFixed(2)} m`;
    li.append(no, who, far);
    list.append(li);
  }
};

const refreshUi = (): void => {
  const practising = mode === 'practice';
  document.body.dataset.phase = phase;
  document.body.dataset.mode = mode;
  ledger.hidden = phase !== 'gallery';
  modeTag.hidden = !practising;
  card.hidden = phase !== 'result';
  backBtn.hidden = phase !== 'gallery';
  bar.hidden = phase === 'result' || phase === 'gallery' || phase === 'loading';
  practiceBtn.disabled = phase === 'flying';

  if (practising) {
    practiceBtn.textContent = mine ? 'Back to my result' : init?.username ? "Back to today's pond" : 'Practice pond';
    practiceBtn.hidden = !mine && !init?.username;
  } else {
    practiceBtn.textContent = "Practice on yesterday's pond";
    practiceBtn.hidden = false;
  }
  // A first throw should not be a blind one: point newcomers at the warm-up.
  const newcomer = !practising && !mine && init?.best === null;
  practiceBtn.classList.toggle('nudge', newcomer);

  const p = pond();
  el('pond-label').textContent = `Pond No. ${p.no} · ${new Date(`${p.day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })}`;
  const force = Math.hypot(p.wind.x, p.wind.y);
  el('wind-speed').textContent = force.toFixed(1);
  const degrees = (Math.atan2(p.wind.x, p.wind.y) * 180) / Math.PI;
  el('wind-arrow').style.transform = `rotate(${degrees}deg)`;
  el('wind').setAttribute('aria-label', `Wind force ${force.toFixed(1)}`);

  if (phase === 'aim') {
    if (practising && !init?.username) setHint('Practice is open', 'Log in to Reddit to throw today', true);
    else if (practising) setHint('Practice pond', 'Throws here do not count. Pull back, aim, let go', true);
    else {
      const note = todayPond.condition.note;
      if (init?.best === null) setHint('Pull back, aim, let go', 'New here? Today you get one stone, so warm up first', true);
      else setHint('Pull back, aim, let go', note ? `${todayPond.condition.name}: ${note.charAt(0).toLowerCase()}${note.slice(1)}` : 'One stone today. Closest to the buoy wins', true);
    }
  } else if (phase === 'gallery' && standing) {
    setHint('');
    refreshLedger();
  } else {
    setHint('');
  }
  refreshFocus();
  refreshReadout();
};

const resetStone = (): void => {
  flight = null;
  stone = null;
  rest = null;
  trail = [];
  contacts = [];
  aim = null;
};

const enterAim = (next: Mode): void => {
  mode = next;
  phase = 'aim';
  resetStone();
  ripples = [];
  refreshUi();
};

const showResult = (): void => {
  if (!mine) return;
  mode = 'real';
  phase = 'result';
  resetStone();
  rest = { x: mine.x, y: mine.y, kind: mine.end };
  shownDist = mine.dist;
  refreshCard();
  refreshUi();
  if (freshResult) {
    freshResult = false;
    playStamp(mine.dist < 10);
    countUp(mine.dist);
  }
};

const launch = (angle: number, power: number): void => {
  const result = simulate(pond(), angle, power);
  flight = { result, started: now(), hop: 0 };
  trail = [{ x: 0, y: 0 }];
  contacts = [];
  release = { angle, power, at: now() };
  playRelease(power);
  aim = null;
  phase = 'flying';
  refreshUi();

  if (mode === 'real') {
    void sendThrow(angle, power).then((response) => {
      if (response.status === 'ok') {
        mine = response.mine;
        standing = response.standing;
      } else {
        pendingError = response.message;
      }
      settleIfDone();
    });
  }
};

let pendingError: string | null = null;
let landed = false;

const settleIfDone = (): void => {
  if (!landed) return;
  if (mode === 'practice') return;
  if (mine && standing) {
    landed = false;
    freshResult = true;
    // Hold on the sunk stone and the measuring line before the slip comes up.
    window.setTimeout(showResult, reducedMotion ? 700 : 1500);
  } else if (pendingError) {
    landed = false;
    const message = pendingError;
    pendingError = null;
    enterAim('real');
    setHint(message);
  }
};

const onLanded = (result: ThrowResult): void => {
  landed = true;
  rest = { x: result.rest.x, y: result.rest.y, kind: result.end, born: now() };
  shownDist = result.dist;
  stone = null;
  flight = null;
  if (mode === 'practice') {
    landed = false;
    phase = 'settled';
    refreshUi();
    window.setTimeout(() => {
      if (phase === 'settled' && mode === 'practice') enterAim('practice');
    }, 3000);
    return;
  }
  phase = 'settled';
  refreshUi();
  settleIfDone();
};

const stepFlight = (): void => {
  if (!flight) return;
  const { result } = flight;
  let t = now() - flight.started;
  let index = 0;
  for (; index < result.hops.length; index++) {
    const hop = result.hops[index];
    if (!hop || t < hop.t) break;
    t -= hop.t;
  }
  // Contacts passed since last frame.
  while (flight.hop < Math.min(index, result.hops.length)) {
    const hop = result.hops[flight.hop];
    if (hop) {
      trail.push(hop.to);
      const dir = Math.atan2(-hop.vel.y, hop.vel.x);
      buzz(hop.end === 'skip' ? 8 : 26);
      if (hop.end === 'skip') playSkip(contacts.length, hop.t / 0.96);
      else if (hop.end === 'sink') playSink();
      else if (hop.end === 'pad') playPad();
      else if (hop.end === 'rock') playRock();
      else playReeds();
      if (hop.end === 'skip') {
        contacts.push(hop.to);
        ripples.push({ x: hop.to.x, y: hop.to.y, born: now(), size: 0.55 + hop.t * 0.5, kind: 'skip', dir });
      } else if (hop.end === 'sink') {
        ripples.push({ x: hop.to.x, y: hop.to.y, born: now(), size: 1.5, kind: 'sink', dir });
      } else {
        ripples.push({ x: hop.to.x, y: hop.to.y, born: now(), size: 0.7, kind: hop.end, dir });
      }
    }
    flight.hop++;
  }
  const current = result.hops[index];
  if (!current) {
    onLanded(result);
    return;
  }
  const p = pointAt(current, pond().wind, t);
  const u = t / current.t;
  const wind = pond().wind;
  stone = {
    x: p.x,
    y: p.y,
    h: 4 * (0.5 + current.t * 2.4) * u * (1 - u),
    since: index === 0 ? 1 : t,
    dir: Math.atan2(-(current.vel.y + wind.y * t), current.vel.x + wind.x * t),
  };
  const lastPoint = trail[trail.length - 1];
  if (!lastPoint || Math.hypot(lastPoint.x - p.x, lastPoint.y - p.y) > 1.2) trail.push(p);
};

const previewPath = (angle: number, power: number): Vec[] => {
  const hop = simulate(pond(), angle, power).hops[0];
  if (!hop) return [];
  const points: Vec[] = [];
  for (let i = 0; i <= 9; i++) points.push(pointAt(hop, pond().wind, (hop.t * i) / 9));
  return points;
};

const frame = (): void => {
  stepFlight();
  ripples = ripples.filter((r) => now() - r.born < 3.9);
  refreshReadout();
  const showMarks = phase === 'gallery' && mode === 'real';
  renderer.draw({
    pond: pond(),
    time: now(),
    stone,
    rest,
    trail,
    ripples,
    aim: aim ? { angle: aim.angle, power: aim.power, path: previewPath(aim.angle, aim.power) } : null,
    marks: showMarks && standing ? standing.marks : null,
    me: init?.username ?? null,
    ready: phase === 'aim',
    contacts,
    marksAt,
    release,
    dist: rest ? shownDist : null,
    coach: !coached,
    focus,
  });
  window.requestAnimationFrame(frame);
};

// --- Aiming with a pointer ---------------------------------------------------

const aimFromDrag = (start: Vec, current: Vec): { angle: number; power: number } | null => {
  const forward = current.y - start.y; // pulling down throws up the pond
  const sideways = start.x - current.x;
  const length = Math.hypot(forward, sideways);
  if (length < 8 || forward <= 0) return null;
  const maxPull = Math.min(240, Math.min(canvas.clientWidth, canvas.clientHeight) * 0.42);
  const angle = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, Math.atan2(sideways, forward)));
  return { angle, power: Math.min(1, length / maxPull) };
};

canvas.addEventListener('pointerdown', (event) => {
  wake();
  if (phase !== 'aim') return;
  canvas.setPointerCapture(event.pointerId);
  dragStart = { x: event.clientX, y: event.clientY };
  canvas.classList.add('dragging');
  document.body.classList.add('pulling');
  hint.classList.add('quiet');
});

canvas.addEventListener('pointermove', (event) => {
  if (!dragStart || phase !== 'aim') return;
  aim = aimFromDrag(dragStart, { x: event.clientX, y: event.clientY });
  if (aim) coached = true;
});

const endDrag = (cancelled: boolean): void => {
  if (!dragStart) return;
  dragStart = null;
  canvas.classList.remove('dragging');
  document.body.classList.remove('pulling');
  const shot = aim;
  aim = null;
  if (phase !== 'aim') return;
  if (cancelled || !shot || shot.power < MIN_POWER) {
    refreshUi();
    if (!cancelled) setHint('Pull further back to throw');
    return;
  }
  launch(shot.angle, shot.power);
};

canvas.addEventListener('pointerup', () => endDrag(false));
canvas.addEventListener('pointercancel', () => endDrag(true));

// --- Aiming with the keyboard -----------------------------------------------

window.addEventListener('keydown', (event) => {
  wake();
  if (phase !== 'aim' || dragStart) return;
  if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
  const step = event.shiftKey ? 0.05 : 0.01;
  if (event.key === 'ArrowLeft') keyAim.angle = Math.max(-MAX_ANGLE, keyAim.angle - step);
  else if (event.key === 'ArrowRight') keyAim.angle = Math.min(MAX_ANGLE, keyAim.angle + step);
  else if (event.key === 'ArrowUp') keyAim.power = Math.min(1, keyAim.power + step);
  else if (event.key === 'ArrowDown') keyAim.power = Math.max(MIN_POWER, keyAim.power - step);
  else if (event.key === 'Escape') {
    aim = null;
    return;
  } else if ((event.key === 'Enter' || event.key === ' ') && aim) {
    event.preventDefault();
    launch(aim.angle, aim.power);
    return;
  } else return;
  event.preventDefault();
  aim = { ...keyAim };
  coached = true;
  setHint('Arrow keys to aim', 'Enter to throw, Escape to put the stone down');
});

// --- Buttons ------------------------------------------------------------------

practiceBtn.addEventListener('click', () => {
  if (phase === 'flying') return;
  if (mode === 'practice') {
    if (mine) showResult();
    else enterAim('real');
  } else {
    enterAim('practice');
  }
});

seeBtn.addEventListener('click', () => {
  phase = 'gallery';
  marksAt = now();
  refreshUi();
});

backBtn.addEventListener('click', showResult);

// Posting is public, so it takes two taps: the first one only asks.
let shareArmed = 0;
let shared = false;
shareBtn.addEventListener('click', (event) => {
  if (shared) return;
  if (!shareArmed) {
    shareBtn.textContent = 'Tap again';
    shareBtn.classList.add('armed');
    shareArmed = window.setTimeout(() => {
      shareArmed = 0;
      shareBtn.classList.remove('armed');
      if (!shared) shareBtn.textContent = 'Post my result';
    }, 4000);
    return;
  }
  window.clearTimeout(shareArmed);
  shareArmed = 0;
  shareBtn.classList.remove('armed');
  shareBtn.disabled = true;
  void (async () => {
    // The comment goes out under the player's own name, so Reddit asks them first.
    if (!(await mayActAsPlayer(event))) {
      shareBtn.disabled = false;
      shareBtn.textContent = 'Post my result';
      return;
    }
    shareBtn.textContent = 'Posting';
    const response = await sendComment();
    if (response.status === 'ok') {
      shared = true;
      shareBtn.textContent = 'Posted';
    } else {
      shareBtn.disabled = false;
      shareBtn.textContent = 'Post my result';
      el('card-next').textContent = response.message;
    }
  })();
});

// One tap to have tomorrow's pond turn up in the player's feed.
const joinBtn = el<HTMLButtonElement>('join-btn');
let joined = false;
let joinByHand = false; // Reddit would not let the app join for the player
const refreshJoin = (): void => {
  joinBtn.hidden = !init?.subreddit || !init.username || (init.joined && !joined);
  if (joined) joinBtn.textContent = 'Joined';
  else if (joinByHand && init?.subreddit) joinBtn.textContent = `Open r/${init.subreddit} to join`;
  else if (init?.subreddit) joinBtn.textContent = `Join r/${init.subreddit}`;
};
// Joining happens in the player's name, so Reddit asks them for consent first.
const mayActAsPlayer = async (event: Event): Promise<boolean> => {
  try {
    return await canRunAsUser(event);
  } catch {
    return true; // outside Reddit there is nobody to ask
  }
};
joinBtn.addEventListener('click', (event) => {
  if (joined) return;
  if (joinByHand && init?.subreddit) {
    try {
      navigateTo(`https://www.reddit.com/r/${init.subreddit}/`);
    } catch {
      // Outside Reddit there is nowhere to go.
    }
    return;
  }
  joinBtn.disabled = true;
  void (async () => {
    if (!(await mayActAsPlayer(event))) {
      joinBtn.disabled = false;
      return;
    }
    // Fresh consent can take a moment to reach the server, so try twice.
    let response = await sendJoin();
    if (response.status !== 'ok') {
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
      response = await sendJoin();
    }
    if (response.status === 'ok') {
      refreshCard();
      joined = true;
      refreshJoin();
    } else {
      joinBtn.disabled = false;
      joinByHand = true;
      refreshJoin();
    }
  })();
});

el<HTMLButtonElement>('again-btn').addEventListener('click', () => {
  enterAim('practice');
});

const soundBtn = el<HTMLButtonElement>('sound-btn');
const refreshSound = (): void => {
  soundBtn.setAttribute('aria-pressed', String(!isMuted()));
  soundBtn.setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Turn sound off');
  soundBtn.classList.toggle('off', isMuted());
};
soundBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  wake();
  refreshSound();
  if (!isMuted()) playSkip(2, 0.5);
});
refreshSound();

window.addEventListener('resize', () => {
  renderer.resize();
  refreshFocus();
});
window.setInterval(() => {
  if (phase === 'result') refreshCard();
}, 30000);

const start = async (): Promise<void> => {
  window.requestAnimationFrame(frame);
  try {
    init = await fetchInit();
  } catch {
    setHint('Could not reach the pond. Reload to try again');
    return;
  }
  todayPond = makePond(init.day);
  practicePond = makePond(shiftDay(init.day, -1));
  mine = init.mine;
  standing = init.standing;
  if (mine && standing) showResult();
  else if (!init.username) enterAim('practice');
  else enterAim('real');
};

void start();
