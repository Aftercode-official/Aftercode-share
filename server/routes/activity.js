import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, requireMethod, logApiError } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";

const router = Router();

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET"])) return;
  try {
    const db = getDb();
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to view community activity." });
      return;
    }
    const data = await db.collection("activities").find({})
      .sort({ created_at: -1 }).limit(100)
      .project({ id: 1, actor_id: 1, actor_name: 1, actor_avatar: 1, activity_type: 1, project_id: 1, project_title: 1, created_at: 1 })
      .toArray();

    const projectIds = [...new Set(data.map((a) => a.project_id).filter(Boolean))];
    const actorIds = [...new Set(data.map((a) => a.actor_id).filter(Boolean))];
    const [publicProjects, profiles] = await Promise.all([
      projectIds.length ? db.collection("projects").find({ id: { $in: projectIds }, is_public: true }).project({ id: 1 }).toArray() : [],
      actorIds.length ? db.collection("profiles").find({ user_id: { $in: actorIds } }).project({ user_id: 1, avatar_url: 1, avatar_frame: 1 }).toArray() : []
    ]);
    const publicProjectIds = new Set(publicProjects.map((p) => p.id));
    const profileMap = new Map(profiles.map((p) => [p.user_id, p]));

    sendJson(res, 200, {
      activities: data
        .filter((a) => !a.project_id || publicProjectIds.has(a.project_id))
        .map((a) => {
          const profile = profileMap.get(a.actor_id);
          return {
            ...a,
            actor_avatar: profile?.avatar_url || a.actor_avatar || "",
            actor_avatar_frame: profile?.avatar_frame || "none"
          };
        })
        .slice(0, 30)
    });
  } catch (error) {
    logApiError("Unable to load community activity.", error);
    sendJson(res, 500, { error: "Unable to load community activity." });
  }
});

export default router;