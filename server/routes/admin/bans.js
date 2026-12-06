import { Router } from "express";
import { getDb } from "../../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../../lib/http.js";
import { requireAdmin } from "../../middleware/auth.js";
import { isAdminUserId } from "../../../shared/adminUsers.js";
import { isUuid, nowIso } from "../../lib/ids.js";

const router = Router();

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  try {
    const db = getDb();
    if (!requireAdmin(req, res)) return;
    const admin = req.authenticatedUser;

    if (req.method === "GET") {
      const query = typeof req.query?.q === "string"
        ? req.query.q.trim().replace(/[%(),.]/g, "").slice(0, 80)
        : "";
      if (query) {
        const normalized = query.replace(/^@/, "").toLocaleLowerCase();
        const profiles = await db.collection("profiles").find({ username_lower: new RegExp(normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })
          .limit(20).project({ user_id: 1, username: 1, display_name: 1 }).toArray();
        const users = await db.collection("users").find({ email: new RegExp(normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") })
          .limit(20).project({ user_id: 1, email: 1 }).toArray();
        const candidateMap = new Map();
        for (const p of profiles) {
          candidateMap.set(p.user_id, { user_id: p.user_id, username: p.username || "", display_name: p.display_name || "Aftercode user" });
        }
        for (const u of users) {
          if (!candidateMap.has(u.user_id)) {
            candidateMap.set(u.user_id, { user_id: u.user_id, username: "", display_name: u.email || "Aftercode user" });
          }
        }
        const candidates = [...candidateMap.values()].slice(0, 20);
        const ids = candidates.map((c) => c.user_id);
        const bans = ids.length ? await db.collection("user_bans").find({ user_id: { $in: ids } }).project({ user_id: 1 }).toArray() : [];
        const bannedIds = new Set(bans.map((b) => b.user_id));
        sendJson(res, 200, { users: candidates.map((c) => ({ ...c, banned: bannedIds.has(c.user_id) })) });
        return;
      }
      const bans = await db.collection("user_bans").find({}).sort({ created_at: -1 }).limit(100).toArray();
      const ids = bans.map((b) => b.user_id);
      const profiles = ids.length ? await db.collection("profiles").find({ user_id: { $in: ids } }).project({ user_id: 1, username: 1, display_name: 1 }).toArray() : [];
      const profileMap = new Map(profiles.map((p) => [p.user_id, p]));
      sendJson(res, 200, { bans: bans.map((b) => ({ ...b, ...(profileMap.get(b.user_id) ?? {}) })) });
      return;
    }

    const body = readJsonBody(req);
    const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!isUuid(userId) || isAdminUserId(userId)) { sendJson(res, 400, { error: "Choose a valid user account to ban." }); return; }
    if (!reason) { sendJson(res, 400, { error: "Add a reason for the permanent ban." }); return; }

    const target = await db.collection("users").findOne({ user_id: userId }, { projection: { user_id: 1 } });
    if (!target) { sendJson(res, 404, { error: "This profile no longer has an active account to ban. Search for a different user." }); return; }

    await db.collection("user_bans").updateOne(
      { user_id: userId },
      { $set: { user_id: userId, reason, banned_by: admin.user_id, created_at: nowIso() } },
      { upsert: true }
    );
    await db.collection("users").updateOne({ user_id: userId }, { $set: { banned: true } });
    sendJson(res, 200, { banned: true, authBanApplied: true });
  } catch (error) {
    logApiError("Unable to manage account bans.", error);
    sendJson(res, 500, { error: "Unable to manage account bans." });
  }
});

export default router;