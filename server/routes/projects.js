import { Router } from "express";
import { createHash } from "node:crypto";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, getClientIp, unwrap } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { isAdminUserId } from "../../shared/adminUsers.js";
import { isUuid } from "../lib/ids.js";
import { nextProjectNumber } from "../lib/counters.js";
import { removeFiles, isUserStoragePath } from "../lib/storage.js";

const router = Router();
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 30;
const SCRATCH_PROJECT_ID = /^\d{1,20}$/;
const MAX_PROJECTS_PER_USER = 20;

function validateProject(body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const scratchProjectId = typeof body.scratchProjectId === "string" ? body.scratchProjectId.trim() : null;
  const assetPath = typeof body.assetPath === "string" ? body.assetPath.trim() : null;
  const thumbnailPath = typeof body.thumbnailPath === "string" ? body.thumbnailPath.trim() : null;
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const category = typeof body.category === "string" ? body.category.trim() : "";
  const tags = body.tags ?? [];

  if (!title || title.length > 120) return { error: "Title is required and must be 120 characters or fewer." };
  if ((scratchProjectId && !SCRATCH_PROJECT_ID.test(scratchProjectId))
    || Boolean(scratchProjectId) === Boolean(assetPath)) {
    return { error: "Provide either a valid Scratch project ID or an uploaded .sb3 file path." };
  }
  if (assetPath && (!assetPath.endsWith(".sb3") || assetPath.includes(".."))) {
    return { error: "The uploaded project must be a valid .sb3 file path." };
  }
  if (description.length > 2000) return { error: "Description must be 2000 characters or fewer." };
  if (!category || category.length > 60) return { error: "Category is required and must be 60 characters or fewer." };
  if (!Array.isArray(tags) || tags.length > MAX_TAGS
    || tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.trim().length > MAX_TAG_LENGTH)) {
    return { error: `Tags must contain at most ${MAX_TAGS} non-empty strings of ${MAX_TAG_LENGTH} characters or fewer.` };
  }
  if (body.isPublic !== undefined && typeof body.isPublic !== "boolean") return { error: "isPublic must be a boolean." };

  return {
    project: {
      title,
      scratch_project_id: scratchProjectId,
      asset_path: assetPath,
      thumbnail_url: thumbnailPath,
      description,
      category,
      tags: tags.map((tag) => tag.trim()),
      is_public: body.isPublic ?? true
    }
  };
}

function displayNameFor(user) {
  const metadata = user.user_metadata ?? {};
  if (typeof metadata.display_name === "string" && metadata.display_name.trim()) {
    return metadata.display_name.trim().slice(0, 80);
  }
  return user.email?.split("@")[0] ?? "Aftercode user";
}

const PROJECT_FIELDS = {
  id: 1, project_number: 1, user_id: 1, title: 1, author: 1, scratch_project_id: 1,
  asset_path: 1, thumbnail_url: 1, description: 1, category: 1, tags: 1,
  is_public: 1, is_featured: 1, view_count: 1, created_at: 1, updated_at: 1
};

async function addAuthorAvatarAndLikes(projects) {
  if (!projects.length) return projects;
  const db = getDb();
  const userIds = [...new Set(projects.map((p) => p.user_id))];
  const [profiles, likes] = await Promise.all([
    db.collection("profiles").find({ user_id: { $in: userIds } }).project({ user_id: 1, avatar_url: 1 }).toArray(),
    db.collection("project_likes").aggregate([
      { $match: { project_id: { $in: projects.map((p) => p.id) } } },
      { $group: { _id: "$project_id", count: { $sum: 1 } } }
    ]).toArray()
  ]);
  const avatarMap = new Map(profiles.map((p) => [p.user_id, p.avatar_url || ""]));
  const likeMap = new Map(likes.map((l) => [l._id, l.count]));
  return projects.map((project) => ({
    ...project,
    authorAvatar: avatarMap.get(project.user_id) || "",
    likes: likeMap.get(project.id) ?? 0,
    views: project.view_count ?? 0
  }));
}

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  const db = getDb();
  try {
    if (req.method === "GET") {
      const projects = await db.collection("projects").find({ is_public: true })
        .sort({ created_at: -1 }).limit(100).project(PROJECT_FIELDS).toArray();
      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=10, stale-while-revalidate=60");
      sendJson(res, 200, { projects: await addAuthorAvatarAndLikes(projects) });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in before creating a project." });
      return;
    }

    const limitUser = await checkRateLimit(`create-project:${user.user_id}`, 3, 10 * 60_000);
    if (!limitUser.ok) {
      res.setHeader("Retry-After", limitUser.retryAfter);
      sendJson(res, 429, { error: "You're uploading too fast. Please wait before creating more projects." });
      return;
    }
    const ip = getClientIp(req);
    const limitIp = await checkRateLimit(`create-project-ip:${ip}`, 10, 10 * 60_000);
    if (!limitIp.ok) {
      res.setHeader("Retry-After", limitIp.retryAfter);
      sendJson(res, 429, { error: "Too many projects from your network. Please try again later." });
      return;
    }

    const projectCount = await db.collection("projects").countDocuments({ user_id: user.user_id });
    if (projectCount >= MAX_PROJECTS_PER_USER) {
      sendJson(res, 403, { error: `You've reached the maximum number of projects (${MAX_PROJECTS_PER_USER}). Delete some before uploading new ones.` });
      return;
    }

    const body = readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "A JSON object is required." });
      return;
    }
    const validation = validateProject(body);
    if (validation.error) {
      sendJson(res, 400, { error: validation.error });
      return;
    }
    if (validation.project.asset_path && !validation.project.asset_path.startsWith(`${user.user_id}/`)) {
      sendJson(res, 403, { error: "You can only publish .sb3 files uploaded to your own account." });
      return;
    }

    const projectNumber = await nextProjectNumber();
    const now = new Date().toISOString();
    const doc = {
      ...validation.project,
      id: (await import("node:crypto")).randomUUID(),
      project_number: projectNumber,
      user_id: user.user_id,
      author: displayNameFor({ email: user.email, user_metadata: { display_name: user.display_name } }),
      is_featured: false,
      view_count: 0,
      created_at: now,
      updated_at: now
    };
    await db.collection("projects").insertOne(doc);

    await db.collection("activities").insertOne({
      actor_id: user.user_id,
      actor_name: doc.author,
      actor_avatar: "",
      activity_type: "project_created",
      project_id: doc.id,
      project_title: doc.title,
      created_at: now
    });

    const created = await db.collection("projects").findOne({ id: doc.id }, { projection: PROJECT_FIELDS });
    sendJson(res, 201, { project: created });
  } catch (error) {
    logApiError("Unable to process projects request.", error);
    sendJson(res, 500, { error: "Unable to process the projects request." });
  }
});

router.all("/:id/view", async (req, res) => {
  if (!requireMethod(req, res, ["POST"])) return;
  const projectId = req.query.id ?? req.params.id;
  if (!isUuid(projectId)) {
    sendJson(res, 400, { error: "A valid project ID is required." });
    return;
  }
  try {
    const db = getDb();
    const user = await getAuthenticatedUser(req);
    const project = await db.collection("projects").findOne(
      { id: projectId },
      { projection: { id: 1, user_id: 1, is_public: 1, view_count: 1 } }
    );
    if (!project || (!project.is_public && project.user_id !== user?.user_id)) {
      sendJson(res, 404, { error: "Project not found." });
      return;
    }
    if (project.user_id === user?.user_id) {
      sendJson(res, 200, { views: project.view_count ?? 0, counted: false });
      return;
    }

    // Only signed-in users count toward views; guests never increase the count.
    if (!user) {
      sendJson(res, 200, { views: project.view_count ?? 0, counted: false });
      return;
    }

    const ip = getClientIp(req);
    const viewerIdentity = user ? `user:${user.user_id}` : `ip:${ip}`;
    const viewHash = (value) => createHash("sha256").update(`${value}`).digest("hex");
    const clientKey = viewHash(`ip:${ip}`);

    const now = new Date();
    const rateDoc = await db.collection("project_view_rate_limits").findOne({ client_key: clientKey });
    let requestCount;
    if (!rateDoc || rateDoc.window_started_at <= new Date(now.getTime() - 60_000)) {
      requestCount = 1;
      await db.collection("project_view_rate_limits").updateOne(
        { client_key: clientKey },
        { $set: { window_started_at: now, request_count: 1 } },
        { upsert: true }
      );
    } else {
      requestCount = rateDoc.request_count + 1;
      await db.collection("project_view_rate_limits").updateOne({ client_key: clientKey }, { $set: { request_count: requestCount } });
    }
    if (requestCount > 120) {
      res.setHeader("Retry-After", "60");
      sendJson(res, 429, { error: "Too many project view requests. Try again shortly." });
      return;
    }

    const viewerKey = viewHash(viewerIdentity);
    let counted = false;
    const dedup = await db.collection("project_view_dedup").findOne({ project_id: projectId, viewer_key: viewerKey });
    if (!dedup || dedup.last_viewed_at <= new Date(now.getTime() - 24 * 60 * 60_000)) {
      await db.collection("project_view_dedup").updateOne(
        { project_id: projectId, viewer_key: viewerKey },
        { $set: { last_viewed_at: now } },
        { upsert: true }
      );
      counted = true;
    }

    let viewCount = project.view_count ?? 0;
    if (counted) {
      const updated = await db.collection("projects").findOneAndUpdate(
        { id: projectId },
        { $inc: { view_count: 1 } },
        { returnDocument: "after", projection: { view_count: 1 } }
      );
      viewCount = unwrap(updated)?.view_count ?? viewCount + 1;
    }
    sendJson(res, 200, { views: viewCount, counted });
  } catch (error) {
    logApiError("Unable to record project view.", error);
    sendJson(res, 500, { error: "Unable to record project view." });
  }
});

router.all("/:id", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "PATCH", "DELETE"])) return;
  const requestedId = req.query.id ?? req.params.id;
  const isUuidId = isUuid(requestedId);
  const isProjectNumber = typeof requestedId === "string" && /^\d{1,18}$/.test(requestedId);
  if (!isUuidId && !isProjectNumber) {
    sendJson(res, 400, { error: "A valid project ID is required." });
    return;
  }
  try {
    const db = getDb();
    let id = requestedId;
    if (isProjectNumber) {
      const numbered = await db.collection("projects").findOne({ project_number: Number(requestedId) }, { projection: { id: 1 } });
      if (!numbered) {
        sendJson(res, 404, { error: "Project not found." });
        return;
      }
      id = numbered.id;
    }

    if (req.method === "GET") {
      const data = await db.collection("projects").findOne({ id }, { projection: PROJECT_FIELDS });
      if (!data) {
        sendJson(res, 404, { error: "Project not found." });
        return;
      }
      if (!data.is_public) {
        const user = await getAuthenticatedUser(req);
        if (!user || user.user_id !== data.user_id) {
          sendJson(res, 404, { error: "Project not found." });
          return;
        }
      }
      const [profile, likesCount] = await Promise.all([
        db.collection("profiles").findOne({ user_id: data.user_id }, { projection: { avatar_url: 1 } }),
        db.collection("project_likes").countDocuments({ project_id: id })
      ]);
      sendJson(res, 200, {
        project: { ...data, authorAvatar: profile?.avatar_url || "", likes: likesCount, views: data.view_count ?? 0 }
      });
      return;
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 401, { error: "Sign in to change this project." });
      return;
    }

    if (req.method === "DELETE") {
      const data = await db.collection("projects").findOneAndDelete(
        { id, user_id: user.user_id },
        { projection: { id: 1, user_id: 1, asset_path: 1, thumbnail_url: 1 } }
      );
      const doc = unwrap(data);
      if (!doc) {
        sendJson(res, 404, { error: "Project not found." });
        return;
      }
      const pathsToRemove = [doc.asset_path].filter(Boolean);
      if (isUserStoragePath(doc.thumbnail_url, doc.user_id)) pathsToRemove.push(doc.thumbnail_url);
      if (pathsToRemove.length) await removeFiles("project-files", pathsToRemove);
      res.status(204).end();
      return;
    }

    const body = readJsonBody(req);
    if (!body) {
      sendJson(res, 400, { error: "A JSON object is required." });
      return;
    }
    if (Object.hasOwn(body, "isFeatured")) {
      if (!isAdminUserId(user.user_id)) {
        sendJson(res, 403, { error: "Only project administrators can feature projects." });
        return;
      }
      if (Object.keys(body).length !== 1 || typeof body.isFeatured !== "boolean") {
        sendJson(res, 400, { error: "Provide only a boolean isFeatured value." });
        return;
      }
      const updated = await db.collection("projects").findOneAndUpdate(
        { id },
        { $set: { is_featured: body.isFeatured, updated_at: new Date().toISOString() } },
        { returnDocument: "after", projection: PROJECT_FIELDS }
      );
      if (!unwrap(updated)) {
        sendJson(res, 404, { error: "Project not found." });
        return;
      }
      sendJson(res, 200, { project: unwrap(updated) });
      return;
    }

    const updates = {};
    if (Object.hasOwn(body, "scratchProjectId") && Object.hasOwn(body, "assetPath")) {
      sendJson(res, 400, { error: "Provide either a Scratch project ID or an uploaded .sb3 file path, not both." });
      return;
    }
    if (Object.hasOwn(body, "title")) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 120) { sendJson(res, 400, { error: "Title must contain 1 to 120 characters." }); return; }
      updates.title = title;
    }
    if (Object.hasOwn(body, "scratchProjectId")) {
      const scratchProjectId = typeof body.scratchProjectId === "string" ? body.scratchProjectId.trim() : "";
      if (!SCRATCH_PROJECT_ID.test(scratchProjectId)) { sendJson(res, 400, { error: "A valid Scratch project ID is required." }); return; }
      updates.scratch_project_id = scratchProjectId;
      updates.asset_path = null;
    }
    if (Object.hasOwn(body, "assetPath")) {
      const assetPath = typeof body.assetPath === "string" ? body.assetPath.trim() : "";
      if (!assetPath.endsWith(".sb3") || assetPath.includes("..") || assetPath.includes("\\") || !assetPath.startsWith(`${user.user_id}/`)) {
        sendJson(res, 400, { error: "Upload a valid .sb3 file to your own project-files folder." });
        return;
      }
      updates.asset_path = assetPath;
      updates.scratch_project_id = null;
    }
    if (Object.hasOwn(body, "thumbnailPath")) {
      if (body.thumbnailPath === null || body.thumbnailPath === "") {
        updates.thumbnail_url = null;
      } else {
        const thumbnailPath = typeof body.thumbnailPath === "string" ? body.thumbnailPath.trim() : "";
        if (!thumbnailPath.startsWith(`${user.user_id}/project-thumbnails/`) || thumbnailPath.includes("..") || thumbnailPath.includes("\\") || !/\.(png|jpe?g|webp|gif)$/i.test(thumbnailPath)) {
          sendJson(res, 400, { error: "Upload a PNG, JPEG, WebP, or GIF thumbnail to your project-thumbnails folder." });
          return;
        }
        updates.thumbnail_url = thumbnailPath;
      }
    }
    if (Object.hasOwn(body, "description")) {
      if (typeof body.description !== "string" || body.description.trim().length > 2000) {
        sendJson(res, 400, { error: "Description must be a string of 2000 characters or fewer." });
        return;
      }
      updates.description = body.description.trim();
    }
    if (Object.hasOwn(body, "category")) {
      const category = typeof body.category === "string" ? body.category.trim() : "";
      if (!category || category.length > 60) { sendJson(res, 400, { error: "Category must contain 1 to 60 characters." }); return; }
      updates.category = category;
    }
    if (Object.hasOwn(body, "tags")) {
      if (!Array.isArray(body.tags) || body.tags.length > MAX_TAGS
        || body.tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.trim().length > MAX_TAG_LENGTH)) {
        sendJson(res, 400, { error: `Tags must contain at most ${MAX_TAGS} non-empty strings of ${MAX_TAG_LENGTH} characters or fewer.` });
        return;
      }
      updates.tags = body.tags.map((tag) => tag.trim());
    }
    if (Object.hasOwn(body, "isPublic")) {
      if (typeof body.isPublic !== "boolean") { sendJson(res, 400, { error: "isPublic must be a boolean." }); return; }
      updates.is_public = body.isPublic;
    }
    if (Object.keys(updates).length === 0) {
      sendJson(res, 400, { error: "Provide at least one supported project field to update." });
      return;
    }

    const previous = await db.collection("projects").findOne(
      { id, user_id: user.user_id },
      { projection: { asset_path: 1, thumbnail_url: 1 } }
    );
    if (!previous) {
      sendJson(res, 404, { error: "Project not found." });
      return;
    }

    const updated = await db.collection("projects").findOneAndUpdate(
      { id, user_id: user.user_id },
      { $set: { ...updates, updated_at: new Date().toISOString() } },
      { returnDocument: "after", projection: PROJECT_FIELDS }
    );
    if (!unwrap(updated)) {
      sendJson(res, 404, { error: "Project not found." });
      return;
    }
    if (previous.asset_path && previous.asset_path !== unwrap(updated).asset_path) {
      await removeFiles("project-files", [previous.asset_path]);
    }
    if (previous.thumbnail_url && previous.thumbnail_url !== unwrap(updated).thumbnail_url
      && isUserStoragePath(previous.thumbnail_url, user.user_id)) {
      await removeFiles("project-files", [previous.thumbnail_url]);
    }
    sendJson(res, 200, { project: unwrap(updated) });
  } catch (error) {
    logApiError("Unable to process project request.", error);
    sendJson(res, 500, { error: "Unable to process the project request." });
  }
});

export default router;