import type { CommentResponse, InitResponse, JoinResponse, Mark, MyThrow, Standing, ThrowResponse } from '../shared/api';
import { dayKey, isDayKey, makePond, makeRng } from '../shared/pond';
import { simulate } from '../shared/sim';

// Outside Reddit (local preview on localhost) there is no server, so a small
// stand-in keeps the game playable for development. It never runs on Reddit.
const LOCAL = ['localhost', '127.0.0.1'].includes(window.location.hostname);

const localDay = (): string => {
  const wanted = new URLSearchParams(window.location.search).get('day');
  return wanted && isDayKey(wanted) ? wanted : dayKey(new Date());
};

const localMarks = (day: string): Mark[] => {
  const pond = makePond(day);
  const rng = makeRng(`local-marks:${day}`);
  const names = ['pondskipper', 'flat_stone', 'reedwarbler', 'quietheron', 'mossy_bank', 'drizzle42', 'skimmer', 'lakeside_lou'];
  const marks: Mark[] = [];
  for (let i = 0; i < 46; i++) {
    const result = simulate(pond, (rng() - 0.5) * 0.7, 0.45 + rng() * 0.55);
    marks.push({ name: `${names[i % names.length]}${i}`, x: result.rest.x, y: result.rest.y, dist: result.dist });
  }
  return marks;
};

const localStanding = (day: string, mine: MyThrow): Standing => {
  const marks = [...localMarks(day), { name: 'you', x: mine.x, y: mine.y, dist: mine.dist }].sort(
    (a, b) => a.dist - b.dist
  );
  const face =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 60"><circle cx="20" cy="16" r="13" fill="#ff7a45"/><circle cx="15" cy="15" r="3" fill="#fff"/><circle cx="25" cy="15" r="3" fill="#fff"/><rect x="9" y="30" width="22" height="30" rx="8" fill="#3b82f6"/></svg>'
    );
  marks.slice(0, 3).forEach((mark, i) => {
    if (i !== 1) mark.avatar = face;
  });
  return {
    rank: marks.findIndex((m) => m.name === 'you') + 1,
    throwers: marks.length,
    marks,
    streak: 1,
    best: mine.dist,
  };
};

const localRead = (day: string): MyThrow | null => {
  try {
    const raw = window.localStorage.getItem(`one-throw:${day}`);
    return raw ? (JSON.parse(raw) as MyThrow) : null;
  } catch {
    return null;
  }
};

export const fetchInit = async (): Promise<InitResponse> => {
  if (LOCAL) {
    const day = localDay();
    const mine = localRead(day);
    const anonymous = new URLSearchParams(window.location.search).has('anon');
    return {
      day,
      today: dayKey(new Date()),
      username: anonymous ? null : 'you',
      throwers: localMarks(day).length + (mine ? 1 : 0),
      mine,
      standing: mine ? localStanding(day, mine) : null,
      streak: mine ? 1 : 0,
      best: mine ? mine.dist : null,
      subreddit: 'one_throw_daily_dev',
      joined: false,
      yesterday: { no: makePond(day).no - 1, name: 'reedwarbler34', dist: 0.84, throwers: 46 },
    };
  }
  const response = await fetch('/api/init');
  if (!response.ok) throw new Error(`init failed: ${response.status}`);
  return (await response.json()) as InitResponse;
};

export const sendThrow = async (angle: number, power: number): Promise<ThrowResponse> => {
  if (LOCAL) {
    const day = localDay();
    const result = simulate(makePond(day), angle, power);
    const mine: MyThrow = {
      angle,
      power,
      x: result.rest.x,
      y: result.rest.y,
      dist: result.dist,
      skips: result.skips,
      end: result.end,
    };
    try {
      window.localStorage.setItem(`one-throw:${day}`, JSON.stringify(mine));
    } catch {
      // Storage can be unavailable; the throw still counts for this session.
    }
    return { status: 'ok', mine, standing: localStanding(day, mine) };
  }
  try {
    const response = await fetch('/api/throw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ angle, power }),
    });
    return (await response.json()) as ThrowResponse;
  } catch {
    return { status: 'error', message: 'No connection. Your throw was not counted.' };
  }
};

export const sendComment = async (): Promise<CommentResponse> => {
  if (LOCAL) return { status: 'ok' };
  try {
    const response = await fetch('/api/comment', { method: 'POST' });
    return (await response.json()) as CommentResponse;
  } catch {
    return { status: 'error', message: 'No connection.' };
  }
};

export const sendJoin = async (): Promise<JoinResponse> => {
  if (LOCAL) return { status: 'ok' };
  try {
    const response = await fetch('/api/join', { method: 'POST' });
    return (await response.json()) as JoinResponse;
  } catch {
    return { status: 'error', message: 'No connection.' };
  }
};
