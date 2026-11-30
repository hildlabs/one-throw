import { reddit, redis } from '@devvit/web/server';
import { dayKey, pondNumber } from '../../shared/pond';

const postDayKey = (postId: string): string => `post:${postId}:day`;

const title = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `One Throw · Pond #${pondNumber(day)} · ${date}`;
};

// One post per day. Each post stays bound to its own pond forever.
export const createPost = async (day: string = dayKey(new Date())) => {
  const post = await reddit.submitCustomPost({ title: title(day) });
  await redis.set(postDayKey(post.id), day);
  await redis.set(`day:${day}:post`, post.id);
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
