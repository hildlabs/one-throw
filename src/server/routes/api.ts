import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import type { CommentResponse, InitResponse, MyThrow, ThrowResponse } from '../../shared/api';
import { dayKey, makePond, pondNumber } from '../../shared/pond';
import { clampThrow, simulate } from '../../shared/sim';
import { dayOfPost } from '../core/post';
import { countThrowers, getStanding, getStreak, getThrow, saveThrow } from '../core/throws';

export const api = new Hono();

api.get('/init', async (c) => {
  const today = dayKey(new Date());
  const day = await dayOfPost(context.postId);
  const username = (await reddit.getCurrentUsername()) ?? null;
  const throwers = await countThrowers(day);

  if (!username) {
    return c.json<InitResponse>({
      day, today, username: null, throwers, mine: null, standing: null, streak: 0,
    });
  }

  const mine = await getThrow(day, username);
  const standing = mine ? await getStanding(day, today, username) : null;
  const streak = standing ? standing.streak : await getStreak(username, today);
  return c.json<InitResponse>({ day, today, username, throwers, mine, standing, streak });
});

api.post('/throw', async (c) => {
  const username = await reddit.getCurrentUsername();
  if (!username) {
    return c.json<ThrowResponse>({ status: 'error', message: 'Log in to Reddit to throw.' }, 401);
  }

  const body: unknown = await c.req.json().catch(() => null);
  const input = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const { angle, power } = input;
  if (typeof angle !== 'number' || typeof power !== 'number' || !Number.isFinite(angle) || !Number.isFinite(power)) {
    return c.json<ThrowResponse>({ status: 'error', message: 'That throw could not be read.' }, 400);
  }

  const today = dayKey(new Date());
  const day = await dayOfPost(context.postId);
  const clamped = clampThrow(angle, power);
  const result = simulate(makePond(day), clamped.angle, clamped.power);
  const mine: MyThrow = {
    angle: clamped.angle,
    power: clamped.power,
    x: result.rest.x,
    y: result.rest.y,
    dist: result.dist,
    skips: result.skips,
    end: result.end,
  };

  const fresh = await saveThrow(day, today, username, mine);
  const stored = fresh ? mine : await getThrow(day, username);
  if (!stored) {
    return c.json<ThrowResponse>({ status: 'error', message: 'Your throw could not be saved. Try again.' }, 500);
  }
  const standing = await getStanding(day, today, username);
  return c.json<ThrowResponse>({ status: 'ok', mine: stored, standing });
});

// Posts the player's result as a comment from the app account, crediting them by name.
api.post('/comment', async (c) => {
  const username = await reddit.getCurrentUsername();
  const { postId } = context;
  if (!username || !postId) {
    return c.json<CommentResponse>({ status: 'error', message: 'Log in to Reddit to share.' }, 401);
  }
  const day = await dayOfPost(postId);
  const mine = await getThrow(day, username);
  if (!mine) {
    return c.json<CommentResponse>({ status: 'error', message: 'Throw first, then share.' }, 400);
  }
  // One comment per player per pond, however often the button is pressed.
  const first = await redis.hSetNX(`pond:${day}:shared`, username, '1');
  if (!first) return c.json<CommentResponse>({ status: 'ok' });
  const standing = await getStanding(day, dayKey(new Date()), username);
  const where =
    mine.end === 'pad' ? 'landed on a lily pad' : mine.end === 'shore' ? 'ended up in the reeds' : 'sank';
  const text =
    `u/${username} ${where} **${mine.dist.toFixed(2)} m** from the buoy after ${mine.skips} ` +
    `skip${mine.skips === 1 ? '' : 's'} — #${standing.rank} of ${standing.throwers} on Pond #${pondNumber(day)}.`;
  try {
    await reddit.submitComment({ id: postId, text });
    return c.json<CommentResponse>({ status: 'ok' });
  } catch (error) {
    console.error('comment failed', error);
    await redis.hDel(`pond:${day}:shared`, [username]);
    return c.json<CommentResponse>({ status: 'error', message: 'Could not post the comment.' }, 500);
  }
});
