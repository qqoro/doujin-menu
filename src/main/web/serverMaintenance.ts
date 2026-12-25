import { ZipArchive } from "archiver";
import { createWriteStream } from "fs";
import fs from "fs/promises";
import path from "path";
import type { Readable } from "stream";
import { pipeline } from "stream/promises";
import * as yauzl from "yauzl";
import {
  backupDatabaseTo,
  restoreDatabaseFrom,
} from "../handlers/configHandler.js";
import {
  buildDebugFilename,
  formatDate,
  writeDebugArchive,
} from "../handlers/debugDataHandler.js";
import { platform } from "../platform/index.js";
import type { DownloadFile } from "./server.js";
import { serverWebPolicy } from "./webPolicy.js";

const DB_FILE_NAMES: readonly string[] = ["database.db", "dev.sqlite3"];
const CONFIG_FILE_NAME = "config.json";
const SQLITE_MAGIC = "SQLite format 3\0";
/** 올린 파일과 그 안에서 풀어내는 파일의 한도 */
export const RESTORE_MAX_BYTES = 4 * 1024 * 1024 * 1024;
const NOT_A_BACKUP = "동인메뉴판 백업 파일이 아닙니다.";

const tempPath = (name: string) =>
  path.join(platform().paths.temp, `doujin-menu-${name}-${Date.now()}`);

/** 서버에는 저장 창이 없어 디버그 파일을 브라우저로 내려보낸다 */
export async function createDebugDownload(
  params: URLSearchParams,
): Promise<DownloadFile> {
  const filePath = `${tempPath("debug")}.dmd`;
  await writeDebugArchive(filePath, params.get("includeDb") === "1");
  return { filePath, filename: buildDebugFilename() };
}

const zipFolder = (dir: string, names: string[], zipPath: string) =>
  new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    output.on("close", () => resolve());
    output.on("error", reject);
    archive.on("error", reject);
    archive.pipe(output);
    for (const name of names) archive.file(path.join(dir, name), { name });
    void archive.finalize();
  });

/** PC 앱의 백업 폴더와 같은 내용(DB + config.json)을 ZIP 하나로 묶는다 */
export async function createBackupDownload(): Promise<DownloadFile> {
  const dir = tempPath("backup");
  await fs.mkdir(dir, { recursive: true });
  try {
    const result = await backupDatabaseTo(dir);
    if (!result.success) throw new Error(result.error);
    const filePath = `${dir}.zip`;
    await zipFolder(dir, await fs.readdir(dir), filePath);
    return {
      filePath,
      filename: `doujin-menu-backup-${formatDate(new Date())}.zip`,
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** 요청 본문을 파일로 받는다. 한도를 넘으면 끊는다 */
async function saveBody(body: Readable, filePath: string): Promise<void> {
  let size = 0;
  await pipeline(
    body,
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        size += chunk.length;
        if (size > RESTORE_MAX_BYTES) throw new Error("파일이 너무 큽니다.");
        yield chunk;
      }
    },
    createWriteStream(filePath),
  );
}

/**
 * 백업 ZIP에서 DB와 config.json만 꺼낸다. 이름이 정확히 맞는 최상위 항목만 받으므로
 * 경로가 섞인 항목이 폴더 밖에 쓰이는 일이 없다.
 */
function extractBackup(zipPath: string, dir: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(new Error(NOT_A_BACKUP));
      const extracted: string[] = [];
      const fail = (error: Error) => {
        zipfile.close();
        reject(error);
      };
      zipfile.on("entry", (entry: yauzl.Entry) => {
        const name = entry.fileName;
        const wanted =
          (DB_FILE_NAMES.includes(name) || name === CONFIG_FILE_NAME) &&
          !extracted.includes(name);
        if (!wanted) return zipfile.readEntry();
        if (entry.uncompressedSize > RESTORE_MAX_BYTES) {
          return fail(new Error("파일이 너무 큽니다."));
        }
        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr) return fail(streamErr);
          pipeline(stream, createWriteStream(path.join(dir, name))).then(() => {
            extracted.push(name);
            zipfile.readEntry();
          }, fail);
        });
      });
      zipfile.on("end", () => resolve(extracted));
      zipfile.on("error", fail);
      zipfile.readEntry();
    });
  });
}

async function isSqliteFile(filePath: string): Promise<boolean> {
  const file = await fs.open(filePath, "r");
  try {
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(SQLITE_MAGIC.length),
      0,
      SQLITE_MAGIC.length,
      0,
    );
    return (
      bytesRead === SQLITE_MAGIC.length &&
      buffer.toString("latin1") === SQLITE_MAGIC
    );
  } finally {
    await file.close();
  }
}

/**
 * 백업에 든 설정에서 서버가 set-config로 막는 키를 뺀다.
 * 그대로 두면 올린 파일로 외부 프로그램 경로를 써넣을 수 있다.
 */
export function stripLockedConfig(
  config: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config).filter(
      ([key]) => !serverWebPolicy.isBlockedConfigKey(key),
    ),
  );
}

async function sanitizeConfigFile(filePath: string): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    throw new Error(NOT_A_BACKUP);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(NOT_A_BACKUP);
  }
  await fs.writeFile(
    filePath,
    JSON.stringify(stripLockedConfig(parsed as Record<string, unknown>)),
  );
}

/** 브라우저가 올린 백업 ZIP으로 DB와 설정을 되돌리고 서버를 다시 시작한다 */
export async function restoreFromUpload(
  body: Readable,
): Promise<{ success: true }> {
  const dir = tempPath("restore");
  const zipPath = `${dir}.zip`;
  await fs.mkdir(dir, { recursive: true });
  try {
    await saveBody(body, zipPath);
    const names = await extractBackup(zipPath, dir);
    const dbName = names.find((name) => DB_FILE_NAMES.includes(name));
    if (!dbName || !(await isSqliteFile(path.join(dir, dbName)))) {
      throw new Error(NOT_A_BACKUP);
    }
    if (names.includes(CONFIG_FILE_NAME)) {
      await sanitizeConfigFile(path.join(dir, CONFIG_FILE_NAME));
    }
    const result = await restoreDatabaseFrom(dir);
    if (!result.success) throw new Error(result.error);
    return { success: true };
  } finally {
    await fs.rm(zipPath, { force: true });
    await fs.rm(dir, { recursive: true, force: true });
  }
}
