import { constants } from "fs";
import fs from "fs/promises";
import path from "path";
import type { ServerFolderListing } from "../../types/ipc.js";
import { ipc } from "../platform/index.js";
import { naturalSort } from "../utils/index.js";
import { isSystemFolder } from "../utils/systemFolders.js";

/** docker-compose.example.yml이 만화 폴더를 붙이는 자리 */
const DOCKER_LIBRARY = "/library";

const isDirectory = async (target: string): Promise<boolean> =>
  fs.stat(target).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

const defaultFolder = async (): Promise<string> =>
  process.platform !== "win32" && (await isDirectory(DOCKER_LIBRARY))
    ? DOCKER_LIBRARY
    : path.parse(process.cwd()).root;

const describeError = (error: unknown): string => {
  switch ((error as NodeJS.ErrnoException).code) {
    case "ENOENT":
      return "폴더를 찾을 수 없습니다.";
    case "ENOTDIR":
      return "폴더가 아닙니다.";
    case "EACCES":
    case "EPERM":
      return "이 폴더를 읽을 권한이 없습니다.";
    default:
      return "폴더를 열지 못했습니다.";
  }
};

/** 폴더 안의 하위 폴더 이름만 돌려준다. 빈 입력이면 시작 폴더를 연다 */
export async function listServerFolders(
  input: unknown,
): Promise<ServerFolderListing> {
  const typed = typeof input === "string" ? input.trim() : "";
  if (typed && !path.isAbsolute(typed)) {
    return { success: false, error: "절대 경로로 입력하세요." };
  }
  const current = path.resolve(typed || (await defaultFolder()));

  try {
    const entries = await fs.readdir(current, { withFileTypes: true });
    const names = await Promise.all(
      entries
        .filter(({ name }) => !name.startsWith(".") && !isSystemFolder(name))
        .map(async (entry) => {
          if (entry.isDirectory()) return entry.name;
          // NAS는 공유 폴더를 심볼릭 링크로 걸어 두는 일이 많다
          const linked =
            entry.isSymbolicLink() &&
            (await isDirectory(path.join(current, entry.name)));
          return linked ? entry.name : null;
        }),
    );
    const parent = path.dirname(current);
    return {
      success: true,
      path: current,
      parent: parent === current ? null : parent,
      folders: names
        .filter((name) => name !== null)
        .sort(naturalSort)
        .map((name) => ({ name, path: path.join(current, name) })),
      writable: await fs.access(current, constants.W_OK).then(
        () => true,
        () => false,
      ),
    };
  } catch (error) {
    return {
      success: false,
      error: describeError(error),
      missing: (error as NodeJS.ErrnoException).code === "ENOENT",
    };
  }
}

/** 폴더를 만든다. 중간 폴더가 없으면 함께 만들고, 이미 있으면 그대로 둔다 */
export async function createServerFolder(
  input: unknown,
): Promise<{ success: boolean; error?: string }> {
  const typed = typeof input === "string" ? input.trim() : "";
  if (!path.isAbsolute(typed)) {
    return { success: false, error: "절대 경로로 입력하세요." };
  }
  try {
    await fs.mkdir(path.resolve(typed), { recursive: true });
    return { success: true };
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return {
      success: false,
      error:
        code === "EACCES" || code === "EPERM" || code === "EROFS"
          ? "이 위치에 폴더를 만들 권한이 없습니다."
          : "폴더를 만들지 못했습니다.",
    };
  }
}

/** 서버에서만 등록한다. PC 앱에 붙은 휴대폰이 PC의 폴더를 훑지 못하게 한다 */
export function registerServerFolderHandlers(): void {
  ipc.handle("list-server-folders", (_event, input) =>
    listServerFolders(input),
  );
  ipc.handle("create-server-folder", (_event, input) =>
    createServerFolder(input),
  );
}
