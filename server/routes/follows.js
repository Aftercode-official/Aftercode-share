import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isUuid, nowIso } from "../lib/ids.js";

const router = Router();

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  try {
    const db = getDb();
    if (req.method === "GET") {
      const userId = req.query.userId;
      const list = req.query.list;
      if (!isUuid(userId)) {
        sendJson(res, 400, { error: "A valid user ID is required." });
        return;
      }
      const [followersCount, followingCount, currentUser] = await Promise.all([
        db.collection("follows").countDocuments({ following_id: userId }),
        db.collection("follows").countDocuments({ follower_id: userId }),
        getAuthenticatedUser(req)
      ]);
      let isFollowing = false;
      if (currentUser) {
        isFollowing = Boolean(await db.collection("follows").findOne({ follower_id: currentUser.user_id, following_id: userId }));
      }
      if (list !== "followers" && list !== "following") {
        sendJson(res, 200, { followersCount, followingCount, isFollowing });
        return;
      }
      const rows = list === "followers"
        ? await db.collection("follows").find({ following_id: userId }).project({ follower_id: 1 }).toArray()
        : await db.collection("follows").find({ follower_id: userId }).project({ following_id: 1 }).toArray();
      const ids = rows.map((r) => r.follower_id ?? r.following_id);
      if (ids.length === 0) {
        sendJson(res, 200, { users: [] });
        return;
      }
      const profiles = await db.collection("profiles").find({ user_id: { $in: ids } })
        .project({ user_id: 1, display_name: 1, username: 1, avatar_url: 1 }).toArray();
      const profileMap = new Map(profiles.map((p) => [p.user_id, p]));
      const users = ids.map((id) => {
        const p = profileMap.get(id);
        return {
          user_id: id,
          display_name: p?.display_name || "Aftercode user",
          username: p?.username || "",
          avatar_url: p?.avatar_url || ""
        };
      });
      sendJson(res, 200, { users });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to follow users." });
      return;
    }
    const body = readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "A JSON object is required." });
      return;
    }
    const targetId = typeof body.userId === "string" ? body.userId : "";
    const enabled = body.enabled;
    if (!isUuid(targetId)) { sendJson(res, 400, { error: "A valid target user ID is required." }); return; }
    if (targetId === user.user_id) { sendJson(res, 400, { error: "You cannot follow yourself." }); return; }
    if (typeof enabled !== "boolean") { sendJson(res, 400, { error: "enabled must be a boolean." }); return; }

    const actorProfile = await db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { display_name: 1, avatar_url: 1 } });
    const actorName = actorProfile?.display_name || user.email?.split("@")[0] || "Aftercode user";
    const actorAvatar = actorProfile?.avatar_url || "";

    if (enabled) {
      const existing = await db.collection("follows").findOne({ follower_id: user.user_id, following_id: targetId });
      await db.collection("follows").updateOne(
        { follower_id: user.user_id, following_id: targetId },
        { $setOnInsert: { follower_id: user.user_id, following_id: targetId, created_at: nowIso() } },
        { upsert: true }
      );
      if (!existing) {
        const now = nowIso();
        await db.collection("notifications").insertOne({
          recipient_id: targetId, actor_id: user.user_id, actor_name: actorName, actor_avatar: actorAvatar,
          notification_type: "follow", project_id: null, project_title: null, message: "", thumbnail_url: null,
          event_id: null, is_read: false, created_at: now
        });
        await db.collection("activities").insertOne({
          actor_id: user.user_id, actor_name: actorName, actor_avatar: actorAvatar,
          activity_type: "follow", project_id: null, project_title: null, created_at: now
        });
      }
    } else {
      await db.collection("follows").deleteOne({ follower_id: user.user_id, following_id: targetId });
    }

    const count = await db.collection("follows").countDocuments({ following_id: targetId });
    sendJson(res, 200, { isFollowing: enabled, followersCount: count });
  } catch (error) {
    logApiError("Unable to process follow request.", error);
    sendJson(res, 500, { error: "Unable to process follow request." });
  }
});

export default router;