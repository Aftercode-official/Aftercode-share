import { Router } from "express";
import { getDb } from "../../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, unwrap } from "../../lib/http.js";
import { requireAdmin } from "../../middleware/auth.js";
import { isUuid, newId, nowIso } from "../../lib/ids.js";
import { publicUrl } from "../../lib/storage.js";

const router = Router();

function toDecoration(item) {
  return { ...item, imageUrl: publicUrl("project-files", item.image_path) };
}

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST", "PATCH"])) return;
  try {
    const db = getDb();
    if (!requireAdmin(req, res)) return;
    const admin = req.authenticatedUser;
    if (req.method === "GET") {
      const data = await db.collection("profile_decorations").find({}).sort({ created_at: -1 }).limit(100).toArray();
      sendJson(res, 200, { decorations: data.map(toDecoration) });
      return;
    }
    const body = readJsonBody(req);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const author = typeof body?.author === "string" ? body.author.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    const imagePath = typeof body?.imagePath === "string" ? body.imagePath : "";
    const price = Number(body?.price);
    if (req.method === "PATCH") {
      const id = typeof body?.id === "string" ? body.id : "";
      if (body?.action !== "remove" || !isUuid(id)) {
        sendJson(res, 400, { error: "Choose a valid frame to remove from the shop." });
        return;
      }
      const updated = await db.collection("profile_decorations").findOneAndUpdate(
        { id }, { $set: { is_active: false } }, { returnDocument: "after" }
      );
      if (!unwrap(updated)) { sendJson(res, 404, { error: "Profile frame not found." }); return; }
      sendJson(res, 200, { decoration: toDecoration(unwrap(updated)) });
      return;
    }
    if (!name || name.length > 60 || !author || author.length > 60 || description.length > 300) {
      sendJson(res, 400, { error: "Enter a frame name and author (1–60 characters each), with a description up to 300 characters." });
      return;
    }
    if (!Number.isInteger(price) || price < 1 || price > 100000) {
      sendJson(res, 400, { error: "Price must be a whole number between 1 and 100,000 credits." });
      return;
    }
    if (!imagePath.startsWith(`${admin.user_id}/profile-decorations/`) || imagePath.includes("..") || imagePath.length > 300) {
      sendJson(res, 400, { error: "Upload the frame image to the profile decoration folder first." });
      return;
    }
    const doc = {
      id: newId(), name, author, description, image_path: imagePath, price,
      created_by: admin.user_id, is_active: true, created_at: nowIso()
    };
    await db.collection("profile_decorations").insertOne(doc);
    sendJson(res, 201, { decoration: toDecoration(doc) });
  } catch (error) {
    logApiError("Unable to manage profile decorations.", error);
    sendJson(res, 500, { error: "Unable to manage profile decorations." });
  }
});

export default router;