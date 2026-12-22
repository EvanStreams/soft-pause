import assert from "node:assert/strict";
import test from "node:test";
import { describePolicy, limitReason } from "../src/thread-rules.js";

const classic = { maxReplies: 5, windowMinutes: null, totalLimit: null };
const slowChat = { maxReplies: 2, windowMinutes: 10, totalLimit: null };
const legacy = { maxReplies: 2, windowMinutes: null, totalLimit: 3 };

test("Classic allows five replies per day regardless of lifetime usage", () => {
  for (let count = 0; count < 5; count++) {
    assert.equal(limitReason(classic, count, 10 + count), null);
  }
  assert.match(limitReason(classic, 5, 15) ?? "", /5 replies for today/);
});

test("rolling-window feedback reflects the chosen interval", () => {
  assert.equal(limitReason(slowChat, 1, 100), null);
  assert.match(limitReason(slowChat, 2, 100) ?? "", /2 replies in the last 10 minutes/);
  assert.match(describePolicy(slowChat), /2 replies per person in any 10-minute window/);
});

test("legacy threads continue to enforce their daily and lifetime limits", () => {
  assert.match(limitReason(legacy, 2, 2) ?? "", /2 replies for today/);
  assert.match(limitReason(legacy, 0, 3) ?? "", /all 3 of your replies/);
  assert.match(describePolicy(legacy), /3 total/);
});

test("public rules use the correct singular labels and omit uncapped lifetime", () => {
  assert.equal(describePolicy(classic), "5 replies per person per day");
  assert.equal(describePolicy({ maxReplies: 1, windowMinutes: 1, totalLimit: null }), "1 reply per person in any 1-minute window");
});
