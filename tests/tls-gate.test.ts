import { describe, expect, test } from "vite-plus/test";
import { createApp } from "../src/server/app.ts";

/**
 * /api only answers over TLS 1.3. The version comes from the host (Cloudflare),
 * never from the request, so these tests stand in for the host.
 */

function appOn(version: string | undefined) {
  let resolved = 0;
  const app = createApp({
    tlsVersion: () => version,
    // Reaching this means the request got past the TLS check. Nothing behind
    // it is needed here, so it stops the request in a recognisable way.
    resolve: () => {
      resolved += 1;
      throw new Error("past the TLS check");
    },
  });
  return { app, resolved: () => resolved };
}

describe("the API's TLS floor", () => {
  test.each(["TLSv1.2", "TLSv1.1", "TLSv1", "SSLv3"])(
    "%s is refused before anything else happens",
    async (version) => {
      const { app, resolved } = appOn(version);
      for (const path of ["/api/health", "/api/session", "/api/officer/applications"]) {
        const response = await app.request(path);
        expect(response.status).toBe(403);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const body = (await response.json()) as { error: { code: string; message: string } };
        expect(body.error.code).toBe("TLS_TOO_OLD");
        expect(body.error.message).toContain("join@evaluation.forum");
      }
      const post = await app.request("/api/auth/send-code", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://join.example.test" },
        body: JSON.stringify({ email: "someone@example.test" }),
      });
      expect(post.status).toBe(403);
      expect(resolved()).toBe(0);
    },
  );

  test.each(["TLSv1.3", "TLSv1.4", undefined, ""])("%j is let through", async (version) => {
    const { app, resolved } = appOn(version);
    const response = await app.request("/api/health");
    // The stand-in above stops it, which shows it got past the check.
    expect(response.status).toBe(500);
    expect(resolved()).toBe(1);
  });

  test("a host that reports no version at all is let through", async () => {
    let resolved = 0;
    const app = createApp({
      resolve: () => {
        resolved += 1;
        throw new Error("past the TLS check");
      },
    });
    await app.request("/api/health");
    expect(resolved).toBe(1);
  });
});
