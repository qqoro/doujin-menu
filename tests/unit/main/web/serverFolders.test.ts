import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, parse } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createServerFolder,
  listServerFolders,
} from "../../../../src/main/web/serverFolders.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dm-folders-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("서버 폴더 목록", () => {
  it("폴더만 자연 정렬로 주고 파일, 숨김 폴더, @eaDir은 뺀다", async () => {
    for (const name of ["10권", "2권", ".hidden", "@eaDir"])
      mkdirSync(join(root, name));
    writeFileSync(join(root, "책.cbz"), "x");

    expect(await listServerFolders(`  ${root}  `)).toEqual({
      success: true,
      path: root,
      parent: parse(root).dir,
      folders: [
        { name: "2권", path: join(root, "2권") },
        { name: "10권", path: join(root, "10권") },
      ],
      writable: true,
    });
  });

  it("폴더를 가리키는 링크는 보이고 끊어진 링크는 뺀다", async () => {
    const target = join(root, "target");
    mkdirSync(target);
    symlinkSync(target, join(root, "linked"), "junction");
    symlinkSync(join(root, "gone"), join(root, "broken"), "junction");

    const result = await listServerFolders(root);

    expect(result.success && result.folders.map((f) => f.name)).toEqual([
      "linked",
      "target",
    ]);
  });

  it("루트는 상위 폴더가 없다", async () => {
    expect(await listServerFolders(parse(root).root)).toMatchObject({
      success: true,
      parent: null,
    });
  });

  it.each(["", undefined, null, 3])(
    "%j이면 시작 폴더를 연다",
    async (input) => {
      expect((await listServerFolders(input)).success).toBe(true);
    },
  );

  it("상대 경로, 없는 경로, 파일은 이유를 알려 준다", async () => {
    const file = join(root, "file.txt");
    writeFileSync(file, "x");

    expect(await listServerFolders("relative")).toEqual({
      success: false,
      error: "절대 경로로 입력하세요.",
    });
    expect(await listServerFolders(join(root, "none"))).toEqual({
      success: false,
      error: "폴더를 찾을 수 없습니다.",
      missing: true,
    });
    // 윈도우는 파일을 열 때 ENOENT를 주기도 한다
    expect((await listServerFolders(file)).success).toBe(false);
  });
});

describe("서버 폴더 만들기", () => {
  it("중간 폴더까지 만들고, 이미 있어도 성공한다", async () => {
    const target = join(root, "a", "받은 책");

    expect(await createServerFolder(` ${target} `)).toEqual({ success: true });
    expect(existsSync(target)).toBe(true);
    expect(await createServerFolder(target)).toEqual({ success: true });
  });

  it.each(["", "relative", null])("%j는 받지 않는다", async (input) => {
    expect(await createServerFolder(input)).toEqual({
      success: false,
      error: "절대 경로로 입력하세요.",
    });
  });

  it("파일 아래에는 만들지 못한다", async () => {
    const file = join(root, "file.txt");
    writeFileSync(file, "x");

    expect((await createServerFolder(join(file, "sub"))).success).toBe(false);
  });
});
