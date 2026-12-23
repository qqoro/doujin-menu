// IPC 통신을 위한 타입 정의
import type { Config } from "../main/handlers/configHandler.js";

/** 읽음 상태 구간. 한 권은 반드시 한 구간에만 속한다 */
export type ReadStatus = "unread" | "reading" | "completed";

export interface FilterParams {
  searchQuery?: string;
  /** 고른 라이브러리 폴더들. 비었으면 전체 */
  libraryPath?: string[];
  /** 고른 읽음 상태 구간들. 비었으면 전체 */
  readStatus?: ReadStatus[];
  sortBy?: string; // SORTABLE_COLUMNS (bookHandler.ts)
  sortOrder?: "asc" | "desc";
  isFavorite?: boolean;
  offlineStatus?: "all" | "online" | "offline";
  randomSeed?: number; // 랜덤 정렬용 시드([0, 2^30) 정수) — 같은 시드면 항상 같은 순서
  /** 어느 시리즈에도 속하지 않은 책만 */
  unassignedOnly?: boolean;
  /** 이 시리즈에 속한 책은 뺀다 */
  excludeSeriesId?: number;
}

export interface Preset {
  id: number;
  name: string;
  query: string;
}

export interface LicenseInfo {
  name: string;
  version: string;
  licenses: string;
  repository?: string;
  publisher?: string;
  licenseText?: string;
}

export interface FeedbackPayload {
  kind: "bug" | "idea";
  content: string;
  email: string;
  attachDebug: boolean;
  includeDb: boolean;
}

export type FeedbackResult =
  | { ok: true; id: number }
  | {
      ok: false;
      reason: "too-large" | "rate-limited" | "failed";
      size?: number;
    };

export interface UpdateCheckResult {
  success: boolean;
  portable: boolean;
  githubReleasesUrl?: string;
  result?: {
    updateAvailable: boolean;
    version: string;
    releaseName: string;
    releaseDate: string;
  };
  error?: string;
}

export interface Book {
  id: number;
  title: string;
  path: string;
  cover_path?: string;
  page_count?: number;
  current_page?: number;
  is_favorite: boolean;
  rating?: number; // 0(미평가)~5
  is_offline?: boolean; // 라이브러리 폴더 접근 불가(외장하드 분리 등) 시 true
  last_read_at?: string;
  hitomi_id?: string;
  type?: string;
  added_at?: string;
  series_collection_id?: number;
  series_order_index?: number;
  language_name_english?: string;
  language_name_local?: string;
  artists: { name: string }[];
  tags: { name: string }[];
  series: { name: string }[];
  groups: { name: string }[];
  characters: { name: string }[];
}

export interface BookHistory {
  history_id: number;
  viewed_at: string;
  id: number;
  title: string;
  cover_path?: string;
}

/** 자동으로 찾은 시리즈가 얼마나 확실한지: 확실 / 보통 / 느슨 */
export type SeriesMatchGrade = "certain" | "likely" | "loose";

/** 어느 등급까지 시리즈로 만들지: 엄격 / 보통 / 넓게 */
export type SeriesRange = "strict" | "normal" | "wide";

export interface SeriesCollection {
  id: number;
  name: string;
  description: string | null;
  cover_image: string | null;
  is_auto_generated: boolean;
  is_manually_edited: boolean;
  match_grade: SeriesMatchGrade | null;
  created_at: string;
  updated_at: string;
  book_count?: number;
}

export interface SeriesCollectionWithBooks extends SeriesCollection {
  books: Book[];
}

export type DownloadQueueStatus =
  "pending" | "downloading" | "completed" | "failed" | "paused";

export interface DownloadQueueItem {
  id: number;
  /** 다운로드 소스. "hitomi" 또는 "ehentai" */
  source: string;
  /** 소스별 원본 식별자. 히토미는 갤러리 ID를 문자열로 적습니다. */
  source_key: string;
  gallery_id: number | null;
  gallery_title: string;
  gallery_artist?: string;
  thumbnail_url?: string;
  download_path: string;
  status: DownloadQueueStatus;
  progress: number;
  total_files: number;
  downloaded_files: number;
  download_speed: number;
  error_message?: string;
  added_at: string;
  started_at?: string;
  completed_at?: string;
  priority: number;
}

/**
 * 히토미 갤러리를 렌더러로 넘기는 모양입니다.
 *
 * node-hitomi의 Gallery를 그대로 실어 보내지 않습니다. 그쪽은 클래스라
 * 직렬화를 거치면 메서드가 사라져 타입만 남고, 태그도 이름 대신 Tag 객체로
 * 옵니다. 렌더러가 실제로 쓰는 필드만 평면으로 추립니다.
 */
export interface GalleryDto {
  id: number;
  title: { display: string };
  type: string;
  /** 현지어 이름이 없는 언어는 local이 비어 있고, 언어 자체가 없으면 null입니다 */
  languageName: { english: string; local: string } | null;
  artists: string[];
  groups: string[];
  series: string[];
  characters: string[];
  tags: { type: string; name: string }[];
  /** 페이지 수. 파일 목록 전체는 렌더러가 쓰지 않아 싣지 않습니다 */
  pageCount: number;
  /** 발행일이 있으면 발행일, 없으면 히토미에 올라온 날짜 */
  releaseDate: Date;
  thumbnailUrl: string;
  /** 같은 작품의 언어판. 있으면 자기 자신도 들어 있어서, 다른 언어판이 하나면 길이가 2입니다 */
  translations: {
    id: number;
    languageName: { english: string; local: string } | null;
  }[];
  /** 히토미가 묶어 둔 연관 작품 id. 상세는 따로 조회합니다 */
  relatedIds: number[];
  /** 통합 모드 결과에만 붙는다. 받는 곳도 이 값을 따른다 */
  source?: "hitomi" | "ehentai";
  /** e-hentai 갤러리 토큰. 통합 모드 결과에만 붙는다 */
  ehToken?: string;
}

/** 통합 모드 검색 결과 한 페이지. EX 순서(갤러리 번호 내림차순)를 그대로 따른다 */
export interface UnifiedSearchPage {
  items: GalleryDto[];
  /** 다음 페이지 커서. EX만이면 EX의 next 값, hitomi를 섞으면 메인이 정한 값. 마지막이면 null */
  nextCursor: string | null;
  /** EX가 보여 주는 건수 문구 그대로 (예: "Found about 55,000 results.") */
  totalText: string | null;
}

/** e-hentai 이미지 한도와 GP. 읽지 못한 값은 null */
export interface EhLimits {
  basis: "ip" | "account" | null;
  restricted: boolean;
  used: number | null;
  max: number | null;
  resetCost: number | null;
  /** exchange.php의 kGP 단위 근사값 (예: "2 kGP") */
  gpText: string | null;
}

export type EhWaitReason = "limit" | "banned";

/** 다운로더 검색 소스. 둘 다 끌 수는 없다. 둘 다 켜면 두 목록을 섞는다 */
export interface DownloaderSources {
  hitomi: boolean;
  ex: boolean;
}

/**
 * 원본 이미지를 언제 받는가.
 * free: 무료로 판정될 때만, always: GP를 써서라도 항상
 */
export type EhOriginalsMode = "off" | "free" | "always";

/** 무료일 때만 모드에서 GP 차감을 감지해 원본을 쉬는 상태. null이면 쉬지 않는다 */
export interface EhOriginalsPause {
  until: number | null;
}

/** EX 쉬는 중 상태. until이 null이면 쉬지 않는다 */
export interface EhWaitState {
  until: number | null;
  reason: EhWaitReason | null;
}

/** 구독 = 다운로더 검색어 문자열 하나 */
export interface Subscription {
  id: number;
  query: string;
  normalized_query: string;
  label?: string | null;
  enabled: boolean;
  /** 확인한 최대 갤러리 ID. null이면 기준선 미설정 */
  last_seen_id: number | null;
  created_at: string;
  last_checked_at: string | null;
}

/** e-hentai 연결 확인 결과. sadPanda = 로그인은 됐지만 ExHentai 접근 권한 없음 */
export type EhConnectionStatus =
  "ok" | "sadPanda" | "invalidCookie" | "noCookie" | "failed";

/** 사이드바 빨간 점과 구독 탭 건수 표시에 쓰는 요약 */
export interface SubscriptionStatus {
  newCount: number;
  subscriptionCount: number;
  feedTotal: number;
  lastCheckedAt: string | null;
}

export interface Statistics {
  totalBooks: number;
  readingProgress: {
    read: number;
    reading: number;
    unread: number;
    favorites: number;
  };
  totalPages: number;
  readPages: number;
  averagePages: number;
  topTags: { name: string; count: number }[];
  topArtists: { name: string; count: number }[];
  topGroups: { name: string; count: number }[];
  topCharacters: { name: string; count: number }[];
  topSeries: { name: string; count: number }[];
  topArtistsByViews: { name: string; view_count: number }[];
  topTagsByViews: { name: string; view_count: number }[];
  typeDistribution: { type: string; count: number }[];
  ratingStats: {
    average: number;
    ratedCount: number;
    distribution: { rating: number; count: number }[];
  };
  mostViewedBooks: { id: number; title: string; view_count: number }[];
  longestBook?: { id: number; title: string; page_count: number };
  shortestBook?: { id: number; title: string; page_count: number };
  duplicateBooks: {
    byTitle: { title: string; count: number }[];
    byHitomiId: { hitomi_id: string; count: number }[];
  };
}

// ========== info.txt 정보 수정 ==========

/** info.txt 한 장에 담기는 항목. 여러 값 항목은 공백 없는 밑줄 이름이다 */
export interface BookInfoFields {
  hitomi_id: string | null;
  title: string;
  artists: string[];
  groups: string[];
  type: string | null;
  series: string[];
  characters: string[];
  tags: string[];
  language: string | null;
}

export interface BookInfoFile {
  fields: BookInfoFields;
  /** 저장하면 쓰게 될 파일. 압축 책은 압축 파일 옆의 `<파일명>.info.txt` */
  targetPath: string;
  /** targetPath에 파일이 이미 있는지 */
  targetExists: boolean;
  isArchive: boolean;
}

// ========== 중복 책 정리 ==========

// 중복 그룹 내 개별 사본 정보
export interface DuplicateBookInfo extends Book {
  isArchive: boolean; // 경로 확장자(.zip/.cbz) 기준 압축파일 여부
  /** 압축파일은 스캔 시 저장된 값, 폴더는 조회 시점에 합산한 값. 접근 불가 시 null */
  file_size: number | null;
  file_mtime: number | null;
}

// 중복 그룹 (hitomi_id / 제목 완전 일치 / 정규화 제목 일치 / 표지 해시 유사)
export interface DuplicateGroup {
  key: string;
  /**
   * 아래로 갈수록 근거가 약하다. title_normalized는 표기 차이를 걷어낸 뒤에야
   * 묶인 그룹이고, cover_hash는 표지만 비슷할 뿐 다른 작품일 수 있다.
   */
  matchType: "hitomi_id" | "title" | "title_normalized" | "cover_hash";
  books: DuplicateBookInfo[];
}

// 중복 일괄 삭제 결과 (전체 성공 시에만 success: true, 부분 실패 시 false + errors에 사유 집계)
export interface DeleteDuplicatesResult {
  success: boolean;
  deletedCount: number;
  failedCount: number;
  errors: { bookId: number; error: string }[];
}

// 폴더 하나를 스캔하는 동안의 진행률. 화면에는 ScanJobState에 실려 나간다
export interface LibraryScanProgress {
  folderPath: string; // 스캔 중인 폴더 경로
  phase: "counting" | "scanning" | "thumbnails" | "series" | "completed"; // 현재 단계
  progress: number; // 0-100 진행률
  currentFile: string | null; // 현재 처리 중인 파일명
  processedCount: number; // 처리된 파일 수
  totalCount: number; // 전체 파일 수
  addedCount: number; // 추가된 책 수
  updatedCount: number; // 업데이트된 책 수
  deletedCount: number; // 삭제된 책 수
}

// 탐색 화면 항목. cover_path는 그 이름의 가장 최근 책 썸네일(없으면 null)
export interface BrowseItem {
  name: string;
  count: number;
  cover_path: string | null;
}

export type ServerFolderListing =
  | {
      success: true;
      path: string;
      /** 루트면 null */
      parent: string | null;
      folders: { name: string; path: string }[];
      writable: boolean;
    }
  /** missing: 경로는 올바르지만 폴더가 없다. 새로 만들 수 있다 */
  | { success: false; error: string; missing?: boolean };

// IPC 채널 이름과 요청/응답 타입 매핑
export interface IpcChannels {
  // Book handlers
  "get-books": {
    request: FilterParams & {
      pageParam?: number;
      pageSize?: number;
      /** 총 건수 계산을 건너뛴다. 켜면 totalCount와 hasNextPage가 undefined */
      skipCount?: boolean;
    };
    response: {
      data: Book[];
      /** 필터가 적용된 전체 건수. skipCount면 undefined */
      totalCount: number | undefined;
      hasNextPage: boolean | undefined;
      nextPage: number;
    };
  };
  "get-book": {
    request: number; // bookId
    response: Book | null;
  };
  "get-tags": {
    request: void;
    response: { id: number; name: string }[];
  };
  "get-artists": {
    request: void;
    response: { id: number; name: string }[];
  };
  "get-series": {
    request: void;
    response: { id: number; name: string }[];
  };
  "get-groups": {
    request: void;
    response: { id: number; name: string }[];
  };
  "get-characters": {
    request: void;
    response: { id: number; name: string }[];
  };
  "get-types": {
    request: void;
    response: { type: string }[];
  };
  "get-languages": {
    request: void;
    response: { name: string }[];
  };
  "get-book-page-paths": {
    request: number; // bookId
    response: {
      success: boolean;
      data?: string[];
      title?: string;
      is_favorite?: boolean;
      error?: string;
    };
  };
  "update-book-current-page": {
    request: { bookId: number; currentPage: number };
    response: { success: boolean; error?: unknown };
  };
  "get-book-current-page": {
    request: number; // bookId
    response: { success: boolean; currentPage?: number; error?: unknown };
  };
  "get-library-folder-stats": {
    request: string; // folderPath
    response: {
      success: boolean;
      data?: { bookCount: number; lastScanned: string | null };
      error?: string;
    };
  };
  "get-next-book": {
    request: {
      currentBookId: number;
      mode: "next" | "random";
      filter: FilterParams | null;
    };
    response: {
      success: boolean;
      nextBookId?: number | null;
      nextBookTitle?: string;
      error?: string;
    };
  };
  "get-prev-book": {
    request: {
      currentBookId: number;
      filter: FilterParams | null;
    };
    response: {
      success: boolean;
      prevBookId?: number | null;
      prevBookTitle?: string;
      error?: string;
    };
  };
  "get-random-book": {
    request: FilterParams | null;
    response: {
      success: boolean;
      bookId?: number;
      bookTitle?: string;
      error?: unknown;
    };
  };
  "toggle-book-favorite": {
    request: { bookId: number; isFavorite: boolean };
    response: { success: boolean; is_favorite?: boolean; error?: unknown };
  };
  "set-book-rating": {
    request: { bookId: number; rating: number };
    response: { success: boolean; rating?: number; error?: unknown };
  };
  "open-book-folder": {
    request: string; // bookPath
    response: { success: boolean; error?: string };
  };
  "add-book-history": {
    request: number; // bookId
    response: { success: boolean; error?: unknown };
  };
  "check-book-exists-by-hitomi-id": {
    request: number; // hitomiId
    response: {
      success: boolean;
      exists?: boolean;
      bookId?: number | null;
      error?: unknown;
    };
  };
  "check-books-exist-by-hitomi-ids": {
    request: number[]; // hitomiIds
    response: {
      success: boolean;
      /** { [hitomiId]: bookId } — 보유하지 않은 ID는 키가 없습니다 */
      data?: Record<number, number>;
      error?: string;
    };
  };
  "delete-book": {
    request: { bookId: number; permanent?: boolean };
    response: { success: boolean; error?: string };
  };
  "get-book-history": {
    request: {
      pageParam?: number;
      pageSize?: number;
      /** true면 총 건수 카운트를 건너뛴다 (청크 조회용) */
      skipCount?: boolean;
    };
    response: {
      data?: BookHistory[];
      /** 전체 기록 수. skipCount가 아니어야만 채워진다 */
      total?: number;
      hasNextPage?: boolean;
      nextPage?: number;
      success?: boolean;
      error?: string;
    };
  };
  "delete-book-history": {
    request: number; // historyId
    response: { success: boolean; error?: string };
  };
  "clear-book-history": {
    request: void;
    response: { success: boolean; error?: string };
  };

  // Statistics handlers
  "get-statistics": {
    request: void;
    response: Statistics;
  };

  // 중복 책 정리 핸들러
  "get-duplicate-groups": {
    request: void;
    response: { success: boolean; groups?: DuplicateGroup[]; error?: string };
  };
  "delete-duplicate-books": {
    request: { bookIds: number[]; permanent: boolean };
    response: DeleteDuplicatesResult;
  };
  "backfill-cover-hashes": {
    request: void;
    response: { success: boolean; error?: string };
  };

  "get-library-size": {
    request: void;
    response: number;
  };
  "get-app-usage-stats": {
    request: void;
    response: {
      today: number;
      week: number;
      month: number;
      total: number;
      averageDaily: number;
      firstUsedAt: string | null;
      currentSessionStartTime: string | null;
    };
  };

  // Preset handlers
  "get-presets": {
    request: void;
    response: { success: boolean; data?: Preset[]; error?: string };
  };
  "add-preset": {
    request: Omit<Preset, "id">;
    response: { success: boolean; data?: Preset; error?: string };
  };
  "update-preset": {
    request: Preset;
    response: { success: boolean; data?: Preset; error?: string };
  };
  "delete-preset": {
    request: number; // id
    response: { success: boolean; data?: { id: number }; error?: string };
  };

  // Config handlers
  "get-config": {
    request: void;
    response: Config;
  };
  "get-config-value": {
    request: string; // key
    response: unknown;
  };
  "set-config": {
    request: { key: string; value: unknown };
    response: { success: boolean; error?: string };
  };
  "is-path-in-library": {
    request: string;
    response: boolean;
  };
  "rescan-all-metadata": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "rescan-all-library-folders": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "get-job-status": {
    request: void;
    response: JobStatus;
  };
  "add-library-folder": {
    request: void;
    response: {
      success: boolean;
      folders?: string[];
      added?: string[];
      alreadyExists?: string[];
      error?: string;
    };
  };
  /** 폴더 선택 창 없이 글자로 받은 경로를 등록한다. 서버에서 쓴다 */
  "add-library-folder-path": {
    request: string;
    response: {
      success: boolean;
      folders?: string[];
      added?: string[];
      alreadyExists?: string[];
      error?: string;
    };
  };
  /** 서버 안의 하위 폴더 목록. 빈 문자열이면 시작 폴더를 연다. 서버에서만 등록된다 */
  "list-server-folders": {
    request: string;
    response: ServerFolderListing;
  };
  /** 서버 안에 폴더를 만든다. 서버에서만 등록된다 */
  "create-server-folder": {
    request: string;
    response: { success: boolean; error?: string };
  };
  /** 서버에 로그인한 기기 목록. 서버에서만 등록된다 */
  "get-server-devices": {
    request: void;
    response: MobileDeviceInfo[];
  };
  "remove-library-folder": {
    request: string; // folderPath
    response: { success: boolean; error?: string };
  };
  "backup-database": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "restore-database": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "reset-all-data": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "set-lock-password": {
    request: string; // password
    response: { success: boolean; error?: string };
  };
  "clear-lock-password": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "verify-lock-password": {
    request: string; // password
    response: { success: boolean; valid?: boolean; error?: string };
  };
  "select-external-image-viewer": {
    request: void;
    response: { success: boolean; data?: string; error?: string };
  };
  "select-external-archive-viewer": {
    request: void;
    response: { success: boolean; data?: string; error?: string };
  };
  "open-with-external-program": {
    request: { bookId: number; pageIndex: number };
    response: { success: boolean; error?: string };
  };
  "open-book-with-external-viewer": {
    request: { bookId: number };
    response: { success: boolean; error?: string };
  };

  // Directory handlers
  "add-books-from-directory": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "select-folder": {
    request: void;
    response: { success: boolean; path?: string };
  };
  "rescan-library-folder": {
    request: string; // folderPath
    response: { success: boolean; error?: string };
  };
  "rescan-book-metadata": {
    request: number; // bookId
    response: { success: boolean; error?: string };
  };
  "get-book-info-file": {
    request: number; // bookId
    response: { success: boolean; data?: BookInfoFile; error?: string };
  };
  "save-book-info-file": {
    request: { bookId: number; fields: BookInfoFields };
    response: { success: boolean; error?: string };
  };

  // Thumbnail handlers
  "generate-thumbnail": {
    request: number; // bookId
    response: { success: boolean; error?: string };
  };
  "regenerate-all-thumbnails": {
    request: void;
    response: { success: boolean; error?: string };
  };

  // Downloader handlers
  "search-galleries": {
    request: {
      searchQuery: string;
      popularityOrderBy?: "" | "day" | "week" | "month" | "year";
      start?: number;
      count?: number;
    };
    response: {
      success: boolean;
      data?: number[];
      total?: number;
      generation?: number;
      error?: string;
    };
  };
  "get-gallery-details": {
    request: number; // galleryId
    response: {
      success: boolean;
      data?: GalleryDto;
      error?: string;
    };
  };
  /** 페이지별 가로세로. 받기 전에 자리 높이를 잡는 데 쓴다 */
  "get-gallery-page-sizes": {
    request: number; // galleryId
    response: {
      success: boolean;
      data?: { width: number; height: number }[];
      error?: string;
    };
  };
  "download-gallery": {
    request: { galleryId: number; downloadPath: string };
    response: { success: boolean; error?: string; paused?: boolean };
  };
  "download-temp-thumbnail": {
    request: { url: string; referer: string; galleryId: number };
    response: { success: boolean; data?: string; error?: string };
  };

  // Download Queue handlers
  "get-download-queue": {
    request: void;
    response: { success: boolean; data?: DownloadQueueItem[]; error?: string };
  };
  "add-to-download-queue": {
    request: {
      /** 생략하면 hitomi */
      source?: "hitomi" | "ehentai";
      /**
       * 생략하면 hitomi는 String(galleryId), ehentai는 검색 결과에서 기억해 둔
       * 토큰으로 `${gid}/${token}`을 만듭니다.
       */
      sourceKey?: string;
      galleryId?: number;
      galleryTitle: string;
      galleryArtist?: string;
      thumbnailUrl?: string;
      downloadPath: string;
    };
    response: { success: boolean; data?: DownloadQueueItem; error?: string };
  };
  "remove-from-download-queue": {
    request: number; // queueId
    response: { success: boolean; error?: string };
  };
  "pause-download": {
    request: number; // queueId
    response: { success: boolean; error?: string };
  };
  "resume-download": {
    request: number; // queueId
    response: { success: boolean; error?: string };
  };
  "retry-download": {
    request: number; // queueId
    response: { success: boolean; error?: string };
  };
  "clear-completed-downloads": {
    request: void;
    response: { success: boolean; error?: string };
  };

  // Subscription handlers
  "get-subscriptions": {
    request: void;
    response: {
      success: boolean;
      data?: Subscription[];
      /** 구독별 마지막 오류. 관리 팝오버의 실패 표시에 쓴다 */
      errors?: Record<number, string>;
      error?: string;
    };
  };
  "add-subscription": {
    request: { query: string; label?: string };
    response: { success: boolean; data?: Subscription; error?: string };
  };
  "update-subscription": {
    request: { id: number; query?: string; label?: string; enabled?: boolean };
    response: { success: boolean; error?: string };
  };
  "remove-subscription": {
    request: number; // subscriptionId
    response: { success: boolean; error?: string };
  };
  // 응답 모양을 search-galleries와 같게 맞춘다. 그래야 렌더러의 청크·가상 스크롤·
  // 좌표계(generation) 로직을 그대로 쓰고 채널만 갈아끼울 수 있다
  "get-subscription-feed": {
    request: { start: number; count: number };
    response: {
      success: boolean;
      data?: number[];
      total?: number;
      generation?: number;
      error?: string;
    };
  };
  "get-subscription-status": {
    request: void;
    response: { success: boolean; data?: SubscriptionStatus; error?: string };
  };
  "enter-subscription-tab": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "refresh-subscriptions": {
    request: void;
    response: { success: boolean; error?: string };
  };

  // e-hentai handlers (PC 전용)
  /** 빈 문자열이면 쿠키를 지운다 */
  "set-ehentai-cookie": {
    request: string;
    response: { success: boolean; error?: string };
  };
  "get-ehentai-status": {
    request: void;
    response: { success: boolean; data?: { hasCookie: boolean } };
  };
  "check-ehentai-connection": {
    request: void;
    response: { success: boolean; data?: EhConnectionStatus; error?: string };
  };
  "get-ehentai-limits": {
    request: void;
    response: { success: boolean; data?: EhLimits; error?: string };
  };
  "get-ehentai-wait": {
    request: void;
    response: { success: boolean; data?: EhWaitState; error?: string };
  };
  /** 쉬는 중을 풀고 큐를 바로 다시 돌린다 */
  "resume-ehentai-now": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "get-ehentai-originals-pause": {
    request: void;
    response: { success: boolean; data?: EhOriginalsPause; error?: string };
  };
  "resume-ehentai-originals-now": {
    request: void;
    response: { success: boolean; error?: string };
  };
  /**
   * 통합 모드 검색. language는 다운로더 언어 필터 값("all"이면 붙이지 않음).
   * cursor가 있으면 seek는 무시한다. seek는 "YYYY-MM-DD" 같은 EX 날짜 이동 값
   */
  "search-unified": {
    request: {
      query: string;
      language: string;
      cursor?: string | null;
      seek?: string | null;
      /** hitomi 검색 결과도 섞는다. 꺼져 있으면 EX 목록 그대로다 */
      includeHitomi?: boolean;
    };
    response: { success: boolean; data?: UnifiedSearchPage; error?: string };
  };
  /**
   * EX 바로보기용 토큰. 새 창이나 재시작 뒤의 뷰어도 페이지를 풀 수 있게
   * 메인 프로세스에 알려 둔다
   */
  "register-ehentai-token": {
    request: { gid: number; token: string };
    response: { success: boolean; error?: string };
  };
  /** EX 바로보기 뷰어의 작품 정보. 토큰도 함께 기억한다 */
  "get-ehentai-gallery": {
    request: { gid: number; token: string };
    response: { success: boolean; data?: GalleryDto; error?: string };
  };

  // Series Collection handlers
  "get-series-collections": {
    request: {
      page?: number;
      limit?: number;
      filterType?: "all" | "auto" | "manual";
      sortBy?: "name" | "book_count" | "match_grade" | "created_at";
      sortOrder?: "asc" | "desc";
    };
    response: {
      success: boolean;
      data?: {
        collections: SeriesCollection[];
        pagination: {
          page: number;
          limit: number;
          totalCount: number;
          totalPages: number;
        };
      };
      error?: string;
    };
  };
  "get-series-collection-by-id": {
    request: number; // seriesId
    response: {
      success: boolean;
      data?: SeriesCollectionWithBooks;
      error?: string;
    };
  };
  "create-series-collection": {
    request: {
      name: string;
      is_auto_generated?: boolean;
      is_manually_edited?: boolean;
      detection_reason?: string;
    };
    response: {
      success: boolean;
      data?: { id: number };
      error?: string;
    };
  };
  "update-series-collection": {
    request: {
      seriesId: number;
      data: {
        name?: string;
        is_manually_edited?: boolean;
      };
    };
    response: {
      success: boolean;
      error?: string;
    };
  };
  "delete-series-collection": {
    request: number; // seriesId
    response: {
      success: boolean;
      error?: string;
    };
  };
  "run-series-detection": {
    request: {
      range?: SeriesRange;
      minBooks?: number;
    };
    response: {
      success: boolean;
      data?: {
        created: number;
        updated: number;
        removed: number;
      };
      error?: string;
    };
  };
  "add-book-to-series": {
    request: {
      bookId: number;
      seriesId: number;
      orderIndex?: number;
    };
    response: {
      success: boolean;
      error?: string;
    };
  };
  "remove-book-from-series": {
    request: number; // bookId
    response: {
      success: boolean;
      error?: string;
    };
  };
  "reorder-books-in-series": {
    request: {
      seriesId: number;
      bookIds: number[];
    };
    response: {
      success: boolean;
      error?: string;
    };
  };
  "merge-series-collections": {
    request: {
      sourceId: number;
      targetId: number;
    };
    response: {
      success: boolean;
      error?: string;
    };
  };
  "split-series-collection": {
    request: {
      sourceSeriesId: number;
      bookIds: number[];
      newSeriesName: string;
    };
    response: {
      success: boolean;
      data?: { newSeriesId: number };
      error?: string;
    };
  };
  "get-next-book-in-series": {
    request: number; // currentBookId
    response: {
      success: boolean;
      data?: { id: number; title: string } | null;
      error?: string;
    };
  };
  "get-previous-book-in-series": {
    request: number; // currentBookId
    response: {
      success: boolean;
      data?: { id: number; title: string } | null;
      error?: string;
    };
  };
  "get-series-books": {
    request: number; // seriesId
    response: {
      success: boolean;
      data?: Book[];
      error?: string;
    };
  };

  // Browse handlers
  "get-artists-with-count": {
    request: void;
    response: BrowseItem[];
  };
  "get-tags-with-count": {
    request: void;
    response: { name: string; count: number }[];
  };
  "get-series-with-count": {
    request: void;
    response: BrowseItem[];
  };
  "get-characters-with-count": {
    request: void;
    response: BrowseItem[];
  };
  "get-groups-with-count": {
    request: void;
    response: BrowseItem[];
  };

  // 모바일 웹 접속
  "get-mobile-web-status": {
    request: void;
    response: MobileWebStatus;
  };
  "revoke-mobile-device": {
    request: string;
    response: { success: boolean; error?: string };
  };
  "get-mobile-web-running": {
    request: void;
    response: boolean;
  };

  // Etc handlers
  "get-app-version": {
    request: void;
    response: string;
  };
  "is-new-window": {
    request: void;
    response: boolean;
  };
  "get-temp-files-size": {
    request: void;
    response: { success: boolean; data?: string; error?: string };
  };
  "clear-temp-files": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "get-info-lookup-pending": {
    request: void;
    response: InfoLookupPendingBook[];
  };
  "resolve-info-lookup": {
    /** galleryId가 null이면 후보 중에 없다는 뜻으로, 목록에서만 뺀다 */
    request: { path: string; galleryId: number | null };
    response: { success: boolean; error?: string };
  };
  "generate-missing-info-files": {
    request: {
      /** 이름에서 갤러리 ID를 뽑는 정규식. 첫 캡처 그룹이 ID */
      pattern: string;
      /** ID를 못 뽑은 책을 작가·제목·표지로 찾을 언어. null이면 찾지 않는다 */
      lookupLanguage: string | null;
    };
    response: { success: boolean; error?: string };
  };
  "open-folder": {
    request: string; // folderPath
    response: { success: boolean; error?: string };
  };

  // Window handlers
  "get-window-maximized-state": {
    request: void;
    response: boolean;
  };
  "is-fullscreen-window": {
    request: void;
    response: boolean;
  };
  "get-initial-lock-status": {
    request: void;
    response: { locked: boolean };
  };

  // Updater handlers
  "check-for-updates": {
    request: void;
    response: UpdateCheckResult;
  };
  "download-update": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "install-update": {
    request: void;
    response: { success: boolean; error?: string };
  };
  "open-github-releases": {
    request: string; // url
    response: void;
  };

  "export-debug-data": {
    request: { includeDb: boolean };
    response: {
      success: boolean;
      canceled?: boolean;
      path?: string;
      error?: string;
    };
  };
  "submit-feedback": {
    request: FeedbackPayload;
    response: FeedbackResult;
  };
}

// IPC send 이벤트 (응답 없음)
export interface IpcSendChannels {
  "open-new-window": string; // url
  "toggle-dev-tools": void;
  "open-external-link": string; // url
  "open-log-folder": void;
  "close-current-window": void;
  "close-window": void;
  "set-window-title": string; // title
  "minimize-window": void;
  "maximize-toggle-window": void;
  "set-fullscreen-window": boolean; // newState
  "fullscreen-toggle-window": void;
  "start-download": {
    url: string;
    galleryId: string;
    downloadPath: string;
    autoZip: boolean;
  };
  "cancel-download": string; // galleryId
  "renderer-ready": void; // 렌더러 준비 완료 신호 (토스트 리스너 등록 완료)
}

// 다운로드 진행 상황 브로드캐스트 페이로드
export interface DownloadProgressEvent {
  galleryId: number;
  status: "starting" | "progress" | "completed" | "failed";
  progress?: number;
  error?: string;
}

/** info.txt 생성에서 확정하지 못한 책의 후보 갤러리 하나 */
export interface InfoLookupCandidate {
  id: number;
  title: string;
  pageCount: number;
  language: string | null;
  thumbnailUrl: string;
  /** 표지가 책과 같은 그림으로 판정됐는지 */
  sameCover: boolean;
}

export interface InfoLookupPendingBook {
  bookId: number;
  path: string;
  title: string;
  coverPath: string | null;
  pageCount: number;
  candidates: InfoLookupCandidate[];
}

// 백그라운드 작업. 상태는 메인 프로세스(services/jobRegistry.ts)가 들고 있고
// 화면은 get-job-status로 받아 온 뒤 job-status-changed로 갱신한다
export type JobKind = "scan" | "infoGeneration" | "coverHash";

export interface ScanJobState extends Omit<LibraryScanProgress, "phase"> {
  phase: Exclude<LibraryScanProgress["phase"], "completed">;
  folderIndex: number; // 지금 스캔 중인 폴더 순번 (1부터)
  folderCount: number; // 끝난 폴더 + 스캔 중 + 대기 중
}

export interface InfoGenerationJobState {
  total: number;
  current: number;
  message: string;
}

export interface CoverHashJobState {
  total: number;
  current: number;
}

export interface JobStates {
  scan: ScanJobState;
  infoGeneration: InfoGenerationJobState;
  coverHash: CoverHashJobState;
}

/** 종류마다 한 번에 하나만 돈다. null이면 돌고 있지 않다 */
export type JobStatus = { [K in JobKind]: JobStates[K] | null };

export interface ScanJobResult {
  processed: number;
  added: number;
  updated: number;
  deleted: number;
  offlineFolders: { path: string; offlineCount: number }[];
  failedFolders: string[];
}

export interface JobResults {
  scan: ScanJobResult;
  infoGeneration: {
    createdCount: number;
    /** 후보는 있지만 확정하지 못해 사람이 골라야 하는 책 */
    pendingCount: number;
    /** 작가·제목으로 찾았지만 후보가 없는 책 */
    notFoundCount: number;
    skippedCount: number;
    errorCount: number;
  };
  coverHash: { hashedCount: number };
}

export type JobFinishedEvent = {
  [K in JobKind]:
    | { kind: K; ok: true; result: JobResults[K] }
    | { kind: K; ok: false; error: string };
}[JobKind];

// 모바일 웹 접속 상태 (모바일 페이지)
// 웹 요청이 들어온 경로. Host 헤더로 나눈다
export type MobileRoute = "lan" | "tailscale" | "custom" | "local";

export interface MobileDeviceInfo {
  id: string;
  name: string;
  route: MobileRoute;
  createdAt: number;
  lastSeenAt: number;
}

export interface TailscaleInfo {
  // serve: tailnet 안에서만, funnel: 인터넷 공개
  state: "not-installed" | "logged-out" | "not-served" | "serve" | "funnel";
  url: string | null;
  command: string;
}

export interface MobileWebStatus {
  enabled: boolean;
  port: number;
  running: boolean;
  error: string | null;
  lan: { addresses: string[]; selected: string | null; url: string | null };
  tailscale: TailscaleInfo;
  // mobileWebUrl. 있으면 Tailscale 카드 자리를 대신한다
  customUrl: string | null;
  // 서버가 꺼져 있으면 null
  pairing: { code: string; expiresAt: number } | null;
  devices: MobileDeviceInfo[];
}

// 업데이트 상태 브로드캐스트 페이로드
export interface UpdateStatusEvent {
  status:
    | "update-available"
    | "update-available-portable"
    | "update-not-available"
    | "download-progress"
    | "update-downloaded"
    | "error";
  info?: { version: string };
  progressObj?: { percent: number };
  error?: string;
  githubReleasesUrl?: string;
}

// 메인 → 렌더러 푸시 이벤트. 값이 void면 페이로드가 없다.
// 메인에서는 src/main/utils/broadcast.ts의 broadcast/sendTo가,
// 렌더러에서는 TypedIpcRenderer의 on/off가 이 맵을 공유한다.
// 덕분에 한쪽에만 존재하는 채널(오타, 죽은 리스너)이 컴파일 단계에서 걸린다.
export interface IpcListenChannels {
  "books-updated": void;
  "book-history-updated": void;
  "series-collections-updated": void;
  "download-queue-updated": void;
  "job-status-changed": JobStatus;
  "job-finished": JobFinishedEvent;
  "window-maximized": boolean;
  "download-progress": DownloadProgressEvent;
  "update-status": UpdateStatusEvent;
  // void 신호다. 받은 쪽이 get-subscription-status로 당겨간다
  // (books-updated 등과 같은 관례. push 전용으로 두면 Ctrl+R 직후 상태가 빈다)
  "subscriptions-updated": void;
  // 토스트용. broadcast가 아니라 메인 창에만 보낸다 — 뷰어 창에도 뜨면 안 된다
  "subscription-new-found": { subscriptionCount: number; newCount: number };
  "ehentai-wait-changed": EhWaitState;
  "ehentai-originals-pause-changed": EhOriginalsPause;
}

// 페이로드가 없는 채널은 리스너도 event만 받는다.
export type IpcListener<K extends keyof IpcListenChannels> =
  IpcListenChannels[K] extends void
    ? (event: Electron.IpcRendererEvent) => void
    : (event: Electron.IpcRendererEvent, payload: IpcListenChannels[K]) => void;

// Typed IpcRenderer wrapper
export interface TypedIpcRenderer {
  invoke<K extends keyof IpcChannels>(
    channel: K,
    ...args: IpcChannels[K]["request"] extends void
      ? []
      : [IpcChannels[K]["request"]]
  ): Promise<IpcChannels[K]["response"]>;

  send<K extends keyof IpcSendChannels>(
    channel: K,
    ...args: IpcSendChannels[K] extends void ? [] : [IpcSendChannels[K]]
  ): void;

  on<K extends keyof IpcListenChannels>(
    channel: K,
    listener: IpcListener<K>,
  ): void;

  off<K extends keyof IpcListenChannels>(
    channel: K,
    listener: IpcListener<K>,
  ): void;

  removeAllListeners<K extends keyof IpcListenChannels>(channel: K): void;
}
