import { getDb } from "../db.js";

export async function nextProjectNumber() {
  const counters = getDb().collection("counters");
  const doc = await counters.findOneAndUpdate(
    { _id: "project_number" },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after" }
  );
  return doc.value?.seq ?? 1;
}

export async function ensureWallet(userId) {
  const wallets = getDb().collection("wallets");
  await wallets.updateOne(
    { user_id: userId },
    { $setOnInsert: { user_id: userId, balance: 500, daily_claimed_at: null } },
    { upsert: true }
  );
}

export async function getWallet(userId) {
  await ensureWallet(userId);
  return getDb().collection("wallets").findOne({ user_id: userId });
}