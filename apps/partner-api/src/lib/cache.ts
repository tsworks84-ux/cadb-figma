import { createHash } from "crypto";
import { config } from "../config.js";

// Dashboard figures are computed for a whole project at a time and reused for
// a few minutes by every user of that project, so a room full of principals
// opening the dashboard costs the live database one set of queries. Access is
// applied after the cache, per request, so a cached entry never decides who
// sees what.

const MAX_ENTRIES = 200;
const entries = new Map<string, { at: number; value: Promise<unknown> }>();

export const cacheKey = (...parts: (string | string[])[]) =>
  createHash("sha256")
    .update(parts.map((p) => (Array.isArray(p) ? [...p].sort().join(",") : p)).join("|"))
    .digest("hex");

export async function cached<T>(key: string, load: () => Promise<T>): Promise<{ value: T; computedAt: Date }> {
  const ttl = config.metricsCacheMinutes * 60_000;
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && now - hit.at < ttl) return { value: (await hit.value) as T, computedAt: new Date(hit.at) };

  const value = load();
  entries.set(key, { at: now, value });
  // A failed load must not be served to the next caller.
  value.catch(() => entries.delete(key));
  if (entries.size > MAX_ENTRIES) {
    const oldest = [...entries.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, entries.size - MAX_ENTRIES);
    for (const [k] of oldest) entries.delete(k);
  }
  return { value: await value, computedAt: new Date(now) };
}
