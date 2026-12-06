import { Router } from "express";
import { getDb } from "../../db.js";
import { sendJson, readJsonBody, requireMethod, logApiError, unwrap } from "../../lib/http.js";
import { requireAdmin } from "../../middleware/auth.js";
import { nowIso } from "../../lib/ids.js";

const router = Router();

router.all("/", async (req, res) => {
  if (!requireMethod(req, res, ["POST"])) return;
  try {
    if (!requireAdmin(req, res)) return;
    const admin = req.authenticatedUser;
    const amount = readJsonBody(req)?.amount;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) {
      sendJson(res, 400, { error: "Enter a whole number from 1 to 1,000,000,000." });
      return;
    }
    const db = getDb();
    await db.collection("wallets").updateOne(
      { user_id: admin.user_id },
      { $setOnInsert: { user_id: admin.user_id, balance: 500, daily_claimed_at: null } },
      { upsert: true }
    );
    const updated = await db.collection("wallets").findOneAndUpdate(
      { user_id: admin.user_id },
      { $inc: { balance: amount } },
      { returnDocument: "after", projection: { balance: 1 } }
    );
    await db.collection("kat_coin_ledger").insertOne({
      user_id: admin.user_id, amount, balance_after: unwrap(updated).balance,
      reason: "admin_grant", created_at: nowIso()
    });
    sendJson(res, 200, { balance: unwrap(updated).balance });
  } catch (error) {
    logApiError("Unable to adjust administrator Kat Coins.", error);
    sendJson(res, 500, { error: "Unable to adjust Kat Coins. Try again." });
  }
});

export default router;