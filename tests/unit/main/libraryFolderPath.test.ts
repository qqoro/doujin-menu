import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, parse, sep } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/main/db/index.js", () => ({
  default: vi.fn(),
  closeDbConnection: vi.fn(),
}));
vi.mock("../../../src/main/services/bookScan/libraryScan.js", () => ({
  scanDirectory: vi.fn(),
}));
vi.mock("../../../src/main/handlers/thumbnailHandler.js", () => ({}));

type Config = typeof import("../../../src/main/handlers/configHandler.js");

let config: Config;
let root: string;
let fileInRoot: string;

const folders = () => config.store.get("libraryFolders", []);

describe("글자로 받은 라이브러리 폴더 경로", () => {
  beforeEach(async () => {
    vi.resetModules();
    const { installTestPlatform } =
      await import("../../../src/main/platform/test-utils.js");
    installTestPlatform();
    config = await import("../../../src/main/handlers/configHandler.js");
    root = mkdtempSync(join(tmpdir(), "dm-lib-"));
    fileInRoot = join(root, "file.txt");
    writeFileSync(fileInRoot, "x");
  });

  it.each([
    ["", "경로를 입력하세요."],
    ["   ", "경로를 입력하세요."],
    ["relative/dir", "절대 경로로 입력하세요."],
    ["./here", "절대 경로로 입력하세요."],
    [
      parse(tmpdir()).root,
      "드라이브나 루트 전체는 라이브러리로 쓸 수 없습니다.",
    ],
  ])("%j는 받지 않는다", async (input, error) => {
    expect(await config.handleAddLibraryFolderPath(input)).toEqual({
      success: false,
      error,
    });
    expect(folders()).toEqual([]);
  });

  it("..이나 .으로 루트를 돌려 말해도 받지 않는다", async () => {
    const rootPath = parse(tmpdir()).root;
    for (const input of [
      join(rootPath, "."),
      `${rootPath}.`,
      `${root}${sep}..${sep}..${sep}..${sep}..${sep}..${sep}..${sep}..${sep}..`,
    ]) {
      expect(await config.handleAddLibraryFolderPath(input)).toEqual({
        success: false,
        error: "드라이브나 루트 전체는 라이브러리로 쓸 수 없습니다.",
      });
    }
    expect(folders()).toEqual([]);
  });

  it("경로 안의 ..은 풀어서 등록한다", async () => {
    const result = await config.handleAddLibraryFolderPath(
      `${root}${sep}sub${sep}..`,
    );

    expect(result).toMatchObject({ success: true, added: [root] });
  });

  it("문자열이 아닌 값은 빈 입력으로 본다", async () => {
    for (const input of [null, undefined, 3, { path: root }, [root]]) {
      expect(await config.handleAddLibraryFolderPath(input)).toEqual({
        success: false,
        error: "경로를 입력하세요.",
      });
    }
    expect(folders()).toEqual([]);
  });

  it("없는 경로와 파일은 받지 않는다", async () => {
    expect(await config.handleAddLibraryFolderPath(join(root, "none"))).toEqual(
      { success: false, error: "폴더를 찾을 수 없습니다." },
    );
    expect(await config.handleAddLibraryFolderPath(fileInRoot)).toEqual({
      success: false,
      error: "폴더가 아닙니다.",
    });
    expect(folders()).toEqual([]);
  });

  it("앞뒤 공백과 끝의 구분자를 떼고 등록한다", async () => {
    const result = await config.handleAddLibraryFolderPath(
      `  ${root}${sep}${sep}  `,
    );

    expect(result).toMatchObject({ success: true, added: [root] });
    expect(folders()).toEqual([root]);
  });

  it("이미 있는 폴더는 다시 넣지 않는다", async () => {
    await config.handleAddLibraryFolderPath(root);

    expect(await config.handleAddLibraryFolderPath(root + sep)).toMatchObject({
      success: false,
      alreadyExists: [root],
    });
    expect(folders()).toEqual([root]);
  });

  it("공백과 한글이 든 폴더도 그대로 등록한다", async () => {
    const named = mkdtempSync(join(root, "만화 모음 "));

    expect(await config.handleAddLibraryFolderPath(named)).toMatchObject({
      success: true,
      added: [named],
    });
  });
});
