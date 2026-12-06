import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../lib/http.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isAdminUserId } from "../../shared/adminUsers.js";
import { newId, nowIso } from "../lib/ids.js";
import { removeFiles } from "../lib/storage.js";

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_MEDIA_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm"
]);

const presenceClients = new Set();
let lastOnlineKey = null;

async function getPresencePayload() {
  const db = getDb();
  const now = Date.now();
  const onlineCutoff = new Date(now - 15_000).toISOString();
  const recentCutoff = new Date(now - 7 * 24 * 60 * 60_000).toISOString();
  const [onlineRows, recentRows] = await Promise.all([
    db.collection("presence").find({ last_seen: { $gte: onlineCutoff } })
      .project({ user_id: 1 }).toArray(),
    db.collection("presence").find({ last_seen: { $gte: recentCutoff } })
      .project({ user_id: 1 }).toArray()
  ]);
  const online = onlineRows.map((r) => r.user_id);
  const recent = recentRows.map((r) => r.user_id);

  // Include fresh avatar + username for every user we report, so the client
  // can render up-to-date identity data alongside presence.
  const ids = [...new Set([...online, ...recent])];
  let users = {};
  if (ids.length) {
    const profileRows = await db.collection("profiles")
      .find({ user_id: { $in: ids } })
      .project({ user_id: 1, display_name: 1, username: 1, avatar_url: 1 })
      .toArray();
    users = {};
    for (const p of profileRows) {
      users[p.user_id] = {
        display_name: p.display_name || "",
        username: p.username || "",
        avatar_url: p.avatar_url || ""
      };
    }
  }

  return { online, recent, users };
}

async function broadcastPresence(force = false) {
  let payload;
  try {
    payload = await getPresencePayload();
  } catch {
    return;
  }
  const key = payload.online.slice().sort().join(",");
  if (!force && key === lastOnlineKey) return;
  lastOnlineKey = key;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of presenceClients) {
    try {
      res.write(data);
    } catch {
      presenceClients.delete(res);
    }
  }
}

setInterval(() => {
  broadcastPresence().catch(() => {});
}, 5000);

router.all("/presence/stream", async (req, res) => {
  if (!requireMethod(req, res, ["GET"])) return;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  presenceClients.add(res);
  try {
    const payload = await getPresencePayload();
    lastOnlineKey = payload.online.slice().sort().join(",");
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    res.write(": connected\n\n");
  }
  const keepAlive = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      // ignore
    }
  }, 25000);
  req.on("close", () => {
    clearInterval(keepAlive);
    presenceClients.delete(res);
  });
});

router.all("/presence", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  try {
    const db = getDb();
    if (req.method === "GET") {
      const payload = await getPresencePayload();
      res.setHeader("Cache-Control", "no-store");
      sendJson(res, 200, payload);
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to appear online." });
      return;
    }
    await db.collection("presence").updateOne(
      { user_id: user.user_id },
      { $set: { user_id: user.user_id, last_seen: nowIso() } },
      { upsert: true }
    );
    broadcastPresence().catch(() => {});
    sendJson(res, 200, { ok: true });
  } catch (error) {
    logApiError("Unable to process presence request.", error);
    sendJson(res, 500, { error: "Unable to process presence request." });
  }
});

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST", "DELETE"])) return;
  try {
    const db = getDb();
    if (req.method === "GET") {
      const requestedLimit = Number.parseInt(req.query?.limit, 10);
      const pageSize = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 100;
      const before = typeof req.query?.before === "string" ? req.query.before : "";
      const beforeId = typeof req.query?.beforeId === "string" ? req.query.beforeId : "";
      const validBefore = before && Number.isFinite(Date.parse(before));
      const validBeforeId = UUID_RE.test(beforeId);

      const filter = {};
      if (validBefore && validBeforeId) {
        filter.$or = [
          { created_at: { $lt: before } },
          { created_at: before, id: { $lt: beforeId } }
        ];
      } else if (validBefore) {
        filter.created_at = { $lt: before };
      }

      const fetched = await db.collection("chat_messages").find(filter)
        .sort({ created_at: -1, id: -1 }).limit(pageSize + 1).toArray();
      const hasMore = fetched.length > pageSize;
      const messages = fetched.slice(0, pageSize).reverse();

      const replyIds = [...new Set(messages.map((m) => m.reply_to_message_id).filter(Boolean))];
      const replies = replyIds.length
        ? await db.collection("chat_messages").find({ id: { $in: replyIds } })
            .project({ id: 1, user_id: 1, author: 1, text: 1, media_type: 1 }).toArray()
        : [];
      const userIds = [...new Set([...messages.map((m) => m.user_id), ...replies.map((m) => m.user_id)])];
      const profiles = userIds.length
        ? await db.collection("profiles").find({ user_id: { $in: userIds } })
            .project({ user_id: 1, display_name: 1, avatar_url: 1, avatar_frame: 1 }).toArray()
        : [];
      const profileMap = new Map(profiles.map((p) => [p.user_id, p]));
      const replyMap = new Map(replies.map((m) => [m.id, m]));

      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=5, stale-while-revalidate=10");
      sendJson(res, 200, {
        hasMore,
        messages: messages.map((message) => {
          const profile = profileMap.get(message.user_id);
          const replySource = replyMap.get(message.reply_to_message_id);
          return {
            ...message,
            author: profile?.display_name?.trim() || message.author,
            avatar_url: profile?.avatar_url || message.avatar_url,
            avatar_frame: profile?.avatar_frame || "none",
            reply_to: replySource ? {
              id: replySource.id,
              author: profileMap.get(replySource.user_id)?.display_name?.trim() || replySource.author,
              text: replySource.text,
              media_type: replySource.media_type
            } : null
          };
        })
      });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to use community chat." });
      return;
    }
    const body = readJsonBody(req);

    if (req.method === "DELETE") {
      const messageId = typeof body?.messageId === "string" ? body.messageId : "";
      if (!UUID_RE.test(messageId)) { sendJson(res, 400, { error: "A valid message ID is required." }); return; }
      const target = await db.collection("chat_messages").findOne({ id: messageId }, { projection: { id: 1, user_id: 1, media_path: 1 } });
      if (!target) { sendJson(res, 404, { error: "Message not found." }); return; }
      if (target.user_id !== user.user_id && !isAdminUserId(user.user_id)) {
        sendJson(res, 403, { error: "You can only delete your own messages." });
        return;
      }
      await db.collection("chat_messages").deleteOne({ id: messageId });
      if (target.media_path) await removeFiles("chat-media", [target.media_path]);
      sendJson(res, 200, { deleted: true, messageId });
      return;
    }

    if (body?.action === "report") {
      const messageId = typeof body.messageId === "string" ? body.messageId : "";
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!UUID_RE.test(messageId) || !reason || reason.length > 500) {
        sendJson(res, 400, { error: "Choose a message and provide a report reason (up to 500 characters)." });
        return;
      }
      const rateLimit = await checkRateLimit(`chat-report:${user.user_id}`, 5, 60_000);
      if (!rateLimit.ok) {
        res.setHeader("Retry-After", String(Math.max(1, rateLimit.retryAfter)));
        sendJson(res, 429, { error: "You are reporting messages too quickly. Try again shortly." });
        return;
      }
      const target = await db.collection("chat_messages").findOne({ id: messageId }, { projection: { id: 1, user_id: 1, author: 1, text: 1, media_type: 1 } });
      if (!target) { sendJson(res, 404, { error: "Message not found." }); return; }
      if (target.user_id === user.user_id) { sendJson(res, 400, { error: "You cannot report your own message." }); return; }
      const existing = await db.collection("chat_message_reports").findOne({ reporter_id: user.user_id, message_id: messageId });
      if (existing) { sendJson(res, 409, { error: "You already reported this message." }); return; }
      await db.collection("chat_message_reports").insertOne({
        id: newId(), message_id: target.id, reported_user_id: target.user_id, reporter_id: user.user_id,
        reason, message_text: target.text, message_author: target.author, media_type: target.media_type,
        status: "open", created_at: nowIso()
      });
      sendJson(res, 201, { reported: true });
      return;
    }

    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const mediaPath = typeof body?.mediaPath === "string" ? body.mediaPath.trim() : "";
    const mediaType = typeof body?.mediaType === "string" ? body.mediaType.trim().toLowerCase() : "";
    const replyToMessageId = typeof body?.replyToMessageId === "string" ? body.replyToMessageId : "";
    if (text.length > 1000 || (!text && !mediaPath)) {
      sendJson(res, 400, { error: "Write a message or attach a photo/video. Messages can be up to 1000 characters." });
      return;
    }
    if (replyToMessageId && !UUID_RE.test(replyToMessageId)) { sendJson(res, 400, { error: "The message being replied to is invalid." }); return; }
    if (Boolean(mediaPath) !== Boolean(mediaType)
      || (mediaPath && (!mediaPath.startsWith(`${user.user_id}/`) || mediaPath.includes("..")))
      || (mediaType && !ALLOWED_MEDIA_TYPES.has(mediaType))) {
      sendJson(res, 400, { error: "Invalid chat attachment." });
      return;
    }

    let replyTo = null;
    if (replyToMessageId) {
      const target = await db.collection("chat_messages").findOne({ id: replyToMessageId }, { projection: { id: 1, user_id: 1, author: 1, text: 1, media_type: 1 } });
      if (!target) { sendJson(res, 400, { error: "The message being replied to no longer exists." }); return; }
      replyTo = { id: target.id, author: target.author, text: target.text, media_type: target.media_type };
    }

    const [rateLimit, profile] = await Promise.all([
      checkRateLimit(`chat-message:${user.user_id}`, 10, 60_000),
      db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { display_name: 1, avatar_url: 1, avatar_frame: 1 } })
    ]);
    if (!rateLimit.ok) {
      res.setHeader("Retry-After", String(Math.max(1, rateLimit.retryAfter)));
      sendJson(res, 429, { error: "You are sending chat messages too quickly. Try again shortly." });
      return;
    }
    const author = profile?.display_name?.trim() || user.email?.split("@")[0] || "Aftercode user";
    const avatarUrl = profile?.avatar_url || "";
    const doc = {
      id: newId(), user_id: user.user_id, author, avatar_url: avatarUrl, text,
      media_path: mediaPath || null, media_type: mediaType || null,
      reply_to_message_id: replyToMessageId || null, created_at: nowIso()
    };
    await db.collection("chat_messages").insertOne(doc);
    sendJson(res, 201, { message: { ...doc, avatar_frame: profile?.avatar_frame || "none", reply_to: replyTo } });
  } catch (error) {
    logApiError("Unable to process chat request.", error);
    sendJson(res, 500, { error: "Unable to process the chat request." });
  }
});

export default router;