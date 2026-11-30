import { reddit, redis } from '@devvit/web/server';
import { dayKey, makePond, pondNumber, shiftDay } from '../../shared/pond';
import { updateFlair } from './flair';
import { countThrowers, clearWon, getPodium, markWon } from './throws';

const postDayKey = (postId: string): string => `post:${postId}:day`;

const title = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `One Throw · Pond #${pondNumber(day)} · ${date}`;
};

// A comment under the new pond: who came closest yesterday, and what today is like.
const announce = async (postId: `t3_${string}`, day: string): Promise<void> => {
  const before = shiftDay(day, -1);
  const podium = await getPodium(before, 3);
  const lines: string[] = [];
  const condition = makePond(day).condition;
  if (condition.note) lines.push(`**${condition.name}.** ${condition.note}.`);
  if (podium.length > 0) {
    const throwers = await countThrowers(before);
    lines.push(
      `Closest on Pond #${pondNumber(before)}, out of ${throwers} stone${throwers === 1 ? '' : 's'}:`,
      podium.map((entry, i) => `${i + 1}. u/${entry.name}, ${entry.dist.toFixed(2)} m`).join('\n')
    );
  }
  // Yesterday's closest thrower wears it as flair until someone else takes it.
  const [winner] = podium;
  if (winner) {
    const last = await redis.get('champion');
    if (last && last !== winner.name) {
      await clearWon(last);
      await updateFlair(last, day);
    }
    await markWon(winner.name, pondNumber(before));
    await redis.set('champion', winner.name);
    await updateFlair(winner.name, day);
  }
  // Stickied, so that the results players post collect underneath it.
  lines.push('Results go in the replies. How did your stone do?');
  const comment = await reddit.submitComment({ id: postId, text: lines.join('\n\n') });
  await redis.set(`post:${postId}:sticky`, comment.id);
  await comment.distinguish(true);
};

// One post per day. Each post stays bound to its own pond forever.
export const createPost = async (day: string = dayKey(new Date())) => {
  const post = await reddit.submitCustomPost({ title: title(day) });
  await redis.set(postDayKey(post.id), day);
  await redis.set(`day:${day}:post`, post.id);
  try {
    await announce(post.id, day);
  } catch (error) {
    // The pond is open either way; the roll of honour is a courtesy.
    console.error(`Could not post yesterday's results: ${error}`);
  }
  return post;
};

export const createDailyPostOnce = async () => {
  const day = dayKey(new Date());
  const existing = await redis.get(`day:${day}:post`);
  if (existing) return undefined;
  return await createPost(day);
};

export const dayOfPost = async (postId: string | undefined): Promise<string> => {
  if (!postId) return dayKey(new Date());
  return (await redis.get(postDayKey(postId))) ?? dayKey(new Date());
};

// Where a player's result comment belongs: under the stickied comment if there is one.
export const resultThread = async (postId: `t3_${string}`): Promise<`t3_${string}` | `t1_${string}`> => {
  const sticky = await redis.get(`post:${postId}:sticky`);
  return sticky?.startsWith('t1_') ? (sticky as `t1_${string}`) : postId;
};
