import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isAdminUserId } from "../../shared/adminUsers.js";
import { newId, nowIso } from "../lib/ids.js";

const router = Router();

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST", "PATCH"])) return;
  try {
    const db = getDb();
    if (req.method === "GET") {
      const data = await db.collection("announcements").find({})
        .sort({ created_at: -1 }).limit(10)
        .project({ id: 1, title: 1, message: 1, created_at: 1 }).toArray();
      const user = await getAuthenticatedUser(req);
      let dismissedIds = [];
      if (user && data.length) {
        const dismissals = await db.collection("announcement_dismissals").find({
          user_id: user.user_id,
          announcement_id: { $in: data.map((a) => a.id) }
        }).project({ announcement_id: 1 }).toArray();
        dismissedIds = dismissals.map((d) => d.announcement_id);
        res.setHeader("Cache-Control", "private, no-store");
      } else {
        res.setHeader("Cache-Control", "public, max-age=0, s-maxage=5, stale-while-revalidate=15");
      }
      sendJson(res, 200, { announcements: data, dismissedIds });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to manage announcements." });
      return;
    }

    if (req.method === "PATCH") {
      const id = req.query.id;
      if (typeof id !== "string" || !/^\d+$/.test(id)) {
        sendJson(res, 400, { error: "A valid announcement ID is required." });
        return;
      }
      await db.collection("announcement_dismissals").updateOne(
        { user_id: user.user_id, announcement_id: Number(id) },
        { $setOnInsert: { user_id: user.user_id, announcement_id: Number(id), created_at: nowIso() } },
        { upsert: true }
      );
      sendJson(res, 200, { dismissed: true });
      return;
    }

    if (!isAdminUserId(user.user_id)) {
      sendJson(res, 403, { error: "Only the Aftercode administrator can send announcements." });
      return;
    }
    const body = readJsonBody(req);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!title || title.length > 120 || !message || message.length > 2000) {
      sendJson(res, 400, { error: "Provide a title and a message up to 2,000 characters." });
      return;
    }

    const now = nowIso();
    await db.collection("announcements").deleteMany({});
    const doc = { id: newId(), created_by: user.user_id, title, message, created_at: now };
    await db.collection("announcements").insertOne(doc);
    sendJson(res, 201, { announcement: doc });
  } catch (error) {
    logApiError("Unable to process announcements request.", error);
    sendJson(res, 500, { error: "Unable to process the announcement." });
  }
});

export default router;