import "dotenv/config";
import { createApp } from "./app.js";
import { connectDb, closeDb } from "./db.js";
import { config } from "./config.js";

async function main() {
  await connectDb();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`[api] Aftercode API listening on port ${config.port}`);
    console.log(`[api] Public base URL: ${config.publicBaseUrl}`);
  });

  const shutdown = async () => {
    console.log("[api] Shutting down...");
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("[api] Failed to start server.", error);
  process.exit(1);
});