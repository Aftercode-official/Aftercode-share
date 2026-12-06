import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, logApiError } from "../lib/http.js";
import { hashPassword, verifyPassword, signAccessToken } from "../lib/auth.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { getClientIp } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { newId, nowIso } from "../lib/ids.js";
import { ensureWallet } from "../lib/counters.js";

const router = Router();

router.all("/sign-up", async (req, res) => {
  try {
    const ip = getClientIp(req);
    const limitIp = await checkRateLimit(`signup-ip:${ip}`, 5, 60_000);
    if (!limitIp.ok) {
      res.setHeader("Retry-After", limitIp.retryAfter);
      sendJson(res, 429, { error: "Too many sign-up attempts. Try again later." });
      return;
    }

    const body = readJsonBody(req) ?? {};
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const username = (typeof body.username === "string" ? body.username.trim().replace(/^@/, "") : "")
      || displayName.replace(/^@/, "");

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      sendJson(res, 400, { error: "Enter a valid email address." });
      return;
    }
    if (password.length < 6) {
      sendJson(res, 400, { error: "Password must be at least 6 characters." });
      return;
    }
    if (!displayName || displayName.length > 40) {
      sendJson(res, 400, { error: "Display name must be 1–40 characters." });
      return;
    }

    const users = getDb().collection("users");
    const existing = await users.findOne({ $or: [{ email }, { username_lower: username.toLowerCase() }] });
    if (existing) {
      sendJson(res, 409, { error: "An account with that email or username already exists." });
      return;
    }

    const userId = newId();
    const passwordHash = await hashPassword(password);
    const now = nowIso();
    await users.insertOne({
      user_id: userId,
      email,
      username_lower: username.toLowerCase(),
      password_hash: passwordHash,
      created_at: now,
      banned: false
    });

    await getDb().collection("profiles").insertOne({
      user_id: userId,
      display_name: displayName,
      username,
      username_lower: username.toLowerCase(),
      bio: "",
      avatar_url: "",
      avatar_frame: "none",
      banner_url: "",
      accent_color: "#ffb700",
      home_background: "#fffdfa",
      profile_background: "#171513",
      show_welcome: true,
      show_feed: true,
      show_featured: true,
      show_profile_bio: true,
      show_profile_projects: true,
      show_profile_stats: true,
      last_seen: null,
      created_at: now,
      updated_at: now
    });

    await ensureWallet(userId);

    const token = signAccessToken({ user_id: userId, email });
    sendJson(res, 201, {
      session: { access_token: token },
      user: { id: userId, email, user_metadata: { display_name: displayName, username } }
    });
  } catch (error) {
    logApiError("Unable to sign up.", error);
    sendJson(res, 500, { error: "Unable to create account." });
  }
});

router.all("/sign-in", async (req, res) => {
  try {
    const ip = getClientIp(req);
    const limitIp = await checkRateLimit(`signin-ip:${ip}`, 5, 60_000);
    if (!limitIp.ok) {
      res.setHeader("Retry-After", limitIp.retryAfter);
      sendJson(res, 429, { error: "Too many sign-in attempts. Try again later." });
      return;
    }

    const body = readJsonBody(req) ?? {};
    const username = typeof body.username === "string" ? body.username.trim().replace(/^@/, "") : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || !password) {
      sendJson(res, 401, { error: "Invalid username or password." });
      return;
    }

    const limitUser = await checkRateLimit(`signin-user:${username.toLowerCase()}`, 5, 60_000);
    if (!limitUser.ok) {
      res.setHeader("Retry-After", limitUser.retryAfter);
      sendJson(res, 429, { error: "Too many sign-in attempts. Try again later." });
      return;
    }

    const user = await getDb().collection("users").findOne({ username_lower: username.toLowerCase() });
    if (!user || user.banned) {
      sendJson(res, 401, { error: "Invalid username or password." });
      return;
    }
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      sendJson(res, 401, { error: "Invalid username or password." });
      return;
    }

    const profile = await getDb().collection("profiles").findOne({ user_id: user.user_id });
    const token = signAccessToken(user);
    sendJson(res, 200, {
      session: { access_token: token },
      user: {
        id: user.user_id,
        email: user.email,
        user_metadata: {
          display_name: profile?.display_name ?? "",
          username: profile?.username ?? ""
        }
      }
    });
  } catch (error) {
    logApiError("Unable to sign in.", error);
    sendJson(res, 500, { error: "Unable to sign in." });
  }
});

router.all("/me", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "A valid bearer token is required." });
      return;
    }
    const profile = await getDb().collection("profiles").findOne({ user_id: user.user_id });
    sendJson(res, 200, {
      id: user.user_id,
      email: user.email,
      metadata: {
        display_name: profile?.display_name ?? "",
        username: profile?.username ?? ""
      }
    });
  } catch (error) {
    logApiError("Unable to verify the current user.", error);
    sendJson(res, 500, { error: "Unable to verify the current user." });
  }
});

export default router;