import type { ReplyPolicy } from "./reply-policy.js";

const replies = (count: number) => `${count} ${count === 1 ? "reply" : "replies"}`;
const minutes = (count: number) => `${count} ${count === 1 ? "minute" : "minutes"}`;

export function describePolicy(policy: ReplyPolicy): string {
  const window = policy.windowMinutes === null
    ? "per day"
    : `in any ${policy.windowMinutes}-minute window`;
  const total = policy.totalLimit === null ? "" : ` and ${policy.totalLimit} total`;
  return `${replies(policy.maxReplies)} per person ${window}${total}`;
}

export function limitReason(policy: ReplyPolicy, windowCount: number, totalCount: number): string | null {
  if (policy.totalLimit !== null && totalCount >= policy.totalLimit) {
    return `you've used all ${policy.totalLimit} of your replies in this thread.`;
  }
  if (windowCount < policy.maxReplies) return null;
  if (policy.windowMinutes === null) {
    return `you've used your ${replies(policy.maxReplies)} for today in this thread. Come back tomorrow!`;
  }
  return `you've used your ${replies(policy.maxReplies)} in the last ${minutes(policy.windowMinutes)}. Try again when an earlier reply leaves the window.`;
}
