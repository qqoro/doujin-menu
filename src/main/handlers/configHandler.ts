import crypto from "crypto";
import { ipc, log, platform } from "../platform/index.js";

import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import type {
  SeriesRange,
  DownloaderSources,
  EhOriginalsMode,
  EhWaitReason,
} from "../../types/ipc.js";
import db, { closeDbConnection } from "../db/index.js";
import { broadcast } from "../utils/broadcast.js";
import { isPathUnder, whereUnderPath } from "../utils/libraryPath.js";
import { archiveBooks } from "../services/bookArchive/archive.js";
import { requestScan } from "../services/bookScan/scanJob.js";

// 라이브러리 뷰 설정 타입
export interface LibraryViewSettings {
  sortBy: string;
  sortOrder: "asc" | "desc";
  readStatus: "all" | "unread" | "reading" | "completed";
  viewMode: "grid" | "list";
  // 아래 항목은 앱을 껐다 켜도 마지막 검색·필터 상태를 그대로 되살리기 위한 것.
  // 구버전 설정 파일에는 없으므로 optional이며, 없으면 기본값으로 시작한다.
  searchQuery?: string;
  libraryPath?: string;
  isFavorite?: string;
  offlineStatus?: "all" | "online" | "offline";
}

// 탐색 뷰 설정 타입. list는 이름 목록, grid는 대표 표지 카드다
export interface BrowseViewSettings {
  viewMode: "grid" | "list";
}

// 읽음 기록 뷰 설정 타입
export interface HistoryViewSettings {
  viewMode: "grid" | "list";
}

// 시리즈 감지 설정 타입
export interface SeriesDetectionSettings {
  range: SeriesRange;
  minBooks: number;
}

// 시리즈 뷰 설정 타입
export interface SeriesViewSettings {
  sortBy: string;
  sortOrder: "asc" | "desc";
  viewMode: "grid" | "list";
}

// 설정 파일의 타입을 정의합니다.
export interface Config {
  theme?: "light" | "dark" | "auto";
  colorTheme?: string; // 모든 tweakcn 테마 지원
  autoLoadLibrary?: boolean;
  libraryFolders?: string[];
  viewerReadingDirection?: "ltr" | "rtl" | "webtoon";
  viewerDoublePageView?: boolean;
  viewerAutoFitZoom?: boolean;
  viewerRestoreLastSession?: boolean;
  downloadPath?: string;
  hideDownloadPathLibraryWarning?: boolean; // 다운로드 폴더가 라이브러리 밖이라는 경고 숨김
  downloaderLanguage?: string;
  downloadPattern?: string;
  createInfoTxtFile?: boolean;
  compressDownload?: boolean;
  compressFormat?: "cbz" | "zip";
  downloaderBlacklistTags?: string[]; // 다운로더 검색에서 제외할 태그 (예: ["male:yaoi"])
  downloaderPopularity?: "" | "day" | "week" | "month" | "year"; // 인기 작품만 필터
  downloaderSources?: DownloaderSources; // 다운로더 검색 소스. 둘 다 켜면 두 목록을 섞는다
  subscriptionEnabled?: boolean; // 구독 신작 확인 (앱이 켜져 있는 동안 1시간마다)
  capitalizeNames?: boolean; // 작가·그룹명 첫 글자 대문자 변환
  libraryViewSettings?: LibraryViewSettings;
  historyViewSettings?: HistoryViewSettings;
  browseViewSettings?: BrowseViewSettings;
  seriesDetectionSettings?: SeriesDetectionSettings;
  seriesViewSettings?: SeriesViewSettings;
  prioritizeKoreanTitles?: boolean;
  hideLibraryTags?: boolean;
  useAppLock?: boolean;
  appLockPassword?: string; // salt:hash
  viewerExcludeCompleted?: boolean;
  screenRotation?: 0 | 90 | 180 | 270; // 화면 회전 각도
  viewerHideNavigationOverlay?: boolean; // 네비게이션 오버레이 숨김
  viewerOpenInFullscreen?: boolean; // 뷰어 진입 시 자동 전체 화면
  viewerHidePageNumber?: boolean; // 페이지 번호 숨김
  viewerHideToast?: boolean; // 토스트 숨김
  externalImageViewerPath?: string; // 이미지 뷰어 경로
  externalArchiveViewerPath?: string; // 압축파일 뷰어 경로
  keybindingOverrides?: { actionId: string; keys: string[] }[]; // 키 바인딩 사용자 재정의
  enableReadingHistory?: boolean; // 읽음 기록
  viewerAutoPlayInterval?: number; // 자동 재생 간격 (ms)
  viewerAutoNextBook?: boolean; // 자동 다음 책 이동
  viewerAutoNextBookMode?: "next" | "random"; // 자동 다음 책 모드
  viewerAutoPlayStopPage?: number | null; // 자동 재생 정지 페이지
  viewerShowCoverAlone?: boolean; // 표지 단독 표시
  viewerReadingMode?: "ltr" | "rtl" | "webtoon"; // 뷰어 읽기 모드
  lastSeenChangelog?: string; // 마지막으로 확인한 체인지로그 버전
  mobileWebEnabled?: boolean; // 휴대폰 브라우저 접속용 웹 서버
  mobileWebPort?: number;
  mobileWebUrl?: string; // Tailscale 대신 쓸 접속 주소 (빈 값이면 Tailscale)
  mobileWebLanAddress?: string; // 와이파이 QR에 쓸 PC 주소 (빈 값이면 첫 후보)
  ehentaiCookie?: string; // 사용자가 붙여 넣은 e-hentai 로그인 쿠키 원문 (PC 전용)
  ehentaiOriginalsMode?: EhOriginalsMode;
  ehentaiOriginalsPausedUntil?: number | null; // 원본 쉬는 중 종료 시각(ms). null이면 쉬지 않음
  ehentaiWaitUntil?: number | null; // EX 쉬는 중 종료 시각(ms). null이면 쉬지 않음
  ehentaiWaitReason?: EhWaitReason | null;
}

const defaults: Config = {
  theme: "auto",
  colorTheme: "cosmic-night",
  autoLoadLibrary: true,
  libraryFolders: [],
  viewerReadingDirection: "rtl",
  viewerDoublePageView: true,
  viewerAutoFitZoom: true,
  viewerRestoreLastSession: true,
  viewerExcludeCompleted: false,
  downloadPath: "",
  hideDownloadPathLibraryWarning: false,
  downloaderLanguage: "all",
  downloadPattern: "[%artist%] %title% (%id%)",
  createInfoTxtFile: true,
  compressDownload: false,
  compressFormat: "cbz",
  downloaderBlacklistTags: [],
  downloaderPopularity: "",
  downloaderSources: { hitomi: true, ex: false },
  subscriptionEnabled: true,
  capitalizeNames: false,
  libraryViewSettings: {
    sortBy: "added_at",
    sortOrder: "desc",
    readStatus: "all",
    viewMode: "grid",
    searchQuery: "",
    libraryPath: "all",
    isFavorite: "all",
    offlineStatus: "all",
  },
  seriesDetectionSettings: {
    range: "wide",
    minBooks: 2,
  },
  browseViewSettings: {
    viewMode: "list",
  },
  historyViewSettings: {
    viewMode: "grid",
  },
  seriesViewSettings: {
    sortBy: "name",
    sortOrder: "asc",
    viewMode: "grid",
  },
  prioritizeKoreanTitles: false,
  hideLibraryTags: false,
  useAppLock: false,
  appLockPassword: "",
  screenRotation: 0,
  viewerHideNavigationOverlay: false,
  viewerOpenInFullscreen: false,
  viewerHidePageNumber: false,
  viewerHideToast: false,
  enableReadingHistory: true,
  mobileWebEnabled: false,
  mobileWebPort: 47900,
  mobileWebUrl: "",
  mobileWebLanAddress: "",
  ehentaiCookie: "",
  ehentaiOriginalsMode: "free",
  ehentaiOriginalsPausedUntil: null,
  ehentaiWaitUntil: null,
  ehentaiWaitReason: null,
};

export const store = platform().createStore<Config>({
  defaults,
});

// externalProgramPath → externalImageViewerPath 마이그레이션
const legacyStore = store as unknown as {
  get: (key: string, defaultValue: string) => string;
  delete: (key: string) => void;
};
const legacyPath = legacyStore.get("externalProgramPath", "");
if (legacyPath) {
  store.set("externalImageViewerPath", legacyPath);
  legacyStore.delete("externalProgramPath");
}

const isDevelopment = process.env.NODE_ENV === "development";
export const getDbPath = () => {
  if (isDevelopment) {
    return path.resolve(process.cwd(), "dev.sqlite3");
  } else {
    return path.join(platform().paths.userData, "database.db");
  }
};

export const handleGetConfig = async () => {
  return store.store;
};

export const handleGetConfigValue = async (key: keyof Config) => {
  return store.get(key);
};

export const handleSetConfig = async <T extends keyof Config>({
  key,
  value,
}: {
  key: T;
  value: Config[T];
}) => {
  try {
    store.set(key, value);
    return { success: true };
  } catch (error) {
    log.error(`[ConfigHandler] Failed to set config for key "${key}":`, error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleSetLockPassword = async (password: string) => {
  try {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto
      .pbkdf2Sync(password, salt, 1000, 64, "sha512")
      .toString("hex");
    store.set("appLockPassword", `${salt}:${hash}`);
    return { success: true };
  } catch (error) {
    log.error(`[ConfigHandler] Failed to set lock password:`, error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleClearLockPassword = async () => {
  try {
    store.delete("appLockPassword");
    return { success: true };
  } catch (error) {
    log.error(`[ConfigHandler] Failed to clear lock password:`, error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleVerifyLockPassword = async (password: string) => {
  try {
    const storedPassword = store.get("appLockPassword");
    if (!storedPassword) {
      return { success: false, error: "Password not set." };
    }

    const [salt, hash] = storedPassword.split(":");
    const verifyHash = crypto
      .pbkdf2Sync(password, salt, 1000, 64, "sha512")
      .toString("hex");

    if (verifyHash === hash) {
      return { success: true };
    } else {
      return { success: false, error: "Invalid password." };
    }
  } catch (error) {
    log.error(`[ConfigHandler] Failed to verify lock password:`, error);
    return { success: false, error: (error as Error).message };
  }
};

/** 사용자가 직접 누른 전체 재스캔이라 증분 캐시를 무시한다 */
export const handleRescanAllMetadata = () => {
  requestScan(store.get("libraryFolders", []), { force: true });
  return { success: true };
};

export const handleRescanAllLibraryFolders = () => {
  requestScan(store.get("libraryFolders", []));
  return { success: true };
};

/** 이미 있는 폴더는 건너뛰고 나머지를 라이브러리 폴더로 등록한다 */
export const addLibraryFolders = (filePaths: string[]) => {
  const currentFolders = store.get("libraryFolders", []);
  const addedFolders: string[] = [];
  const alreadyExistsFolders: string[] = [];

  for (const folderPath of filePaths) {
    if (!currentFolders.includes(folderPath)) {
      currentFolders.push(folderPath);
      addedFolders.push(folderPath);
    } else {
      alreadyExistsFolders.push(folderPath);
    }
  }

  store.set("libraryFolders", currentFolders);

  if (addedFolders.length > 0) {
    requestScan(addedFolders);
    return {
      success: true,
      folders: currentFolders,
      added: addedFolders,
      alreadyExists: alreadyExistsFolders,
    };
  } else {
    return {
      success: false,
      error: "All selected folders already exist.",
      alreadyExists: alreadyExistsFolders,
    };
  }
};

const FOLDER_PATH_ERRORS = {
  empty: "경로를 입력하세요.",
  relative: "절대 경로로 입력하세요.",
  root: "드라이브나 루트 전체는 라이브러리로 쓸 수 없습니다.",
  missing: "폴더를 찾을 수 없습니다.",
  notFolder: "폴더가 아닙니다.",
} as const;

/**
 * 글자로 받은 경로를 라이브러리 폴더로 등록한다.
 * 폴더 선택 창을 띄울 화면이 없는 서버에서 쓴다.
 */
export const handleAddLibraryFolderPath = async (input: unknown) => {
  const typed = typeof input === "string" ? input.trim() : "";
  if (!typed) return { success: false, error: FOLDER_PATH_ERRORS.empty };
  if (!path.isAbsolute(typed)) {
    return { success: false, error: FOLDER_PATH_ERRORS.relative };
  }

  // ..과 .을 풀고 나서 본다. /etc/.. 처럼 돌려 말한 루트도 걸러야 한다
  const folderPath = path.resolve(typed);
  const { root } = path.parse(folderPath);
  if (folderPath.length <= root.length) {
    return { success: false, error: FOLDER_PATH_ERRORS.root };
  }

  const stat = await fs.stat(folderPath).catch(() => null);
  if (!stat) return { success: false, error: FOLDER_PATH_ERRORS.missing };
  if (!stat.isDirectory()) {
    return { success: false, error: FOLDER_PATH_ERRORS.notFolder };
  }
  return addLibraryFolders([folderPath]);
};

async function deleteBooksInFolder(folderPath: string) {
  await db.transaction(async (trx) => {
    const booksToDelete = await trx("Book")
      .select("id", "path", "cover_path")
      .where(whereUnderPath("path", folderPath));

    await archiveBooks(
      trx,
      booksToDelete.map((book) => book.id),
    );

    for (const book of booksToDelete) {
      await trx("BookArtist").where("book_id", book.id).del();
      await trx("BookTag").where("book_id", book.id).del();
      await trx("BookSeries").where("book_id", book.id).del();
      await trx("BookGroup").where("book_id", book.id).del();
      await trx("BookCharacter").where("book_id", book.id).del();
      await trx("BookHistory").where("book_id", book.id).del();
      await trx("Book").where("id", book.id).del();

      if (book.cover_path) {
        try {
          await fs.unlink(book.cover_path);
        } catch (e) {
          log.error(
            `[ConfigHandler] Failed to delete thumbnail file ${book.cover_path}:`,
            e,
          );
        }
      }
    }

    await trx("LibraryFolderScan").where("path", folderPath).del();
  });
}

export const handleRemoveLibraryFolder = async (folderPath: string) => {
  const currentFolders = store.get("libraryFolders", []);
  const newFolders = currentFolders.filter((p) => p !== folderPath);

  try {
    await deleteBooksInFolder(folderPath); // 분리된 함수 호출
    store.set("libraryFolders", newFolders);
    broadcast("books-updated");
    broadcast("book-history-updated");
    return { success: true, folders: newFolders };
  } catch (error) {
    log.error(
      `[ConfigHandler] Failed to remove library folder ${folderPath} or associated books:`,
      error,
    );
    return { success: false, error: (error as Error).message };
  }
};

export const backupDatabaseTo = async (backupDir: string) => {
  try {
    // wal 파일 커밋
    await db.raw(`PRAGMA wal_checkpoint(TRUNCATE);`);

    const dbPath = getDbPath();
    const dbFileName = isDevelopment ? "dev.sqlite3" : "database.db";
    const backupDbPath = path.join(backupDir, dbFileName);
    await fs.copyFile(dbPath, backupDbPath);

    const configPath = path.join(platform().paths.userData, "config.json");
    const backupConfigPath = path.join(backupDir, "config.json");
    if (existsSync(configPath)) {
      await fs.copyFile(configPath, backupConfigPath);
    }

    return { success: true };
  } catch (error) {
    log.error("[ConfigHandler] Failed to backup data:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const restoreDatabaseFrom = async (backupDir: string) => {
  try {
    const dbPath = getDbPath();
    const dbFileName = isDevelopment ? "dev.sqlite3" : "database.db";
    const backupDbPath = path.join(backupDir, dbFileName);

    if (!existsSync(backupDbPath)) {
      return {
        success: false,
        error: `Backup database file not found: ${backupDbPath}`,
      };
    }

    // 0. 데이터베이스 연결 종료 (복원 전에)
    await closeDbConnection();

    // 1. 데이터베이스 파일 복사
    await fs.copyFile(backupDbPath, dbPath);

    // 2. electron-store 설정 파일 복사
    const configPath = path.join(platform().paths.userData, "config.json");
    const backupConfigPath = path.join(backupDir, "config.json");
    if (existsSync(backupConfigPath)) {
      await fs.copyFile(backupConfigPath, configPath);
    }

    // 앱 재시작 (데이터베이스 및 설정 변경 사항 적용)
    platform().restart();
    return { success: true };
  } catch (error) {
    log.error("[ConfigHandler] Failed to restore data:", error);
    return { success: false, error: (error as Error).message };
  }
};

export const handleResetAllData = async () => {
  try {
    // 0. 데이터베이스 연결 종료
    await closeDbConnection();

    // 1. 데이터베이스 파일 삭제
    const dbPath = getDbPath();
    if (existsSync(dbPath)) {
      await fs.unlink(dbPath);
    }

    // 2. electron-store 설정 파일 삭제
    const configPath = path.join(platform().paths.userData, "config.json");
    if (existsSync(configPath)) {
      await fs.unlink(configPath);
    }

    // 3. 썸네일 캐시 폴더 삭제
    const thumbnailDir = path.join(platform().paths.userData, "thumbnails");
    if (existsSync(thumbnailDir)) {
      await fs.rm(thumbnailDir, { recursive: true, force: true });
    }

    // 4. 앱 재시작
    platform().restart();

    return { success: true };
  } catch (error) {
    log.error("[ConfigHandler] Failed to reset all data:", error);
    return { success: false, error: (error as Error).message };
  }
};

/**
 * 설정 관련 IPC 통신 핸들러를 등록합니다.
 */
export function registerConfigHandlers() {
  // 전체 설정 불러오기
  ipc.handle("get-config", (_event) => handleGetConfig());
  ipc.handle("get-initial-lock-status", () => {
    const useLock = store.get("useAppLock");
    const passwordSet = !!store.get("appLockPassword");
    return useLock && passwordSet;
  });
  ipc.handle("add-library-folder-path", (_event, input) =>
    handleAddLibraryFolderPath(input),
  );
  // 특정 설정 값 불러오기
  ipc.handle("get-config-value", (_event, key) => handleGetConfigValue(key));
  // 설정 저장하기
  ipc.handle("set-config", (_event, params) => handleSetConfig(params));
  // 경로가 라이브러리 폴더 안인지 확인
  ipc.handle("is-path-in-library", (_event, targetPath) =>
    store
      .get("libraryFolders", [])
      .some((folder) => isPathUnder(targetPath, folder)),
  );
  // 전체 메타데이터 재스캔
  ipc.handle("rescan-all-metadata", (_event) => handleRescanAllMetadata());
  ipc.handle("rescan-all-library-folders", () =>
    handleRescanAllLibraryFolders(),
  );
  // 라이브러리 폴더 삭제
  ipc.handle("remove-library-folder", (_event, folderPath) =>
    handleRemoveLibraryFolder(folderPath),
  );
  // 모든 데이터 초기화
  ipc.handle("reset-all-data", (_event) => handleResetAllData());
  // 비밀번호 설정
  ipc.handle("set-lock-password", (_event, password) =>
    handleSetLockPassword(password),
  );
  // 비밀번호 초기화
  ipc.handle("clear-lock-password", (_event) => handleClearLockPassword());
  // 비밀번호 검증
  ipc.handle("verify-lock-password", (_event, password) =>
    handleVerifyLockPassword(password),
  );
}
