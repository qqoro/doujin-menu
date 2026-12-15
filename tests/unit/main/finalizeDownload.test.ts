import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config: Record<string, unknown> = {};
vi.mock("../../../src/main/handlers/configHandler.js", () => ({
  store: {
    get: (key: string, fallback: unknown) => config[key] ?? fallback,
  },
}));

const scanFile = vi.fn();
vi.mock("../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanFile: (...args: unknown[]) => scanFile(...args),
}));

import { finalizeDownload } from "../../../src/main/services/download/finalize.js";

beforeEach(() => {
  scanFile.mockClear();
  config.libraryFolders = ["D:\\Comics"];
});

describe("finalizeDownload", () => {
  it("라이브러리 폴더 안에 받으면 스캔한다", async () => {
    await finalizeDownload("D:\\Comics\\책");
    expect(scanFile).toHaveBeenCalledWith("D:\\Comics\\책");
  });

  it("대소문자만 달라도 라이브러리 안으로 본다", async () => {
    await finalizeDownload("d:\\comics\\책");
    expect(scanFile).toHaveBeenCalledOnce();
  });

  it("이름 앞부분만 겹치는 이웃 폴더는 스캔하지 않는다", async () => {
    await finalizeDownload("D:\\Comics2\\책");
    expect(scanFile).not.toHaveBeenCalled();
  });
});

describe("finalizeDownload 압축", () => {
  let root: string;
  let downloadDir: string;

  beforeEach(async () => {
    config.compressDownload = true;
    root = await mkdtemp(path.join(tmpdir(), "finalize-"));
    downloadDir = path.join(root, "책");
    await mkdir(downloadDir);
    await writeFile(path.join(downloadDir, "000001.webp"), "이미지");
  });

  afterEach(async () => {
    config.compressDownload = false;
    await rm(root, { recursive: true, force: true });
  });

  it("압축 파일을 만들고 원본 폴더를 지운다", async () => {
    await finalizeDownload(downloadDir);

    expect((await stat(`${downloadDir}.cbz`)).size).toBeGreaterThan(0);
    await expect(stat(downloadDir)).rejects.toThrow();
  });

  it("압축 파일을 쓸 수 없으면 실패를 돌려주고 원본 폴더는 남긴다", async () => {
    // 같은 이름의 폴더가 자리를 차지해 쓰기 스트림이 열리지 않는다
    await mkdir(`${downloadDir}.cbz`);

    await expect(finalizeDownload(downloadDir)).rejects.toThrow();
    expect(await readdir(downloadDir)).toEqual(["000001.webp"]);
  });
});
