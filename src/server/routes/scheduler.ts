import { Hono } from 'hono';
import { createDailyPostOnce } from '../core/post';

export const scheduler = new Hono();

// Runs shortly after midnight UTC and opens the new day's pond.
scheduler.post('/daily-post', async (c) => {
  try {
    const post = await createDailyPostOnce();
    return c.json({ status: 'success', created: post?.id ?? null }, 200);
  } catch (error) {
    console.error(`Daily post failed: ${error}`);
    return c.json({ status: 'error' }, 500);
  }
});
