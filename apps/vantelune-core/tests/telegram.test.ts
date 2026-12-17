// (d) Telegram webhook secret verification + duplicate update_id handling.
// Exercises the REAL Worker entry point (src/index.ts) and the REAL
// Telegram handler (src/telegram/handler.ts) with a MockD1.
// Outbound Telegram sendMessage calls are intercepted by a mock fetch
// (no network, no real bot token); the mock records every send.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";
import { MockD1, installFetchMock } from "./helpers.ts";

const SECRET = "test-webhook-secret-123";
const TOKEN = "123456:TESTTOKEN";

let ipCounter = 100;
function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

async function postWebhook(
  env: Record<string, unknown>,
  body: unknown,
  secretHeader?: string,
): Promise<{ res: Response; body: unknown }> {
  const headers = new Headers({
    "Content-Type": "application/json",
    "CF-Connecting-IP": nextIp(),
  });
  if (secretHeader !== undefined) headers.set("X-Telegram-Bot-Api-Secret-Token", secretHeader);
  const res = await worker.fetch(
    new Request("https://test.invalid/api/telegram/webhook", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
    env as never,
    {} as ExecutionContext,
  );
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { res, body: parsed };
}

function update(id: number, text = "hello"): Record<string, unknown> {
  return {
    update_id: id,
    message: {
      message_id: 1,
      from: { id: 111, username: "tester" },
      chat: { id: 111, type: "private" },
      text,
    },
  };
}

function asRecord(body: unknown): Record<string, unknown> {
  assert.ok(typeof body === "object" && body !== null);
  return body as Record<string, unknown>;
}

test("webhook with no secret configured returns 503 (telegram_not_configured)", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true" };
  const { res, body } = await postWebhook(env, update(1));
  assert.equal(res.status, 503);
  assert.equal(asRecord(body).error, "telegram_not_configured");
});

test("webhook with a configured secret but no header returns 401", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { res } = await postWebhook(env, update(1));
  assert.equal(res.status, 401);
});

test("webhook with the wrong secret returns 401", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { res } = await postWebhook(env, update(1), "wrong-secret");
  assert.equal(res.status, 401);
});

test("webhook with the correct secret handles the update and replies once", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { calls, restore } = installFetchMock((url) => {
    assert.match(url, /api\.telegram\.org\/bot123456:TESTTOKEN\/sendMessage/);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 });
  });
  try {
    const { res, body } = await postWebhook(env, update(42, "hello bot"), SECRET);
    assert.equal(res.status, 200);
    assert.equal(asRecord(body).ok, true);
    assert.equal(calls.length, 1, "exactly one sendMessage for one update");
    const sent = JSON.parse(String(calls[0]?.init?.body));
    assert.equal(sent.chat_id, 111);
    assert.match(String(sent.text), /Demo reply/);
    // The token must never appear in a logged URL path beyond the API call itself;
    // the mock URL is the real Telegram endpoint shape, which is expected.
  } finally {
    restore();
  }
});

test("duplicate update_id is acknowledged once and never replied to twice", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { calls, restore } = installFetchMock(
    () => new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 }),
  );
  try {
    const first = await postWebhook(env, update(77, "hello"), SECRET);
    assert.equal(first.res.status, 200);
    assert.equal(calls.length, 1);

    // Telegram retries the exact same update (same update_id).
    const second = await postWebhook(env, update(77, "hello"), SECRET);
    assert.equal(second.res.status, 200);
    assert.equal(asRecord(second.body).duplicate, true);
    assert.equal(calls.length, 1, "retry must not trigger a second sendMessage");

    // A new update_id is processed normally.
    const third = await postWebhook(env, update(78, "second message"), SECRET);
    assert.equal(third.res.status, 200);
    assert.equal(calls.length, 2);
  } finally {
    restore();
  }
});

test("webhook rejects a malformed update body with 400", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { res } = await postWebhook(env, { nope: true }, SECRET);
  assert.equal(res.status, 400);
});

test("/start answers with the intro text and no provider call", async () => {
  const env = { DB: new MockD1(), DEMO_MODE: "true", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: TOKEN };
  const { calls, restore } = installFetchMock(
    () => new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 }),
  );
  try {
    const { res } = await postWebhook(env, update(5, "/start"), SECRET);
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    const sent = JSON.parse(String(calls[0]?.init?.body));
    assert.match(String(sent.text), /Hello, I'm Vantelune Core/);
  } finally {
    restore();
  }
});
