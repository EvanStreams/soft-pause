export interface ReplyPolicy {
  maxReplies: number;
  /** null = the server's local calendar day */
  windowMinutes: number | null;
  /** null = no lifetime cap */
  totalLimit: number | null;
}

export const CLASSIC_POLICY: Readonly<ReplyPolicy> = Object.freeze({ maxReplies: 5, windowMinutes: null, totalLimit: null });
export const SLOW_CHAT_POLICY: Readonly<ReplyPolicy> = Object.freeze({ maxReplies: 2, windowMinutes: 10, totalLimit: null });
export const LEGACY_POLICY: Readonly<ReplyPolicy> = Object.freeze({ maxReplies: 2, windowMinutes: null, totalLimit: 3 });

export function validateReplyPolicy(policy: ReplyPolicy): void {
  if (!Number.isInteger(policy.maxReplies) || policy.maxReplies < 1 || policy.maxReplies > 100)
    throw new RangeError("Reply limit must be a whole number from 1 to 100.");
  if (policy.windowMinutes !== null && (!Number.isInteger(policy.windowMinutes) || policy.windowMinutes < 1 || policy.windowMinutes > 1440))
    throw new RangeError("Rolling window must be a whole number from 1 to 1440 minutes.");
  if (policy.totalLimit !== null && (!Number.isSafeInteger(policy.totalLimit) || policy.totalLimit < 1))
    throw new RangeError("Total limit must be a positive whole number.");
}
