import { log } from "@/lib/log";
import { webConnected } from "@/composables/useWebConnection";
import { createClientId } from "@/lib/clientId";
import { toCloneable } from "@/lib/ipcSafe";
import { IS_REMOTE, IS_TOUCH_BROWSER } from "@/lib/runtime";
import { createWebFullscreen } from "@/lib/webFullscreen";
import { createWebIpcRenderer } from "@/lib/webIpc";
import type {
  SeriesMatchGrade,
  SeriesRange,
  BookInfoFields,
  BookInfoFile,
  DeleteDuplicatesResult,
  EhConnectionStatus,
  EhLimits,
  EhOriginalsPause,
  EhWaitState,
  FilterParams,
  IpcChannels,
  Preset,
  TypedIpcRenderer,
  UnifiedSearchPage,
  UpdateCheckResult,
} from "../types/ipc";

/** 휴대폰의 이벤트 연결이 끊겼다 다시 붙었을 때 window에 보내는 이벤트 */
export const WEB_RECONNECTED_EVENT = "mobile-web-reconnected";
/** PC에서 이 기기를 해제했을 때 window에 보내는 이벤트 */
export const WEB_UNAUTHORIZED_EVENT = "mobile-web-unauthorized";

export const WEB_CLIENT_ID: string = IS_REMOTE ? createClientId() : "";

// 휴대폰 브라우저처럼 Electron 밖에서 열리면 같은 모양의 HTTP 구현을 쓴다
const rawIpcRenderer: TypedIpcRenderer = IS_REMOTE
  ? createWebIpcRenderer({
      fetch: window.fetch.bind(window),
      EventSource,
      clientId: WEB_CLIENT_ID,
      openUrl: (url) => window.open(url, "_blank", "noopener"),
      navigate: (path) => {
        window.location.hash = `#${path}`;
      },
      // noopener를 주면 새 탭이 자기가 열린 탭인지 알 수 없고 스스로 닫지도 못한다
      ...(IS_TOUCH_BROWSER
        ? {}
        : {
            openTab: (path: string) => {
              window.open(
                `${location.pathname}${location.search}#${path}`,
                "_blank",
              );
            },
            isOpenedTab: () => window.opener !== null,
            closeTab: () => window.close(),
          }),
      fullscreen: createWebFullscreen(document),
      onReconnect: () => window.dispatchEvent(new Event(WEB_RECONNECTED_EVENT)),
      onUnauthorized: () =>
        window.dispatchEvent(new Event(WEB_UNAUTHORIZED_EVENT)),
      onConnectionChange: (connected) => {
        webConnected.value = connected;
      },
    })
  : // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore electron 전용 API
    (window.require("electron").ipcRenderer as TypedIpcRenderer);

/**
 * 타입이 지정된 IPC Renderer.
 *
 * invoke/send 인자는 반드시 toCloneable을 거칩니다. 구조화 복제기가 Vue의 Proxy를 만나면
 * "An object could not be cloned."로 죽는데, 호출부가 ref/reactive 값을 넘기는 건 언제든 일어납니다.
 * 여기서 한 번 막아야 채널마다 되풀이되지 않습니다. 렌더러는 window.require로 직접 꺼내지 말고
 * 항상 이걸 쓰세요.
 */
// 채널별 타입은 TypedIpcRenderer가 이미 잡고 있습니다. 여기서는 인자를 개수만 보고
// 그대로 흘려보내면 되므로 느슨한 시그니처로 한 번 받습니다.
const looseIpcRenderer = rawIpcRenderer as unknown as {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  send(channel: string, ...args: unknown[]): void;
};

export const ipcRenderer: TypedIpcRenderer = {
  invoke: ((channel: string, ...args: unknown[]) =>
    looseIpcRenderer.invoke(
      channel,
      ...args.map(toCloneable),
    )) as TypedIpcRenderer["invoke"],
  send: ((channel: string, ...args: unknown[]) =>
    looseIpcRenderer.send(
      channel,
      ...args.map(toCloneable),
    )) as TypedIpcRenderer["send"],
  on(channel, listener) {
    rawIpcRenderer.on(channel, listener);
  },
  off(channel, listener) {
    rawIpcRenderer.off(channel, listener);
  },
  removeAllListeners(channel) {
    rawIpcRenderer.removeAllListeners(channel);
  },
};

export async function getBook(bookId: number) {
  return ipcRenderer.invoke("get-book", bookId);
}

export async function getStatistics() {
  return ipcRenderer.invoke("get-statistics");
}

export async function getLibrarySize() {
  return ipcRenderer.invoke("get-library-size");
}

export async function getAppUsageStats() {
  return ipcRenderer.invoke("get-app-usage-stats");
}

export async function getRandomBook(filter: FilterParams) {
  const result = await ipcRenderer.invoke("get-random-book", filter);
  if (result.success) {
    return { id: result.bookId, title: result.bookTitle };
  } else {
    throw new Error(
      (typeof result.error === "string"
        ? result.error
        : String(result.error)) || "Failed to get random book",
    );
  }
}

// Book Card Context Menu API
export async function toggleBookFavorite(bookId: number, isFavorite: boolean) {
  const result = await ipcRenderer.invoke("toggle-book-favorite", {
    bookId,
    isFavorite,
  });
  if (result.success) {
    return result.is_favorite;
  } else {
    throw new Error(
      (result.error as string) || "Failed to toggle book favorite status",
    );
  }
}

export async function setBookRating(bookId: number, rating: number) {
  const result = await ipcRenderer.invoke("set-book-rating", {
    bookId,
    rating,
  });
  if (result.success) {
    return result.rating;
  } else {
    throw new Error((result.error as string) || "Failed to set book rating");
  }
}

export async function openBookFolder(bookPath: string) {
  const result = await ipcRenderer.invoke("open-book-folder", bookPath);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to open book folder");
  }
}

export async function rescanBookMetadata(bookId: number) {
  const result = await ipcRenderer.invoke("rescan-book-metadata", bookId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "메타데이터 재스캔에 실패했습니다.");
  }
}

export async function getBookInfoFile(bookId: number): Promise<BookInfoFile> {
  const result = await ipcRenderer.invoke("get-book-info-file", bookId);
  if (result.success && result.data) return result.data;
  throw new Error(result.error || "책 정보를 불러오지 못했습니다.");
}

export async function saveBookInfoFile(
  bookId: number,
  fields: BookInfoFields,
): Promise<void> {
  const result = await ipcRenderer.invoke("save-book-info-file", {
    bookId,
    fields,
  });
  if (!result.success) {
    throw new Error(result.error || "책 정보를 저장하지 못했습니다.");
  }
}

export async function deleteBook(
  bookId: number,
  options?: { permanent?: boolean },
) {
  const result = await ipcRenderer.invoke("delete-book", {
    bookId,
    permanent: options?.permanent,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to delete book");
  }
}

// 중복 책 그룹 목록 조회
export async function getDuplicateGroups() {
  const result = await ipcRenderer.invoke("get-duplicate-groups");
  if (result.success && result.groups) {
    return result.groups;
  } else {
    throw new Error(result.error || "중복 목록 조회에 실패했습니다.");
  }
}

// 선택한 중복 책 일괄 삭제 (부분 실패 허용 — 결과를 그대로 반환)
// IPC 자체 오류(핸들러 미등록 등)는 throw되므로 호출부에서 try/catch 필요
export async function deleteDuplicateBooks(
  bookIds: number[],
  permanent: boolean,
): Promise<DeleteDuplicatesResult> {
  return ipcRenderer.invoke("delete-duplicate-books", { bookIds, permanent });
}

// 표지 해시가 없는 책을 채우기 시작한다. 진행과 결과는 jobStore로 온다
export async function backfillCoverHashes(): Promise<void> {
  const result = await ipcRenderer.invoke("backfill-cover-hashes");
  if (!result.success) {
    throw new Error(result.error || "표지 해시 생성에 실패했습니다.");
  }
}

export function openNewWindow(url: string) {
  ipcRenderer.send("open-new-window", url);
}

export async function getBookHistory({
  pageParam = 0,
  pageSize = 50,
  skipCount = false,
}: {
  pageParam?: number;
  pageSize?: number;
  skipCount?: boolean;
}) {
  return ipcRenderer.invoke("get-book-history", {
    pageParam,
    pageSize,
    skipCount,
  });
}

export async function deleteBookHistory(historyId: number) {
  const result = await ipcRenderer.invoke("delete-book-history", historyId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to delete book history");
  }
}

export async function clearBookHistory() {
  const result = await ipcRenderer.invoke("clear-book-history");
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to clear book history");
  }
}

export async function addBookHistory(bookId: number) {
  const result = await ipcRenderer.invoke("add-book-history", bookId);
  if (!result.success) {
    log.error("Failed to add book history:", result.error);
  }
}

// Preset API
export async function getPresets(): Promise<Preset[]> {
  const result = await ipcRenderer.invoke("get-presets");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to get presets");
  }
}

export async function addPreset(preset: Omit<Preset, "id">): Promise<Preset> {
  const result = await ipcRenderer.invoke("add-preset", preset);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to add preset");
  }
}

export async function updatePreset(preset: Preset): Promise<Preset> {
  const result = await ipcRenderer.invoke("update-preset", preset);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to update preset");
  }
}

export async function deletePreset(id: number): Promise<{ id: number }> {
  const result = await ipcRenderer.invoke("delete-preset", id);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to delete preset");
  }
}

// Etc API
export async function getAppVersion(): Promise<string> {
  return ipcRenderer.invoke("get-app-version");
}

export function toggleDevTools() {
  ipcRenderer.send("toggle-dev-tools");
}

export function openExternalLink(url: string) {
  ipcRenderer.send("open-external-link", url);
}

export function openLogFolder() {
  ipcRenderer.send("open-log-folder");
}

// 외부 프로그램 API
export async function openWithExternalProgram(
  bookId: number,
  pageIndex: number,
) {
  const result = await ipcRenderer.invoke("open-with-external-program", {
    bookId,
    pageIndex,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "외부 프로그램 실행에 실패했습니다.");
  }
}

// 책 전체를 외부 뷰어로 열기
export async function openBookWithExternalViewer(bookId: number) {
  const result = await ipcRenderer.invoke("open-book-with-external-viewer", {
    bookId,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "외부 프로그램 실행에 실패했습니다.");
  }
}

export function closeCurrentWindow() {
  ipcRenderer.send("close-current-window");
}

export async function isNewWindow(): Promise<boolean> {
  return ipcRenderer.invoke("is-new-window");
}

export async function isFullscreen(): Promise<boolean> {
  return ipcRenderer.invoke("is-fullscreen-window");
}

export function setWindowTitle(title: string) {
  ipcRenderer.send("set-window-title", title);
}

// Update API
export async function checkUpdates(): Promise<UpdateCheckResult> {
  return ipcRenderer.invoke("check-for-updates");
}

export async function openGithubReleases(url: string): Promise<void> {
  return ipcRenderer.invoke("open-github-releases", url);
}

// Download Queue API
export async function getDownloadQueue() {
  const result = await ipcRenderer.invoke("get-download-queue");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to get download queue");
  }
}

export async function addToDownloadQueue(
  params: IpcChannels["add-to-download-queue"]["request"],
) {
  const result = await ipcRenderer.invoke("add-to-download-queue", params);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "Failed to add to download queue");
  }
}

export async function removeFromDownloadQueue(queueId: number) {
  const result = await ipcRenderer.invoke(
    "remove-from-download-queue",
    queueId,
  );
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to remove from download queue");
  }
}

export async function pauseDownload(queueId: number) {
  const result = await ipcRenderer.invoke("pause-download", queueId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to pause download");
  }
}

export async function resumeDownload(queueId: number) {
  const result = await ipcRenderer.invoke("resume-download", queueId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to resume download");
  }
}

export async function retryDownload(queueId: number) {
  const result = await ipcRenderer.invoke("retry-download", queueId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to retry download");
  }
}

export async function clearCompletedDownloads() {
  const result = await ipcRenderer.invoke("clear-completed-downloads");
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "Failed to clear completed downloads");
  }
}

// ============================================================
// 시리즈 컬렉션 API
// ============================================================

/**
 * 시리즈 컬렉션 목록 조회
 */
export interface SeriesCollectionPage {
  collections: {
    id: number;
    name: string;
    description: string | null;
    cover_image: string | null;
    is_auto_generated: boolean;
    is_manually_edited: boolean;
    match_grade: SeriesMatchGrade | null;
    book_count: number;
    created_at: string;
    updated_at: string;
  }[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
  hasNextPage: boolean;
  nextPage?: number;
}

export async function getSeriesCollections(params?: {
  page?: number;
  limit?: number;
  filterType?: "all" | "auto" | "manual";
  sortBy?: "name" | "book_count" | "match_grade" | "created_at";
  sortOrder?: "asc" | "desc";
  searchQuery?: string;
  pageParam?: number;
  pageSize?: number;
}): Promise<SeriesCollectionPage> {
  const result = await ipcRenderer.invoke(
    "get-series-collections",
    params || {},
  );
  if (result.success && result.data) {
    return result.data as unknown as SeriesCollectionPage;
  } else {
    throw new Error(result.error || "시리즈 목록 조회 실패");
  }
}

/**
 * 특정 시리즈 컬렉션 상세 조회
 */
export async function getSeriesCollectionById(seriesId: number) {
  const result = await ipcRenderer.invoke(
    "get-series-collection-by-id",
    seriesId,
  );
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "시리즈 조회 실패");
  }
}

/**
 * 시리즈 컬렉션 생성
 */
export async function createSeriesCollection(data: {
  name: string;
  description?: string;
  cover_image?: string;
}) {
  const result = await ipcRenderer.invoke("create-series-collection", data);
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "시리즈 생성 실패");
  }
}

/**
 * 시리즈 컬렉션 수정
 */
export async function updateSeriesCollection(
  seriesId: number,
  data: {
    name?: string;
    is_manually_edited?: boolean;
  },
) {
  const result = await ipcRenderer.invoke("update-series-collection", {
    seriesId,
    data,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "시리즈 수정 실패");
  }
}

/**
 * 시리즈 컬렉션 삭제
 */
export async function deleteSeriesCollection(seriesId: number) {
  const result = await ipcRenderer.invoke("delete-series-collection", seriesId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "시리즈 삭제 실패");
  }
}

/**
 * 자동 시리즈 감지 실행
 */
export async function runSeriesDetection(options?: {
  range?: SeriesRange;
  minBooks?: number;
}) {
  const result = await ipcRenderer.invoke(
    "run-series-detection",
    options || {},
  );
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "자동 감지 실행 실패");
  }
}

/**
 * 시리즈에 책 추가
 */
export async function addBookToSeries(
  bookId: number,
  seriesId: number,
  orderIndex?: number,
) {
  const result = await ipcRenderer.invoke("add-book-to-series", {
    bookId,
    seriesId,
    orderIndex,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "시리즈에 책 추가 실패");
  }
}

/**
 * 시리즈에서 책 제거
 */
export async function removeBookFromSeries(bookId: number) {
  const result = await ipcRenderer.invoke("remove-book-from-series", bookId);
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "시리즈에서 책 제거 실패");
  }
}

/**
 * 시리즈 내 책 순서 변경
 */
export async function reorderBooksInSeries(
  seriesId: number,
  bookIds: number[],
) {
  const result = await ipcRenderer.invoke("reorder-books-in-series", {
    seriesId,
    bookIds,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "책 순서 변경 실패");
  }
}

/**
 * 시리즈 병합
 */
export async function mergeSeriesCollections(
  sourceId: number,
  targetId: number,
) {
  const result = await ipcRenderer.invoke("merge-series-collections", {
    sourceId,
    targetId,
  });
  if (result.success) {
    return true;
  } else {
    throw new Error(result.error || "시리즈 병합 실패");
  }
}

/**
 * 시리즈 분할
 */
export async function splitSeriesCollection(
  sourceSeriesId: number,
  bookIds: number[],
  newSeriesName: string,
) {
  const result = await ipcRenderer.invoke("split-series-collection", {
    sourceSeriesId,
    bookIds,
    newSeriesName,
  });
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "시리즈 분할 실패");
  }
}

/**
 * 시리즈의 다음 권 조회
 */
export async function getNextBookInSeries(currentBookId: number) {
  const result = await ipcRenderer.invoke(
    "get-next-book-in-series",
    currentBookId,
  );
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "다음 권 조회 실패");
  }
}

/**
 * 시리즈의 이전 권 조회
 */
export async function getPreviousBookInSeries(currentBookId: number) {
  const result = await ipcRenderer.invoke(
    "get-previous-book-in-series",
    currentBookId,
  );
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "이전 권 조회 실패");
  }
}

/**
 * 시리즈의 전체 책 목록 조회
 */
export async function getSeriesBooks(seriesId: number) {
  const result = await ipcRenderer.invoke("get-series-books", seriesId);
  if (result.success) {
    return result.data;
  } else {
    throw new Error(result.error || "시리즈 책 목록 조회 실패");
  }
}

// 탐색 페이지 - 엔티티별 목록 조회 (이름 + 책 개수)
export async function getArtistsWithCount() {
  return ipcRenderer.invoke("get-artists-with-count");
}

export async function getTagsWithCount() {
  return ipcRenderer.invoke("get-tags-with-count");
}

export async function getSeriesWithCount() {
  return ipcRenderer.invoke("get-series-with-count");
}

export async function getCharactersWithCount() {
  return ipcRenderer.invoke("get-characters-with-count");
}

export async function getGroupsWithCount() {
  return ipcRenderer.invoke("get-groups-with-count");
}

// Subscription API
export async function getSubscriptions() {
  const result = await ipcRenderer.invoke("get-subscriptions");
  if (result.success && result.data) {
    return { items: result.data, errors: result.errors ?? {} };
  } else {
    throw new Error(result.error || "구독 목록을 불러오지 못했습니다.");
  }
}

export async function addSubscription(params: {
  query: string;
  label?: string;
}) {
  const result = await ipcRenderer.invoke("add-subscription", params);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "구독을 추가하지 못했습니다.");
  }
}

export async function updateSubscription(params: {
  id: number;
  query?: string;
  label?: string;
  enabled?: boolean;
}) {
  const result = await ipcRenderer.invoke("update-subscription", params);
  if (!result.success) {
    throw new Error(result.error || "구독을 수정하지 못했습니다.");
  }
}

export async function removeSubscription(id: number) {
  const result = await ipcRenderer.invoke("remove-subscription", id);
  if (!result.success) {
    throw new Error(result.error || "구독을 삭제하지 못했습니다.");
  }
}

export async function getSubscriptionStatus() {
  const result = await ipcRenderer.invoke("get-subscription-status");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "구독 상태를 불러오지 못했습니다.");
  }
}

export async function enterSubscriptionTab() {
  const result = await ipcRenderer.invoke("enter-subscription-tab");
  if (!result.success) {
    throw new Error(result.error || "읽음 처리에 실패했습니다.");
  }
}

export async function refreshSubscriptions() {
  const result = await ipcRenderer.invoke("refresh-subscriptions");
  if (!result.success) {
    throw new Error(result.error || "구독을 새로고침하지 못했습니다.");
  }
}

// e-hentai API
export async function setEhentaiCookie(raw: string): Promise<void> {
  const result = await ipcRenderer.invoke("set-ehentai-cookie", raw);
  if (!result.success) {
    throw new Error(result.error || "쿠키를 저장하지 못했습니다.");
  }
}

export async function getEhentaiStatus(): Promise<{ hasCookie: boolean }> {
  const result = await ipcRenderer.invoke("get-ehentai-status");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error("ExHentai 상태를 불러오지 못했습니다.");
  }
}

export async function checkEhentaiConnection(): Promise<EhConnectionStatus> {
  const result = await ipcRenderer.invoke("check-ehentai-connection");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "연결을 확인하지 못했습니다.");
  }
}

export async function searchUnified(
  params: IpcChannels["search-unified"]["request"],
): Promise<UnifiedSearchPage> {
  const result = await ipcRenderer.invoke("search-unified", params);
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "통합 검색에 실패했습니다.");
  }
}

export async function getEhentaiLimits(): Promise<EhLimits> {
  const result = await ipcRenderer.invoke("get-ehentai-limits");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "ExHentai 한도를 불러오지 못했습니다.");
  }
}

export async function getEhentaiWait(): Promise<EhWaitState> {
  const result = await ipcRenderer.invoke("get-ehentai-wait");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(
      result.error || "ExHentai 대기 상태를 불러오지 못했습니다.",
    );
  }
}

export async function resumeEhentaiNow(): Promise<void> {
  const result = await ipcRenderer.invoke("resume-ehentai-now");
  if (!result.success) {
    throw new Error(result.error || "ExHentai 다운로드를 재개하지 못했습니다.");
  }
}

export async function getEhentaiOriginalsPause(): Promise<EhOriginalsPause> {
  const result = await ipcRenderer.invoke("get-ehentai-originals-pause");
  if (result.success && result.data) {
    return result.data;
  } else {
    throw new Error(result.error || "원본 쉬는 중 상태를 불러오지 못했습니다.");
  }
}

export async function resumeEhentaiOriginalsNow(): Promise<void> {
  const result = await ipcRenderer.invoke("resume-ehentai-originals-now");
  if (!result.success) {
    throw new Error(result.error || "원본 쉬는 중을 해제하지 못했습니다.");
  }
}
