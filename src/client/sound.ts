// All sounds are synthesised here with Web Audio: no audio files to load.
// The audio context only starts after the player's first touch.

const STORE_KEY = 'one-throw:sound';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let muted = false;

try {
  muted = window.localStorage.getItem(STORE_KEY) === 'off';
} catch {
  // No storage: sound stays on for this visit.
}

export const isMuted = (): boolean => muted;

export const setMuted = (next: boolean): void => {
  muted = next;
  if (master && ctx) master.gain.setTargetAtTime(next ? 0 : 0.9, ctx.currentTime, 0.02);
  try {
    window.localStorage.setItem(STORE_KEY, next ? 'off' : 'on');
  } catch {
    // Not remembered, still applied.
  }
};

// Call from a pointer or key event so the browser allows audio.
export const wake = (): void => {
  if (muted && !ctx) return;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(ctx.destination);
      const length = Math.floor(ctx.sampleRate * 0.6);
      noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
};

type Tone = { from: number; to: number; time: number; gain: number; type?: OscillatorType; delay?: number };
type Hiss = { time: number; gain: number; freq: number; q?: number; kind?: BiquadFilterType; delay?: number; sweepTo?: number };

const tone = ({ from, to, time, gain, type = 'sine', delay = 0 }: Tone): void => {
  if (!ctx || !master) return;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + time);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.006);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + time);
  osc.connect(amp).connect(master);
  osc.start(start);
  osc.stop(start + time + 0.02);
};

const hiss = ({ time, gain, freq, q = 0.8, kind = 'bandpass', delay = 0, sweepTo }: Hiss): void => {
  if (!ctx || !master || !noise) return;
  const start = ctx.currentTime + delay;
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = kind;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(freq, start);
  if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, start + time);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + time);
  source.connect(filter).connect(amp).connect(master);
  source.start(start, Math.random() * 0.2);
  source.stop(start + time + 0.02);
};

// The whip of the release, louder with more power.
export const playRelease = (power: number): void => {
  hiss({ time: 0.22, gain: 0.05 + power * 0.1, freq: 500, sweepTo: 2600, q: 1.2 });
};

// A skip: a bright "plip". Each one a little higher and shorter than the last.
export const playSkip = (index: number, strength: number): void => {
  const pitch = 620 * Math.pow(1.07, Math.min(index, 9));
  const loud = 0.1 + Math.min(1, strength) * 0.16;
  tone({ from: pitch * 1.7, to: pitch, time: 0.085, gain: loud });
  hiss({ time: 0.07, gain: loud * 0.5, freq: 3200, q: 0.7 });
};

// The stone goes under: a low "plop" with a bubble after it.
export const playSink = (): void => {
  tone({ from: 310, to: 82, time: 0.26, gain: 0.34 });
  hiss({ time: 0.3, gain: 0.12, freq: 900, sweepTo: 300, q: 0.6 });
  tone({ from: 240, to: 520, time: 0.07, gain: 0.07, delay: 0.24 });
  tone({ from: 300, to: 640, time: 0.06, gain: 0.05, delay: 0.36 });
};

// Landing on a lily pad: a soft, dull pat.
export const playPad = (): void => {
  tone({ from: 190, to: 120, time: 0.11, gain: 0.26, type: 'triangle' });
  hiss({ time: 0.09, gain: 0.07, freq: 700, q: 0.5 });
};

// Stone on rock: a hard clack.
export const playRock = (): void => {
  tone({ from: 1900, to: 1250, time: 0.035, gain: 0.2, type: 'triangle' });
  tone({ from: 760, to: 610, time: 0.05, gain: 0.12, type: 'square' });
  hiss({ time: 0.04, gain: 0.14, freq: 4200, q: 0.9, kind: 'highpass' });
};

// Into the reeds.
export const playReeds = (): void => {
  hiss({ time: 0.34, gain: 0.13, freq: 2400, sweepTo: 900, q: 0.5 });
  hiss({ time: 0.2, gain: 0.07, freq: 5200, q: 1, delay: 0.06 });
};

// The result slip arrives: two short notes, like a stamp.
export const playStamp = (good: boolean): void => {
  tone({ from: 392, to: 392, time: 0.12, gain: 0.1, type: 'triangle' });
  tone({ from: good ? 587 : 494, to: good ? 587 : 494, time: 0.2, gain: 0.1, type: 'triangle', delay: 0.11 });
};
