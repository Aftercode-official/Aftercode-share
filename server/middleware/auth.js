import { getDb } from "../db.js";
import { getAccessToken, verifyAccessToken } from "../lib/auth.js";
import { isAdminUserId } from "../../shared/adminUsers.js";
import { sendJson } from "../lib/http.js";

export async function getAuthenticatedUser(req) {
  if (Object.hasOwn(req, "authenticatedUser")) {
    return req.authenticatedUser;
  }
  const token = getAccessToken(req);
  if (!token) return null;
  const payload = verifyAccessToken(token);
  if (!payload?.sub) return null;
  const user = await getDb().collection("users").findOne(
    { user_id: payload.sub },
    { projection: { password_hash: 0 } }
  );
  return user ?? null;
}

export async function authenticate(req, res, next) {
  try {
    const token = getAccessToken(req);
    if (token) {
      const payload = verifyAccessToken(token);
      if (payload?.sub) {
        const user = await getDb().collection("users").findOne(
          { user_id: payload.sub },
          { projection: { password_hash: 0 } }
        );
        if (user && !user.banned) {
          req.authenticatedUser = user;
        }
      }
    }
    next();
  } catch (error) {
    console.error("[auth] middleware error", error);
    next();
  }
}

export function isAdminRequest(req) {
  return Boolean(req.authenticatedUser && isAdminUserId(req.authenticatedUser.user_id));
}

export function requireAdmin(req, res) {
  if (!req.authenticatedUser) {
    sendJson(res, 401, { error: "Sign in required." });
    return false;
  }
  if (!isAdminUserId(req.authenticatedUser.user_id)) {
    sendJson(res, 403, { error: "Administrator access required." });
    return false;
  }
  return true;
}