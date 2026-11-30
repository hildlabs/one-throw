import { redis } from '@devvit/web/server';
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

export const getStreak = async (user: string, today: string): Promise<number> => {
  const data = await redis.hGetAll(userKey(user));
  const last = data.lastDay;
  const streak = Number(data.streak ?? 0);
  if (!last || !streak) return 0;
  // A streak is alive if you threw today or yesterday.
  return last === today || last === shiftDay(today, -1) ? streak : 0;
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
