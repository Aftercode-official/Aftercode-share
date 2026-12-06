import { MongoClient } from "mongodb";
import { config, requireConfig } from "./config.js";

let client = null;
let db = null;

export async function connectDb() {
  requireConfig();
  if (db) return db;
  client = new MongoClient(config.mongoUri);
  await client.connect();
  db = client.db(config.dbName);
  await ensureIndexes(db);
  return db;
}

export function getDb() {
  if (!db) throw new Error("Database not connected. Call connectDb() first.");
  return db;
}

export async function closeDb() {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}

async function ensureIndexes(database) {
  await Promise.all([
    database.collection("projects").createIndex({ is_public: 1, created_at: -1 }),
    database.collection("projects").createIndex({ user_id: 1, created_at: -1 }),
    database.collection("projects").createIndex({ project_number: 1 }, { unique: true }),
    database.collection("profiles").createIndex({ user_id: 1 }, { unique: true }),
    database.collection("profiles").createIndex({ username_lower: 1 }),
    database.collection("follows").createIndex({ follower_id: 1, following_id: 1 }, { unique: true }),
    database.collection("follows").createIndex({ following_id: 1 }),
    database.collection("project_likes").createIndex({ project_id: 1, user_id: 1 }, { unique: true }),
    database.collection("project_favorites").createIndex({ project_id: 1, user_id: 1 }, { unique: true }),
    database.collection("project_comments").createIndex({ project_id: 1, created_at: 1 }),
    database.collection("activities").createIndex({ created_at: -1 }),
    database.collection("notifications").createIndex({ recipient_id: 1, created_at: -1 }),
    database.collection("chat_messages").createIndex({ created_at: -1, _id: -1 }),
    database.collection("profile_comments").createIndex({ profile_user_id: 1, created_at: -1 }),
    database.collection("rate_limits").createIndex({ reset_at: 1 }),
    database.collection("project_view_dedup").createIndex({ project_id: 1, viewer_key: 1 }, { unique: true }),
    database.collection("project_view_rate_limits").createIndex({ client_key: 1 }, { unique: true }),
    database.collection("kat_coin_mission_claims").createIndex({ user_id: 1, mission_key: 1, period_key: 1 }, { unique: true }),
    database.collection("kat_coin_ledger").createIndex({ user_id: 1, created_at: -1 }),
    database.collection("wallets").createIndex({ user_id: 1 }, { unique: true }),
    database.collection("user_profile_decorations").createIndex({ user_id: 1, decoration_id: 1 }, { unique: true }),
    database.collection("counters").createIndex({ _id: 1 })
  ]);
}