import { createHash } from "node:crypto";
import { getDb } from "../db.js";
import { config } from "../config.js";

export function hashRateLimitKey(value) {
  return createHash("sha256")
    .update(`${config.jwtSecret}:${value}`)
    .digest("hex");
}

export async function checkRateLimits(rules) {
  const now = new Date();
  const rateLimits = getDb().collection("rate_limits");
  let allowed = true;
  let remaining = Number.MAX_SAFE_INTEGER;
  let retryAfter = 0;

  for (const rule of rules) {
    const { key, maxRequests, windowSeconds } = rule;
    const resetAt = new Date(now.getTime() + windowSeconds * 1000);
    const existing = await rateLimits.findOne({ key });
    let count;
    let effectiveReset;
    if (!existing || existing.reset_at <= now) {
      count = 1;
      effectiveReset = resetAt;
      await rateLimits.updateOne(
        { key },
        { $set: { count, reset_at: effectiveReset } },
        { upsert: true }
      );
    } else {
      count = existing.count + 1;
      effectiveReset = existing.reset_at;
      await rateLimits.updateOne({ key }, { $set: { count } });
    }

    if (count > maxRequests) {
      allowed = false;
      remaining = 0;
      retryAfter = Math.max(
        retryAfter,
        Math.ceil((effectiveReset.getTime() - now.getTime()) / 1000)
      );
    } else {
      remaining = Math.min(remaining, maxRequests - count);
    }
  }

  if (remaining === Number.MAX_SAFE_INTEGER) remaining = 0;
  return { ok: allowed, remaining, retryAfter };
}

export async function checkRateLimit(key, maxRequests, windowMs) {
  return checkRateLimits([{
    key,
    maxRequests,
    windowSeconds: Math.max(1, Math.ceil(windowMs / 1000))
  }]);
}