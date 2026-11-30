export type Mark = {
  name: string;
  x: number;
  y: number;
  dist: number;
};

export type MyThrow = {
  angle: number;
  power: number;
  x: number;
  y: number;
  dist: number;
  skips: number;
  end: 'sink' | 'pad' | 'shore';
};

export type Standing = {
  rank: number; // 1 = closest
  throwers: number;
  marks: Mark[]; // closest first, capped
  streak: number;
  best: number | null; // personal best distance, metres
};

export type InitResponse = {
  day: string;
  today: string;
  username: string | null;
  throwers: number;
  mine: MyThrow | null;
  standing: Standing | null; // only once you have thrown
  streak: number;
};

export type ThrowRequest = { angle: number; power: number };

export type ThrowResponse =
  | { status: 'ok'; mine: MyThrow; standing: Standing }
  | { status: 'error'; message: string };

export type CommentResponse = { status: 'ok' } | { status: 'error'; message: string };
