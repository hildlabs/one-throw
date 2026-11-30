import { reddit, redis } from '@devvit/web/server';
import type { Mark, MyThrow, Standing } from '../../shared/api';
import { shiftDay } from '../../shared/pond';

const MARK_LIMIT = 300;

const throwsKey = (day: string): string => `pond:${day}:throws`;
const rankKey = (day: string): string => `pond:${day}:rank`;
const userKey = (user: string): string => `user:${user}`;

const parseThrow = (raw: string | null | undefined): MyThrow | null => {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (
      typeof v.angle !== 'number' ||
      typeof v.power !== 'number' ||
      typeof v.x !== 'number' ||
      typeof v.y !== 'number' ||
      typeof v.dist !== 'number' ||
      typeof v.skips !== 'number' ||
      (v.end !== 'sink' && v.end !== 'pad' && v.end !== 'shore')
    ) {
      return null;
    }
    return { angle: v.angle, power: v.power, x: v.x, y: v.y, dist: v.dist, skips: v.skips, end: v.end };
  } catch {
    return null;
  }
};

export const getThrow = async (day: string, user: string): Promise<MyThrow | null> =>
  parseThrow(await redis.hGet(throwsKey(day), user));

export const countThrowers = async (day: string): Promise<number> => redis.zCard(rankKey(day));

export type Profile = { streak: number; best: number | null; joined: boolean; won: number | null };

export const getProfile = async (user: string, today: string): Promise<Profile> => {
  const data = await redis.hGetAll(userKey(user));
  const last = data.lastDay;
  // A streak is alive if you threw today or yesterday.
  const alive = last === today || last === shiftDay(today, -1);
  return {
    streak: alive ? Number(data.streak ?? 0) : 0,
    best: data.best === undefined ? null : Number(data.best),
    joined: data.joined === '1',
    won: data.won === undefined ? null : Number(data.won),
  };
};

export const markJoined = async (user: string): Promise<void> => {
  await redis.hSet(userKey(user), { joined: '1' });
};

// The pond a player last won, kept for their flair.
export const markWon = async (user: string, pondNo: number): Promise<void> => {
  await redis.hSet(userKey(user), { won: String(pondNo) });
};

export const clearWon = async (user: string): Promise<void> => {
  await redis.hDel(userKey(user), ['won']);
};

// Snoovatars change rarely, so one lookup a day per player is plenty.
const getAvatar = async (user: string): Promise<string | undefined> => {
  const key = `face:${user}`;
  try {
    const cached = await redis.get(key);
    if (cached !== undefined && cached !== null) return cached || undefined;
    const url = (await reddit.getSnoovatarUrl(user)) ?? '';
    // No avatar yet is worth asking again soon; a found one keeps for a day.
    await redis.set(key, url, { expiration: new Date(Date.now() + (url ? 86_400_000 : 600_000)) });
    return url || undefined;
  } catch {
    return undefined;
  }
};

// Returns false when this player has already thrown into this pond.
export const saveThrow = async (
  day: string,
  today: string,
  user: string,
  mine: MyThrow
): Promise<boolean> => {
  const fresh = await redis.hSetNX(throwsKey(day), user, JSON.stringify(mine));
  if (!fresh) return false;
  await redis.zAdd(rankKey(day), { member: user, score: mine.dist });

  const data = await redis.hGetAll(userKey(user));
  const update: Record<string, string> = {};
  if (day === today && data.lastDay !== today) {
    const alive = data.lastDay === shiftDay(today, -1);
    update.streak = String(alive ? Number(data.streak ?? 0) + 1 : 1);
    update.lastDay = today;
  }
  const best = data.best === undefined ? undefined : Number(data.best);
  if (best === undefined || mine.dist < best) update.best = String(mine.dist);
  if (Object.keys(update).length > 0) await redis.hSet(userKey(user), update);
  return true;
};

export const getStanding = async (day: string, today: string, user: string): Promise<Standing> => {
  const [rank, throwers, top, profile] = await Promise.all([
    redis.zRank(rankKey(day), user),
    redis.zCard(rankKey(day)),
    redis.zRange(rankKey(day), 0, MARK_LIMIT - 1, { by: 'rank' }),
    redis.hGetAll(userKey(user)),
  ]);

  const names = top.map((entry) => entry.member);
  if (!names.includes(user)) names.push(user);
  const raws = names.length > 0 ? await redis.hMGet(throwsKey(day), names) : [];
  const marks: Mark[] = [];
  names.forEach((name, i) => {
    const t = parseThrow(raws[i]);
    if (t) marks.push({ name, x: t.x, y: t.y, dist: t.dist });
  });

  // Faces for the podium and for the player.
  const faces = marks.filter((mark, i) => i < 3 || mark.name === user);
  const urls = await Promise.all(faces.map((mark) => getAvatar(mark.name)));
  faces.forEach((mark, i) => {
    const url = urls[i];
    if (url) mark.avatar = url;
  });

  const last = profile.lastDay;
  const alive = last === today || last === shiftDay(today, -1);
  return {
    rank: (rank ?? 0) + 1,
    throwers,
    marks,
    streak: alive ? Number(profile.streak ?? 0) : 0,
    best: profile.best === undefined ? null : Number(profile.best),
  };
};

export type PodiumEntry = { name: string; dist: number };

export const getPodium = async (day: string, places: number): Promise<PodiumEntry[]> => {
  const top = await redis.zRange(rankKey(day), 0, places - 1, { by: 'rank' });
  return top.map((entry) => ({ name: entry.member, dist: entry.score }));
};
