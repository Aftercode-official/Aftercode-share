import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, requireMethod, logApiError } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";

const router = Router();

const NOTIFICATION_FIELDS = {
  id: 1, actor_id: 1, actor_name: 1, actor_avatar: 1, notification_type: 1,
  project_id: 1, project_title: 1, message: 1, thumbnail_url: 1, event_id: 1, is_read: 1, created_at: 1
};

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "PATCH"])) return;
  try {
    const db = getDb();
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to view notifications." });
      return;
    }

    if (req.method === "PATCH") {
      const result = await db.collection("notifications").updateMany(
        { recipient_id: user.user_id, is_read: false },
        { $set: { is_read: true } }
      );
      sendJson(res, 200, { updated: result.modifiedCount });
      return;
    }

    let data = await db.collection("notifications")
      .find({ recipient_id: user.user_id, notification_type: { $ne: "announcement" } })
      .sort({ created_at: -1 }).limit(30).project(NOTIFICATION_FIELDS).toArray();

    const eventNotifications = data.filter((n) => n.notification_type === "event");
    const eventIds = [...new Set(eventNotifications.map((n) => n.event_id).filter(Boolean))];
    const activeEvents = eventIds.length
      ? await db.collection("events").find({ id: { $in: eventIds } }).project({ id: 1 }).toArray()
      : [];
    const activeEventIds = new Set(activeEvents.map((e) => String(e.id)));
    const staleIds = eventNotifications
      .filter((n) => !n.event_id || !activeEventIds.has(String(n.event_id)))
      .map((n) => n.id);
    if (staleIds.length > 0) {
      await db.collection("notifications").deleteMany({ recipient_id: user.user_id, id: { $in: staleIds } });
      const staleSet = new Set(staleIds);
      data = data.filter((n) => !staleSet.has(n.id));
    }

    const actorIds = [...new Set(data.map((n) => n.actor_id).filter(Boolean))];
    const validEventIds = [...new Set(data.filter((n) => n.notification_type === "event").map((n) => n.event_id).filter(Boolean))];
    const [profiles, events] = await Promise.all([
      actorIds.length ? db.collection("profiles").find({ user_id: { $in: actorIds } }).project({ user_id: 1, avatar_url: 1 }).toArray() : [],
      validEventIds.length ? db.collection("events").find({ id: { $in: validEventIds } }).project({ id: 1, custom_css: 1 }).toArray() : []
    ]);
    const avatarMap = new Map(profiles.map((p) => [p.user_id, p.avatar_url]));
    const cssMap = new Map(events.map((e) => [String(e.id), e.custom_css || ""]));

    sendJson(res, 200, {
      notifications: data.map((n) => ({
        ...n,
        actor_avatar: avatarMap.get(n.actor_id) || n.actor_avatar || "",
        custom_css: cssMap.get(String(n.event_id)) || ""
      }))
    });
  } catch (error) {
    logApiError("Unable to load notifications.", error);
    sendJson(res, 500, { error: "Unable to load notifications." });
  }
});

export default router;