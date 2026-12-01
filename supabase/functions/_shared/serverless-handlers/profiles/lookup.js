import { logApiError, readJsonBody, requireMethod, sendJson } from "../../server/http.js";
import { createAdminClient } from "../../server/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, ["GET", "POST"])) {
    return;
  }

  try {
    const client = createAdminClient();

    if (req.method === "POST") {
      const body = readJsonBody(req);
      const userIds = Array.isArray(body?.userIds) ? body.userIds.filter((id) => typeof id === "string") : [];

      if (!userIds.length) {
        sendJson(res, 200, { profiles: [] });
        return;
      }

      const uniqueIds = [...new Set(userIds)].slice(0, 100);
      const { data: profiles, error } = await client
        .from("profiles")
        .select("user_id, username, display_name, avatar_url, avatar_frame, last_seen")
        .in("user_id", uniqueIds);

      if (error) throw error;

      sendJson(res, 200, { profiles: profiles ?? [] });
      return;
    }

    // GET: username lookup
    const username = typeof req.query.username === "string"
      ? req.query.username.trim().replace(/^@/, "")
      : "";

    if (!username || username.length > 40) {
      sendJson(res, 400, { error: "" });
      return;
    }

    const { data, error } = await client
      .from("profiles")
      .select("user_id, username")
      .ilike("username", username)
      .maybeSingle();

    if (error) throw error;
    if (!data?.user_id) {
      sendJson(res, 404, { error: "" });
      return;
    }

    sendJson(res, 200, { userId: data.user_id, username: data.username });
  } catch (error) {
    logApiError("", error);
    sendJson(res, 500, { error: "" });
  }
}
