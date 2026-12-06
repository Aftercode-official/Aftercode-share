import { Router } from "express";
import { getDb } from "../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, unwrap } from "../lib/http.js";
import { getAuthenticatedUser } from "../middleware/auth.js";
import { isUuid, newId, nowIso } from "../lib/ids.js";
import { ensureWallet, getWallet } from "../lib/counters.js";
import { publicUrl } from "../lib/storage.js";

const router = Router();

const DEFAULT_GUEST_MISSIONS = [
  { key: "daily_checkin", title: "Điểm danh hàng ngày", titleEn: "Daily Check-in", description: "Đăng nhập và nhận Kat Coin mỗi ngày.", type: "daily", reward: 100, progress: 0, target: 1, completed: false, claimed: false },
  { key: "daily_like", title: "Thả tim dự án", titleEn: "Spread the Love", description: "Thả tim cho 2 dự án bạn yêu thích hôm nay.", type: "daily", reward: 40, progress: 0, target: 2, completed: false, claimed: false },
  { key: "daily_chat", title: "Giao lưu cộng đồng", titleEn: "Community Chatter", description: "Gửi ít nhất 2 tin nhắn trong phòng Chat hôm nay.", type: "daily", reward: 30, progress: 0, target: 2, completed: false, claimed: false },
  { key: "daily_fav", title: "Bộ sưu tập yêu thích", titleEn: "Favorite a Project", description: "Lưu 1 dự án xuất sắc vào danh sách yêu thích hôm nay.", type: "daily", reward: 30, progress: 0, target: 1, completed: false, claimed: false },
  { key: "daily_publish", title: "Nhà sáng tạo chăm chỉ", titleEn: "Publish a Project", description: "Đăng tải 1 dự án mới hôm nay lên Aftercode.", type: "daily", reward: 150, progress: 0, target: 1, completed: false, claimed: false },
  { key: "milestone_profile", title: "Hoàn thiện hồ sơ", titleEn: "Profile Pioneer", description: "Cập nhật ảnh đại diện và tiểu sử cá nhân.", type: "milestone", reward: 80, progress: 0, target: 1, completed: false, claimed: false }
];

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}
function todayStart() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function toDecoration(item) {
  return {
    id: item.id,
    name: item.name,
    author: item.author,
    description: item.description,
    price: item.price,
    isActive: item.is_active,
    imageUrl: publicUrl("project-files", item.image_path),
    createdAt: item.created_at
  };
}

async function missionsStatus(userId) {
  const db = getDb();
  const today = todayUtc();
  const start = todayStart();
  const wallet = await getWallet(userId);
  const claims = await db.collection("kat_coin_mission_claims")
    .find({ user_id: userId, period_key: { $in: [today, "lifetime"] } }).toArray();
  const claimed = (key, period) => claims.some((c) => c.mission_key === key && c.period_key === period);

  const [likesCount, chatsCount, favsCount, publishCount, hasProfile] = await Promise.all([
    db.collection("project_likes").countDocuments({ user_id: userId, created_at: { $gte: start.toISOString() } }),
    db.collection("chat_messages").countDocuments({ user_id: userId, created_at: { $gte: start.toISOString() } }),
    db.collection("project_favorites").countDocuments({ user_id: userId, created_at: { $gte: start.toISOString() } }),
    db.collection("projects").countDocuments({ user_id: userId, created_at: { $gte: start.toISOString() } }),
    db.collection("profiles").countDocuments({ user_id: userId, bio: { $nin: [null, ""] }, avatar_url: { $nin: [null, ""] } })
  ]);

  const missions = [
    { key: "daily_checkin", title: "Điểm danh hàng ngày", titleEn: "Daily Check-in", description: "Đăng nhập và nhận Kat Coin mỗi ngày.", type: "daily", reward: 100, progress: 1, target: 1, completed: true, claimed: claimed("daily_checkin", today) },
    { key: "daily_like", title: "Thả tim dự án", titleEn: "Spread the Love", description: "Thả tim cho 2 dự án bạn yêu thích hôm nay.", type: "daily", reward: 40, progress: Math.min(likesCount, 2), target: 2, completed: likesCount >= 2, claimed: claimed("daily_like", today) },
    { key: "daily_chat", title: "Giao lưu cộng đồng", titleEn: "Community Chatter", description: "Gửi ít nhất 2 tin nhắn trong phòng Chat hôm nay.", type: "daily", reward: 30, progress: Math.min(chatsCount, 2), target: 2, completed: chatsCount >= 2, claimed: claimed("daily_chat", today) },
    { key: "daily_fav", title: "Bộ sưu tập yêu thích", titleEn: "Favorite a Project", description: "Lưu 1 dự án xuất sắc vào danh sách yêu thích hôm nay.", type: "daily", reward: 30, progress: Math.min(favsCount, 1), target: 1, completed: favsCount >= 1, claimed: claimed("daily_fav", today) },
    { key: "daily_publish", title: "Nhà sáng tạo chăm chỉ", titleEn: "Publish a Project", description: "Đăng tải 1 dự án mới hôm nay lên Aftercode.", type: "daily", reward: 150, progress: Math.min(publishCount, 1), target: 1, completed: publishCount >= 1, claimed: claimed("daily_publish", today) },
    { key: "milestone_profile", title: "Hoàn thiện hồ sơ", titleEn: "Profile Pioneer", description: "Cập nhật ảnh đại diện và tiểu sử cá nhân.", type: "milestone", reward: 80, progress: hasProfile ? 1 : 0, target: 1, completed: hasProfile > 0, claimed: claimed("milestone_profile", "lifetime") }
  ];
  return { balance: wallet?.balance ?? 0, missions };
}

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["GET", "POST"])) return;
  try {
    const db = getDb();
    const user = await getAuthenticatedUser(req);
    if (req.method === "GET") {
      const items = await db.collection("profile_decorations").find({})
        .sort({ price: 1 }).limit(100).toArray();
      let balance = null;
      let dailyClaimedAt = null;
      let ownedIds = [];
      let missions = DEFAULT_GUEST_MISSIONS;
      if (user) {
        const [status, owned, wallet] = await Promise.all([
          missionsStatus(user.user_id),
          db.collection("user_profile_decorations").find({ user_id: user.user_id }).project({ decoration_id: 1 }).toArray(),
          db.collection("wallets").findOne({ user_id: user.user_id }, { projection: { daily_claimed_at: 1 } })
        ]);
        balance = status.balance;
        missions = status.missions;
        dailyClaimedAt = wallet?.daily_claimed_at ?? null;
        ownedIds = owned.map((o) => o.decoration_id);
      }
      res.setHeader("Vary", "Origin, Authorization");
      res.setHeader("Cache-Control", user ? "private, no-store" : "public, max-age=60, stale-while-revalidate=300");
      sendJson(res, 200, {
        decorations: items.map(toDecoration),
        balance, missions, dailyClaimedAt, ownedIds
      });
      return;
    }

    if (!user) { sendJson(res, 401, { error: "Đăng nhập để sử dụng Shop Kat Coin." }); return; }
    const body = readJsonBody(req);
    if (!body || typeof body.action !== "string") { sendJson(res, 400, { error: "Hành động không hợp lệ." }); return; }

    if (body.action === "purchase") {
      const decorationId = typeof body.decorationId === "string" ? body.decorationId : "";
      if (!isUuid(decorationId)) { sendJson(res, 400, { error: "Vật phẩm không hợp lệ." }); return; }
      await ensureWallet(user.user_id);
      const decoration = await db.collection("profile_decorations").findOne({ id: decorationId, is_active: true });
      if (!decoration) { sendJson(res, 409, { error: "Vật phẩm này hiện không còn mở bán." }); return; }
      const owned = await db.collection("user_profile_decorations").findOne({ user_id: user.user_id, decoration_id: decorationId });
      if (owned) {
        const wallet = await getWallet(user.user_id);
        sendJson(res, 409, { error: "Bạn đã sở hữu khung trang trí này rồi.", code: "DECORATION_ALREADY_OWNED", balance: wallet?.balance ?? null });
        return;
      }
      const wallet = await getWallet(user.user_id);
      if (wallet.balance < decoration.price) { sendJson(res, 409, { error: "Bạn không đủ Kat Coin để mua vật phẩm này." }); return; }
      const updated = await db.collection("wallets").findOneAndUpdate(
        { user_id: user.user_id, balance: { $gte: decoration.price } },
        { $inc: { balance: -decoration.price } },
        { returnDocument: "after", projection: { balance: 1 } }
      );
      if (!unwrap(updated)) { sendJson(res, 409, { error: "Bạn không đủ Kat Coin để mua vật phẩm này." }); return; }
      await db.collection("user_profile_decorations").insertOne({
        user_id: user.user_id, decoration_id: decorationId, purchased_at: nowIso()
      });
      await db.collection("kat_coin_ledger").insertOne({
        user_id: user.user_id, amount: -decoration.price, balance_after: unwrap(updated).balance,
        reason: `shop_purchase:${decorationId}`, created_at: nowIso()
      }).catch(() => {});
      sendJson(res, 200, { balance: unwrap(updated).balance });
      return;
    }

    if (body.action === "claim_mission" || body.action === "claim_daily") {
      const missionKey = body.action === "claim_daily" ? "daily_checkin" : (typeof body.missionKey === "string" ? body.missionKey.trim() : "");
      if (!/^[a-z0-9_]{1,64}$/.test(missionKey)) { sendJson(res, 400, { error: "Nhiệm vụ không hợp lệ." }); return; }

      const daily = ["daily_checkin", "daily_like", "daily_chat", "daily_fav", "daily_publish"];
      const periodKey = daily.includes(missionKey) ? todayUtc() : missionKey === "milestone_profile" ? "lifetime" : null;
      if (periodKey === null) { sendJson(res, 400, { error: "Nhiệm vụ không tồn tại." }); return; }

      const already = await db.collection("kat_coin_mission_claims").findOne({ user_id: user.user_id, mission_key: missionKey, period_key: periodKey });
      if (already) { sendJson(res, 409, { error: "Nhiệm vụ này đã được nhận thưởng hôm nay. Vui lòng quay lại sau.", code: "MISSION_ALREADY_CLAIMED" }); return; }

      const status = await missionsStatus(user.user_id);
      const mission = status.missions.find((m) => m.key === missionKey);
      if (!mission || !mission.completed) { sendJson(res, 409, { error: "Bạn chưa hoàn thành mục tiêu của nhiệm vụ này.", code: "MISSION_NOT_COMPLETED" }); return; }

      const reward = mission.reward;
      await ensureWallet(user.user_id);
      await db.collection("wallets").updateOne(
        { user_id: user.user_id },
        { $inc: { balance: reward }, $set: missionKey === "daily_checkin" ? { daily_claimed_at: nowIso() } : {} }
      );
      const wallet = await getWallet(user.user_id);
      await db.collection("kat_coin_mission_claims").insertOne({
        id: newId(), user_id: user.user_id, mission_key: missionKey, period_key: periodKey, reward, claimed_at: nowIso()
      });
      await db.collection("kat_coin_ledger").insertOne({
        user_id: user.user_id, amount: reward, balance_after: wallet.balance,
        reason: `mission:${missionKey}:${periodKey}`, created_at: nowIso()
      });
      sendJson(res, 200, { success: true, balance: wallet.balance, reward, missionKey });
      return;
    }
    sendJson(res, 400, { error: "Hành động không hợp lệ." });
  } catch (error) {
    logApiError("Unable to process decoration shop request.", error);
    sendJson(res, 500, { error: "Không thể xử lý yêu cầu cửa hàng Kat Coin lúc này." });
  }
});

export default router;