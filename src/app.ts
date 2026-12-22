import "dotenv/config";
import { App, SocketModeReceiver, type BlockAction, type StaticSelectAction } from "@slack/bolt";
import { WebClient } from "@slack/web-api";
import {
  trackThread,
  getThreadPolicy,
  claimMessage,
  recordPost,
  getTotalPosts,
  getPostsInWindow,
  hasPostedBefore,
} from "./db.js";
import { buildComposeView, COMPOSE_MODE_ACTION_ID, hasCustomInputs, isCustomMode, parseComposePolicy } from "./compose.js";
import { describePolicy, limitReason } from "./thread-rules.js";

const REQUIRED_ENV = [
  "SLACK_APP_TOKEN",
  "SLACK_BOT_TOKEN",
  "SLACK_SIGNING_SECRET",
  "SLACK_USER_TOKEN",
];
const missingEnv = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missingEnv.length > 0) {
  console.error(`Missing required env vars: ${missingEnv.join(", ")}`);
  process.exit(1);
}

// Any uncaught error leaves state in doubt, so exit and let the container restart.
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  process.exit(1);
});

// Message subtypes that carry user-authored replies and must be counted.
const COUNTED_SUBTYPES = new Set(["thread_broadcast", "file_share", "me_message"]);

const receiver = new SocketModeReceiver({
  appToken: process.env.SLACK_APP_TOKEN!,
  clientPingTimeout: 30000,
  serverPingTimeout: 30000,
});

const userClient = new WebClient(process.env.SLACK_USER_TOKEN);

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  receiver,
});

app.error(async (error) => {
  console.error("Unhandled Bolt error:", error);
});

let ownBotId: string | undefined;

// Deletes run one at a time; each caller gets whether its own delete succeeded.
let deleteChain: Promise<unknown> = Promise.resolve();

function removeMessage(msg: any): Promise<boolean> {
  const run = deleteChain.then(async () => {
    if (msg.subtype === "file_share") {
      for (const file of msg.files ?? []) {
        try {
          await userClient.files.delete({ file: file.id });
        } catch (e: any) {
          console.error(`Failed to delete file ${file.id}:`, e?.data?.error ?? e);
        }
      }
    }
    try {
      await userClient.chat.delete({ channel: msg.channel, ts: msg.ts });
      return true;
    } catch (e: any) {
      console.error(`Failed to delete message ${msg.ts}:`, e?.data?.error ?? e);
      return false;
    }
  });
  deleteChain = run.catch(() => {});
  return run;
}

app.command("/softpause", async ({ ack, body, client }) => {
  await ack();

  await client.views.open({
    trigger_id: body.trigger_id,
    view: buildComposeView(body.channel_id),
  });
});

app.action<BlockAction<StaticSelectAction>>(COMPOSE_MODE_ACTION_ID, async ({ ack, body, action, client }) => {
  await ack();
  const view = body.view;
  if (!view || view.callback_id !== "soft_pause_compose") return;

  const values = {
    ...view.state.values,
    [action.block_id]: {
      ...view.state.values[action.block_id],
      [action.action_id]: { selected_option: action.selected_option },
    },
  };
  if (isCustomMode(values) === hasCustomInputs(view.blocks)) return;
  await client.views.update({
    view_id: view.id,
    hash: view.hash,
    view: buildComposeView(view.private_metadata, values),
  });
});

app.view("soft_pause_compose", async ({ ack, body, view, client }) => {
  const values = view.state.values;
  // If Slack dropped a stale modal refresh, show the fields rather than
  // attempting to attach validation errors to blocks that aren't present.
  if (isCustomMode(values) && !hasCustomInputs(view.blocks)) {
    await ack({ response_action: "update", view: buildComposeView(view.private_metadata, values) });
    return;
  }
  const richText = values.message_block?.message_input?.rich_text_value;
  const parsed = parseComposePolicy(values);
  if (!richText?.elements?.length || "errors" in parsed) {
    await ack({
      response_action: "errors",
      errors: {
        ...(!richText?.elements?.length ? { message_block: "Write something before posting." } : {}),
        ...("errors" in parsed ? parsed.errors : {}),
      },
    });
    return;
  }
  await ack();

  const channelId = view.private_metadata;
  const userId = body.user.id;

  const attribution: any = {
    type: "rich_text_section",
    elements: [
      { type: "text", text: "\n\nSent by " },
      { type: "user", user_id: userId },
    ],
  };
  const blocks = [{ ...richText, elements: [...richText.elements, attribution] }];

  let result;
  try {
    result = await client.chat.postMessage({
      channel: channelId,
      blocks,
      text: "New Soft Pause thread",
      metadata: {
        event_type: "soft_pause_thread",
        event_payload: { creator: userId },
      },
    });
  } catch (e: any) {
    console.error(`Failed to post in ${channelId}:`, e?.data?.error ?? e);
    // The modal has already closed, so tell the author by DM what went wrong.
    await client.chat
      .postMessage({
        channel: userId,
        text: `Your Soft Pause could not be posted in <#${channelId}>: ${e?.data?.error ?? "unknown error"}`,
      })
      .catch((dmError) => console.error("Failed to DM author:", dmError));
    return;
  }

  const threadTs = result.ts!;

  trackThread(threadTs, channelId, userId, parsed.policy);

  try {
    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: `This thread allows ${describePolicy(parsed.policy)}. Make it count.`,
    });
  } catch (e: any) {
    console.error(`Failed to post rules in ${channelId}:`, e?.data?.error ?? e);
  }
});

app.event("message", async ({ event, client }) => {
  const msg = event as any;

  if (msg.subtype && !COUNTED_SUBTYPES.has(msg.subtype)) return;
  if (!msg.thread_ts || !msg.ts) return;
  // Skip this app's own posts (the rules notice); other bots are limited like users.
  if (msg.bot_id && msg.bot_id === ownBotId) return;
  const policy = getThreadPolicy(msg.thread_ts, msg.channel);
  if (!policy) return;
  if (!claimMessage(msg.channel, msg.ts)) return;

  const threadTs = msg.thread_ts;
  const channelId = msg.channel;
  const userId: string | undefined = msg.user;
  const limitedId = userId ?? `bot:${msg.bot_id}`;
  if (!userId && !msg.bot_id) return;

  const isFirstPost = !hasPostedBefore(threadTs, channelId, limitedId);
  const now = new Date();
  const totalPosts = policy.totalLimit === null ? 0 : getTotalPosts(threadTs, channelId, limitedId);
  const windowPosts = getPostsInWindow(threadTs, channelId, limitedId, policy, now);
  const reason = limitReason(policy, windowPosts, totalPosts);

  if (reason) {
    const removed = await removeMessage(msg);
    if (!userId) return;

    await client.chat.postEphemeral({
      channel: channelId,
      thread_ts: threadTs,
      user: userId,
      text: removed
        ? `Your message was removed — ${reason}`
        : `Your message is over the limit — ${reason} It could not be removed automatically; please ask an admin.`,
    });
    return;
  }

  recordPost(threadTs, channelId, limitedId, now);

  if (isFirstPost && userId) {
    await client.chat.postEphemeral({
      channel: channelId,
      thread_ts: threadTs,
      user: userId,
      text: `This thread allows ${describePolicy(policy)}. Messages over the limit may be removed.`,
    });
  }
});

(async () => {
  ownBotId = (await app.client.auth.test()).bot_id;
  await app.start();
  console.log("Soft Pause is running");
})().catch((err) => {
  console.error("Startup failed:", err);
  process.exit(1);
});
