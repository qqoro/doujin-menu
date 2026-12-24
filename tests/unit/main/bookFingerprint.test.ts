import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZipArchive } from "archiver";
import * as fsSync from "fs";
import fs from "fs/promises";
import os from "os";
import path from "path";
import {
  buildFingerprint,
  computeFingerprint,
} from "../../../src/main/services/bookFingerprint/fingerprint.js";

let tempRoot: string;
let caseIndex = 0;

type Files = Record<string, string>;

const PAGES: Files = {
  "001.jpg": "첫 장의 내용",
  "002.jpg": "둘째 장의 내용입니다",
  "003.jpg": "셋째 장",
  "004.jpg": "넷째 장은 조금 더 깁니다",
};

async function makeFolder(files: Files): Promise<string> {
  const dir = path.join(tempRoot, `folder-${caseIndex++}`);
  await fs.mkdir(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

async function makeZip(files: Files, level = 0): Promise<string> {
  const zipPath = path.join(tempRoot, `book-${caseIndex++}.cbz`);
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const output = fsSync.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level } });
    output.on("close", () => resolvePromise());
    archive.on("error", rejectPromise);
    archive.pipe(output);
    for (const [name, content] of Object.entries(files)) {
      archive.append(Buffer.from(content), { name });
    }
    archive.finalize();
  });
  return zipPath;
}

describe("책 내용 지문", () => {
  beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "book-fingerprint-"));
  });

  afterAll(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("같은 이미지면 폴더와 압축 파일이 같은 지문을 낸다", async () => {
    const folder = await computeFingerprint(await makeFolder(PAGES));
    const zip = await computeFingerprint(await makeZip(PAGES));

    expect(folder).toMatch(/^[0-9a-f]{32}$/);
    expect(zip).toBe(folder);
  });

  it("압축률이 달라도 지문은 같다", async () => {
    expect(await computeFingerprint(await makeZip(PAGES, 9))).toBe(
      await computeFingerprint(await makeZip(PAGES, 0)),
    );
  });

  it("info.txt와 이미지가 아닌 파일은 지문에 들어가지 않는다", async () => {
    const plain = await computeFingerprint(await makeZip(PAGES));
    const withInfo = { ...PAGES, "info.txt": "제목: 무엇", "메모.txt": "x" };

    expect(await computeFingerprint(await makeZip(withInfo))).toBe(plain);
    expect(await computeFingerprint(await makeFolder(withInfo))).toBe(plain);
  });

  it("압축 안에서 하위 폴더에 들어 있어도 같은 지문이다", async () => {
    const nested = Object.fromEntries(
      Object.entries(PAGES).map(([name, content]) => [`책/${name}`, content]),
    );

    expect(await computeFingerprint(await makeZip(nested))).toBe(
      await computeFingerprint(await makeZip(PAGES)),
    );
  });

  it("앞 3장 안의 내용이 다르면 크기가 같아도 다른 지문이다", async () => {
    const changed = { ...PAGES, "002.jpg": "둘째 장의 내용입니까" };
    expect(Buffer.byteLength(changed["002.jpg"])).toBe(
      Buffer.byteLength(PAGES["002.jpg"]),
    );

    expect(await computeFingerprint(await makeFolder(changed))).not.toBe(
      await computeFingerprint(await makeFolder(PAGES)),
    );
  });

  it("앞 3장이 같아도 뒤쪽 장의 크기가 다르면 다른 지문이다", async () => {
    const changed = { ...PAGES, "004.jpg": "넷째 장" };

    expect(await computeFingerprint(await makeFolder(changed))).not.toBe(
      await computeFingerprint(await makeFolder(PAGES)),
    );
    expect(await computeFingerprint(await makeZip(changed))).not.toBe(
      await computeFingerprint(await makeZip(PAGES)),
    );
  });

  it("페이지 수가 다르면 다른 지문이다", async () => {
    const { "004.jpg": _dropped, ...shorter } = PAGES;

    expect(await computeFingerprint(await makeFolder(shorter))).not.toBe(
      await computeFingerprint(await makeFolder(PAGES)),
    );
  });

  it("이미지가 없거나 읽을 수 없으면 null이다", async () => {
    expect(buildFingerprint([], [])).toBeNull();
    expect(await computeFingerprint(await makeFolder({ "a.txt": "x" }))).toBe(
      null,
    );
    expect(await computeFingerprint(path.join(tempRoot, "없음.cbz"))).toBe(
      null,
    );
    expect(await computeFingerprint(path.join(tempRoot, "없는 폴더"))).toBe(
      null,
    );
  });
});
