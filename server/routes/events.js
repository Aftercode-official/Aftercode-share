import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isAdminUserId } from "../../shared/adminUsers.js";
import { config } from "../config.js";
import { isUuid, newId, nowIso } from "../lib/ids.js";
import { removeFiles } from "../lib/storage.js";

const router = Router();

async function broadcastNotification(notification) {
  const db = getDb();
  const recipients = await db.collection("users").find({}, { projection: { user_id: 1 } }).toArray();
  const now = nowIso();
  const rows = recipients.map((r) => ({
    id: newId(),
    recipient_id: r.user_id,
    actor_id: notification.actorId,
    actor_name: notification.actorName,
    actor_avatar: notification.actorAvatar || "",
    notification_type: notification.type,
    project_id: null,
    project_title: notification.title,
    message: notification.message || "",
    thumbnail_url: notification.thumbnailPath || null,
    event_id: notification.eventId || null,
    is_read: false,
    created_at: now
  }));
  if (rows.length) await db.collection("notifications").insertMany(rows);
  return recipients.length;
}

async function deleteEvent(req, res, id) {
  const db = getDb();
  if (typeof id !== "string" || !(/^[0-9]+$/.test(id) || isUuid(id))) {
    sendJson(res, 400, { error: "A valid event ID is required." });
    return;
  }
  const event = await db.collection("events").findOne({ id }, { projection: { id: 1, thumbnail_url: 1 } });
  if (!event) { sendJson(res, 404, { error: "Event not found." }); return; }
  await db.collection("notifications").deleteMany({ event_id: event.id });
  await db.collection("events").deleteOne({ id: event.id });
  if (event.thumbnail_url) await removeFiles("project-files", [event.thumbnail_url]);
  sendJson(res, 200, { deleted: true, id: event.id });
}

router.all("/:id", async (req, res) => {
  if (!requireMethod(req, res, ["DELETE"])) return;
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) { sendJson(res, 401, { error: "Sign in to manage events." }); return; }
    const eventAdminIds = new Set(config.eventAdminUserIds);
    if (!(isAdminUserId(user.user_id) || eventAdminIds.has(user.user_id))) {
      sendJson(res, 403, { error: "Only configured event administrators can manage events." });
      return;
    }
    await deleteEvent(req, res, req.params.id);
  } catch (error) {
    logApiError("Unable to delete event.", error);
    sendJson(res, 500, { error: "Unable to delete the event." });
  }
});

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST", "DELETE"])) return;
  try {
    const db = getDb();
    if (req.method === "GET") {
      const data = await db.collection("events").find({ is_public: true })
        .sort({ created_at: -1 }).limit(50)
        .project({ id: 1, title: 1, description: 1, starts_at: 1, location: 1, thumbnail_url: 1, custom_css: 1, created_at: 1 }).toArray();
      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
      sendJson(res, 200, { events: data });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to create an event." });
      return;
    }
    const eventAdminIds = new Set(config.eventAdminUserIds);
    const isEventAdmin = isAdminUserId(user.user_id) || eventAdminIds.has(user.user_id);
    if (!isEventAdmin) {
      sendJson(res, 403, { error: "Only configured event administrators can create events." });
      return;
    }

    if (req.method === "DELETE") {
      await deleteEvent(req, res, req.query.id);
      return;
    }

    const body = readJsonBody(req);
    if (!body) { sendJson(res, 400, { error: "A JSON object is required." }); return; }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const location = typeof body.location === "string" ? body.location.trim() : "";
    const thumbnailPath = typeof body.thumbnailPath === "string" ? body.thumbnailPath.trim() : "";
    const customCss = typeof body.customCss === "string" ? body.customCss : "";
    const startsAt = typeof body.startsAt === "string" ? new Date(body.startsAt) : null;
    if (!title || title.length > 120 || description.length > 2000 || location.length > 120 || customCss.length > 10000
      || !startsAt || Number.isNaN(startsAt.valueOf()) || startsAt <= new Date()
      || !thumbnailPath.startsWith(`${user.user_id}/event-thumbnails/`)) {
      sendJson(res, 400, { error: "Provide a title, valid future start time, event thumbnail, and description/location within their limits." });
      return;
    }

    const doc = {
      id: newId(), created_by: user.user_id, title, description, location,
      thumbnail_url: thumbnailPath, custom_css: customCss,
      starts_at: startsAt.toISOString(), is_public: true, created_at: nowIso()
    };
    await db.collection("events").insertOne(doc);

    let sent;
    try {
      const profile = await db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { avatar_url: 1 } });
      sent = await broadcastNotification({
        actorId: user.user_id,
        actorName: "Aftercode Events",
        actorAvatar: profile?.avatar_url || "",
        type: "event",
        title,
        message: [description, location ? `Location: ${location}` : "", `Starts: ${startsAt.toLocaleString("en-US", { timeZone: "UTC" })} UTC`].filter(Boolean).join("\n"),
        thumbnailPath,
        eventId: doc.id
      });
    } catch (broadcastError) {
      await db.collection("events").deleteOne({ id: doc.id });
      throw broadcastError;
    }
    const created = await db.collection("events").findOne({ id: doc.id }, { projection: { id: 1, title: 1, description: 1, starts_at: 1, location: 1, thumbnail_url: 1, custom_css: 1, created_at: 1 } });
    sendJson(res, 201, { event: created, sent });
  } catch (error) {
    logApiError("Unable to process events request.", error);
    sendJson(res, 500, { error: "Unable to process the events request." });
  }
});

export default router;