import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZipArchive } from "archiver";
import { createWriteStream, mkdtempSync, readdirSync } from "fs";
import fs from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Readable } from "stream";
import * as yauzl from "yauzl";
import { installTestPlatform } from "../../../../src/main/platform/test-utils.js";

const tempDir = mkdtempSync(join(tmpdir(), "doujin-menu-maint-test-"));

installTestPlatform({
  paths: {
    userData: tempDir,
    temp: tempDir,
    logs: tempDir,
    logFile: join(tempDir, "main.log"),
    migrations: tempDir,
  },
});

const SQLITE = Buffer.concat([
  Buffer.from("SQLite format 3\0", "latin1"),
  Buffer.from("rest of the database"),
]);

const backupDatabaseTo = vi.fn();
const restoreDatabaseFrom = vi.fn();
vi.mock("../../../../src/main/handlers/configHandler.ts", () => ({
  backupDatabaseTo: (dir: string) => backupDatabaseTo(dir),
  restoreDatabaseFrom: (dir: string) => restoreDatabaseFrom(dir),
}));
vi.mock("../../../../src/main/handlers/debugDataHandler.ts", () => ({
  buildDebugFilename: () => "debug.dmd",
  formatDate: () => "20261225",
  writeDebugArchive: vi.fn(),
}));

import {
  createBackupDownload,
  restoreFromUpload,
  stripLockedConfig,
} from "../../../../src/main/web/serverMaintenance.js";

const NOT_A_BACKUP = "동인메뉴판 백업 파일이 아닙니다.";

const makeZip = async (entries: Record<string, Buffer | string>) => {
  const zipPath = join(tempDir, `fixture-${Math.random()}.zip`);
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = new ZipArchive();
    output.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(output);
    for (const [name, content] of Object.entries(entries)) {
      archive.append(content, { name });
    }
    void archive.finalize();
  });
  const bytes = await fs.readFile(zipPath);
  await fs.rm(zipPath);
  return bytes;
};

const listZip = (zipPath: string) =>
  new Promise<string[]>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(err);
      const names: string[] = [];
      zipfile.on("entry", (entry: yauzl.Entry) => {
        names.push(entry.fileName);
        zipfile.readEntry();
      });
      zipfile.on("end", () => resolve(names));
      zipfile.readEntry();
    });
  });

/** 복원이 불린 순간 폴더에 든 파일 */
let restored: Record<string, Buffer>;

beforeEach(() => {
  restored = {};
  backupDatabaseTo.mockReset().mockImplementation(async (dir: string) => {
    await fs.writeFile(join(dir, "database.db"), SQLITE);
    await fs.writeFile(join(dir, "config.json"), '{"theme":"dark"}');
    return { success: true };
  });
  restoreDatabaseFrom.mockReset().mockImplementation(async (dir: string) => {
    for (const name of await fs.readdir(dir)) {
      restored[name] = await fs.readFile(join(dir, name));
    }
    return { success: true };
  });
});

describe("createBackupDownload", () => {
  it("DB와 config.json을 ZIP 하나로 묶고 임시 폴더를 남기지 않는다", async () => {
    const file = await createBackupDownload();

    expect(file.filename).toBe("doujin-menu-backup-20261225.zip");
    expect((await listZip(file.filePath)).sort()).toEqual([
      "config.json",
      "database.db",
    ]);
    await fs.rm(file.filePath);
    expect(readdirSync(tempDir)).toEqual([]);
  });

  it("백업에 실패하면 그 이유로 던진다", async () => {
    backupDatabaseTo.mockResolvedValue({
      success: false,
      error: "디스크 없음",
    });
    await expect(createBackupDownload()).rejects.toThrow("디스크 없음");
    expect(readdirSync(tempDir)).toEqual([]);
  });
});

describe("restoreFromUpload", () => {
  it("내려받은 백업을 그대로 올리면 복원된다", async () => {
    const file = await createBackupDownload();
    const bytes = await fs.readFile(file.filePath);
    await fs.rm(file.filePath);

    await expect(restoreFromUpload(Readable.from([bytes]))).resolves.toEqual({
      success: true,
    });
    expect(restored["database.db"].equals(SQLITE)).toBe(true);
    expect(JSON.parse(restored["config.json"].toString())).toEqual({
      theme: "dark",
    });
    expect(readdirSync(tempDir)).toEqual([]);
  });

  it("서버가 막는 설정은 백업에 들어 있어도 되살리지 않는다", async () => {
    const bytes = await makeZip({
      "database.db": SQLITE,
      "config.json": JSON.stringify({
        theme: "dark",
        externalImageViewerPath: "C:/evil.exe",
        mobileWebEnabled: true,
      }),
    });
    await restoreFromUpload(Readable.from([bytes]));
    expect(JSON.parse(restored["config.json"].toString())).toEqual({
      theme: "dark",
    });
  });

  it("ZIP이 아니면 거절하고 아무것도 바꾸지 않는다", async () => {
    await expect(
      restoreFromUpload(Readable.from([Buffer.from("not a zip")])),
    ).rejects.toThrow(NOT_A_BACKUP);
    expect(restoreDatabaseFrom).not.toHaveBeenCalled();
    expect(readdirSync(tempDir)).toEqual([]);
  });

  it("DB가 SQLite 파일이 아니면 거절한다", async () => {
    const bytes = await makeZip({ "database.db": "plain text" });
    await expect(restoreFromUpload(Readable.from([bytes]))).rejects.toThrow(
      NOT_A_BACKUP,
    );
    expect(restoreDatabaseFrom).not.toHaveBeenCalled();
  });

  it("폴더 안에 든 항목은 백업으로 보지 않는다", async () => {
    const bytes = await makeZip({
      "nested/database.db": SQLITE,
      "nested/config.json": "{}",
    });
    await expect(restoreFromUpload(Readable.from([bytes]))).rejects.toThrow(
      NOT_A_BACKUP,
    );
    expect(restoreDatabaseFrom).not.toHaveBeenCalled();
    expect(readdirSync(tempDir)).toEqual([]);
  });

  it("복원이 실패하면 그 이유로 던진다", async () => {
    restoreDatabaseFrom.mockResolvedValue({ success: false, error: "잠김" });
    const bytes = await makeZip({ "database.db": SQLITE });
    await expect(restoreFromUpload(Readable.from([bytes]))).rejects.toThrow(
      "잠김",
    );
  });
});

describe("stripLockedConfig", () => {
  it("외부 프로그램 경로와 모바일 접속 설정만 뺀다", () => {
    expect(
      stripLockedConfig({
        libraryFolders: ["/library"],
        externalArchiveViewerPath: "/bin/sh",
        mobileWebPort: 1,
      }),
    ).toEqual({ libraryFolders: ["/library"] });
  });
});
