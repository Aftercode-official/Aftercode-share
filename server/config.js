import { env } from "node:process";

function read(name, fallback = "") {
  return env[name] ?? fallback;
}

export const config = {
  get port() { return Number(read("PORT", "3001")); },
  get mongoUri() { return read("MONGODB_URI"); },
  get dbName() { return read("MONGODB_DB", "aftercode"); },
  get jwtSecret() { return read("JWT_SECRET"); },
  get jwtExpiresIn() { return read("JWT_EXPIRES_IN", "7d"); },
  get publicBaseUrl() { return read("PUBLIC_BASE_URL", "http://localhost:3001").replace(/\/$/, ""); },
  get eventAdminUserIds() {
    return read("EVENT_ADMIN_USER_IDS").split(",").map((id) => id.trim()).filter(Boolean);
  },
  get allowedOrigins() {
    return read("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
      .split(",").map((origin) => origin.trim()).filter(Boolean);
  }
};

export function requireConfig() {
  const missing = [];
  if (!config.mongoUri) missing.push("MONGODB_URI");
  if (!config.jwtSecret) missing.push("JWT_SECRET");
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}