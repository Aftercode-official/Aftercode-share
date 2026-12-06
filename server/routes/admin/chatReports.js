import { Router } from "express";
import { getDb } from "../../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError } from "../../lib/http.js";
import { requireAdmin } from "../../middleware/auth.js";
import { nowIso } from "../../lib/ids.js";
import { removeFiles } from "../../lib/storage.js";

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "PATCH"])) return;
  try {
    const db = getDb();
    if (!requireAdmin(req, res)) return;
    const user = req.authenticatedUser;
    if (req.method === "GET") {
      const reports = await db.collection("chat_message_reports").find({ status: "open" })
        .sort({ created_at: -1 }).limit(100).toArray();
      const userIds = [...new Set(reports.flatMap((r) => [r.reporter_id, r.reported_user_id]).filter(Boolean))];
      const profiles = userIds.length ? await db.collection("profiles").find({ user_id: { $in: userIds } }).project({ user_id: 1, username: 1, display_name: 1 }).toArray() : [];
      const profileMap = new Map(profiles.map((p) => [p.user_id, p]));
      sendJson(res, 200, {
        reports: reports.map((r) => ({ ...r, reporter: profileMap.get(r.reporter_id) ?? null, reportedUser: profileMap.get(r.reported_user_id) ?? null }))
      });
      return;
    }

    const body = readJsonBody(req);
    const reportId = typeof body?.reportId === "string" ? body.reportId : "";
    const action = body?.action;
    if (!UUID_RE.test(reportId) || !["dismiss", "remove_message"].includes(action)) {
      sendJson(res, 400, { error: "Choose a valid report action." });
      return;
    }
    const report = await db.collection("chat_message_reports").findOne({ id: reportId, status: "open" });
    if (!report) { sendJson(res, 404, { error: "Open report not found." }); return; }

    if (action === "remove_message" && report.message_id) {
      const message = await db.collection("chat_messages").findOne({ id: report.message_id }, { projection: { id: 1, media_path: 1 } });
      if (message) {
        await db.collection("chat_messages").deleteOne({ id: message.id });
        if (message.media_path) await removeFiles("chat-media", [message.media_path]);
      }
    }
    await db.collection("chat_message_reports").updateOne({ id: report.id }, {
      $set: { status: action === "remove_message" ? "removed" : "dismissed", reviewed_by: user.user_id, reviewed_at: nowIso() }
    });
    sendJson(res, 200, { updated: true });
  } catch (error) {
    logApiError("Unable to manage chat reports.", error);
    sendJson(res, 500, { error: "Unable to manage chat reports." });
  }
});

export default router;