import { context, reddit } from '@devvit/web/server';
import { getProfile } from './throws';

// What a player has earned, shown next to their name wherever they comment
// in the community: the last pond they won, their streak, their best stone.
export const flairText = (profile: { streak: number; best: number | null; won: number | null }): string => {
  const parts: string[] = [];
  if (profile.won !== null) parts.push(`Closest on Pond #${profile.won}`);
  if (profile.streak >= 2) parts.push(`${profile.streak}-day streak`);
  if (profile.best !== null) parts.push(`Best ${profile.best.toFixed(2)} m`);
  return parts.slice(0, 2).join(' · ');
};

// Flair is a courtesy: if Reddit says no, the game goes on without it.
export const updateFlair = async (user: string, today: string): Promise<void> => {
  try {
    const { subredditName } = context;
    if (!subredditName) return;
    const text = flairText(await getProfile(user, today));
    if (!text) return;
    await reddit.setUserFlair({
      subredditName,
      username: user,
      text,
      backgroundColor: '#1b2362',
      textColor: 'light',
    });
  } catch (error) {
    console.error(`Could not set flair for ${user}: ${error}`);
  }
};
