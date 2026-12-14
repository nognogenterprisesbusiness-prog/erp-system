import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const migrationPath = path.resolve(
  process.cwd(),
  "supabase/migrations/20261214120000_ai_assistant_history_and_limits.sql"
);
const migrationSql = fs.readFileSync(migrationPath, "utf8");

const db = new PGlite();

// Minimal Supabase auth/role shim for PGlite testing.
await db.exec(`
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE SCHEMA IF NOT EXISTS private;
  DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  CREATE TABLE auth.users (
    id uuid PRIMARY KEY
  );

  CREATE OR REPLACE FUNCTION auth.uid()
  RETURNS uuid
  LANGUAGE sql
  STABLE
  AS $$
    SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  $$;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;

  INSERT INTO auth.users (id) VALUES
    ('11111111-1111-1111-1111-111111111111'),
    ('22222222-2222-2222-2222-222222222222');
`);

await db.exec(migrationSql);

const userA = "11111111-1111-1111-1111-111111111111";
const userB = "22222222-2222-2222-2222-222222222222";

// 1. Test session creation, message insertion, session updated_at trigger, and RLS isolation.
let sessionAId;
await db.transaction(async (tx) => {
  await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${userA}', true);`);
  const s = await tx.query(
    `INSERT INTO public.ai_chat_sessions (user_id, title) VALUES ($1, $2) RETURNING id, title`,
    [userA, "How to check project budget?"]
  );
  sessionAId = s.rows[0].id;
  assert.ok(sessionAId);

  const m1 = await tx.query(
    `INSERT INTO public.ai_chat_messages (session_id, user_id, role, content, links) VALUES ($1, $2, 'user', $3, '[]'::jsonb) RETURNING id`,
    [sessionAId, userA, "How do I check the budget?"]
  );
  assert.ok(m1.rows[0].id);

  const m2 = await tx.query(
    `INSERT INTO public.ai_chat_messages (session_id, user_id, role, content, links, model) VALUES ($1, $2, 'assistant', $3, $4::jsonb, 'gemini-2.5-flash') RETURNING id`,
    [sessionAId, userA, "Open Projects -> Finance tab.", JSON.stringify([{ href: "/projects", label: "Projects" }])]
  );
  assert.ok(m2.rows[0].id);
});

// Verify User B cannot read User A's session or messages, nor insert into User A's session.
await db.transaction(async (tx) => {
  await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${userB}', true);`);
  const sessionsForB = await tx.query(`SELECT id FROM public.ai_chat_sessions`);
  assert.equal(sessionsForB.rows.length, 0, "User B must not see User A's chat sessions");

  const messagesForB = await tx.query(`SELECT id FROM public.ai_chat_messages`);
  assert.equal(messagesForB.rows.length, 0, "User B must not see User A's chat messages");

  let crossInsertBlocked = false;
  try {
    await tx.query(
      `INSERT INTO public.ai_chat_messages (session_id, user_id, role, content) VALUES ($1, $2, 'user', 'hijack')`,
      [sessionAId, userB]
    );
  } catch {
    crossInsertBlocked = true;
  }
  assert.equal(crossInsertBlocked, true, "User B must not insert into User A's session");

  // Direct read of ai_rate_limit_events must be denied to authenticated role.
  let directRateTableBlocked = false;
  try {
    await tx.query(`SELECT * FROM public.ai_rate_limit_events`);
  } catch {
    directRateTableBlocked = true;
  }
  assert.equal(directRateTableBlocked, true, "authenticated must not directly query ai_rate_limit_events");
});

// 2. Test rate-limit RPCs: cooldown, user per-minute, global per-minute, and daily limits.
await db.transaction(async (tx) => {
  await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${userA}', true);`);
  const r1 = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(5, 2, 3, 3, 5)`);
  assert.equal(r1.rows[0].allowed, true);
  assert.equal(r1.rows[0].user_minute_remaining, 1);
  assert.equal(r1.rows[0].user_day_remaining, 2);

  // Immediate second call triggers cooldown.
  const rCooldown = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(5, 2, 3, 3, 5)`);
  assert.equal(rCooldown.rows[0].allowed, false);
  assert.equal(rCooldown.rows[0].reason, "cooldown");
  assert.ok(rCooldown.rows[0].retry_after_seconds >= 1);

  // With cooldown=0, second call succeeds and hits user_minute_limit=2 on the third call.
  const r2 = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(0, 2, 3, 3, 5)`);
  assert.equal(r2.rows[0].allowed, true);
  assert.equal(r2.rows[0].user_minute_remaining, 0);

  const r3 = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(0, 2, 3, 3, 5)`);
  assert.equal(r3.rows[0].allowed, false);
  assert.equal(r3.rows[0].reason, "user_minute_limit");
});

// User B consumes the 3rd global minute slot, then hits global_minute_limit=3 on the next call.
await db.transaction(async (tx) => {
  await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${userB}', true);`);
  const rb1 = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(0, 5, 10, 3, 10)`);
  assert.equal(rb1.rows[0].allowed, true);

  const rb2 = await tx.query(`SELECT * FROM public.consume_ai_guide_quota(0, 5, 10, 3, 10)`);
  assert.equal(rb2.rows[0].allowed, false);
  assert.equal(rb2.rows[0].reason, "global_minute_limit");

  const quotaRead = await tx.query(`SELECT * FROM public.get_ai_guide_quota(5, 40, 10, 220)`);
  assert.equal(quotaRead.rows[0].user_minute_used, 1);
  assert.equal(quotaRead.rows[0].global_minute_used, 3);
  assert.equal(quotaRead.rows[0].global_day_used, 3);
});

await db.close();
console.log("All AI assistant DB, RLS, and atomic rate-limit checks passed.");
