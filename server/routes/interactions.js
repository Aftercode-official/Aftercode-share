import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, unwrap } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { isUuid, newId, nowIso } from "../lib/ids.js";
import { ensureWallet } from "../lib/counters.js";

const router = Router();

async function loadInteractions(projectId, userId) {
  const db = getDb();
  const [likes, favorites, comments, liked, favorited] = await Promise.all([
    db.collection("project_likes").countDocuments({ project_id: projectId }),
    db.collection("project_favorites").countDocuments({ project_id: projectId }),
    db.collection("project_comments").find({ project_id: projectId }).sort({ created_at: 1 }).limit(100).toArray(),
    userId ? db.collection("project_likes").findOne({ project_id: projectId, user_id: userId }) : Promise.resolve(null),
    userId ? db.collection("project_favorites").findOne({ project_id: projectId, user_id: userId }) : Promise.resolve(null)
  ]);
  const commentUserIds = [...new Set(comments.map((c) => c.user_id).filter(Boolean))];
  const profiles = commentUserIds.length
    ? await db.collection("profiles").find({ user_id: { $in: commentUserIds } }).project({ user_id: 1, avatar_frame: 1 }).toArray()
    : [];
  const frameMap = new Map(profiles.map((p) => [p.user_id, p.avatar_frame || "none"]));
  return {
    likes,
    favorites,
    liked: Boolean(liked),
    favorited: Boolean(favorited),
    comments: comments.map((comment) => ({
      id: comment.id,
      userId: comment.user_id,
      author: comment.author,
      avatarUrl: comment.avatar_url,
      avatarFrame: frameMap.get(comment.user_id) || "none",
      text: comment.text,
      createdAt: comment.created_at
    }))
  };
}

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  const projectId = req.query.projectId;
  if (!isUuid(projectId)) {
    sendJson(res, 400, { error: "A valid project ID is required." });
    return;
  }
  try {
    const db = getDb();
    const user = await getAuthenticatedUser(req);
    const project = await db.collection("projects").findOne(
      { id: projectId },
      { projection: { id: 1, user_id: 1, is_public: 1 } }
    );
    if (!project || (!project.is_public && project.user_id !== user?.user_id)) {
      sendJson(res, 404, { error: "Project not found." });
      return;
    }

    if (req.method === "GET") {
      const includeDonations = req.query.includeDonations === "true";
      let donations = null;
      if (includeDonations) {
        const rows = await db.collection("project_kat_coin_donations")
          .find({ project_id: projectId }).sort({ created_at: -1 }).limit(50).toArray();
        const fromIds = [...new Set(rows.map((r) => r.from_user_id))];
        const profiles = fromIds.length
          ? await db.collection("profiles").find({ user_id: { $in: fromIds } }).project({ user_id: 1, display_name: 1, avatar_url: 1 }).toArray()
          : [];
        const pMap = new Map(profiles.map((p) => [p.user_id, p]));
        donations = rows.map((d) => ({
          id: d.id,
          amount: d.amount,
          fromUserId: d.from_user_id,
          fromUserName: pMap.get(d.from_user_id)?.display_name ?? "",
          fromUserAvatar: pMap.get(d.from_user_id)?.avatar_url ?? "",
          createdAt: d.created_at
        }));
      }
      sendJson(res, 200, { interaction: await loadInteractions(projectId, user?.user_id), donations });
      return;
    }

    if (!user) {
      sendJson(res, 401, { error: "Sign in to interact with projects." });
      return;
    }
    const body = readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "A JSON object is required." });
      return;
    }

    const actionLimit = body.action === "comment" ? 10 : body.action === "donate" ? 5 : 30;
    const rateLimit = await checkRateLimit(`project-interaction:${body.action}:${user.user_id}`, actionLimit, 60_000);
    if (!rateLimit.ok) {
      res.setHeader("Retry-After", String(Math.max(1, rateLimit.retryAfter)));
      sendJson(res, 429, { error: "You are interacting with projects too quickly. Try again shortly." });
      return;
    }

    if (body.action === "donate") {
      const amount = Number.isInteger(body.amount) ? body.amount : NaN;
      if (!Number.isFinite(amount) || amount <= 0) { sendJson(res, 400, { error: "Số Kat Coin phải là số nguyên dương." }); return; }
      if (amount > 10000) { sendJson(res, 400, { error: "Số Kat Coin quá lớn (tối đa 10,000 KC)." }); return; }
      if (project.user_id === user.user_id) { sendJson(res, 400, { error: "Không thể tặng Kat Coin cho chính mình." }); return; }

      await ensureWallet(user.user_id);
      await ensureWallet(project.user_id);
      const wallets = db.collection("wallets");
      const sender = await wallets.findOne({ user_id: user.user_id });
      if (!sender || sender.balance < amount) {
        sendJson(res, 409, { error: "Bạn không đủ Kat Coin để thực hiện tặng.", code: "INSUFFICIENT_BALANCE" });
        return;
      }
      const now = nowIso();
      const senderUpdate = await wallets.findOneAndUpdate(
        { user_id: user.user_id, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { returnDocument: "after", projection: { balance: 1 } }
      );
      if (!unwrap(senderUpdate)) {
        sendJson(res, 409, { error: "Bạn không đủ Kat Coin để thực hiện tặng.", code: "INSUFFICIENT_BALANCE" });
        return;
      }
      const recipientUpdate = await wallets.findOneAndUpdate(
        { user_id: project.user_id },
        { $inc: { balance: amount } },
        { returnDocument: "after", projection: { balance: 1 } }
      );
      await db.collection("kat_coin_ledger").insertMany([
        { user_id: user.user_id, amount: -amount, balance_after: unwrap(senderUpdate).balance, reason: `donate:${project.user_id}`, created_at: now },
        { user_id: project.user_id, amount, balance_after: unwrap(recipientUpdate)?.balance ?? 0, reason: `donate_received:${user.user_id}`, created_at: now }
      ]);
      await db.collection("project_kat_coin_donations").insertOne({
        id: newId(), project_id: projectId, from_user_id: user.user_id,
        to_user_id: project.user_id, amount, created_at: now
      });
      sendJson(res, 200, { ok: true, balance: unwrap(senderUpdate).balance, amount });
      return;
    }

    if (body.action === "like" || body.action === "favorite") {
      if (typeof body.enabled !== "boolean") { sendJson(res, 400, { error: "A boolean enabled value is required for this action." }); return; }
      const coll = body.action === "like" ? "project_likes" : "project_favorites";
      if (body.enabled) {
        await db.collection(coll).updateOne(
          { project_id: projectId, user_id: user.user_id },
          { $setOnInsert: { project_id: projectId, user_id: user.user_id, created_at: nowIso() } },
          { upsert: true }
        );
        if (body.action === "like") {
          const owner = project.user_id;
          if (owner !== user.user_id) {
            const actorProfile = await db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { display_name: 1, avatar_url: 1 } });
            const projectDoc = await db.collection("projects").findOne({ id: projectId }, { projection: { title: 1 } });
            const now = nowIso();
            await db.collection("activities").insertOne({
              actor_id: user.user_id, actor_name: actorProfile?.display_name || "Aftercode user",
              actor_avatar: actorProfile?.avatar_url || "", activity_type: "project_liked",
              project_id: projectId, project_title: projectDoc?.title || "", created_at: now
            });
            await db.collection("notifications").insertOne({
              recipient_id: owner, actor_id: user.user_id, actor_name: actorProfile?.display_name || "Aftercode user",
              actor_avatar: actorProfile?.avatar_url || "", notification_type: "project_liked",
              project_id: projectId, project_title: projectDoc?.title || "", message: "", thumbnail_url: null,
              event_id: null, is_read: false, created_at: now
            });
          }
        }
      } else {
        await db.collection(coll).deleteOne({ project_id: projectId, user_id: user.user_id });
      }
    } else if (body.action === "comment") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 500) { sendJson(res, 400, { error: "Comment must contain 1 to 500 characters." }); return; }
      const profile = await db.collection("profiles").findOne({ user_id: user.user_id }, { projection: { display_name: 1, avatar_url: 1 } });
      const author = profile?.display_name?.trim() || user.email?.split("@")[0] || "Aftercode user";
      const now = nowIso();
      await db.collection("project_comments").insertOne({
        id: newId(), project_id: projectId, user_id: user.user_id, author,
        avatar_url: profile?.avatar_url || "", text, created_at: now
      });
      if (project.user_id !== user.user_id) {
        const projectDoc = await db.collection("projects").findOne({ id: projectId }, { projection: { title: 1 } });
        await db.collection("activities").insertOne({
          actor_id: user.user_id, actor_name: author, actor_avatar: profile?.avatar_url || "",
          activity_type: "project_commented", project_id: projectId, project_title: projectDoc?.title || "", created_at: now
        });
        await db.collection("notifications").insertOne({
          recipient_id: project.user_id, actor_id: user.user_id, actor_name: author,
          actor_avatar: profile?.avatar_url || "", notification_type: "project_commented",
          project_id: projectId, project_title: projectDoc?.title || "", message: text, thumbnail_url: null,
          event_id: null, is_read: false, created_at: now
        });
      }
    } else {
      sendJson(res, 400, { error: "Unsupported interaction action." });
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    logApiError("Unable to process project interaction.", error);
    sendJson(res, 500, { error: "Unable to process the project interaction." });
  }
});

export default router;