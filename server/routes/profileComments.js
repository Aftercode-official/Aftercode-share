import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../lib/http.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isUuid, newId, nowIso } from "../lib/ids.js";

const router = Router();

async function loadProfileComments(profileId) {
  const db = getDb();
  const data = await db.collection("profile_comments")
    .find({ profile_user_id: profileId }).sort({ created_at: -1 }).limit(500).toArray();
  const userIds = [...new Set(data.map((c) => c.user_id).filter(Boolean))];
  const profiles = userIds.length
    ? await db.collection("profiles").find({ user_id: { $in: userIds } }).project({ user_id: 1, avatar_frame: 1 }).toArray()
    : [];
  const frameMap = new Map(profiles.map((p) => [p.user_id, p.avatar_frame || "none"]));
  return data.map((comment) => ({
    id: comment.id,
    profileId: comment.profile_user_id,
    parentId: comment.parent_id,
    userId: comment.user_id,
    author: comment.author,
    avatarUrl: comment.avatar_url,
    avatarFrame: frameMap.get(comment.user_id) || "none",
    text: comment.text,
    createdAt: comment.created_at
  }));
}

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  const profileId = req.method === "GET" ? req.query.profileId : readJsonBody(req)?.profileId;
  if (!isUuid(profileId)) {
    sendJson(res, 400, { error: "A valid profile ID is required." });
    return;
  }
  try {
    const db = getDb();
    const profile = await db.collection("profiles").findOne({ user_id: profileId }, { projection: { user_id: 1 } });
    if (!profile) { sendJson(res, 404, { error: "Profile not found." }); return; }

    if (req.method === "GET") {
      sendJson(res, 200, { comments: await loadProfileComments(profileId) });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) { sendJson(res, 401, { error: "Sign in to comment on profiles." }); return; }
    const body = readJsonBody(req);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const parentId = body?.parentId == null ? null : body.parentId;
    if (!text || text.length > 500) { sendJson(res, 400, { error: "Comment must contain 1 to 500 characters." }); return; }
    if (parentId !== null && (typeof parentId !== "string" || !isUuid(parentId))) {
      sendJson(res, 400, { error: "A valid parent comment is required for a reply." });
      return;
    }
    if (parentId) {
      const parentComment = await db.collection("profile_comments").findOne({ id: parentId, profile_user_id: profileId });
      if (!parentComment) { sendJson(res, 404, { error: "That comment does not exist on this profile." }); return; }
    }

    const rateLimit = await checkRateLimit(`profile-comment:${user.user_id}`, 10, 60_000);
    if (!rateLimit.ok) {
      res.setHeader("Retry-After", String(Math.max(1, rateLimit.retryAfter)));
      sendJson(res, 429, { error: "You are commenting too quickly. Try again shortly." });
      return;
    }

    const actorProfile = await db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { display_name: 1, avatar_url: 1, avatar_frame: 1 } });
    const author = (actorProfile?.display_name?.trim() || user.email?.split("@")[0] || "Aftercode user").slice(0, 80);
    const now = nowIso();
    const doc = {
      id: newId(), profile_user_id: profileId, parent_id: parentId, user_id: user.user_id,
      author, avatar_url: actorProfile?.avatar_url || "", text, created_at: now
    };
    await db.collection("profile_comments").insertOne(doc);

    if (profileId !== user.user_id) {
      await db.collection("notifications").insertOne({
        id: newId(), recipient_id: profileId, actor_id: user.user_id, actor_name: author,
        actor_avatar: actorProfile?.avatar_url || "", notification_type: "profile_commented",
        project_id: null, project_title: null, message: text, thumbnail_url: null, event_id: null,
        is_read: false, created_at: now
      });
    }

    sendJson(res, 201, {
      comment: {
        id: doc.id, profileId, parentId, userId: user.user_id, author,
        avatarUrl: doc.avatar_url, avatarFrame: actorProfile?.avatar_frame || "none",
        text, createdAt: now
      }
    });
  } catch (error) {
    logApiError("Unable to process profile comments.", error);
    sendJson(res, 500, { error: "Unable to load or post profile comments." });
  }
});

export default router;