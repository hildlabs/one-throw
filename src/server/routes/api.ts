import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import type { CommentResponse, InitResponse, JoinResponse, MyThrow, ThrowResponse, Yesterday } from '../../shared/api';
import { dayKey, makePond, pondNumber, shiftDay } from '../../shared/pond';
import { clampThrow, simulate } from '../../shared/sim';
import { dayOfPost, resultThread } from '../core/post';
import { updateFlair } from '../core/flair';
import { countThrowers, getPodium, getProfile, getStanding, getThrow, markJoined, saveThrow } from '../core/throws';

export const api = new Hono();

api.get('/init', async (c) => {
  const today = dayKey(new Date());
  const day = await dayOfPost(context.postId);
  const username = (await reddit.getCurrentUsername()) ?? null;
  const throwers = await countThrowers(day);

  const before = shiftDay(day, -1);
  const [leader] = await getPodium(before, 1);
  const yesterday: Yesterday | null = leader
    ? { no: pondNumber(before), name: leader.name, dist: leader.dist, throwers: await countThrowers(before) }
    : null;

  const subreddit = context.subredditName ?? null;
  if (!username) {
    return c.json<InitResponse>({
      day, today, username: null, throwers, mine: null, standing: null,
      streak: 0, best: null, subreddit, joined: false, yesterday,
    });
  }

  const mine = await getThrow(day, username);
  const standing = mine ? await getStanding(day, today, username) : null;
  // Players who threw before flair existed get theirs on the next visit.
  if (mine && (await redis.hSetNX(`flair:${today}`, username, '1'))) await updateFlair(username, today);
  const profile = await getProfile(username, today);
  return c.json<InitResponse>({
    day, today, username, throwers, mine, standing,
    streak: profile.streak, best: profile.best, subreddit, joined: profile.joined, yesterday,
  });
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
  if (fresh) await updateFlair(username, today);
  return c.json<ThrowResponse>({ status: 'ok', mine: stored, standing });
});

// Joins the community as the player, so tomorrow's pond reaches their feed.
api.post('/join', async (c) => {
  const username = await reddit.getCurrentUsername();
  if (!username) {
    return c.json<JoinResponse>({ status: 'error', message: 'Log in to Reddit to join.' }, 401);
  }
  try {
    await reddit.subscribeToCurrentSubreddit();
    await markJoined(username);
    return c.json<JoinResponse>({ status: 'ok' });
  } catch (error) {
    console.error('join failed', error);
    return c.json<JoinResponse>({ status: 'error', message: 'Could not join from here. Use the Join button on the community page.' }, 500);
  }
});

// Posts the player's result as their own comment, under the stickied one.
// Where Reddit does not let the app act for the player, the app account posts it and credits them.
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
  const told =
    `${mine.dist.toFixed(2)} m** from the buoy after ${mine.skips} skip${mine.skips === 1 ? '' : 's'}. ` +
    `That is #${standing.rank} of ${standing.throwers} on Pond #${pondNumber(day)}.`;
  const verb = where.charAt(0).toUpperCase() + where.slice(1);
  try {
    const id = await resultThread(postId);
    try {
      await reddit.submitComment({ id, text: `${verb} **${told}`, runAs: 'USER' });
    } catch (error) {
      console.error('comment as player failed, posting from the app account', error);
      await reddit.submitComment({ id, text: `u/${username} ${where} **${told}` });
    }
    return c.json<CommentResponse>({ status: 'ok' });
  } catch (error) {
    console.error('comment failed', error);
    await redis.hDel(`pond:${day}:shared`, [username]);
    return c.json<CommentResponse>({ status: 'error', message: 'Could not post the comment.' }, 500);
  }
});
