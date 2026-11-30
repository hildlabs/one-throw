# One Throw

A daily game for Reddit. Every day there is a new pond with a buoy somewhere on it. You get exactly one stone. Skip it across the water and sink it as close to the buoy as you can. After your throw you see where everyone else's stone ended up.

## How to play

1. Open today's post and tap **Throw today's stone**.
2. Drag back anywhere on the pond, like pulling a slingshot. The dotted line shows the first hop only. The rest is yours to judge.
3. Let go. The stone skips, loses speed with every hop, drifts with the wind and finally sinks.
4. Your distance to the buoy is your score. Lower is better.

Things on the pond:

- **Wind** pushes the stone while it is in the air. The streaks on the water and the arrow in the corner show where it blows.
- **Lily pads** catch the stone. It stays where it lands.
- **Rocks** knock the stone off in a new direction.
- **The bank** ends the throw. A stone that leaves the water is out.

Not sure about your aim? Yesterday's pond stays open as a practice pond, with as many throws as you like.

Keyboard: arrow keys aim, Enter throws.

## Daily loop

- A new pond opens at 00:00 UTC in a new post. Wind, buoy, lily pads and rocks change every day.
- Some days come with a condition that changes how the pond plays: Still water, Stiff breeze, Lily bloom, Rock garden, Long water, Short water.
- Each new post opens with a comment naming the three closest stones from the day before, and the post itself tells you whose throw you have to beat.
- One throw per player per pond. The throw is replayed on the server from the two numbers the player sends (angle and power), so results cannot be made up.
- After the throw: your distance, your rank among today's throwers, your streak, and the pond with everyone's stones on it. You can post your result as a comment in your own name (it takes two taps, so it never happens by accident). Results collect as replies under one stickied comment, so the rest of the thread stays free for talk.
- Your flair in the community shows what you have earned: the last pond you won, your streak, your best stone. The closest thrower of the day keeps the title until someone else takes it.
- The three closest throwers appear with their snoovatars, and one tap on the result card joins the community so tomorrow's pond reaches your feed.
- Sound is synthesised in the browser and can be switched off in the header.

## Built with

Devvit Web, TypeScript, Canvas 2D, Hono, Redis. No game engine.

- `src/shared` pond generation and the throw simulation, used by both client and server
- `src/client` the game and the feed view
- `src/server` API, daily post scheduler, storage

## Commands

- `npm run dev` play-test on Reddit
- `npm run build` build client and server
- `npm run deploy` upload a new version
