import { describe, expect, test } from "vite-plus/test";
import { createApp, type Deps } from "../src/server/app.ts";
import { loadConfig } from "../src/server/config.ts";

/**
 * Asking for a code twice within a minute. The second request sends nothing,
 * and the answer has to let the sign-in screen say so truthfully.
 */

const ORIGIN = "https://join.example.test";

function harness(cooldownLeft: number | null) {
  let sends = 0;
  const allowed = { allowed: true, retryAfter: null };
  const limiter = {
    async consume(scope: string) {
      return scope === "send:cooldown" && cooldownLeft !== null
        ? { allowed: false, retryAfter: cooldownLeft }
        : allowed;
    },
    async consumeAll() {
      return allowed;
    },
  };
  const auth = {
    async handler() {
      sends += 1;
      return Response.json({ success: true });
    },
  };
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL: ORIGIN,
    DATABASE_URL: "postgres://not-used-by-these-tests",
    BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough-0000",
  });
  const deps = { config, limiter, auth, pool: {}, mailer: {} } as unknown as Deps;
  const app = createApp({ resolve: () => deps });
  const ask = async () => {
    const response = await app.request("/api/auth/send-code", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ email: "Alex@Example.test" }),
    });
    return { response, body: (await response.json()) as Record<string, any> };
  };
  return { ask, sends: () => sends };
}

describe("asking for a sign-in code", () => {
  test("the first request sends one and says how long it lasts", async () => {
    const h = harness(null);
    const { response, body } = await h.ask();
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, expiresInSeconds: 600, resendAfterSeconds: 60 });
    expect(h.sends()).toBe(1);
  });

  test("a second request inside the minute sends nothing and says why", async () => {
    const h = harness(45);
    const { response, body } = await h.ask();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("45");
    expect(body.error).toMatchObject({
      code: "RATE_LIMITED",
      reason: "CODE_RECENTLY_SENT",
      retryAfter: 45,
      // The earlier code was requested 15 seconds ago and lasts 10 minutes.
      expiresInSeconds: 585,
    });
    expect(h.sends()).toBe(0);
  });

  test("the earlier code's remaining life is never overstated", async () => {
    for (const left of [60, 1, 500]) {
      const { body } = await harness(left).ask();
      expect(body.error.expiresInSeconds).toBeLessThanOrEqual(600);
      expect(body.error.expiresInSeconds).toBeGreaterThanOrEqual(540);
    }
  });
});
