<script setup lang="ts">
import { invalidateAfterBookDelete } from "@/lib/bookQueries";
import {
  addBookHistory,
  isNewWindow as apiIsNewWindow,
  closeCurrentWindow,
  deleteBook,
  getBook,
  ipcRenderer,
  openWithExternalProgram,
} from "@/api";
import PageImage from "@/components/common/PageImage.vue";
import BookInfoDialog from "@/components/feature/BookInfoDialog.vue";
import ViewerGalleryDownload from "@/components/feature/viewer/ViewerGalleryDownload.vue";
import ViewerHelpDialog from "@/components/feature/viewer/ViewerHelpDialog.vue";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useKeybindings } from "@/composables/useKeybindings";
import { usePermanentDelete } from "@/composables/usePermanentDelete";
import { useWakeLock } from "@/composables/useWakeLock";
import { useWindowEvent } from "@/composables/useWindowEvent";
import { readLastInterval, writeLastInterval } from "@/lib/autoPlayPrefs";
import { pagesToPreload } from "@/lib/remotePage";
import { IS_REMOTE } from "@/lib/runtime";
import { hasOpenDialog } from "@/lib/utils";
import { classifyTap } from "@/lib/viewerTouch";
import { useUiStore } from "@/store/uiStore";
import { useViewerStore } from "@/store/viewerStore";
import { Icon } from "@iconify/vue";
import { useQuery, useQueryClient } from "@tanstack/vue-query";
import { useThrottleFn } from "@vueuse/core";
import { storeToRefs } from "pinia";
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import { toast } from "vue-sonner";

const route = useRoute();
const router = useRouter();
const store = useViewerStore();
const uiStore = useUiStore();
const queryClient = useQueryClient();

const isNewWindow = ref(false);
const isMaximized = ref(false);

// 새 창 모드용 윈도우 제어 (모두 이 창 자신을 대상으로 동작해야 함)
const minimizeWindow = () => ipcRenderer.send("minimize-window");
const maximizeToggleWindow = () => ipcRenderer.send("maximize-toggle-window");

// 히스토리 추가 대기 상태 (페이지를 실제로 봤을 때만 기록하기 위함)
const pendingHistoryBookId = ref<number | null>(null);

const {
  bookId,
  gallery,
  galleryId,
  leftPage,
  rightPage,
  currentPage,
  totalPages,
  currentImageUrl,
  loading,
  error,
  readingMode,
  pagePaths,
  bookTitle,
  isAutoPlay,
  autoPlayInterval,
  isAutoNextBook,
  autoNextBookMode,
  autoPlayStopPage,
  viewerAutoFitZoom,
  is_favorite,
  viewerDoublePageView,
  viewerShowCoverAlone,
  leftPageUrl,
  rightPageUrl,
  showToast,
  toastMessage,
  images,
  zoomLevel,
  panX,
  panY,
  viewerHideNavigationOverlay,
  hidePageNumber,
  viewerHideToast,
} = storeToRefs(store);

const { screenRotation } = storeToRefs(uiStore);

/** 받지 않은 갤러리를 보는 중인지. 책 전용 버튼을 감추는 데 쓴다 */
const isGallery = computed(() => galleryId.value !== null);

/** 원격 페이지는 네트워크가 돌아오면 다시 받아야 하므로 계속 재시도한다 */
const pageRetries = computed(() => (isGallery.value ? Infinity : 0));

/** 크기를 모르는 페이지의 자리 비율(가로/세로) */
const PLACEHOLDER_RATIO = 2 / 3;
const ratioOf = (pageNum: number | null) =>
  store.pageRatio(pageNum) ?? PLACEHOLDER_RATIO;

const { data: book } = useQuery({
  queryKey: [bookId, is_favorite],
  enabled: () => !!bookId.value,
  queryFn: () => getBook(bookId.value!),
});

// 시리즈 총 권수 조회
const { data: seriesBooks } = useQuery({
  queryKey: computed(() => ["seriesBooks", book.value?.series_collection_id]),
  enabled: computed(() => !!book.value?.series_collection_id),
  queryFn: async () => {
    if (!book.value?.series_collection_id) return [];
    const result = await ipcRenderer.invoke(
      "get-series-books",
      book.value.series_collection_id,
    );
    return result.success ? result.data || [] : [];
  },
});

const seriesTotalCount = computed(() => seriesBooks.value?.length || 0);

// 시리즈 내에서의 실제 순서 (1부터 시작)
const seriesCurrentIndex = computed(() => {
  if (!book.value?.series_collection_id || !seriesBooks.value) return null;
  const sortedBooks = [...seriesBooks.value].sort(
    (a, b) => (a.series_order_index || 0) - (b.series_order_index || 0),
  );
  const currentIndex = sortedBooks.findIndex((b) => b.id === book.value?.id);
  return currentIndex >= 0 ? currentIndex + 1 : null;
});

const imageClasses = computed(() => {
  if (viewerAutoFitZoom.value) {
    return "w-full h-full object-contain";
  } else {
    return "max-w-full max-h-full object-contain";
  }
});

const doublePageImageClasses = computed(() => {
  if (viewerAutoFitZoom.value && currentPage.value === 1) {
    return "h-full object-contain";
  } else if (viewerAutoFitZoom.value) {
    return "max-w-1/2 h-full object-contain";
  } else {
    return "max-w-1/2 max-h-full object-contain";
  }
});

const imageStyle = computed(() => {
  if (readingMode.value === "webtoon") return {};

  let cursor = "default";
  if (!showCursor.value) {
    cursor = "none";
  } else if (zoomLevel.value > 100) {
    cursor = isDragging.value ? "grabbing" : "grab";
  }

  return {
    transform: `scale(${zoomLevel.value / 100}) translate(${panX.value}px, ${panY.value}px)`,
    cursor,
  };
});

// 화면 회전 스타일 계산
const rotationStyle = computed(() => {
  const rotation = screenRotation.value;
  if (rotation === 0) return {};

  if (rotation === 90 || rotation === 270) {
    // 90도/270도 회전 시 width/height 교체 필요
    return {
      transform: `rotate(${rotation}deg)`,
      transformOrigin: "center center",
      width: "100vh",
      height: "100vw",
      position: "fixed" as const,
      top: "50%",
      left: "50%",
      marginLeft: "-50vh",
      marginTop: "-50vw",
    };
  }

  // 180도 회전
  return {
    transform: "rotate(180deg)",
    transformOrigin: "center center",
  };
});

const viewerArea = ref<HTMLElement | null>(null);
const screenRef = ref<HTMLElement | null>(null);
const webtoonRef = ref<HTMLElement | null>(null);
const webtoonImageRef = ref<ComponentPublicInstance[] | null>(null);
const webtoonImages = computed(() =>
  (webtoonImageRef.value ?? []).map((image) => image.$el as HTMLElement),
);

const showCursor = ref(true);
const showControls = ref(true);
const openSetting = ref(false);
const isHelpOpen = ref(false);
const isDetailOpen = ref(false);
const isDeleteDialogOpen = ref(false);
const externalProgramPath = ref("");

// 영구 삭제 체크 상태 (모든 삭제 다이얼로그 공유, localStorage 유지)
const { permanentDelete } = usePermanentDelete();

// 이미지 드래그 상태
const isDragging = ref(false);
const dragStartX = ref(0);
const dragStartY = ref(0);
const dragStartPanX = ref(0);
const dragStartPanY = ref(0);

// 탭하면 Chrome이 호환용 mousemove를 함께 보내 컨트롤을 숨겨 버린다.
// 터치 입력이면 마우스 기준의 컨트롤 표시 로직을 건너뛴다.
const lastPointerType = ref("mouse");
useWindowEvent(
  "pointerdown",
  (e) => {
    lastPointerType.value = e.pointerType;
  },
  { capture: true },
);

// 삼성 인터넷은 터치 기기도 (hover: hover)로 알려서 탭한 넘김 영역에 호버가 남는다
const navOverlayHoverClass = computed(() =>
  viewerHideNavigationOverlay.value || lastPointerType.value === "touch"
    ? ""
    : "hover:opacity-100",
);

const handleTouchTap = (e: MouseEvent) => {
  const action = classifyTap({
    pointerType: lastPointerType.value,
    insideControls: !!(e.target as HTMLElement | null)?.closest(
      "[data-viewer-controls]",
    ),
    isAutoPlay: isAutoPlay.value,
    clientX: e.clientX,
    width: window.innerWidth,
    hasSideZones: readingMode.value !== "webtoon",
  });
  if (action === "stop-autoplay") {
    store.stopAutoPlay();
    e.stopPropagation();
    e.preventDefault();
  } else if (action === "toggle-controls") {
    showControls.value = !showControls.value;
  }
};

const AUTO_PLAY_CHIPS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

// 재생 중 탭은 멈춤으로 쓰이므로 컨트롤을 숨길 다른 방법이 없다. 시작할 때 숨긴다
const startAutoPlayFromBar = (seconds: number) => {
  store.startAutoPlayWithInterval(seconds);
  showControls.value = false;
};

const startAutoPlayFromChip = (seconds: number) => {
  writeLastInterval(localStorage, seconds);
  startAutoPlayFromBar(seconds);
};

const toggleAutoPlayFromBar = () => {
  if (isAutoPlay.value) {
    store.stopAutoPlay();
    return;
  }
  startAutoPlayFromBar(
    readLastInterval(localStorage) ?? autoPlayInterval.value,
  );
};

if (IS_REMOTE) useWakeLock(isAutoPlay);

let cursorHideTimer: ReturnType<typeof setTimeout> | null = null;
const handleMouseMove = (e: MouseEvent) => {
  if (lastPointerType.value === "touch") return;
  showCursor.value = true;
  if (cursorHideTimer !== null) {
    clearTimeout(cursorHideTimer);
  }
  cursorHideTimer = setTimeout(() => {
    showCursor.value = false;
  }, 3000);

  showControls.value = true;
  const mouseY = e.clientY;
  const threshold = Math.max(60, window.innerHeight * 0.15); // 상단/하단 15% 임계값 + 최소값 60px

  if (
    mouseY < threshold ||
    mouseY > window.innerHeight - threshold ||
    openSetting.value ||
    isHelpOpen.value
  ) {
    showControls.value = true;
    return;
  }
  showControls.value = false;
};

// 외부 프로그램으로 현재 페이지 열기
const openInExternalProgram = async () => {
  if (!book.value || !externalProgramPath.value) return;
  try {
    await openWithExternalProgram(book.value.id, currentPage.value - 1);
  } catch (error) {
    store.showToastMessage((error as Error).message);
  }
};

const handleDeleteBook = async () => {
  if (!bookId.value) return;

  try {
    const currentBookId = bookId.value;
    // 다음·이전 책 이동과 같은 기준을 쓴다. 주소의 filter는 뷰어 안에서 바꾼
    // 정렬을 모른다
    const filterParams = store.filterParams ?? parseRouteFilter();

    // 삭제 후에는 현재 책이 DB에 없어 정렬 기준점을 찾을 수 없으므로,
    // 다음 책을 삭제 전에 먼저 조회한다
    const result = await ipcRenderer.invoke("get-next-book", {
      currentBookId,
      mode: "next",
      filter: filterParams,
    });

    await deleteBook(currentBookId, { permanent: permanentDelete.value });

    // 라이브러리 목록 쿼리 무효화
    void invalidateAfterBookDelete(queryClient);

    // 다음 책이 있으면 이동, 없으면 뒤로 가기
    if (result.success && result.nextBookId) {
      await store.loadBook(result.nextBookId, filterParams);
    } else {
      if (isNewWindow.value) {
        closeCurrentWindow();
      } else {
        router.back();
      }
    }
  } catch (error) {
    console.error("책 삭제 중 오류 발생:", error);
    toast.error("책 삭제 실패", {
      description: (error as Error).message,
    });
  } finally {
    isDeleteDialogOpen.value = false;
  }
};

const handleWheel = (e: WheelEvent) => {
  // 다이얼로그가 열려 있으면 무시한다. window 리스너라 모달 위에서도 발동해
  // 모달 내용은 스크롤되면서 뒤 페이지까지 같이 넘어간다. 단축키(useKeybindings)와
  // 같은 가드를 써서 동작을 맞춘다.
  if (hasOpenDialog()) return;

  // Ctrl + 휠로 확대/축소 (모든 모드에서 동작)
  if (e.ctrlKey) {
    e.preventDefault();
    if (e.deltaY < 0) {
      store.zoomIn();
    } else if (e.deltaY > 0) {
      store.zoomOut();
    }
    return;
  }

  // 웹툰 모드에서는 기본 스크롤 유지
  if (readingMode.value === "webtoon") return;

  // 기본 휠 동작: 페이지 이동 (웹툰 모드 제외)
  if (e.deltaY > 0) {
    store.nextPage();
  } else if (e.deltaY < 0) {
    store.prevPage();
  }
};

// 슬라이더를 마우스로 움직이면 손잡이에 포커스가 남는다. 그대로 두면 방향키를
// 슬라이더와 뷰어 단축키가 둘 다 처리해 두 쪽씩 넘어가거나 제자리에 머문다
const releaseSliderFocus = () => {
  (document.activeElement as HTMLElement | null)?.blur();
};

const handleMouseUp = (e: MouseEvent) => {
  if (e.button === 1) {
    // 휠 클릭
    ipcRenderer.send("fullscreen-toggle-window");
  }
  // 드래그 종료
  if (e.button === 0) {
    isDragging.value = false;
  }
};

// 확대한 이미지를 좌우 넘김 영역 위에서 끌었다 놓으면 브라우저가 그 영역에
// click을 보낸다. 끌었는지 기억해 두었다가 그 click은 넘김으로 치지 않는다
let draggedSinceMouseDown = false;
const DRAG_CLICK_THRESHOLD = 5;

const turnPageFromZone = (side: "left" | "right") => {
  if (draggedSinceMouseDown) return;
  const forward = (side === "right") !== (readingMode.value === "rtl");
  if (forward) store.nextPage();
  else store.prevPage();
};

const handleMouseDown = (e: MouseEvent) => {
  if (e.button === 0) draggedSinceMouseDown = false;
  // 이미지가 확대되어 있고, 왼쪽 클릭인 경우에만 드래그 시작
  if (e.button === 0 && zoomLevel.value > 100) {
    e.preventDefault();
    isDragging.value = true;
    dragStartX.value = e.clientX;
    dragStartY.value = e.clientY;
    dragStartPanX.value = panX.value;
    dragStartPanY.value = panY.value;
  }
};

const handleMouseMoveForDrag = (e: MouseEvent) => {
  if (!isDragging.value) return;

  const deltaX = e.clientX - dragStartX.value;
  const deltaY = e.clientY - dragStartY.value;
  if (Math.abs(deltaX) + Math.abs(deltaY) > DRAG_CLICK_THRESHOLD) {
    draggedSinceMouseDown = true;
  }

  if (readingMode.value === "webtoon" && webtoonRef.value) {
    // 웹툰 모드: 스크롤 위치 조정
    webtoonRef.value.scrollLeft = webtoonRef.value.scrollLeft - deltaX;
    webtoonRef.value.scrollTop = webtoonRef.value.scrollTop - deltaY;
    dragStartX.value = e.clientX;
    dragStartY.value = e.clientY;
  } else {
    // 일반 모드: transform 패닝
    store.setPan(dragStartPanX.value + deltaX, dragStartPanY.value + deltaY);
  }
};

// 웹툰 모드 스크롤 위치 추적 및 페이지 업데이트
const handleScroll = useThrottleFn(
  () => {
    if (readingMode.value !== "webtoon" || !webtoonRef.value) return;

    const scrollTop = webtoonRef.value.scrollTop;
    const images = webtoonImages.value;
    let newCurrentPage = 1;

    // 컨테이너에 걸린 zoom은 scrollTop에는 반영되지만 offsetTop에는 반영되지
    // 않는다. 환산하지 않고 비교하면 확대 시 엉뚱한 페이지가 잡히고, 그 값에서
    // 다음 페이지 이동이 시작돼 키보드로 넘길수록 점점 튄다.
    const imageSpaceScrollTop = scrollTop / (zoomLevel.value / 100);

    for (const img of images) {
      if (
        img.offsetTop <= imageSpaceScrollTop + 10 &&
        img.offsetTop + img.offsetHeight > imageSpaceScrollTop
      ) {
        newCurrentPage = Number(img.getAttribute("data-page-num"));
        break;
      }
    }

    // Edge case: if scrolled to the very bottom, ensure last page is shown
    if (
      scrollTop + webtoonRef.value.clientHeight >=
      webtoonRef.value.scrollHeight - 5
    ) {
      // -5 for a small buffer
      newCurrentPage = totalPages.value;
    }

    if (store.currentPage !== newCurrentPage) {
      store.currentPage = newCurrentPage;
    }
  },
  500,
  true,
);

watch(webtoonImages, (elements) => {
  images.value = elements;
});

/** 페이지 모드에서 미리 받아 두는 장 수 */
const PRELOAD_AHEAD = 3;
// 참조를 놓으면 받던 요청이 버려질 수 있어 다음 갱신까지 들고 있는다
const preloadedPages: HTMLImageElement[] = [];

// 로컬 책은 디스크에서 바로 읽으므로 원격일 때만 미리 받는다. 웹툰 모드는
// 화면 근처 이미지를 브라우저가 알아서 받는다
watch(
  [currentPage, pagePaths, readingMode, viewerDoublePageView, galleryId],
  () => {
    preloadedPages.length = 0;
    if (galleryId.value === null || readingMode.value === "webtoon") return;

    const ahead = viewerDoublePageView.value
      ? PRELOAD_AHEAD * 2
      : PRELOAD_AHEAD;
    for (const page of pagesToPreload(
      currentPage.value,
      totalPages.value,
      ahead,
    )) {
      const image = new Image();
      image.src = pagePaths.value[page - 1];
      preloadedPages.push(image);
    }
  },
);

// bookId 변경 감지 (책이 로드될 때)
watch(bookId, (newBookId) => {
  if (newBookId) {
    // 히스토리 추가를 대기 상태로 설정 (페이지를 실제로 볼 때까지)
    pendingHistoryBookId.value = newBookId;
  }
});

// currentPage 변경 감지 (실제로 페이지를 봤을 때)
watch(currentPage, () => {
  if (pendingHistoryBookId.value) {
    // 페이지를 봤으므로 히스토리 기록
    addBookHistory(pendingHistoryBookId.value);
    pendingHistoryBookId.value = null; // 한 번만 호출되도록 초기화
  }
});

const handleWindowMaximized = (
  _event: Electron.IpcRendererEvent,
  maximized: boolean,
) => {
  isMaximized.value = maximized;
};

const parseRouteFilter = () => {
  const filter = route.query.filter;
  if (!filter || typeof filter !== "string") return undefined;
  try {
    return JSON.parse(filter);
  } catch (e) {
    console.error("Failed to parse filter from route", e);
    return undefined;
  }
};

// 상세정보 창의 연관 작품에서 "읽기"를 누르면 뷰어 안에서 다른 책 주소로 옮겨
// 온다. 이 컴포넌트는 그대로 남아 onMounted가 다시 돌지 않으므로 여기서 읽는다.
// 스토어가 책을 바꾸며 주소를 맞출 때는 이미 같은 책이라 건너뛴다
watch(
  () => route.params.id,
  (id) => {
    const nextBookId = Number(id);
    if (route.name !== "Viewer" || !nextBookId) return;
    if (nextBookId === bookId.value) return;
    store.loadBook(nextBookId, parseRouteFilter());
  },
);

// 책의 연관 작품에서 "바로보기"를 누르면 같은 컴포넌트가 갤러리 주소로 옮겨 온다
watch(
  () => route.params.galleryId,
  (id) => {
    const nextGalleryId = Number(id);
    if (route.name !== "GalleryViewer" || !nextGalleryId) return;
    store.loadGallery(nextGalleryId);
  },
);

onMounted(async () => {
  isNewWindow.value = await apiIsNewWindow();
  // 새 창 모드일 때 최대화 상태 동기화
  isMaximized.value = await ipcRenderer.invoke("get-window-maximized-state");
  ipcRenderer.on("window-maximized", handleWindowMaximized);
  store.loadViewerSettings();
  const bookId = Number(route.params.id);
  const filterParams = parseRouteFilter();

  if (route.name === "GalleryViewer") {
    const remoteGalleryId = Number(route.params.galleryId);
    if (remoteGalleryId) store.loadGallery(remoteGalleryId);
  } else if (bookId) {
    store.loadBook(bookId, filterParams);
    // 초기 로드 시에도 대기 상태로 설정 (페이지가 로드되면 자동으로 기록됨)
    pendingHistoryBookId.value = bookId;
  }

  // 뷰어 진입 시 전체 화면 설정 확인
  const config = await ipcRenderer.invoke("get-config");
  if (config.viewerOpenInFullscreen === true) {
    ipcRenderer.send("set-fullscreen-window", true);
  }
  externalProgramPath.value = (config.externalImageViewerPath as string) || "";

  // 뷰어 진입 시 초기 타이머 설정 (마우스 움직임 없으면 3초 후 컨트롤 숨김)
  cursorHideTimer = setTimeout(() => {
    showCursor.value = false;
    showControls.value = false;
  }, 3000);
});

// webtoonRef 변경 시 store에 동기화
watch(
  webtoonRef,
  (newRef) => {
    store.webtoonScrollRef = newRef;
    // 방향키 스크롤은 포커스가 있는 스크롤 영역에만 듣는다. 포커스가 body에
    // 남아 있으면 한 번 클릭하기 전까지 키가 아무 일도 하지 않는다
    newRef?.focus({ preventScroll: true });
  },
  { immediate: true, flush: "post" },
);

onUnmounted(() => {
  store.cleanup();
  store.webtoonScrollRef = null; // ref 제거
  ipcRenderer.send("set-fullscreen-window", false);
  ipcRenderer.off("window-maximized", handleWindowMaximized);
  if (cursorHideTimer !== null) {
    clearTimeout(cursorHideTimer);
  }
});

useWindowEvent("mousemove", (e) => {
  handleMouseMove(e);
  handleMouseMoveForDrag(e);
});
useWindowEvent("wheel", useThrottleFn(handleWheel, 100, true));
useWindowEvent("mouseup", handleMouseUp);
useWindowEvent("mousedown", handleMouseDown);

// 뷰어 단축키 등록
useKeybindings(
  "viewer",
  {
    "viewer:fullscreen": () => {
      ipcRenderer.send("fullscreen-toggle-window");
    },
    "viewer:escape": () => {
      // hasOpenDialog() 가드는 composable에서 처리
      if (isNewWindow.value) {
        closeCurrentWindow();
      } else {
        router.back();
      }
    },
    "viewer:delete-book": () => {
      if (!bookId.value) return;
      isDeleteDialogOpen.value = true;
    },
    "viewer:toggle-favorite": () => {
      store.toggleFavorite();
    },
    "viewer:cycle-sort": () => {
      store.cycleSortBy();
    },
    "viewer:toggle-sort-order": () => {
      store.toggleSortOrder();
    },
    "viewer:toggle-page-overlay": () => {
      store.toggleHidePageNumber();
    },
    "viewer:single-page": () => {
      store.setDoublePage(false);
    },
    "viewer:double-page": () => {
      store.setDoublePage(true);
    },
    "viewer:toggle-cover-alone": () => {
      store.toggleShowCoverAlone();
    },
    "viewer:toggle-reading-direction": () => {
      store.toggleReadingDirection();
    },
    "viewer:maximize-toggle": () => {
      ipcRenderer.send("maximize-toggle-window");
    },
    "viewer:random-book": () => {
      store.loadNextBook("random");
    },
    "viewer:toggle-auto-next": () => {
      store.toggleAutoNextBook();
    },
    "viewer:toggle-next-book-mode": () => {
      store.toggleNextBookMode();
    },
    "viewer:zoom-in": () => {
      store.zoomIn();
    },
    "viewer:zoom-out": () => {
      store.zoomOut();
    },
    "viewer:zoom-reset": (e) => {
      if (e.ctrlKey) return; // Ctrl+0은 auto-flip-stop
      store.resetZoom();
    },
    "viewer:auto-flip-1": () => {
      store.startAutoPlayWithInterval(1);
    },
    "viewer:auto-flip-2": () => {
      store.startAutoPlayWithInterval(2);
    },
    "viewer:auto-flip-3": () => {
      store.startAutoPlayWithInterval(3);
    },
    "viewer:auto-flip-4": () => {
      store.startAutoPlayWithInterval(4);
    },
    "viewer:auto-flip-5": () => {
      store.startAutoPlayWithInterval(5);
    },
    "viewer:auto-flip-6": () => {
      store.startAutoPlayWithInterval(6);
    },
    "viewer:auto-flip-7": () => {
      store.startAutoPlayWithInterval(7);
    },
    "viewer:auto-flip-8": () => {
      store.startAutoPlayWithInterval(8);
    },
    "viewer:auto-flip-9": () => {
      store.startAutoPlayWithInterval(9);
    },
    "viewer:auto-flip-stop": () => {
      store.stopAutoPlay();
    },
    "viewer:first-page": () => {
      store.goToPage(1); // 1-based
    },
    "viewer:last-page": () => {
      store.goToPage(totalPages.value); // 1-based
    },
    "viewer:prev-book": () => {
      store.loadPrevBook();
    },
    "viewer:next-book": () => {
      store.loadNextBook("next");
    },
    "viewer:prev-series": () => {
      store.loadPrevBookInSeries();
    },
    "viewer:next-series": () => {
      store.loadNextBookInSeries();
    },
    "viewer:book-info": () => {
      isDetailOpen.value = !isDetailOpen.value;
    },
    // false를 돌려줘야 기본 동작(스크롤)이 막히지 않는다
    "viewer:next-page": (e) => {
      // 웹툰 모드에서 ArrowDown/PageDown은 스크롤만 (페이지 이동 안함)
      if (
        store.readingMode === "webtoon" &&
        ["ArrowDown", "PageDown"].includes(e.key)
      )
        return false;
      store.nextPage();
    },
    "viewer:prev-page": (e) => {
      // 웹툰 모드에서 ArrowUp/PageUp은 스크롤만 (페이지 이동 안함)
      if (
        store.readingMode === "webtoon" &&
        ["ArrowUp", "PageUp"].includes(e.key)
      )
        return false;
      store.prevPage();
    },
  },
  { throttle: 100 },
);
</script>

<template>
  <div
    ref="screenRef"
    class="flex flex-col"
    :class="{
      'cursor-none!': !showCursor,
      'h-full': screenRotation === 90 || screenRotation === 270,
      'h-screen': screenRotation !== 90 && screenRotation !== 270,
    }"
    :style="rotationStyle"
    @click.capture="handleTouchTap"
  >
    <!-- 헤더 -->
    <Transition name="fade">
      <div
        v-if="showControls"
        data-viewer-controls
        class="bg-muted-foreground/65 supports-[backdrop-filter]:bg-muted-foreground/55 fixed top-0 right-0 left-0 z-50 box-content flex h-12 items-center justify-between gap-2 pt-[env(safe-area-inset-top)] pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] backdrop-blur-sm transition-opacity duration-300 supports-[backdrop-filter]:backdrop-blur-sm"
        style="-webkit-app-region: drag"
      >
        <TooltipProvider>
          <div class="flex min-w-0 flex-1 items-center gap-1">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="isNewWindow ? closeCurrentWindow() : router.back()"
                >
                  <Icon
                    icon="solar:alt-arrow-left-line-duotone"
                    class="size-5"
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p v-if="isNewWindow" class="flex items-center gap-1">
                  창 닫기 <kbd>Esc</kbd>
                </p>
                <p v-else class="flex items-center gap-1">
                  {{ isGallery ? "돌아가기" : "라이브러리로 돌아가기" }}
                  <kbd>Esc</kbd>
                </p>
              </TooltipContent>
            </Tooltip>
            <h1 class="text-background truncate px-2 text-xl font-bold">
              {{ bookTitle || "만화책 뷰어" }}
            </h1>
          </div>
          <div class="flex items-center gap-1">
            <!-- 시리즈 네비게이션 버튼 -->
            <div
              v-if="book?.series_collection_id"
              class="border-background/25 mr-1 flex items-center gap-1 border-r pr-1"
            >
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="text-background hover:bg-background/15 hover:text-background size-8"
                    style="-webkit-app-region: no-drag"
                    @click="store.loadPrevBookInSeries()"
                  >
                    <Icon
                      icon="solar:skip-previous-bold-duotone"
                      class="size-5"
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p class="flex items-center gap-1">
                    시리즈 이전 권 <kbd>Shift</kbd>+<kbd>[</kbd>
                  </p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="text-background hover:bg-background/15 hover:text-background size-8"
                    style="-webkit-app-region: no-drag"
                    @click="store.loadNextBookInSeries()"
                  >
                    <Icon icon="solar:skip-next-bold-duotone" class="size-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p class="flex items-center gap-1">
                    시리즈 다음 권 <kbd>Shift</kbd>+<kbd>]</kbd>
                  </p>
                </TooltipContent>
              </Tooltip>
            </div>
            <Tooltip v-if="!isGallery">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="store.loadPrevBook()"
                >
                  <Icon icon="solar:rewind-back-bold-duotone" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">이전 책 <kbd>[</kbd></p>
              </TooltipContent>
            </Tooltip>
            <!-- 휴대폰은 하단 칩 바의 ▶를 쓴다 -->
            <Tooltip v-if="!IS_REMOTE">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="store.toggleAutoPlay"
                >
                  <Icon
                    :icon="
                      isAutoPlay
                        ? 'solar:pause-bold-duotone'
                        : 'solar:play-bold-duotone'
                    "
                    class="size-5"
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <div class="grid grid-cols-2 gap-x-2 gap-y-1">
                  <span>자동 재생</span>
                  <div class="flex items-center gap-1">
                    <kbd>Ctrl</kbd>+<kbd>1-9</kbd>
                  </div>
                  <span>정지</span>
                  <div class="flex items-center gap-1">
                    <kbd>Ctrl</kbd>+<kbd>0</kbd>
                  </div>
                </div>
              </TooltipContent>
            </Tooltip>
            <Tooltip v-if="!isGallery">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="store.loadNextBook()"
                >
                  <Icon
                    icon="solar:rewind-forward-bold-duotone"
                    class="size-5"
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">다음 책 <kbd>]</kbd></p>
              </TooltipContent>
            </Tooltip>
            <!-- 랜덤 책 버튼 -->
            <Tooltip v-if="!isGallery">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="store.loadNextBook('random')"
                >
                  <Icon icon="solar:shuffle-bold-duotone" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">랜덤 책 <kbd>\</kbd></p>
              </TooltipContent>
            </Tooltip>
            <ViewerGalleryDownload v-if="gallery" :gallery="gallery" />
            <Tooltip v-if="!isGallery">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  style="-webkit-app-region: no-drag"
                  @click="store.toggleFavorite()"
                >
                  <Icon
                    :icon="
                      is_favorite
                        ? 'solar:star-bold-duotone'
                        : 'solar:star-outline'
                    "
                    class="size-5"
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>즐겨찾기</p>
              </TooltipContent>
            </Tooltip>
            <!-- 새 창 모드일 때 윈도우 타이틀바 스타일 창 제어 버튼 -->
            <div
              v-if="isNewWindow"
              class="border-background/25 ml-1 flex items-stretch border-l"
              style="-webkit-app-region: no-drag"
            >
              <button
                type="button"
                class="text-background hover:bg-background/15 flex w-9 items-center justify-center transition-colors"
                title="최소화"
                @click="minimizeWindow"
              >
                <Icon icon="lucide:minus" class="size-4" />
              </button>
              <button
                type="button"
                class="text-background hover:bg-background/15 flex w-9 items-center justify-center transition-colors"
                :title="isMaximized ? '최대화 복원' : '최대화'"
                @click="maximizeToggleWindow"
              >
                <Icon
                  :icon="isMaximized ? 'lucide:copy' : 'lucide:square'"
                  class="size-3.5"
                />
              </button>
              <button
                type="button"
                class="text-background hover:bg-destructive hover:text-destructive-foreground flex w-9 items-center justify-center transition-colors"
                title="닫기"
                @click="closeCurrentWindow"
              >
                <Icon icon="lucide:x" class="size-4" />
              </button>
            </div>
          </div>
        </TooltipProvider>
      </div>
    </Transition>

    <!-- 뷰어 영역 -->
    <div
      ref="viewerArea"
      class="relative flex flex-1 items-center justify-center overflow-auto"
    >
      <div
        v-if="readingMode !== 'webtoon'"
        class="pointer-events-auto absolute top-0 left-0 z-10 flex w-1/4 max-w-[500px] cursor-pointer items-center justify-center opacity-0 transition-opacity duration-150"
        :class="[
          screenRotation === 90 || screenRotation === 270
            ? 'h-full'
            : 'h-screen',
          navOverlayHoverClass,
        ]"
        @click="turnPageFromZone('left')"
      >
        <div
          v-if="!viewerHideNavigationOverlay"
          class="from-muted-foreground/40 pointer-events-none absolute inset-0 bg-linear-to-r"
        ></div>
        <Icon
          v-if="!viewerHideNavigationOverlay"
          icon="solar:alt-arrow-left-outline"
          class="text-background drop-shadow-foreground pointer-events-none relative z-10 size-12 drop-shadow-sm"
        />
      </div>
      <div
        v-if="readingMode !== 'webtoon'"
        class="pointer-events-auto absolute top-0 right-0 z-10 flex w-1/4 max-w-[500px] cursor-pointer items-center justify-center opacity-0 transition-opacity duration-150"
        :class="[
          screenRotation === 90 || screenRotation === 270
            ? 'h-full'
            : 'h-screen',
          navOverlayHoverClass,
        ]"
        @click="turnPageFromZone('right')"
      >
        <div
          v-if="!viewerHideNavigationOverlay"
          class="from-muted-foreground/40 pointer-events-none absolute inset-0 bg-linear-to-l"
        ></div>
        <Icon
          v-if="!viewerHideNavigationOverlay"
          icon="solar:alt-arrow-right-outline"
          class="text-background drop-shadow-foreground pointer-events-none relative z-10 size-12 drop-shadow-sm"
        />
      </div>
      <Transition name="fade">
        <div
          v-if="!showControls && !hidePageNumber"
          class="fixed top-[calc(1rem+env(safe-area-inset-top))] left-4 z-20 flex flex-col gap-1 text-xl font-bold text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.85)]"
        >
          <div class="leading-tight">{{ currentPage }} / {{ totalPages }}</div>
          <div
            v-if="book?.series_collection_id"
            class="text-base leading-tight"
          >
            시리즈 {{ seriesCurrentIndex || "?"
            }}{{ seriesTotalCount > 0 ? `/${seriesTotalCount}` : "" }}권
          </div>
        </div>
      </Transition>
      <!-- 토스트 알림 -->
      <Transition name="fade">
        <div
          v-if="!viewerHideToast && showToast && toastMessage"
          class="text-primary-foreground bg-primary/90 fixed top-[calc(3.75rem+env(safe-area-inset-top))] right-4 z-20 flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-lg font-semibold shadow-md backdrop-blur-sm"
        >
          <Icon icon="solar:info-circle-bold-duotone" class="size-5" />
          {{ toastMessage }}
        </div>
      </Transition>
      <div v-if="loading" class="text-center">
        <Icon icon="svg-spinners:ring-resize" class="h-12 w-12" />
        <p class="mt-2">페이지를 불러오는 중...</p>
      </div>
      <div v-else-if="error" class="text-center text-red-400">
        <Icon
          icon="solar:danger-triangle-bold-duotone"
          class="mx-auto h-12 w-12"
        />
        <p class="mt-2">오류: {{ error }}</p>
      </div>

      <PageImage
        v-if="
          !viewerDoublePageView &&
          (readingMode === 'ltr' || readingMode === 'rtl') &&
          currentImageUrl
        "
        :src="currentImageUrl"
        :alt="`Page ${currentPage}`"
        :class="imageClasses"
        :style="imageStyle"
        placeholder-class="h-full"
        :ratio="ratioOf(currentPage)"
        :retries="pageRetries"
      />

      <div
        v-if="viewerDoublePageView && readingMode !== 'webtoon'"
        class="flex h-full w-full items-center justify-center"
        :style="imageStyle"
      >
        <PageImage
          v-if="leftPageUrl"
          :src="leftPageUrl"
          alt="Left Page"
          :class="doublePageImageClasses"
          placeholder-class="h-full"
          :ratio="ratioOf(leftPage)"
          :retries="pageRetries"
        />
        <PageImage
          v-if="rightPageUrl"
          :src="rightPageUrl"
          alt="Right Page"
          :class="doublePageImageClasses"
          placeholder-class="h-full"
          :ratio="ratioOf(rightPage)"
          :retries="pageRetries"
        />
      </div>

      <div
        v-if="readingMode === 'webtoon'"
        ref="webtoonRef"
        tabindex="-1"
        class="flex h-full flex-col items-center overflow-auto outline-none"
        :class="{
          'cursor-grab': zoomLevel > 100 && !isDragging,
          'cursor-grabbing': zoomLevel > 100 && isDragging,
        }"
        @scroll="handleScroll"
      >
        <div
          class="flex flex-col items-center"
          :style="{ width: '1024px', zoom: zoomLevel / 100 }"
        >
          <!--
            비율로 자리 높이를 먼저 잡아야 지연 로딩이 듣는다. 높이가 0이면 전
            페이지가 화면 안에 있는 것으로 잡혀 한꺼번에 받는다
          -->
          <PageImage
            v-for="(path, index) in pagePaths"
            ref="webtoonImageRef"
            :key="path"
            lazy
            :src="path"
            :alt="`Page ${index + 1}`"
            :data-page-num="index + 1"
            class="mb-1 w-full"
            :ratio="ratioOf(index + 1)"
            :retries="pageRetries"
          />
        </div>
      </div>
    </div>

    <!-- 자동 넘김 칩 (휴대폰 브라우저 전용, Ctrl+1~9 대신) -->
    <Transition name="fade">
      <div
        v-if="showControls && IS_REMOTE"
        data-viewer-controls
        class="bg-muted-foreground/65 supports-[backdrop-filter]:bg-muted-foreground/55 fixed right-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] left-0 z-50 flex h-11 items-center justify-center gap-1 overflow-x-auto border-b border-white/10 px-2 backdrop-blur-sm"
      >
        <Button
          variant="ghost"
          size="icon"
          class="text-background hover:bg-background/15 hover:text-background size-8 shrink-0"
          :title="isAutoPlay ? '자동 넘김 정지' : '자동 넘김 시작'"
          @click="toggleAutoPlayFromBar"
        >
          <Icon
            :icon="
              isAutoPlay
                ? 'solar:pause-bold-duotone'
                : 'solar:play-bold-duotone'
            "
            class="size-5"
          />
        </Button>
        <button
          v-for="seconds in AUTO_PLAY_CHIPS"
          :key="seconds"
          type="button"
          class="text-background size-8 shrink-0 rounded-full text-sm font-medium transition-colors"
          :class="
            isAutoPlay && autoPlayInterval === seconds
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-background/15'
          "
          @click="startAutoPlayFromChip(seconds)"
        >
          {{ seconds }}
        </button>
      </div>
    </Transition>

    <!-- 컨트롤 바 -->
    <Transition name="fade">
      <div
        v-if="showControls"
        data-viewer-controls
        class="bg-muted-foreground/65 supports-[backdrop-filter]:bg-muted-foreground/55 fixed right-0 bottom-0 left-0 z-50 box-content flex h-12 items-center justify-between gap-4 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.75rem,env(safe-area-inset-left))] backdrop-blur-sm transition-opacity duration-300 supports-[backdrop-filter]:backdrop-blur-sm"
        style="-webkit-app-region: no-drag"
      >
        <!-- 페이지 이동 -->
        <TooltipProvider>
          <div class="flex flex-1 items-center gap-3">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  :disabled="currentPage <= 1 && readingMode !== 'webtoon'"
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8 shrink-0"
                  @click="store.prevPage()"
                >
                  <Icon icon="solar:arrow-left-bold" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">이전 페이지 <kbd>←</kbd></p>
              </TooltipContent>
            </Tooltip>
            <div
              class="flex flex-1 items-center gap-3"
              @pointerup="releaseSliderFocus"
            >
              <Slider
                :model-value="[currentPage]"
                :min="1"
                :max="totalPages"
                :step="1"
                class="flex-1"
                @update:model-value="(v) => store.goToPage(v![0])"
              />
              <span class="text-background min-w-20 shrink-0 text-center">
                {{ currentPage }} / {{ totalPages }}
              </span>
            </div>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  :disabled="
                    currentPage >= totalPages && readingMode !== 'webtoon'
                  "
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8 shrink-0"
                  @click="store.nextPage()"
                >
                  <Icon icon="solar:arrow-right-bold" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">
                  다음 페이지 <kbd>→</kbd> or <kbd>Space</kbd>
                </p>
              </TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
        <!-- 읽기 & 자동넘김 설정 -->
        <div class="flex items-center gap-1">
          <TooltipProvider
            v-if="externalProgramPath && !IS_REMOTE && !isGallery"
          >
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  @click="openInExternalProgram"
                >
                  <Icon icon="solar:monitor-bold-duotone" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>
                  {{
                    externalProgramPath.split("\\").pop()?.split("/").pop()
                  }}(으)로 열기
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <TooltipProvider v-if="!isGallery">
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="text-background hover:bg-background/15 hover:text-background size-8"
                  @click="isDetailOpen = true"
                >
                  <Icon icon="solar:info-circle-bold-duotone" class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p class="flex items-center gap-1">책 정보 <kbd>`</kbd></p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <TooltipProvider>
            <Tooltip>
              <Popover :open="openSetting" @update:open="openSetting = $event">
                <TooltipTrigger as-child>
                  <PopoverTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="text-background hover:bg-background/15 hover:text-background size-8"
                    >
                      <Icon icon="solar:settings-bold-duotone" class="size-5" />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>
                  <p>뷰어 설정</p>
                </TooltipContent>
                <PopoverContent class="w-80">
                  <div class="grid gap-4">
                    <div class="space-y-2">
                      <h4 class="leading-none font-medium">보기 설정</h4>
                      <p class="text-muted-foreground text-sm">
                        페이지를 보는 방식을 설정합니다.
                      </p>
                    </div>
                    <div class="grid gap-2">
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>읽기 방향</Label>
                        <div class="col-span-2">
                          <ToggleGroup
                            type="single"
                            :model-value="readingMode"
                            variant="outline"
                            @update:model-value="
                              (mode) => {
                                if (mode)
                                  store.setReadingMode(
                                    mode as 'ltr' | 'rtl' | 'webtoon',
                                  );
                              }
                            "
                          >
                            <ToggleGroupItem
                              value="ltr"
                              aria-label="Left-to-right"
                              class="flex-1"
                            >
                              <Icon
                                icon="solar:arrow-right-bold-duotone"
                                class="h-5 w-5"
                              />
                            </ToggleGroupItem>
                            <ToggleGroupItem
                              value="rtl"
                              aria-label="Right-to-left"
                              class="flex-1"
                            >
                              <Icon
                                icon="solar:arrow-left-bold-duotone"
                                class="h-5 w-5"
                              />
                            </ToggleGroupItem>
                            <ToggleGroupItem
                              value="webtoon"
                              aria-label="Webtoon mode"
                              class="flex-1"
                            >
                              <Icon
                                icon="solar:arrow-down-bold-duotone"
                                class="h-5 w-5"
                              />
                            </ToggleGroupItem>
                          </ToggleGroup>
                        </div>
                      </div>
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>더블 페이지</Label>
                        <Switch
                          :model-value="viewerDoublePageView"
                          class="col-span-2"
                          :disabled="readingMode === 'webtoon'"
                          @update:model-value="store.setDoublePage"
                        />
                      </div>
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>표지 따로 보기</Label>
                        <Switch
                          :model-value="viewerShowCoverAlone"
                          class="col-span-2"
                          :disabled="
                            !viewerDoublePageView || readingMode === 'webtoon'
                          "
                          @update:model-value="store.setShowCoverAlone"
                        />
                      </div>
                    </div>
                  </div>
                  <div class="mt-4 grid gap-4 border-t pt-4">
                    <div class="space-y-2">
                      <h4 class="leading-none font-medium">자동 넘김 설정</h4>
                      <p class="text-muted-foreground text-sm">
                        자동으로 페이지를 넘기는 기능에 대한 설정입니다.
                      </p>
                    </div>
                    <div class="grid gap-2">
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>넘김 간격</Label>
                        <div class="col-span-2 flex items-center gap-2">
                          <Slider
                            :model-value="[autoPlayInterval]"
                            :min="1"
                            :max="30"
                            :step="1"
                            :disabled="isAutoPlay"
                            @update:model-value="
                              (v) => store.setAutoPlayInterval(v![0])
                            "
                          />
                          <span class="font-mono text-sm"
                            >{{ autoPlayInterval }}s</span
                          >
                        </div>
                      </div>
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>다음 책 자동 재생</Label>
                        <Switch
                          :model-value="isAutoNextBook"
                          class="col-span-2"
                          @update:model-value="store.toggleAutoNextBook"
                        />
                      </div>
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>재생 순서</Label>
                        <ToggleGroup
                          type="single"
                          :model-value="autoNextBookMode"
                          variant="outline"
                          class="col-span-2"
                          @update:model-value="
                            (mode) => {
                              if (mode)
                                store.setNextBookMode(
                                  mode as 'next' | 'random',
                                );
                            }
                          "
                        >
                          <ToggleGroupItem value="next" class="text-xs"
                            >순차</ToggleGroupItem
                          >
                          <ToggleGroupItem value="random" class="text-xs"
                            >랜덤</ToggleGroupItem
                          >
                        </ToggleGroup>
                      </div>
                      <!-- 자동 넘김 종료 설정 -->
                      <div class="grid grid-cols-3 items-center gap-4">
                        <Label>자동 넘김 종료</Label>
                        <Switch
                          :model-value="autoPlayStopPage !== null"
                          class="col-span-2"
                          @update:model-value="store.toggleAutoPlayStopPage()"
                        />
                      </div>
                      <div
                        v-if="autoPlayStopPage !== null"
                        class="grid grid-cols-3 items-center gap-4"
                      >
                        <Label class="text-muted-foreground">종료 페이지</Label>
                        <div class="col-span-2 flex items-center gap-2">
                          <Input
                            type="number"
                            :model-value="autoPlayStopPage ?? 1"
                            :min="1"
                            class="w-20"
                            @update:model-value="
                              (val) =>
                                store.setAutoPlayStopPage(Number(val) || null)
                            "
                          />
                          <span class="text-muted-foreground text-xs"
                            >페이지</span
                          >
                        </div>
                      </div>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </Tooltip>
          </TooltipProvider>
          <ViewerHelpDialog
            v-if="!IS_REMOTE"
            @update:open="isHelpOpen = $event"
          >
            <Button
              variant="ghost"
              size="icon"
              class="text-background hover:bg-background/15 hover:text-background size-8"
            >
              <Icon icon="solar:question-circle-bold-duotone" class="size-5" />
            </Button>
          </ViewerHelpDialog>
        </div>
      </div>
    </Transition>

    <BookInfoDialog
      v-if="book"
      :open="isDetailOpen"
      :book="book"
      :readable="false"
      @update:open="isDetailOpen = $event"
    />

    <!-- 책 삭제 확인 다이얼로그 -->
    <AlertDialog v-model:open="isDeleteDialogOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>책을 삭제하시겠습니까?</AlertDialogTitle>
          <AlertDialogDescription>
            {{
              permanentDelete
                ? "책과 관련된 모든 데이터가 삭제되고, 파일이 영구적으로 삭제됩니다."
                : "책과 관련된 모든 데이터가 삭제되고, 파일은 휴지통으로 이동합니다."
            }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Label class="flex cursor-pointer items-center gap-2 font-normal">
          <Checkbox v-model="permanentDelete" />
          휴지통을 거치지 않고 영구 삭제
        </Label>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction
            class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            @click="handleDeleteBook"
          >
            삭제
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>

<style scoped>
* {
  user-select: none;
}
</style>
