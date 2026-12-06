import express from "express";
import multer from "multer";
import { config } from "./config.js";
import { authenticate } from "./middleware/auth.js";
import { checkRateLimits, hashRateLimitKey } from "./lib/rateLimit.js";
import { sendJson, logApiError, getClientIp } from "./lib/http.js";
import { uploadFile, openDownloadStream, statFile } from "./lib/storage.js";

import authRoutes from "./routes/auth.js";
import profileRoutes from "./routes/profiles.js";
import projectRoutes from "./routes/projects.js";
import interactionRoutes from "./routes/interactions.js";
import followRoutes from "./routes/follows.js";
import activityRoutes from "./routes/activity.js";
import notificationRoutes from "./routes/notifications.js";
import chatRoutes from "./routes/chat.js";
import announcementRoutes from "./routes/announcements.js";
import eventRoutes from "./routes/events.js";
import profileCommentRoutes from "./routes/profileComments.js";
import shopRoutes from "./routes/shop.js";
import adminBanRoutes from "./routes/admin/bans.js";
import adminChatReportRoutes from "./routes/admin/chatReports.js";
import adminDecorationRoutes from "./routes/admin/decorations.js";
import adminKatCoinRoutes from "./routes/admin/katCoin.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } });

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  const allowedOrigins = new Set(config.allowedOrigins);
  app.use((req, res, next) => {
    const origin = req.headers.origin ?? "";
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, x-file-path");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "86400");
    if (allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: "5mb" }));
  app.use(authenticate);

  app.get("/api/health", (req, res) => {
    sendJson(res, 200, { status: "ok" });
  });

  // ---- File storage (GridFS) ----
  app.get("/files/:bucket/*", async (req, res) => {
    try {
      const path = req.params[0];
      const bucket = req.params.bucket;
      const file = await statFile(bucket, path);
      if (!file) {
        sendJson(res, 404, { error: "File not found." });
        return;
      }
      res.setHeader("Content-Type", file.contentType || "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      const stream = openDownloadStream(bucket, path);
      stream.on("error", (error) => {
        logApiError("Unable to stream file.", error);
        if (!res.headersSent) sendJson(res, 500, { error: "Unable to read file." });
      });
      stream.pipe(res);
    } catch (error) {
      logApiError("Unable to serve file.", error);
      sendJson(res, 500, { error: "Unable to serve file." });
    }
  });

  app.post("/api/uploads/:bucket", upload.single("file"), async (req, res) => {
    try {
      if (!req.authenticatedUser) {
        sendJson(res, 401, { error: "Sign in to upload files." });
        return;
      }
      const bucket = req.params.bucket;
      if (!["project-files", "chat-media"].includes(bucket)) {
        sendJson(res, 400, { error: "Invalid upload bucket." });
        return;
      }
      const path = req.headers["x-file-path"] || req.body?.path;
      if (typeof path !== "string" || !path.startsWith(`${req.authenticatedUser.user_id}/`) || path.includes("..")) {
        sendJson(res, 403, { error: "You can only upload to your own folder." });
        return;
      }
      if (!req.file) {
        sendJson(res, 400, { error: "A file is required." });
        return;
      }
      await uploadFile(bucket, path, req.file.buffer, req.file.mimetype);
      const url = `${config.publicBaseUrl}/files/${bucket}/${encodeURI(path)}`;
      sendJson(res, 201, { path, url });
    } catch (error) {
      logApiError("Unable to upload file.", error);
      sendJson(res, 500, { error: "Unable to upload file." });
    }
  });

  app.delete("/api/uploads/:bucket", async (req, res) => {
    try {
      if (!req.authenticatedUser) {
        sendJson(res, 401, { error: "Sign in to delete files." });
        return;
      }
      const bucket = req.params.bucket;
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.filter((p) => typeof p === "string") : [];
      const owned = paths.filter((p) => p.startsWith(`${req.authenticatedUser.user_id}/`) && !p.includes(".."));
      if (owned.length) {
        const { removeFiles } = await import("./lib/storage.js");
        await removeFiles(bucket, owned);
      }
      sendJson(res, 200, { removed: owned.length });
    } catch (error) {
      logApiError("Unable to delete files.", error);
      sendJson(res, 500, { error: "Unable to delete files." });
    }
  });

  // ---- Global rate limiting ----
  app.use("/api", async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      const rules = [{ key: `site-ip:${hashRateLimitKey(ip)}`, maxRequests: 600, windowSeconds: 60 }];
      if (req.authenticatedUser?.user_id) {
        rules.push({ key: `site-user:${hashRateLimitKey(req.authenticatedUser.user_id)}`, maxRequests: 240, windowSeconds: 60 });
      }
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        rules.push({ key: `site-write-ip:${hashRateLimitKey(ip)}`, maxRequests: 90, windowSeconds: 60 });
        if (req.authenticatedUser?.user_id) {
          rules.push({ key: `site-write-user:${hashRateLimitKey(req.authenticatedUser.user_id)}`, maxRequests: 30, windowSeconds: 60 });
        }
      }
      const rateLimit = await checkRateLimits(rules);
      res.setHeader("X-RateLimit-Remaining", String(rateLimit.remaining));
      if (!rateLimit.ok) {
        res.setHeader("Retry-After", String(Math.max(1, rateLimit.retryAfter)));
        sendJson(res, 429, { error: "Too many requests. Slow down and try again shortly." });
        return;
      }
      next();
    } catch (error) {
      logApiError("Unable to apply API rate limits.", error);
      sendJson(res, 503, { error: "The API is temporarily unavailable." });
    }
  });

  // ---- API routes ----
  app.use("/api/auth", authRoutes);
  app.use("/api/profiles", profileRoutes);
  app.use("/api/projects", projectRoutes);
  app.use("/api/project-interactions", interactionRoutes);
  app.use("/api/follows", followRoutes);
  app.use("/api/activity", activityRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/chat", chatRoutes);
  app.use("/api/announcements", announcementRoutes);
  app.use("/api/events", eventRoutes);
  app.use("/api/profile-comments", profileCommentRoutes);
  app.use("/api/shop", shopRoutes);
  app.use("/api/admin/bans", adminBanRoutes);
  app.use("/api/admin/chat-reports", adminChatReportRoutes);
  app.use("/api/admin/decorations", adminDecorationRoutes);
  app.use("/api/admin/kat-coin", adminKatCoinRoutes);

  app.use((req, res) => {
    sendJson(res, 404, { error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  app.use((error, req, res, next) => {
    logApiError("Unhandled server error.", error);
    if (res.headersSent) return next(error);
    sendJson(res, 500, { error: "The API is temporarily unavailable." });
  });

  return app;
}