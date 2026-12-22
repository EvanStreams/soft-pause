import { CLASSIC_POLICY, validateReplyPolicy, type ReplyPolicy } from "./reply-policy.js";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const dataDir = process.env.DATA_DIR ?? "/data";
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, "big-pause.sqlite"));

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS threads (
    thread_ts TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    creator_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (thread_ts, channel_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_ts TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    posted_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (thread_ts, channel_id) REFERENCES threads(thread_ts, channel_id)
  )
`);

db.exec(`
  CREATE INDEX IF NOT EXISTS posts_by_thread_user
    ON posts (thread_ts, channel_id, user_id, posted_at)
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS seen_messages (
    channel_id TEXT NOT NULL,
    message_ts TEXT NOT NULL,
    PRIMARY KEY (channel_id, message_ts)
  )
`);

// ALTER defaults preserve the rules on threads created before per-thread policies.
db.transaction(() => {
  const columns = db.pragma("table_info(threads)") as { name: string }[];
  for (const [name, definition] of [
    ["max_replies", "INTEGER NOT NULL DEFAULT 2"],
    ["window_minutes", "INTEGER DEFAULT NULL"],
    ["total_limit", "INTEGER DEFAULT 3"],
  ]) {
    if (!columns.some(column => column.name === name))
      db.exec(`ALTER TABLE threads ADD COLUMN ${name} ${definition}`);
  }
}).immediate();

export function trackThread(threadTs: string, channelId: string, creatorId: string, policy: ReplyPolicy = CLASSIC_POLICY) {
  validateReplyPolicy(policy);
  db.prepare(
    `INSERT OR IGNORE INTO threads (thread_ts, channel_id, creator_id, max_replies, window_minutes, total_limit)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(threadTs, channelId, creatorId, policy.maxReplies, policy.windowMinutes, policy.totalLimit);
}

export function getThreadPolicy(threadTs: string, channelId: string): ReplyPolicy | null {
  const row = db.prepare(
    `SELECT max_replies AS maxReplies, window_minutes AS windowMinutes, total_limit AS totalLimit
     FROM threads WHERE thread_ts = ? AND channel_id = ?`
  ).get(threadTs, channelId) as ReplyPolicy | undefined;
  return row ?? null;
}

// Returns false if this message was already handled (Slack can redeliver events).
export function claimMessage(channelId: string, messageTs: string): boolean {
  const result = db.prepare(
    "INSERT OR IGNORE INTO seen_messages (channel_id, message_ts) VALUES (?, ?)"
  ).run(channelId, messageTs);
  return result.changes > 0;
}

export function recordPost(threadTs: string, channelId: string, userId: string, now = new Date()) {
  db.prepare(
    "INSERT INTO posts (thread_ts, channel_id, user_id, posted_at) VALUES (?, ?, ?, ?)"
  ).run(threadTs, channelId, userId, sqlTimestamp(now));
}

export function getTotalPosts(threadTs: string, channelId: string, userId: string): number {
  const row = db.prepare(
    "SELECT COUNT(*) as count FROM posts WHERE thread_ts = ? AND channel_id = ? AND user_id = ?"
  ).get(threadTs, channelId, userId) as { count: number };
  return row.count;
}

// SQLite's original datetime('now') values have no fractional seconds. Canonicalize
// exact seconds to that same format so indexed text comparisons work across versions.
function sqlTimestamp(date: Date): string {
  return date.toISOString().replace("T", " ").replace(/(?:\.000)?Z$/, "");
}

export function getPostsInWindow(
  threadTs: string, channelId: string, userId: string, policy: ReplyPolicy, now = new Date()
): number {
  const start = new Date(now);
  const daily = policy.windowMinutes === null;
  if (policy.windowMinutes === null) start.setHours(0, 0, 0, 0);
  else start.setTime(now.getTime() - policy.windowMinutes * 60_000);
  const row = db.prepare(
    `SELECT COUNT(*) AS count FROM posts
     WHERE thread_ts = ? AND channel_id = ? AND user_id = ?
     AND posted_at ${daily ? ">=" : ">"} ? AND posted_at <= ?`
  ).get(threadTs, channelId, userId, sqlTimestamp(start), sqlTimestamp(now)) as { count: number };
  return row.count;
}

export function hasPostedBefore(threadTs: string, channelId: string, userId: string): boolean {
  const row = db.prepare(
    "SELECT 1 FROM posts WHERE thread_ts = ? AND channel_id = ? AND user_id = ? LIMIT 1"
  ).get(threadTs, channelId, userId);
  return row !== undefined;
}
