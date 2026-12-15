import { describe, expect, test } from "vite-plus/test";
import type { Pool } from "pg";
import { backupKey, exportSubmitted } from "../src/server/backup.ts";

const pool = (rows: unknown[]) => ({ query: async () => ({ rows }) }) as unknown as Pool;

describe("the daily copy of submitted applications", () => {
  test("each UTC day gets its own file", () => {
    expect(backupKey(new Date("2026-12-15T09:17:00Z"))).toBe("applications/2026-12-15.json");
    expect(backupKey(new Date("2026-12-15T23:59:59Z"))).toBe("applications/2026-12-15.json");
    expect(backupKey(new Date("2026-12-16T00:00:00Z"))).toBe("applications/2026-12-16.json");
  });

  test("writes exactly what the database produced, as JSON, under the day's name", async () => {
    const body = '{"applications": [{"first_name": "José"}], "users": []}';
    const puts: Array<{ key: string; body: string; options: unknown }> = [];
    const result = await exportSubmitted(
      pool([{ body, applications: 1 }]),
      { put: async (key, value, options) => void puts.push({ key, body: value, options }) },
      new Date("2026-12-15T09:17:00Z"),
    );
    expect(puts).toEqual([
      {
        key: "applications/2026-12-15.json",
        body,
        options: { httpMetadata: { contentType: "application/json" } },
      },
    ]);
    // "é" is two bytes.
    expect(result).toEqual({
      key: "applications/2026-12-15.json",
      applications: 1,
      bytes: body.length + 1,
    });
  });

  test("a failure to store the file is not swallowed", async () => {
    const failing = {
      put: async () => {
        throw new Error("bucket unavailable");
      },
    };
    await expect(
      exportSubmitted(pool([{ body: "{}", applications: 0 }]), failing, new Date()),
    ).rejects.toThrow("bucket unavailable");
  });

  test("an empty answer from the database is an error, not an empty backup", async () => {
    let stored = 0;
    await expect(
      exportSubmitted(
        pool([]),
        {
          put: async () => {
            stored += 1;
          },
        },
        new Date(),
      ),
    ).rejects.toThrow();
    expect(stored).toBe(0);
  });
});
