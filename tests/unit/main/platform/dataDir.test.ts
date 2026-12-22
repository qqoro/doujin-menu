import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareDataDir } from "../../../../src/main/platform/node/dataDir.js";

let root: string;
const { getuid, getgid } = process;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dm-data-"));
});
afterEach(() => {
  process.getuid = getuid;
  process.getgid = getgid;
  rmSync(root, { recursive: true, force: true });
});

describe("데이터 폴더 준비", () => {
  it("없으면 만들고 문제가 없으면 null을 준다", () => {
    const dir = join(root, "a", "b");

    expect(prepareDataDir(dir)).toBeNull();
    expect(existsSync(dir)).toBe(true);
  });

  // root는 읽기 전용 파일에도 쓸 수 있어 이 상황을 만들 수 없다
  it.skipIf(getuid?.() === 0)(
    "안의 파일에 쓸 수 없으면 그 파일과 실행 계정을 알려 준다",
    () => {
      const file = join(root, "database.db");
      writeFileSync(file, "x");
      chmodSync(file, 0o444);
      process.getuid = vi.fn(() => 1026);
      process.getgid = vi.fn(() => 100);

      const message = prepareDataDir(root);
      chmodSync(file, 0o644);

      expect(message).toContain(file);
      expect(message).toContain("chown -R 1026:100 data");
      expect(message).toContain("PUID");
    },
  );
});
