// (b) Provider failure / rate-limit handling (mock fetch).
// Imports the real adapters from src/lib/providers/*. No network is used:
// global fetch is replaced with a mock for each test and restored after.

import test from "node:test";
import assert from "node:assert/strict";
import { OpenAICompatibleProvider } from "../src/lib/providers/openai-compatible.ts";
import { createNvidiaProvider, NVIDIA_DEFAULT_BASE_URL } from "../src/lib/providers/nvidia.ts";
import { ProviderError } from "../src/lib/providers/types.ts";
import { installFetchMock, mockJsonResponse } from "./helpers.ts";

const CONFIG = {
  baseUrl: "https://provider.example/v1",
  apiKey: "test-key",
  model: "test-model",
  timeoutMs: 5000,
};

test("provider reports not-configured when key/model/base URL are missing", async () => {
  const p = new OpenAICompatibleProvider({ baseUrl: "", apiKey: "", model: "", timeoutMs: 1000 });
  assert.equal(p.configured, false);
  await assert.rejects(
    p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
    (err: unknown) => err instanceof ProviderError && err.status === 503,
  );
});

test("provider returns text and model on a successful non-streaming call", async () => {
  const { calls, restore } = installFetchMock(() =>
    mockJsonResponse({
      model: "test-model",
      choices: [{ message: { role: "assistant", content: "hello there" } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    }),
  );
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    const out = await p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 });
    assert.equal(out.text, "hello there");
    assert.equal(out.model, "test-model");
    assert.equal(out.usage?.totalTokens, 5);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://provider.example/v1/chat/completions");
    const sent = JSON.parse(String(calls[0]?.init?.body));
    assert.equal(sent.model, "test-model");
    assert.equal(sent.stream, false);
    const auth = (calls[0]?.init?.headers as Record<string, string>).Authorization;
    assert.equal(auth, "Bearer test-key");
  } finally {
    restore();
  }
});

test("provider maps a 429 (rate limit) to a retryable 502 ProviderError", async () => {
  let attempts = 0;
  const { restore } = installFetchMock(() => {
    attempts += 1;
    return mockJsonResponse({ error: { message: "slow down" } }, 429, { "Retry-After": "0" });
  });
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    await assert.rejects(
      p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
      (err: unknown) => {
        assert.ok(err instanceof ProviderError);
        assert.equal(err.status, 502);
        assert.equal(err.retryable, true);
        assert.match(err.message, /rate limit/i);
        return true;
      },
    );
    // One retry is attempted, then the error is surfaced.
    assert.equal(attempts, 2);
  } finally {
    restore();
  }
});

test("provider maps a 500 to a retryable 502 and retries once", async () => {
  let attempts = 0;
  const { restore } = installFetchMock(() => {
    attempts += 1;
    return mockJsonResponse({ error: "boom" }, 500);
  });
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    await assert.rejects(
      p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
      (err: unknown) => err instanceof ProviderError && err.status === 502 && err.retryable,
    );
    assert.equal(attempts, 2);
  } finally {
    restore();
  }
});

test("provider does NOT retry a 400 and surfaces a 502", async () => {
  let attempts = 0;
  const { restore } = installFetchMock(() => {
    attempts += 1;
    return mockJsonResponse({ error: "bad request" }, 400);
  });
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    await assert.rejects(
      p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
      (err: unknown) => err instanceof ProviderError && err.status === 502,
    );
    assert.equal(attempts, 1);
  } finally {
    restore();
  }
});

test("provider retries a network failure once, then reports 502", async () => {
  let attempts = 0;
  const { restore } = installFetchMock(() => {
    attempts += 1;
    throw new TypeError("fetch failed");
  });
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    await assert.rejects(
      p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
      (err: unknown) => err instanceof ProviderError && err.status === 502 && err.retryable,
    );
    assert.equal(attempts, 2);
  } finally {
    restore();
  }
});

test("provider streams SSE deltas via onToken and returns the full text", async () => {
  const sse =
    'data: {"model":"test-model","choices":[{"delta":{"content":"hel"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n' +
    'data: [DONE]\n\n';
  const { restore } = installFetchMock(
    () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
  );
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    const deltas: string[] = [];
    const out = await p.complete({
      messages: [{ role: "user", content: "hi" }],
      maxOutputTokens: 10,
      onToken: (d) => deltas.push(d),
    });
    assert.deepEqual(deltas, ["hel", "lo"]);
    assert.equal(out.text, "hello");
  } finally {
    restore();
  }
});

test("provider never leaks the provider error body in its message", async () => {
  const { restore } = installFetchMock(() =>
    mockJsonResponse({ error: { message: "SECRET-INTERNAL-DETAIL-123" } }, 400),
  );
  try {
    const p = new OpenAICompatibleProvider(CONFIG);
    await assert.rejects(
      p.complete({ messages: [{ role: "user", content: "hi" }], maxOutputTokens: 10 }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /SECRET-INTERNAL-DETAIL-123/);
        return true;
      },
    );
  } finally {
    restore();
  }
});

test("nvidia provider defaults to integrate.api.nvidia.com/v1 and needs key+model", () => {
  assert.equal(NVIDIA_DEFAULT_BASE_URL, "https://integrate.api.nvidia.com/v1");
  const unconfigured = createNvidiaProvider({ apiKey: "", model: "" });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.id, "nvidia");
  const configured = createNvidiaProvider({ apiKey: "nvapi-x", model: "nvidia/llama-3.1-70b-instruct" });
  assert.equal(configured.configured, true);
  assert.equal(configured.model, "nvidia/llama-3.1-70b-instruct");
});
