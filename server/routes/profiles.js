import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, unwrap } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isUuid, nowIso } from "../lib/ids.js";

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_NAME = 40;
const MAX_BIO = 300;

function sanitizeProfile(body) {
  const updates = {};
  if (Object.hasOwn(body, "displayName")) {
    const v = typeof body.displayName === "string" ? body.displayName.trim() : "";
    if (!v || v.length > MAX_NAME) return { error: "Display name must be 1–40 characters." };
    updates.display_name = v;
  }
  if (Object.hasOwn(body, "username")) {
    const v = typeof body.username === "string" ? body.username.trim().replace(/^@/, "") : "";
    if (v.length > MAX_NAME) return { error: "Username must be 40 characters or fewer." };
    updates.username = v;
    updates.username_lower = v.toLowerCase();
  }
  if (Object.hasOwn(body, "bio")) {
    const v = typeof body.bio === "string" ? body.bio.trim() : "";
    if (v.length > MAX_BIO) return { error: "Bio must be 300 characters or fewer." };
    updates.bio = v;
  }
  for (const [field, column, max] of [
    ["avatarUrl", "avatar_url", 500000],
    ["bannerUrl", "banner_url", 2000000],
    ["accentColor", "accent_color", 32],
    ["homeBackground", "home_background", 32],
    ["profileBackground", "profile_background", 32]
  ]) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== "string" || body[field].length > max) {
        return { error: `Invalid value for ${field}.` };
      }
      updates[column] = body[field];
    }
  }
  if (Object.hasOwn(body, "avatarFrame")) {
    if (!["none", "gold", "neon", "pixel", "bear", "raw-flesh-666"].includes(body.avatarFrame) && !UUID_RE.test(body.avatarFrame)) {
      return { error: "Choose a valid avatar frame." };
    }
    updates.avatar_frame = body.avatarFrame;
  }
  for (const field of [
    "showWelcome", "showFeed", "showFeatured",
    "showProfileBio", "showProfileProjects", "showProfileStats"
  ]) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== "boolean") return { error: `${field} must be a boolean.` };
      const column = field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      updates[column] = body[field];
    }
  }
  return { updates };
}

async function followCounts(userId) {
  const follows = getDb().collection("follows");
  const [followers, following] = await Promise.all([
    follows.countDocuments({ following_id: userId }),
    follows.countDocuments({ follower_id: userId })
  ]);
  return { followersCount: followers, followingCount: following };
}

router.all("/me", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "PUT"])) return;
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to view your profile." });
      return;
    }
    const profiles = getDb().collection("profiles");

    if (req.method === "GET") {
      let profile = await profiles.findOne({ user_id: user.user_id });
      if (!profile) {
        const fallbackDisplay = user.email?.split("@")[0] || "Aftercode user";
        const now = nowIso();
        profile = {
          user_id: user.user_id,
          display_name: fallbackDisplay,
          username: fallbackDisplay,
          username_lower: fallbackDisplay.toLowerCase(),
          bio: "",
          avatar_url: "",
          avatar_frame: "none",
          banner_url: "",
          accent_color: "#ffb700",
          profile_background: "#171513",
          created_at: now,
          updated_at: now
        };
        await profiles.insertOne(profile);
      }
      const counts = await followCounts(user.user_id);
      sendJson(res, 200, { profile, ...counts });
      return;
    }

    const body = readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "A JSON object is required." });
      return;
    }
    const validation = sanitizeProfile(body);
    if (validation.error) {
      sendJson(res, 400, { error: validation.error });
      return;
    }
    if (UUID_RE.test(validation.updates.avatar_frame || "")) {
      const owned = await getDb().collection("user_profile_decorations").findOne({
        user_id: user.user_id,
        decoration_id: validation.updates.avatar_frame
      });
      if (!owned) {
        sendJson(res, 403, { error: "You can only equip profile frames that you own." });
        return;
      }
    }

    const now = nowIso();
    const updated = await profiles.findOneAndUpdate(
      { user_id: user.user_id },
      { $set: { ...validation.updates, updated_at: now } },
      { upsert: true, returnDocument: "after" }
    );

    if (validation.updates.display_name) {
      await getDb().collection("projects").updateMany(
        { user_id: user.user_id },
        { $set: { author: validation.updates.display_name } }
      );
    }

    sendJson(res, 200, { profile: unwrap(updated) ?? updated });
  } catch (error) {
    logApiError("Unable to process profile request.", error);
    sendJson(res, 500, { error: "Unable to process profile request." });
  }
});

router.all("/lookup", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  try {
    if (req.method === "POST") {
      const body = readJsonBody(req);
      const userIds = Array.isArray(body?.userIds) ? body.userIds.filter((id) => typeof id === "string") : [];
      if (!userIds.length) {
        sendJson(res, 200, { profiles: [] });
        return;
      }
      const uniqueIds = [...new Set(userIds)].slice(0, 100);
      const profiles = await getDb().collection("profiles")
        .find({ user_id: { $in: uniqueIds } })
        .project({ user_id: 1, username: 1, display_name: 1, avatar_url: 1, avatar_frame: 1, last_seen: 1 })
        .toArray();
      sendJson(res, 200, { profiles });
      return;
    }

    const username = typeof req.query.username === "string"
      ? req.query.username.trim().replace(/^@/, "")
      : "";
    if (!username || username.length > 40) {
      sendJson(res, 400, { error: "" });
      return;
    }
    const profile = await getDb().collection("profiles").findOne(
      { username_lower: username.toLowerCase() },
      { projection: { user_id: 1, username: 1 } }
    );
    if (!profile?.user_id) {
      sendJson(res, 404, { error: "" });
      return;
    }
    sendJson(res, 200, { userId: profile.user_id, username: profile.username });
  } catch (error) {
    logApiError("", error);
    sendJson(res, 500, { error: "" });
  }
});

router.all("/:id", async (req, res) => {
  if (!requireMethod(req, res, ["GET"])) return;
  const id = req.query.id ?? req.params.id;
  if (!isUuid(id)) {
    sendJson(res, 400, { error: "A valid user ID is required." });
    return;
  }
  try {
    const db = getDb();
    const viewerId = req.authenticatedUser?.user_id ?? null;
    const [profile, projects, favoriteIds, followersCount, followingCount, viewerFollow] = await Promise.all([
      db.collection("profiles").findOne(
        { user_id: id },
        { projection: { user_id: 1, display_name: 1, username: 1, bio: 1, avatar_url: 1, avatar_frame: 1, banner_url: 1, accent_color: 1, profile_background: 1, created_at: 1 } }
      ),
      db.collection("projects").find({ user_id: id, is_public: true })
        .sort({ created_at: -1 }).limit(100)
        .project({ id: 1, project_number: 1, user_id: 1, title: 1, author: 1, scratch_project_id: 1, asset_path: 1, thumbnail_url: 1, description: 1, category: 1, tags: 1, is_public: 1, view_count: 1, created_at: 1 })
        .toArray(),
      db.collection("project_favorites").find({ user_id: id }).sort({ created_at: -1 }).limit(100).project({ project_id: 1 }).toArray(),
      db.collection("follows").countDocuments({ following_id: id }),
      db.collection("follows").countDocuments({ follower_id: id }),
      viewerId && viewerId !== id
        ? db.collection("follows").findOne({ follower_id: viewerId, following_id: id })
        : Promise.resolve(null)
    ]);

    const favoriteIdsList = favoriteIds.map((f) => f.project_id);
    let favoriteProjects = [];
    if (favoriteIdsList.length > 0) {
      const favDocs = await db.collection("projects").find({ id: { $in: favoriteIdsList }, is_public: true })
        .project({ id: 1, project_number: 1, user_id: 1, title: 1, author: 1, scratch_project_id: 1, asset_path: 1, thumbnail_url: 1, description: 1, category: 1, tags: 1, is_public: 1, view_count: 1, created_at: 1 })
        .toArray();
      const byId = new Map(favDocs.map((p) => [p.id, p]));
      favoriteProjects = favoriteIdsList.map((fid) => byId.get(fid)).filter(Boolean);
    }

    res.setHeader("Cache-Control", viewerId
      ? "private, no-store"
      : "public, max-age=0, s-maxage=15, stale-while-revalidate=60");
    sendJson(res, 200, {
      profile: profile ?? {
        user_id: id,
        display_name: "Aftercode user",
        username: "",
        bio: "",
        avatar_url: "",
        avatar_frame: "none",
        banner_url: "",
        accent_color: "#ffb700",
        profile_background: "#171513"
      },
      projects,
      favoriteProjects,
      favoritesCount: favoriteProjects.length,
      followersCount,
      followingCount,
      isFollowing: Boolean(viewerFollow)
    });
  } catch (error) {
    logApiError("Unable to load user profile.", error);
    sendJson(res, 500, { error: "Unable to load user profile." });
  }
});

export default router;