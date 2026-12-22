import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

test('legacy migration, fresh policies, precise windows and scope survive restart', async t => {
  const childDir = process.env.SOFT_PAUSE_TEST_CHILD_DIR;
  if (!childDir) {
    const dir = mkdtempSync(join(tmpdir(), 'softpause-db-test-'));
    t.after(() => rmSync(dir, {recursive:true, force:true}));
    // The production module keeps its connection open. Exit the child before
    // deleting the database so Windows does not reject the cleanup.
    const child = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url)], {
      encoding: 'utf8',
      env: {...process.env, SOFT_PAUSE_TEST_CHILD_DIR: dir, DATA_DIR: dir, TZ: 'Europe/Berlin'},
    });
    assert.equal(child.status, 0, child.error?.message ?? child.stdout + child.stderr);
    return;
  }
  const dir = childDir;
  const original = new Database(join(dir, 'big-pause.sqlite'));
  original.exec(`
    CREATE TABLE threads (thread_ts TEXT, channel_id TEXT, creator_id TEXT,
      created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY(thread_ts, channel_id));
    INSERT INTO threads(thread_ts, channel_id, creator_id) VALUES ('old','C','U');
    CREATE TABLE posts (id INTEGER PRIMARY KEY, thread_ts TEXT, channel_id TEXT, user_id TEXT,
      posted_at TEXT DEFAULT (datetime('now')));
    INSERT INTO posts(thread_ts,channel_id,user_id,posted_at)
      VALUES ('old','C','U','2026-03-28 22:59:59'), ('old','C','U','2026-03-28 23:00:00');
  `);
  original.close();
  const db = await import('../src/db.ts');
  assert.equal(typeof db.getThreadPolicy, 'function');
  const { CLASSIC_POLICY, SLOW_CHAT_POLICY, LEGACY_POLICY } = await import('../src/reply-policy.ts');
  assert.deepEqual(LEGACY_POLICY, {maxReplies:2,windowMinutes:null,totalLimit:3});
  assert.deepEqual(CLASSIC_POLICY, {maxReplies:5,windowMinutes:null,totalLimit:null});
  assert.deepEqual(SLOW_CHAT_POLICY, {maxReplies:2,windowMinutes:10,totalLimit:null});
  assert.deepEqual(db.getThreadPolicy('old','C'), LEGACY_POLICY);
  assert.equal(db.getThreadPolicy('missing','C'), null);
  const day = new Date('2026-03-29T18:00:00Z');
  assert.equal(db.getPostsInWindow('old','C','U', LEGACY_POLICY, day), 1);
  assert.equal(db.getTotalPosts('old','C','U'), 2);
  db.trackThread('T','C','owner', CLASSIC_POLICY);
  for (let i=0;i<5;i++) {
    assert.equal(db.getPostsInWindow('T','C','U', CLASSIC_POLICY,day), i);
    db.recordPost('T','C','U',day);
  }
  assert.equal(db.getPostsInWindow('T','C','U', CLASSIC_POLICY,day), 5);
  assert.equal(db.getPostsInWindow('T','C','U', CLASSIC_POLICY,new Date('2026-03-29T22:00:00Z')), 0);
  db.trackThread('T','C2','owner', SLOW_CHAT_POLICY);
  db.trackThread('T2','C','owner', SLOW_CHAT_POLICY);
  assert.equal(db.getPostsInWindow('T','C2','U', SLOW_CHAT_POLICY, day), 0);
  assert.equal(db.getPostsInWindow('T2','C','U', SLOW_CHAT_POLICY, day), 0);
  assert.equal(db.getPostsInWindow('T','C','other', CLASSIC_POLICY, day), 0);
  const custom = {maxReplies:13, windowMinutes:17, totalLimit:null};
  db.trackThread('T3','C','owner', custom);
  db.trackThread('T3','C','owner', CLASSIC_POLICY);
  assert.deepEqual(db.getThreadPolicy('T3','C'), custom);
  const cutoff = day.getTime() - 10*60_000;
  for (const ms of [cutoff-1, cutoff, cutoff+1, day.getTime(), day.getTime()+1])
    db.recordPost('T2','C','U',new Date(ms));
  assert.equal(db.getPostsInWindow('T2','C','U',SLOW_CHAT_POLICY,day), 2);
  for (const bad of [{...custom,maxReplies:0},{...custom,maxReplies:101},{...custom,windowMinutes:0},{...custom,windowMinutes:1441},{...custom,windowMinutes:1.5}])
    assert.throws(() => db.trackThread('bad','C','owner',bad), RangeError);
  const check = spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',
    "import {getThreadPolicy,getTotalPosts} from './src/db.ts'; console.log(JSON.stringify([getThreadPolicy('old','C'),getThreadPolicy('T3','C'),getTotalPosts('T','C','U')]))"
  ],{encoding:'utf8'});
  assert.equal(check.status,0,check.stderr);
  assert.deepEqual(JSON.parse(check.stdout),[LEGACY_POLICY,custom,5]);
});
