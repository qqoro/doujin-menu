import { log } from "@/lib/log";
import { toMediaUrl } from "@/lib/mediaUrl";
import { getBook, ipcRenderer, setWindowTitle } from "@/api";
import { watchDebounced } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, markRaw, ref, toRaw, watch } from "vue";
import { useRouter } from "vue-router";
import { ehRemotePageUrls, remotePageUrls } from "@/lib/remotePage";
import { createWebtoonScroller } from "@/lib/webtoonScroll";
import type { FilterParams, GalleryDto } from "../../types/ipc";
import {
  nextSortBy,
  toggledSortOrder,
  SORT_CYCLE,
  SORT_LABELS,
} from "./sortCycle";

export type { FilterParams };

export const useViewerStore = defineStore("viewer", () => {
  const router = useRouter();
  // State
  const bookId = ref<number | null>(null);
  /**
   * 받지 않은 히토미 갤러리를 보는 중이면 그 갤러리. 이때 bookId는 null이라
   * 읽던 위치 저장·다음 책·즐겨찾기 같은 책 전용 동작은 스스로 빠진다.
   */
  const gallery = ref<GalleryDto | null>(null);
  const galleryId = ref<number | null>(null);
  const gallerySource = ref<"hitomi" | "ehentai" | null>(null);
  /** 갤러리 페이지별 크기. 받기 전에 자리 높이를 잡는 데 쓴다 */
  const pageSizes = ref<{ width: number; height: number }[]>([]);
  const filterParams = ref<FilterParams | null>(null);
  const bookTitle = ref<string | null>(null);
  const is_favorite = ref(false);
  const pagePaths = ref<string[]>([]);
  const currentPage = ref(1);
  const totalPages = ref(0);
  const readingMode = ref<"ltr" | "rtl" | "webtoon">("ltr");
  const viewerDoublePageView = ref(false);
  const viewerShowCoverAlone = ref(true);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const viewerRestoreLastSession = ref(true);
  const viewerAutoFitZoom = ref(true);
  const viewerHideNavigationOverlay = ref(false);
  const hidePageNumber = ref(false);
  const viewerHideToast = ref(false);

  // 웹툰 태그 자동 전환 관련 상태
  const originalReadingMode = ref<"ltr" | "rtl" | "webtoon" | null>(null);
  const wasAutoSwitched = ref(false);
  let doublePageBeforeAutoSwitch = false;

  // Zoom state
  const zoomLevel = ref(100); // 10 ~ 500
  const panX = ref(0);
  const panY = ref(0);

  // Auto-play state
  const isAutoPlay = ref(false);
  const autoPlayInterval = ref(5); // seconds
  const autoPlayTimer = ref<number | null>(null);
  const webtoon = markRaw(createWebtoonScroller());

  // Auto-next-book state
  const isAutoNextBook = ref(false);
  const autoNextBookMode = ref<"next" | "random">("next");

  // Auto-play stop page state
  const autoPlayStopPage = ref<number | null>(null); // 자동 넘김 정지할 페이지 (null = 비활성화)

  // Toast state
  const showToast = ref(false);
  const toastMessage = ref("");
  const toastTimeoutId = ref<number | null>(null);

  // Getters
  const currentImageUrl = computed<string | null>(() => {
    if (viewerDoublePageView.value && readingMode.value !== "webtoon")
      return null;
    if (pagePaths.value.length > 0 && currentPage.value > 0) {
      return pagePaths.value[currentPage.value - 1];
    }
    return null;
  });

  const leftPage = computed(() => {
    if (!viewerDoublePageView.value || readingMode.value === "webtoon")
      return null;
    if (readingMode.value === "ltr") {
      if (viewerShowCoverAlone.value && currentPage.value === 1) return null;
      return currentPage.value;
    } else {
      // rtl
      if (viewerShowCoverAlone.value && currentPage.value === 1) return null;
      return currentPage.value + 1;
    }
  });

  const rightPage = computed(() => {
    if (!viewerDoublePageView.value || readingMode.value === "webtoon")
      return null;
    if (readingMode.value === "ltr") {
      if (viewerShowCoverAlone.value && currentPage.value === 1) return 1;
      return currentPage.value + 1;
    } else {
      // rtl
      if (viewerShowCoverAlone.value && currentPage.value === 1) return 1;
      return currentPage.value;
    }
  });

  const leftPageUrl = computed(() => {
    const pageNum = leftPage.value;
    if (!pageNum || pageNum > totalPages.value || !pagePaths.value[pageNum - 1])
      return null;
    return pagePaths.value[pageNum - 1];
  });

  const rightPageUrl = computed(() => {
    const pageNum = rightPage.value;
    if (!pageNum || pageNum > totalPages.value || !pagePaths.value[pageNum - 1])
      return null;
    return pagePaths.value[pageNum - 1];
  });

  /** 페이지의 가로/세로 비율. 크기를 모르면(로컬 책) undefined */
  function pageRatio(pageNum: number | null): number | undefined {
    if (!pageNum) return undefined;
    const size = pageSizes.value[pageNum - 1];
    return size && size.width > 0 && size.height > 0
      ? size.width / size.height
      : undefined;
  }

  // Actions
  function showToastMessage(message: string, duration = 1000) {
    if (toastTimeoutId.value) {
      clearTimeout(toastTimeoutId.value);
    }
    toastMessage.value = message;
    showToast.value = true;
    toastTimeoutId.value = window.setTimeout(() => {
      showToast.value = false;
      toastMessage.value = "";
    }, duration);
  }

  function _stopAutoPlayCore() {
    if (autoPlayTimer.value) {
      clearInterval(autoPlayTimer.value);
      autoPlayTimer.value = null;
    }
    isAutoPlay.value = false;
  }

  function stopAutoPlay() {
    if (isAutoPlay.value) {
      _stopAutoPlayCore();
      const message =
        readingMode.value === "webtoon"
          ? "자동 스크롤이 중지되었습니다."
          : "자동 넘김이 중지되었습니다.";
      showToastMessage(message);
    }
  }

  function _startAutoPlayCore() {
    _stopAutoPlayCore(); // 기존 타이머 제거
    isAutoPlay.value = true;

    // 웹툰 모드: 자동 스크롤, 일반 모드: 자동 페이지 넘김
    if (readingMode.value === "webtoon") {
      autoPlayTimer.value = window.setInterval(() => {
        webtoon.scrollByViewport(0.7);
      }, autoPlayInterval.value * 1000);
    } else {
      autoPlayTimer.value = window.setInterval(() => {
        // 자동 넘김 정지 페이지 확인
        if (
          autoPlayStopPage.value !== null &&
          currentPage.value >= autoPlayStopPage.value
        ) {
          stopAutoPlay();
          showToastMessage(
            `${autoPlayStopPage.value}페이지에서 자동 넘김이 종료되었습니다.`,
          );
          return;
        }
        nextPage();
      }, autoPlayInterval.value * 1000);
    }
  }

  function startAutoPlay() {
    _startAutoPlayCore();
    const message =
      readingMode.value === "webtoon"
        ? `자동 스크롤이 시작되었습니다. (${autoPlayInterval.value}초 간격)`
        : `자동 넘김이 시작되었습니다. (${autoPlayInterval.value}초 간격)`;
    showToastMessage(message);
  }
  /**
   * 책을 바꾸는 동안은 bookId만 새 책이고 currentPage는 아직 이전 책 값이다.
   * 그 사이에 저장하면 새 책에 이전 책의 페이지가 적히므로 복원이 끝날 때까지 막는다
   */
  let pageRestored = true;

  async function updateCurrentPageInDb() {
    if (!pageRestored) return;
    if (bookId.value && currentPage.value) {
      await ipcRenderer.invoke("update-book-current-page", {
        bookId: bookId.value,
        currentPage: currentPage.value,
      });
    }
  }

  async function loadNextBook(
    explicitMode?: "next" | "random", // Optional parameter for explicit mode
  ) {
    if (!bookId.value) return;

    // Determine the mode to use: explicitMode if provided, otherwise autoNextBookMode.value
    const modeToUse = explicitMode || autoNextBookMode.value;

    const result = await ipcRenderer.invoke("get-next-book", {
      currentBookId: bookId.value,
      mode: modeToUse, // Use the determined mode
      filter: toRaw(filterParams.value),
    });

    if (result.success && result.nextBookId) {
      showToastMessage(
        `${modeToUse === "next" ? "다음" : "랜덤"} 책을 불러옵니다: ${
          result.nextBookTitle || ""
        }`,
      );
      await loadBook(result.nextBookId, filterParams.value ?? undefined);
    } else {
      showToastMessage("마지막 책입니다.");
      stopAutoPlay();
    }
  }

  async function loadPrevBook() {
    if (!bookId.value) return;

    const result = await ipcRenderer.invoke("get-prev-book", {
      currentBookId: bookId.value,
      filter: toRaw(filterParams.value),
    });

    if (result.success && result.prevBookId) {
      showToastMessage(`이전 책을 불러옵니다: ${result.prevBookTitle || ""}`);
      await loadBook(result.prevBookId, filterParams.value ?? undefined);
    } else {
      showToastMessage("첫 번째 책입니다.");
      stopAutoPlay();
    }
  }

  async function loadNextBookInSeries() {
    if (!bookId.value) return;

    const result = await ipcRenderer.invoke(
      "get-next-book-in-series",
      bookId.value,
    );

    if (result.success && result.data) {
      showToastMessage(
        `시리즈 다음 권을 불러옵니다: ${result.data.title || ""}`,
      );
      await loadBook(result.data.id, filterParams.value ?? undefined);
    } else {
      showToastMessage("시리즈의 마지막 권입니다.");
    }
  }

  async function loadPrevBookInSeries() {
    if (!bookId.value) return;

    const result = await ipcRenderer.invoke(
      "get-previous-book-in-series",
      bookId.value,
    );

    if (result.success && result.data) {
      showToastMessage(
        `시리즈 이전 권을 불러옵니다: ${result.data.title || ""}`,
      );
      await loadBook(result.data.id, filterParams.value ?? undefined);
    } else {
      showToastMessage("시리즈의 첫 번째 권입니다.");
    }
  }

  function goToPage(page: number) {
    if (page < 1 || page > totalPages.value) return;

    let targetPage = page;
    if (viewerDoublePageView.value && readingMode.value !== "webtoon") {
      if (viewerShowCoverAlone.value) {
        // 표지(1p)를 제외한 나머지 페이지(2p~)는 짝수 페이지로 정렬
        if (targetPage > 1 && targetPage % 2 === 1) {
          targetPage -= 1;
        }
      } else {
        // 모든 페이지를 홀수 페이지로 정렬
        if (targetPage % 2 === 0) {
          targetPage -= 1;
        }
      }
    }

    currentPage.value = Math.max(1, targetPage);
    // 쿼리를 통째로 바꾸면 filter가 사라져 새로고침 뒤 목록 기준을 잃는다
    router.replace({
      query: {
        ...router.currentRoute.value.query,
        page: currentPage.value.toString(),
      },
    });

    if (readingMode.value === "webtoon") {
      webtoon.scrollToPage(currentPage.value);
    }
  }

  function nextPage() {
    const isDouble =
      viewerDoublePageView.value && readingMode.value !== "webtoon";
    let increment = isDouble ? 2 : 1;

    // 더블 페이지 + 표지 따로 보기 모드에서, 현재 표지(1p)에 있다면 다음은 2p로 이동
    if (isDouble && viewerShowCoverAlone.value && currentPage.value === 1) {
      increment = 1;
    }

    const newPage = currentPage.value + increment;

    // 마지막 장을 넘어가면 곧바로 다음 책이나 토스트로 간다.
    // 더블 페이지에서 goToPage(totalPages)로 한 번 더 보정하면 펼침 시작 페이지로
    // 다시 정렬돼 제자리로 돌아오고, 아래 분기에 영영 닿지 못한다
    if (newPage <= totalPages.value) {
      goToPage(newPage);
    } else if (isAutoNextBook.value && bookId.value !== null) {
      loadNextBook();
    } else {
      // 더 넘길 곳이 없는데 타이머를 두면 간격마다 같은 토스트만 반복된다
      if (isAutoPlay.value) _stopAutoPlayCore();
      showToastMessage("마지막 페이지입니다.");
    }
  }

  function prevPage() {
    const isDouble =
      viewerDoublePageView.value && readingMode.value !== "webtoon";
    let decrement = isDouble ? 2 : 1;

    // 더블 페이지 + 표지 따로 보기 모드에서, 현재 첫 펼침(2p)에 있다면 이전은 표지(1p)로 이동
    if (isDouble && viewerShowCoverAlone.value && currentPage.value === 2) {
      decrement = 1;
    }

    if (currentPage.value === 1) {
      showToastMessage("첫번째 페이지입니다.");
    }
    goToPage(Math.max(1, currentPage.value - decrement));
  }

  function setReadingMode(mode: "ltr" | "rtl" | "webtoon") {
    readingMode.value = mode;
    ipcRenderer.invoke("set-config", { key: "viewerReadingMode", value: mode });
    // When switching to webtoon, disable double page
    if (mode === "webtoon" && viewerDoublePageView.value) {
      viewerDoublePageView.value = false;
      showToastMessage("웹툰 모드에서는 더블 페이지가 비활성화됩니다.");
    }
  }

  function toggleAutoPlay() {
    if (isAutoPlay.value) {
      stopAutoPlay();
    } else {
      startAutoPlay();
    }
  }

  function setAutoPlayInterval(interval: number) {
    autoPlayInterval.value = interval;
    if (isAutoPlay.value) {
      // 자동 넘김이 실행중이면, 간격을 변경하여 다시 시작
      _startAutoPlayCore(); // 시작 토스트 없이 재시작
    }
    showToastMessage(`자동 넘김 간격: ${interval}초`);
    ipcRenderer.invoke("set-config", {
      key: "viewerAutoPlayInterval",
      value: interval,
    });
  }

  function startAutoPlayWithInterval(seconds: number) {
    autoPlayInterval.value = seconds; // 간격 설정
    if (!isAutoPlay.value) {
      startAutoPlay(); // 자동 넘김/스크롤이 시작되지 않은 상태였다면 시작 토스트와 함께 시작
    } else {
      _startAutoPlayCore(); // 이미 실행 중이었다면 시작 토스트 없이 재시작
      const message =
        readingMode.value === "webtoon"
          ? `자동 스크롤 간격: ${seconds}초`
          : `자동 넘김 간격: ${seconds}초`;
      showToastMessage(message);
    }
  }

  function toggleAutoNextBook() {
    isAutoNextBook.value = !isAutoNextBook.value;
    const status = isAutoNextBook.value ? "켜짐" : "꺼짐";
    showToastMessage(`다음 책 자동 넘김: ${status}`);
    ipcRenderer.invoke("set-config", {
      key: "viewerAutoNextBook",
      value: isAutoNextBook.value,
    });
  }

  function setNextBookMode(mode: "next" | "random") {
    autoNextBookMode.value = mode;
    const modeText = mode === "next" ? "다음 순서" : "랜덤";
    showToastMessage(`다음 책 넘김 모드: ${modeText}`);
    ipcRenderer.invoke("set-config", {
      key: "viewerAutoNextBookMode",
      value: mode,
    });
  }

  function toggleNextBookMode() {
    setNextBookMode(autoNextBookMode.value === "next" ? "random" : "next");
  }

  // 정렬 기준을 순환(added_at → title → ... → hitomi_id → added_at).
  // filterParams를 갱신하면 이후 loadNextBook/loadPrevBook이 새 기준을 따른다.
  function cycleSortBy() {
    if (!filterParams.value) return;
    const current = filterParams.value.sortBy;
    const next = nextSortBy(current, SORT_CYCLE);
    filterParams.value = {
      ...filterParams.value,
      sortBy: next,
    };
    showToastMessage(`정렬 기준: ${SORT_LABELS[next] ?? next}`);
  }

  // 정렬 순서(오름/내림차순)를 토글한다.
  function toggleSortOrder() {
    if (!filterParams.value) return;
    filterParams.value = {
      ...filterParams.value,
      sortOrder: toggledSortOrder(filterParams.value.sortOrder),
    };
    const orderText =
      filterParams.value.sortOrder === "asc" ? "오름차순" : "내림차순";
    showToastMessage(`정렬 순서: ${orderText}`);
  }

  // 읽기 방향(좌↔우)을 토글한다. 웹툰 모드에서는 좌/우 개념이 없으므로 무시.
  function toggleReadingDirection() {
    if (readingMode.value === "webtoon") return;
    const next = readingMode.value === "ltr" ? "rtl" : "ltr";
    setReadingMode(next);
    showToastMessage(`읽기 방향: ${next === "ltr" ? "좌→우" : "우→좌"}`);
  }

  // 자동 넘김 정지 페이지 설정
  function setAutoPlayStopPage(page: number | null) {
    autoPlayStopPage.value = page;
    ipcRenderer.invoke("set-config", {
      key: "viewerAutoPlayStopPage",
      value: page,
    });
  }

  // 자동 넘김 정지 토글 (on: 1페이지로 설정, off: null로 설정)
  function toggleAutoPlayStopPage() {
    const newValue = autoPlayStopPage.value === null ? 1 : null;
    setAutoPlayStopPage(newValue);
  }

  function setDoublePage(value: boolean) {
    if (readingMode.value === "webtoon" && value) {
      showToastMessage("웹툰 모드에서는 더블 페이지를 사용할 수 없습니다.");
      viewerDoublePageView.value = false;
      return;
    }
    viewerDoublePageView.value = value;
    showToastMessage(
      value ? "페이지 모드: 더블 페이지" : "페이지 모드: 싱글 페이지",
    );
    ipcRenderer.invoke("set-config", { key: "viewerDoublePageView", value });
    // Adjust current page to be the start of a spread
    goToPage(currentPage.value);
  }

  function setShowCoverAlone(value: boolean) {
    viewerShowCoverAlone.value = value;
    showToastMessage(`표지 따로 보기: ${value ? "켜짐" : "꺼짐"}`);
    ipcRenderer.invoke("set-config", { key: "viewerShowCoverAlone", value });
    // Adjust current page to be the start of a spread
    goToPage(currentPage.value);
  }

  // 펼침 짝을 한 칸 밀거나 되돌린다. 더블 페이지에서만 의미가 있다
  function toggleShowCoverAlone() {
    if (!viewerDoublePageView.value || readingMode.value === "webtoon") {
      showToastMessage("더블 페이지 모드에서만 바꿀 수 있습니다.");
      return;
    }
    setShowCoverAlone(!viewerShowCoverAlone.value);
  }

  function setViewerAutoFitZoom(value: boolean) {
    viewerAutoFitZoom.value = value;
    const status = value ? "켜짐" : "꺼짐";
    showToastMessage(`자동 맞춤 확대: ${status}`);
    ipcRenderer.invoke("set-config", { key: "viewerAutoFitZoom", value });
  }

  function setViewerRestoreLastSession(value: boolean) {
    viewerRestoreLastSession.value = value;
    const status = value ? "켜짐" : "꺼짐";
    showToastMessage(`마지막 세션 복원: ${status}`);
    ipcRenderer.invoke("set-config", {
      key: "viewerRestoreLastSession",
      value,
    });
  }

  // 페이지 번호 오버레이 표시/숨김 토글 (영구 저장)
  function toggleHidePageNumber() {
    hidePageNumber.value = !hidePageNumber.value;
    ipcRenderer.invoke("set-config", {
      key: "viewerHidePageNumber",
      value: hidePageNumber.value,
    });
  }

  function zoomIn() {
    const newZoom = Math.min(500, zoomLevel.value + 10);
    zoomLevel.value = newZoom;
    showToastMessage(`확대: ${newZoom}%`);
  }

  function zoomOut() {
    const newZoom = Math.max(10, zoomLevel.value - 10);
    zoomLevel.value = newZoom;
    showToastMessage(`축소: ${newZoom}%`);
  }

  function resetZoom() {
    zoomLevel.value = 100;
    panX.value = 0;
    panY.value = 0;
    showToastMessage("확대/축소 초기화");
  }

  function setZoom(level: number) {
    zoomLevel.value = Math.max(10, Math.min(500, level));
  }

  function setPan(x: number, y: number) {
    panX.value = x;
    panY.value = y;
  }

  async function cleanup() {
    _stopAutoPlayCore();
    // 뷰어 종료 전 현재 페이지 즉시 저장
    await updateCurrentPageInDb();
    // 웹툰 태그로 인한 자동 전환이었다면 원래 설정 복원
    restoreReadingMode();
    bookId.value = null;
    gallery.value = null;
    galleryId.value = null;
    gallerySource.value = null;
    pageSizes.value = [];
    bookTitle.value = null;
    pagePaths.value = [];
    currentPage.value = 1;
    totalPages.value = 0;
    readingMode.value = "ltr";
    loading.value = false;
    error.value = null;
    isAutoPlay.value = false;
    isAutoNextBook.value = false;
    autoNextBookMode.value = "next";
    is_favorite.value = false; // 즐겨찾기 상태 초기화
    viewerDoublePageView.value = false;
    viewerShowCoverAlone.value = true;
    zoomLevel.value = 100; // 줌 레벨 초기화
    panX.value = 0; // 팬 X 초기화
    panY.value = 0; // 팬 Y 초기화
    if (toastTimeoutId.value) {
      clearTimeout(toastTimeoutId.value);
    }
    showToast.value = false;
    toastMessage.value = "";
    webtoon.clearImages();
  }

  // 자동 전환된 읽기 모드 복원
  function restoreReadingMode() {
    if (wasAutoSwitched.value && originalReadingMode.value !== null) {
      readingMode.value = originalReadingMode.value;
      ipcRenderer.invoke("set-config", {
        key: "viewerReadingMode",
        value: originalReadingMode.value,
      });
      if (doublePageBeforeAutoSwitch) {
        viewerDoublePageView.value = true;
      }
      wasAutoSwitched.value = false;
      originalReadingMode.value = null;
      doublePageBeforeAutoSwitch = false;
    }
  }

  async function loadViewerSettings() {
    const config = await ipcRenderer.invoke("get-config");
    if (config.viewerAutoPlayInterval !== undefined) {
      autoPlayInterval.value = config.viewerAutoPlayInterval as number;
    }
    if (config.viewerAutoNextBook !== undefined) {
      isAutoNextBook.value = config.viewerAutoNextBook as boolean;
    }
    if (config.viewerAutoNextBookMode !== undefined) {
      autoNextBookMode.value = config.viewerAutoNextBookMode as
        "next" | "random";
    }
    if (config.viewerAutoPlayStopPage !== undefined) {
      autoPlayStopPage.value = config.viewerAutoPlayStopPage as number | null;
    }
    if (config.viewerRestoreLastSession !== undefined) {
      viewerRestoreLastSession.value =
        config.viewerRestoreLastSession as boolean;
    }
    if (config.viewerAutoFitZoom !== undefined) {
      viewerAutoFitZoom.value = config.viewerAutoFitZoom as boolean;
    }
    if (config.viewerDoublePageView !== undefined) {
      viewerDoublePageView.value = config.viewerDoublePageView as boolean;
    }
    if (config.viewerShowCoverAlone !== undefined) {
      viewerShowCoverAlone.value = config.viewerShowCoverAlone as boolean;
    }
    if (config.viewerReadingMode !== undefined) {
      readingMode.value = config.viewerReadingMode as "ltr" | "rtl" | "webtoon";
    }
    if (config.viewerHideNavigationOverlay !== undefined) {
      viewerHideNavigationOverlay.value =
        config.viewerHideNavigationOverlay as boolean;
    }
    if (config.viewerHidePageNumber !== undefined) {
      hidePageNumber.value = config.viewerHidePageNumber as boolean;
    }
    if (config.viewerHideToast !== undefined) {
      viewerHideToast.value = config.viewerHideToast as boolean;
    }
  }

  /** 웹툰 태그가 붙은 작품이면 웹툰 모드로 바꾼다. 원래 모드는 나갈 때 되돌린다 */
  function switchToWebtoonIfTagged(tagNames: string[]) {
    const hasWebtoonTag = tagNames.some((name) => {
      const lowered = name.toLowerCase();
      return lowered === "webtoon" || lowered === "웹툰";
    });
    if (!hasWebtoonTag || readingMode.value === "webtoon") return;

    originalReadingMode.value = readingMode.value;
    wasAutoSwitched.value = true;
    readingMode.value = "webtoon";
    // 웹툰 모드에서는 더블 페이지 비활성화. 원래 모드로 돌아갈 때 같이 되돌린다
    doublePageBeforeAutoSwitch = viewerDoublePageView.value;
    if (viewerDoublePageView.value) {
      viewerDoublePageView.value = false;
    }
  }

  /** 받지 않은 히토미 갤러리를 연다. 주소는 부르는 쪽(라우트)이 이미 맞춰 둔다 */
  function loadGallery(_galleryId: number) {
    return openRemoteGallery(_galleryId, "hitomi", async () => {
      const [details, sizes] = await Promise.all([
        ipcRenderer.invoke("get-gallery-details", _galleryId),
        ipcRenderer.invoke("get-gallery-page-sizes", _galleryId),
      ]);
      if (!details.success || !details.data) {
        throw new Error(details.error || "갤러리 정보를 가져오지 못했습니다.");
      }
      return {
        dto: details.data,
        // 크기를 못 받아도 볼 수는 있다. 자리 높이만 어림값이 된다
        sizes: sizes.success ? (sizes.data ?? []) : [],
        urls: remotePageUrls(_galleryId, details.data.pageCount),
      };
    });
  }

  /**
   * 히토미에 없는 EX 갤러리를 연다. EX는 페이지 크기를 미리 주지 않아
   * 웹툰 모드는 로컬 책처럼 2:3 자리로 시작한다
   */
  function loadEhGallery(gid: number, token: string) {
    return openRemoteGallery(gid, "ehentai", async () => {
      const details = await ipcRenderer.invoke("get-ehentai-gallery", {
        gid,
        token,
      });
      if (!details.success || !details.data) {
        throw new Error(details.error || "갤러리 정보를 가져오지 못했습니다.");
      }
      return {
        dto: details.data,
        sizes: [],
        urls: ehRemotePageUrls(gid, details.data.pageCount),
      };
    });
  }

  async function openRemoteGallery(
    _galleryId: number,
    source: "hitomi" | "ehentai",
    fetchGallery: () => Promise<{
      dto: GalleryDto;
      sizes: { width: number; height: number }[];
      urls: string[];
    }>,
  ) {
    if (
      galleryId.value === _galleryId &&
      gallerySource.value === source &&
      pagePaths.value.length > 0
    ) {
      return;
    }

    // 책에서 넘어왔으면 그 책의 읽던 위치를 먼저 저장한다
    await updateCurrentPageInDb();
    restoreReadingMode();

    const wasAutoPlaying = isAutoPlay.value;
    _stopAutoPlayCore();

    loading.value = true;
    error.value = null;
    bookId.value = null;
    filterParams.value = null;
    is_favorite.value = false;
    gallery.value = null;
    galleryId.value = _galleryId;
    gallerySource.value = source;
    pageSizes.value = [];
    pagePaths.value = [];
    totalPages.value = 0;
    currentPage.value = 1;

    // 응답을 기다리는 사이 다른 작품을 열었으면 그 응답은 버린다
    const isStale = () =>
      galleryId.value !== _galleryId || gallerySource.value !== source;

    try {
      const { dto, sizes, urls } = await fetchGallery();
      if (isStale()) return;

      gallery.value = dto;
      pageSizes.value = sizes;
      pagePaths.value = urls;
      totalPages.value = pagePaths.value.length;
      bookTitle.value = dto.title.display;

      switchToWebtoonIfTagged(dto.tags.map((tag) => tag.name));
    } catch (e) {
      if (isStale()) return;
      error.value = (e as Error).message || "Failed to load gallery.";
      log.error(error.value);
      showToastMessage(
        `작품을 불러오는 데 실패했습니다: ${error.value!}`,
        5000,
      );
    } finally {
      if (!isStale()) {
        loading.value = false;
        if (wasAutoPlaying) {
          _startAutoPlayCore();
        }
      }
    }
  }

  async function loadBook(_bookId: number, _filterParams?: FilterParams) {
    if (bookId.value === _bookId && pagePaths.value.length > 0) {
      return;
    }

    // 다른 책으로 전환 시 이전 책의 현재 페이지를 즉시 저장
    if (bookId.value !== null && bookId.value !== _bookId) {
      await updateCurrentPageInDb();
    }

    // 다른 책으로 전환 시 이전 책의 자동 전환 상태 초기화
    if (bookId.value !== _bookId) {
      restoreReadingMode();
    }

    const query: Record<string, string> = {};
    if (_filterParams) {
      query.filter = JSON.stringify(_filterParams);
    }
    router.replace({ path: `/viewer/${_bookId}`, query });

    const wasAutoPlaying = isAutoPlay.value; // 현재 자동 넘김 상태 저장
    _stopAutoPlayCore(); // 토스트 메시지 없이 자동 넘김 중지

    loading.value = true;
    error.value = null;
    bookId.value = _bookId;
    pageRestored = false;
    gallery.value = null;
    galleryId.value = null;
    gallerySource.value = null;
    pageSizes.value = [];
    if (_filterParams) {
      filterParams.value = _filterParams;
    }

    // 응답을 기다리는 사이 다른 책을 열었으면 그 응답은 버린다
    const isStale = () => bookId.value !== _bookId;

    try {
      const pathResult = await ipcRenderer.invoke(
        "get-book-page-paths",
        _bookId,
      );
      if (isStale()) return;
      if (pathResult.success && pathResult.data) {
        pagePaths.value = pathResult.data.map((p) => toMediaUrl(p));
        totalPages.value = pagePaths.value.length;
        // 웹툰 스크롤 영역은 책이 바뀌어도 그대로라 이전 책의 위치가 남는다
        webtoon.scrollToTop();
        bookTitle.value = pathResult.title || null;
        is_favorite.value = !!pathResult.is_favorite; // 즐겨찾기 상태 업데이트
      } else {
        throw new Error(pathResult.error);
      }

      // 웹툰 태그가 있는지 확인하고 자동 전환
      const bookData = await getBook(_bookId);
      if (isStale()) return;
      if (bookData) {
        switchToWebtoonIfTagged((bookData.tags || []).map((tag) => tag.name));
      }

      let savedPage = 1;
      if (viewerRestoreLastSession.value) {
        const pageResult = await ipcRenderer.invoke(
          "get-book-current-page",
          _bookId,
        );
        if (isStale()) return;
        if (pageResult.success && pageResult.currentPage) {
          savedPage = pageResult.currentPage;
        }
      }
      // 저장된 값이 쪽수를 넘으면 goToPage가 무시해 이전 책 페이지가 남는다
      currentPage.value = 1;
      if (savedPage > 1) {
        goToPage(Math.min(savedPage, totalPages.value));
      }
      pageRestored = true;
      // 책 로드 후 현재 페이지를 DB에 업데이트하여 마지막 읽은 날짜를 갱신
      await updateCurrentPageInDb();
    } catch (e) {
      if (isStale()) return;
      error.value = (e as Error).message || "Failed to load book.";
      log.error(error.value);
      showToastMessage(`책을 불러오는 데 실패했습니다: ${error.value!}`, 5000);
    } finally {
      if (!isStale()) loading.value = false;
      if (wasAutoPlaying) {
        _startAutoPlayCore(); // 이전에 자동 넘김 중이었다면 다시 시작 (토스트 메시지 없이)
      }
    }
  }

  async function toggleFavorite() {
    if (bookId.value === null) return;

    const newFavoriteStatus = !is_favorite.value; // 토글될 새로운 상태
    const result = await ipcRenderer.invoke("toggle-book-favorite", {
      bookId: bookId.value,
      isFavorite: newFavoriteStatus,
    });
    if (result.success) {
      is_favorite.value = !!result.is_favorite; // 메인 프로세스에서 반환된 실제 상태로 UI 업데이트
      showToastMessage(
        `이 책이 ${newFavoriteStatus ? "즐겨찾기에 추가" : "즐겨찾기에서 제거"}되었습니다.`, // newFavoriteStatus 사용
      );
    } else {
      showToastMessage(
        `즐겨찾기 상태 변경에 실패했습니다: ${String(result.error)}`,
        5000,
      );
    }
  }

  watchDebounced(
    currentPage,
    () => {
      updateCurrentPageInDb();
    },
    { debounce: 500 },
  );

  watch(bookTitle, (newTitle) => {
    if (newTitle) {
      setWindowTitle(newTitle);
    } else {
      setWindowTitle("동인메뉴판");
    }
  });

  watch(currentPage, () => {
    if (isAutoPlay.value) {
      _startAutoPlayCore();
    }
    // 페이지 변경 시 줌 레벨 및 팬 위치 초기화 (웹툰 모드 제외)
    if (readingMode.value !== "webtoon") {
      zoomLevel.value = 100;
      panX.value = 0;
      panY.value = 0;
    }
  });

  return {
    bookId,
    filterParams,
    gallery,
    galleryId,
    pageRatio,
    leftPage,
    rightPage,
    loadGallery,
    loadEhGallery,
    bookTitle,
    pagePaths,
    currentPage,
    totalPages,
    readingMode,
    loading,
    error,
    currentImageUrl,
    isAutoPlay,
    autoPlayInterval,
    webtoon,
    isAutoNextBook,
    autoNextBookMode,
    autoPlayStopPage,
    loadBook,
    nextPage,
    prevPage,
    goToPage,
    setReadingMode,
    toggleAutoPlay,
    setAutoPlayInterval,
    startAutoPlayWithInterval,
    stopAutoPlay,
    toggleAutoNextBook,
    setNextBookMode,
    toggleNextBookMode,
    cycleSortBy,
    toggleSortOrder,
    toggleReadingDirection,
    setAutoPlayStopPage,
    toggleAutoPlayStopPage,
    loadNextBook,
    loadPrevBook,
    loadNextBookInSeries,
    loadPrevBookInSeries,
    cleanup,
    loadViewerSettings,
    viewerRestoreLastSession,
    viewerAutoFitZoom,
    is_favorite,
    toggleFavorite,
    viewerDoublePageView,
    viewerShowCoverAlone,
    leftPageUrl,
    rightPageUrl,
    setDoublePage,
    setShowCoverAlone,
    toggleShowCoverAlone,
    setViewerAutoFitZoom,
    setViewerRestoreLastSession,
    toggleHidePageNumber,
    showToast,
    toastMessage,
    showToastMessage,
    zoomLevel,
    panX,
    panY,
    zoomIn,
    zoomOut,
    resetZoom,
    setZoom,
    setPan,
    viewerHideNavigationOverlay,
    hidePageNumber,
    viewerHideToast,
  };
});
