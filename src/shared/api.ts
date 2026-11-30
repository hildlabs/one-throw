export type Mark = {
  name: string;
  x: number;
  y: number;
  dist: number;
  avatar?: string; // snoovatar, only for the podium and the player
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

// The closest stone on the pond before this one.
export type Yesterday = { no: number; name: string; dist: number; throwers: number };

export type InitResponse = {
  day: string;
  today: string;
  username: string | null;
  throwers: number;
  mine: MyThrow | null;
  standing: Standing | null; // only once you have thrown
  streak: number;
  best: number | null;
  subreddit: string | null;
  joined: boolean; // has pressed Join here before
  yesterday: Yesterday | null;
};

export type ThrowRequest = { angle: number; power: number };

export type ThrowResponse =
  | { status: 'ok'; mine: MyThrow; standing: Standing }
  | { status: 'error'; message: string };

export type JoinResponse = { status: 'ok' } | { status: 'error'; message: string };

export type CommentResponse = { status: 'ok' } | { status: 'error'; message: string };
