import type { ModalView } from "@slack/types";
import { CLASSIC_POLICY, SLOW_CHAT_POLICY, type ReplyPolicy } from "./reply-policy.js";

export const COMPOSE_MODE_ACTION_ID = "policy_mode_select";
const modeBlock = "policy_mode";
const repliesBlock = "custom_replies";
const windowBlock = "custom_window";
const repliesAction = "custom_replies_input";
const windowAction = "custom_window_input";

export type ComposeState = Record<string, Record<string, {
  selected_option?: { value: string } | null;
  rich_text_value?: unknown;
  value?: string | null;
} | undefined> | undefined>;

const plain = (text: string) => ({ type: "plain_text" as const, text });
const modes = [
  { text: plain("Classic · 5 replies per day"), value: "classic" },
  { text: plain("Slow chat · 2 replies per 10 minutes"), value: "slow_chat" },
  { text: plain("Custom"), value: "custom" },
];
export const isCustomMode = (values: ComposeState) => selectedMode(values) === "custom";

const selectedMode = (values: ComposeState) =>
  values[modeBlock]?.[COMPOSE_MODE_ACTION_ID]?.selected_option?.value;

export function hasCustomInputs(blocks: ModalView["blocks"]): boolean {
  return blocks.some(block => block.block_id === repliesBlock);
}

export function buildComposeView(channelId: string, values: ComposeState = {}): ModalView {
  const active = modes.find(option => option.value === selectedMode(values)) ?? modes[0]!;
  const blocks: ModalView["blocks"] = [
    {
      type: "input",
      block_id: "message_block",
      element: { type: "rich_text_input", action_id: "message_input" },
      label: plain("Message"),
    },
    {
      type: "input",
      block_id: modeBlock,
      dispatch_action: true,
      element: {
        type: "static_select",
        action_id: COMPOSE_MODE_ACTION_ID,
        options: modes,
        initial_option: active,
      },
      label: plain("Reply limit per person"),
    },
  ];

  if (active.value === "custom") {
    const replies = values[repliesBlock]?.[repliesAction]?.value;
    const window = values[windowBlock]?.[windowAction]?.value;
    blocks.push(
      {
        type: "input",
        block_id: repliesBlock,
        optional: true,
        label: plain("Replies per person"),
        hint: plain("Enter a whole number from 1 to 100."),
        element: {
          type: "plain_text_input", action_id: repliesAction,
          ...(replies ? { initial_value: replies } : {}),
        },
      },
      {
        type: "input",
        block_id: windowBlock,
        optional: true,
        label: plain("Reply window"),
        hint: plain("Enter “day” for a calendar day or 1 to 1440 for a rolling window in minutes."),
        element: {
          type: "plain_text_input", action_id: windowAction,
          ...(window ? { initial_value: window } : {}),
        },
      },
    );
  }

  // Slack retains the draft on views.update when input block and action IDs stay stable.
  return {
    type: "modal",
    callback_id: "soft_pause_compose",
    private_metadata: channelId,
    title: plain("Soft Pause"),
    submit: plain("Post"),
    blocks,
  };
}

function boundedInteger(value: string, limit: number): number | undefined {
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return number >= 1 && number <= limit ? number : undefined;
}

export function parseComposePolicy(values: ComposeState):
  { policy: ReplyPolicy } | { errors: Record<string, string> } {
  const mode = selectedMode(values);
  if (mode === "classic") return { policy: CLASSIC_POLICY };
  if (mode === "slow_chat") return { policy: SLOW_CHAT_POLICY };
  if (mode !== "custom") return { errors: { [modeBlock]: "Choose a reply limit." } };

  const replies = boundedInteger(values[repliesBlock]?.[repliesAction]?.value?.trim() ?? "", 100);
  const input = values[windowBlock]?.[windowAction]?.value?.trim().toLowerCase() ?? "";
  const minutes = input === "day" ? null : boundedInteger(input, 1440);
  if (replies === undefined || minutes === undefined) {
    return { errors: {
      ...(replies === undefined ? { [repliesBlock]: "Enter a whole number from 1 to 100." } : {}),
      ...(minutes === undefined ? { [windowBlock]: "Enter day or a whole number from 1 to 1440." } : {}),
    } };
  }
  return { policy: { maxReplies: replies, windowMinutes: minutes, totalLimit: null } };
}
