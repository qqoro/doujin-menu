import type { GalleryDto } from "@/../types/ipc";
import { computed, onScopeDispose } from "vue";

interface GestureProps {
  gallery: GalleryDto;
  /** 지금 선택할 수 있는 카드인지 (보유중·큐에 있는 카드는 아니다) */
  selectable: boolean;
  /** 하나라도 선택돼 있는지. 그동안은 본체 클릭이 토글이다 */
  selecting: boolean;
}

type GestureEmit = (
  event: "toggle-select",
  gallery: GalleryDto,
  range: boolean,
) => void;

export const LONG_PRESS_MS = 450;

/** 이보다 많이 움직이면 길게 누르기가 아니라 스크롤이다 */
const MOVE_TOLERANCE_PX = 10;

/**
 * 다운로더 카드의 선택 제스처. 그리드·리스트 카드가 같은 규칙을 쓴다.
 *
 * 카드는 "선택하려 했다"만 알린다. 범위로 볼지, 선택할 수 없는 카드라 무시할지는
 * 기준 카드를 아는 페이지가 정한다.
 */
export function useGallerySelectGestures(
  props: GestureProps,
  emit: GestureEmit,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let startX = 0;
  let startY = 0;
  let longPressed = false;
  let lastPointerType = "";

  const cancelTimer = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  onScopeDispose(cancelTimer);

  const hasModifier = (e: MouseEvent) => e.ctrlKey || e.metaKey || e.shiftKey;

  /**
   * 루트의 캡처 단계에 건다. 버튼의 `@click.stop`보다 먼저 받아야 한다.
   *
   * 호버 버튼이 카드 한가운데라, 버블 단계에서만 받으면 Ctrl+클릭이 다운로드
   * 버튼에 걸려 선택 대신 다운로드가 나간다. 선택할 수 없는 카드는 건드리지
   * 않는다 — 보유중 카드의 Ctrl+열기는 새 창으로 열기다.
   */
  const onClickCapture = (e: MouseEvent) => {
    if (longPressed) {
      // 길게 누른 손을 떼며 오는 클릭. 흘리면 방금 고른 카드가 바로 풀린다
      longPressed = false;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!props.selectable || !hasModifier(e)) return;

    e.stopPropagation();
    e.preventDefault();
    emit("toggle-select", props.gallery, e.shiftKey);
  };

  /** 버튼이 아닌 자리를 눌렀을 때. 선택 의도가 없으면 `fallback`이 기존 동작이다 */
  const onBodyClick = (e: MouseEvent, fallback: () => void) => {
    if (!props.selecting && !hasModifier(e)) {
      fallback();
      return;
    }
    emit("toggle-select", props.gallery, e.shiftKey);
  };

  /** Shift+클릭이 카드 사이의 글자를 드래그 선택하지 않게 한다 */
  const onMouseDown = (e: MouseEvent) => {
    if (e.shiftKey) e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent) => {
    lastPointerType = e.pointerType;
    longPressed = false;
    cancelTimer();
    if (e.pointerType !== "touch") return;

    startX = e.clientX;
    startY = e.clientY;
    timer = setTimeout(() => {
      timer = null;
      longPressed = true;
      emit("toggle-select", props.gallery, false);
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (timer === null) return;
    if (
      Math.abs(e.clientX - startX) > MOVE_TOLERANCE_PX ||
      Math.abs(e.clientY - startY) > MOVE_TOLERANCE_PX
    ) {
      cancelTimer();
    }
  };

  /** pointerup · pointercancel · pointerleave 공용 */
  const onPointerEnd = () => cancelTimer();

  /** 터치로 길게 누르면 브라우저가 이미지 저장 메뉴를 띄운다 */
  const onContextMenu = (e: MouseEvent) => {
    if (lastPointerType === "touch") e.preventDefault();
  };

  /** 선택 중에 고를 수 없는 카드는 본체를 눌러도 아무 일이 없다 */
  const isInert = computed(() => props.selecting && !props.selectable);

  /** 미리보기가 열리는 자리(그리드 오버레이·리스트 썸네일)의 커서 */
  const previewCursor = computed(() => {
    if (!props.selecting) return "cursor-zoom-in";
    return isInert.value ? "cursor-default" : "cursor-pointer";
  });

  const rootCursor = computed(() =>
    isInert.value ? "cursor-default" : "cursor-pointer",
  );

  return {
    previewCursor,
    rootCursor,
    onClickCapture,
    onBodyClick,
    onMouseDown,
    onPointerDown,
    onPointerMove,
    onPointerEnd,
    onContextMenu,
  };
}
