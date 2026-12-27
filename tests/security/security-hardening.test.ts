/**
 * Security hardening regression tests (2026-12 security audit).
 *
 * Covers:
 *   - H-01: non-canonical base64url challengeId aliases are rejected (one PoW = one action)
 *   - M-01: expiring challenges are rejected on flag / comment-vote / poll-vote
 *   - M-03: a challenge signed for another endpoint/purpose is rejected (reaction escalation bypass)
 *   - M-09: deleting a comment also deletes its likes/reports (no orphan voter_hash rows)
 *   - L-02: an empty ADMIN_SECRET fails closed (no empty-password login)
 *   - M-11: update manifest installerUrl is restricted to https + allowlisted origins
 */
import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Miniflare } from 'miniflare';
import {
  base64UrlToBytes,
  mineNonce,
  PROTOCOL_VERSION,
  serializeNonce,
} from '@staticlayer/protocol';
import { SECRETS, spawnWorker } from './worker.ts';
import { sanitizeInstallerUrl } from '../../packages/runtime/src/updates.ts';
import type { Env } from '../../packages/runtime/src/env.ts';

const BASE = 'https://staticlayer.test';
const HOST = 'example.com';
const ARTICLE = '/blog/x';

let mf: Miniflare | undefined;

afterEach(async () => {
  await mf?.dispose();
  mf = undefined;
});

async function login(): Promise<{ cookie: string; csrf: string }> {
  const res = await mf!.dispatchFetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: SECRETS.ADMIN_SECRET }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  const data = (await res.json()) as { csrf?: string };
  return { cookie, csrf: data.csrf as string };
}

interface Challenge {
  challengeId: string;
  hostContext: string;
  articlePath: string;
  difficulty: number;
  expiresAt: number;
  signature: string;
}

async function getChallenge(path: string): Promise<Challenge> {
  const res = await mf!.dispatchFetch(`${BASE}${path}`);
  expect(res.status).toBe(200);
  return (await res.json()) as Challenge;
}

const commentChallengeUrl = `/api/comments/challenge?hostContext=${HOST}&articlePath=${encodeURIComponent(ARTICLE)}`;
const pollChallengeUrl = `/api/polls/challenge?hostContext=${HOST}&articlePath=${encodeURIComponent(ARTICLE)}`;

/** All 4 textual base64url encodings that decode to the same 32 bytes. */
function challengeIdVariants(canonical: string): string[] {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = alphabet.indexOf(canonical[canonical.length - 1]!);
  const base = last & 0b111100;
  return [0, 1, 2, 3].map((low) => canonical.slice(0, -1) + alphabet[base + low]);
}

async function seedCommentAndPoll(): Promise<{ commentId: string }> {
  const db = await mf!.getD1Database('DB');
  const commentId = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      'INSERT INTO comments (id, article_path, nickname, body, status, created_at, challenge_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(commentId, ARTICLE, 'Alice', 'hello', 'approved', now, 'seed-comment')
    .run();
  await db
    .prepare(
      'INSERT INTO polls (id, article_path, question, options, multi, single_vote, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind('poll-1', ARTICLE, 'Best?', JSON.stringify(['A', 'B']), 0, 0, 'open', now)
    .run();
  return { commentId };
}

describe('H-01 — canonical challengeId only', () => {
  it('accepts exactly one of the four alias variants of one mined PoW', async () => {
    mf = await spawnWorker({ difficulty: 8 });
    const c = await getChallenge(commentChallengeUrl);
    const variants = challengeIdVariants(c.challengeId);
    expect(new Set(variants).size).toBe(4);
    expect(variants[0]).toBe(c.challengeId);

    const nonce = await mineNonce(
      {
        version: PROTOCOL_VERSION,
        hostContext: c.hostContext,
        articlePath: c.articlePath,
        nickname: 'Alice',
        body: 'one PoW, four aliases',
        challengeId: base64UrlToBytes(c.challengeId),
      },
      c.difficulty,
    );

    const statuses: number[] = [];
    for (const challengeId of variants) {
      const res = await mf.dispatchFetch(`${BASE}/api/comments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challengeId,
          hostContext: c.hostContext,
          articlePath: c.articlePath,
          nickname: 'Alice',
          body: 'one PoW, four aliases',
          difficulty: c.difficulty,
          expiresAt: c.expiresAt,
          signature: c.signature,
          nonce: serializeNonce(nonce),
        }),
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 400, 400, 400]);

    const db = await mf.getD1Database('DB');
    const comments = await db.prepare('SELECT COUNT(*) AS c FROM comments').first<{ c: number }>();
    const used = await db.prepare('SELECT COUNT(*) AS c FROM used_challenges').first<{ c: number }>();
    expect(comments?.c).toBe(1);
    expect(used?.c).toBe(1);
  });
});

describe('M-01 — expiry is enforced on every action', () => {
  it('rejects an expired challenge on flag, comment vote and poll vote (410)', async () => {
    mf = await spawnWorker({ difficulty: 8, challengeTtlSeconds: 0 });
    const { commentId } = await seedCommentAndPoll();

    // comment actions (flag / vote)
    for (const action of ['flag', 'vote'] as const) {
      const c = await getChallenge(commentChallengeUrl);
      const res = await mf.dispatchFetch(`${BASE}/api/comments/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challengeId: c.challengeId,
          hostContext: c.hostContext,
          articlePath: c.articlePath,
          commentId,
          difficulty: c.difficulty,
          expiresAt: c.expiresAt,
          signature: c.signature,
          nonce: 0,
        }),
      });
      expect(res.status, `expired challenge must be rejected on ${action}`).toBe(410);
    }

    // poll vote
    const c = await getChallenge(pollChallengeUrl);
    const res = await mf.dispatchFetch(`${BASE}/api/polls/vote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challengeId: c.challengeId,
        hostContext: c.hostContext,
        articlePath: c.articlePath,
        pollId: 'poll-1',
        option: 'A',
        difficulty: c.difficulty,
        expiresAt: c.expiresAt,
        signature: c.signature,
        nonce: 0,
      }),
    });
    expect(res.status).toBe(410);
  });
});

describe('M-03 — challenge purpose binding', () => {
  it('rejects a comment challenge used against the reactions endpoint', async () => {
    mf = await spawnWorker({
      difficulty: 8,
      reactionBase: 8,
      reactionCeiling: 12,
      reactionEscalationVotes: 1,
      reactionIntervalSeconds: 0,
    });
    const c = await getChallenge(commentChallengeUrl);
    // A nonce valid for the reaction payload at the cheap comment difficulty.
    const nonce = await mineNonce(
      {
        version: PROTOCOL_VERSION,
        hostContext: c.hostContext,
        articlePath: c.articlePath,
        nickname: '',
        body: '',
        challengeId: base64UrlToBytes(c.challengeId),
      },
      c.difficulty,
    );
    const res = await mf.dispatchFetch(`${BASE}/api/reactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challengeId: c.challengeId,
        hostContext: c.hostContext,
        articlePath: c.articlePath,
        reaction: '👍',
        difficulty: c.difficulty,
        expiresAt: c.expiresAt,
        signature: c.signature,
        nonce: serializeNonce(nonce),
      }),
    });
    expect(res.status).toBe(400);
    const db = await mf.getD1Database('DB');
    const rows = await db.prepare('SELECT COUNT(*) AS c FROM reactions').first<{ c: number }>();
    expect(rows?.c).toBe(0);
  });
});

describe('M-09 — comment deletion cascades to likes/reports', () => {
  it('removes comment_votes and comment_flags with the comment', async () => {
    mf = await spawnWorker({ difficulty: 8 });
    const db = await mf.getD1Database('DB');
    const now = Math.floor(Date.now() / 1000);
    const commentId = randomUUID();
    await db
      .prepare(
        'INSERT INTO comments (id, article_path, nickname, body, status, created_at, challenge_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(commentId, ARTICLE, 'Alice', 'hello', 'approved', now, 'seed-c')
      .run();
    await db
      .prepare(
        'INSERT INTO comment_votes (id, comment_id, created_at, challenge_id, voter_hash) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(randomUUID(), commentId, now, 'seed-vote', 'hash-1')
      .run();
    await db
      .prepare('INSERT INTO comment_flags (id, comment_id, created_at, challenge_id) VALUES (?, ?, ?, ?)')
      .bind(randomUUID(), commentId, now, 'seed-flag')
      .run();

    const auth = await login();
    const res = await mf.dispatchFetch(`${BASE}/api/admin/comments/${commentId}`, {
      method: 'DELETE',
      headers: { cookie: auth.cookie, 'X-CSRF-Token': auth.csrf },
    });
    expect(res.status).toBe(200);

    for (const table of ['comment_votes', 'comment_flags', 'comments']) {
      const row = await db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).first<{ c: number }>();
      expect(row?.c, `${table} must be empty after the comment is deleted`).toBe(0);
    }
  });
});

describe('L-02 — empty ADMIN_SECRET fails closed', () => {
  it('does not accept an empty password when ADMIN_SECRET is empty', async () => {
    mf = await spawnWorker({}, { ADMIN_SECRET: '' });
    const res = await mf.dispatchFetch(`${BASE}/api/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: '' }),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('M-11 — update manifest installer URL validation', () => {
  it('allows only https URLs on the allowlisted installer origin', () => {
    const env = {} as Env;
    expect(sanitizeInstallerUrl('https://staticlayer-installer.staticlayer.workers.dev', env)).toBe(
      'https://staticlayer-installer.staticlayer.workers.dev/',
    );
    expect(sanitizeInstallerUrl('https://staticlayer-installer.staticlayer.workers.dev/update', env)).toBe(
      'https://staticlayer-installer.staticlayer.workers.dev/update',
    );
    for (const bad of [
      'javascript:alert(1)',
      'http://staticlayer-installer.staticlayer.workers.dev',
      'https://evil.example/installer',
      '//evil.example/installer',
      'https://user:pass@staticlayer-installer.staticlayer.workers.dev',
      '',
      null,
      42,
    ]) {
      expect(sanitizeInstallerUrl(bad, env), String(bad)).toBeNull();
    }
    const custom = { INSTALLER_ALLOWED_ORIGINS: 'https://installer.example.com' } as Env;
    expect(sanitizeInstallerUrl('https://installer.example.com/x', custom)).toBe('https://installer.example.com/x');
    expect(sanitizeInstallerUrl('https://staticlayer-installer.staticlayer.workers.dev', custom)).toBeNull();
  });
});
