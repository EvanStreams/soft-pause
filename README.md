# Soft Pause

Run `/softpause` in Slack, write your thread opener, and choose a reply limit.
Limits apply separately to each participant in each thread.

- **Classic** (default for new threads): 5 replies per calendar day, using the bot server's time zone.
- **Slow chat:** 2 replies in any rolling 10-minute window.
- **Custom:** choose 1–100 replies and either a calendar day or a rolling window of 1–1440 minutes.

New threads have no lifetime cap. Existing threads keep their original 2 replies
per day and 3 total. The bot posts the selected rule in the thread.

## Test locally

Use Node.js 22 or later. These checks do not need Slack credentials:

    npm ci
    npm run build
    npm test

For a live smoke test, use a separate Slack test app and sandbox channel. Use the
test app's own slash command and credentials, and start with a fresh `DATA_DIR`.
Never point a development build at the production workspace: Soft Pause can
delete over-limit replies.

1. Open the composer and type a draft before changing presets. The draft should
   stay in place, and the custom fields should only appear in Custom mode.
2. Post with Classic. Confirm 5 replies from one person stay, the sixth is
   blocked, and a second person can still reply.
3. Post a Slow chat thread. Confirm two replies stay, the third is blocked,
   and another is allowed after the oldest reply is ten minutes old.
4. Try Custom with invalid values, then post with 1 reply per minute. Confirm
   invalid settings don't post a thread and the one-minute option is enforced.
