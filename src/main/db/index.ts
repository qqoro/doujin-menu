import knex from "knex";
import { resolve } from "path";
import { log, platform } from "../platform/index.js";

const isDevelopment = process.env.NODE_ENV === "development";

const migrationsDirectory = platform().paths.migrations;

const db = knex({
  client: "better-sqlite3",
  connection: isDevelopment
    ? { filename: "./dev.sqlite3" }
    : { filename: resolve(platform().paths.userData, "database.db") },
  useNullAsDefault: true,
  migrations: {
    tableName: "knex_migrations",
    extension: isDevelopment ? "ts" : "js",
    directory: migrationsDirectory,
    loadExtensions: [".js", ".ts"],
  },
});

db.raw("PRAGMA journal_mode = WAL;")
  .then(() => {
    log.log("SQLite WAL 모드가 활성화되었습니다.");
  })
  .catch((err) => {
    log.error("SQLite WAL 모드 활성화 실패:", err);
  });

try {
  await db.migrate.latest();
} catch (error) {
  // 여기서 던지면 모듈 로드가 거부되어 원인 없이 앱이 죽는다.
  log.error("[DB] 마이그레이션 실패:", error);
  throw error;
}

export default db;

export async function closeDbConnection() {
  if (db) {
    await db.raw(`PRAGMA wal_checkpoint(TRUNCATE);`);
    await db.destroy();
    log.log("[Main] Database connection closed.");
  }
}
