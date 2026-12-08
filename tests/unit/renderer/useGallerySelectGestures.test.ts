import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, reactive } from "vue";
import {
  LONG_PRESS_MS,
  useGallerySelectGestures,
} from "../../../src/renderer/composables/useGallerySelectGestures";
import type { GalleryDto } from "../../../src/types/ipc";

const gallery = { id: 7 } as GalleryDto;

const setup = (overrides: { selectable?: boolean; selecting?: boolean }) => {
  const props = reactive({
    gallery,
    selectable: true,
    selecting: false,
    ...overrides,
  });
  const emit = vi.fn();
  const scope = effectScope();
  const gestures = scope.run(() => useGallerySelectGestures(props, emit))!;
  return { props, emit, gestures, scope };
};

const mouse = (init: Partial<MouseEvent> = {}) =>
  ({
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    stopPropagation: vi.fn(),
    preventDefault: vi.fn(),
    ...init,
  }) as unknown as MouseEvent;

const pointer = (init: Partial<PointerEvent> = {}) =>
  ({
    pointerType: "touch",
    clientX: 100,
    clientY: 100,
    ...init,
  }) as unknown as PointerEvent;

describe("useGallerySelectGestures", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  describe("본체 클릭", () => {
    it("평소에는 기존 동작을 그대로 부른다", () => {
      const { emit, gestures } = setup({});
      const fallback = vi.fn();
      gestures.onBodyClick(mouse(), fallback);
      expect(fallback).toHaveBeenCalledOnce();
      expect(emit).not.toHaveBeenCalled();
    });

    it("선택 중이면 기존 동작 대신 선택을 알린다", () => {
      const { emit, gestures } = setup({ selecting: true });
      const fallback = vi.fn();
      gestures.onBodyClick(mouse(), fallback);
      expect(fallback).not.toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith("toggle-select", gallery, false);
    });

    it("선택할 수 없는 카드도 Shift면 알린다 — 범위의 끝이 될 수 있다", () => {
      const { emit, gestures } = setup({ selectable: false });
      gestures.onBodyClick(mouse({ shiftKey: true }), vi.fn());
      expect(emit).toHaveBeenCalledWith("toggle-select", gallery, true);
    });
  });

  describe("버튼 위 수정키 클릭", () => {
    it("선택할 수 있는 카드면 버튼보다 먼저 가로챈다", () => {
      const { emit, gestures } = setup({});
      const event = mouse({ ctrlKey: true });
      gestures.onClickCapture(event);
      expect(event.stopPropagation).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith("toggle-select", gallery, false);
    });

    it("선택할 수 없는 카드는 건드리지 않는다 — Ctrl+열기는 새 창이다", () => {
      const { emit, gestures } = setup({ selectable: false });
      const event = mouse({ ctrlKey: true });
      gestures.onClickCapture(event);
      expect(event.stopPropagation).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it("수정키가 없으면 선택 중이어도 버튼이 그대로 눌린다", () => {
      const { emit, gestures } = setup({ selecting: true });
      const event = mouse();
      gestures.onClickCapture(event);
      expect(event.stopPropagation).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });
  });

  describe("길게 누르기", () => {
    it("터치로 길게 누르면 선택을 알리고 뒤따르는 클릭을 삼킨다", () => {
      const { emit, gestures } = setup({});
      gestures.onPointerDown(pointer());
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(emit).toHaveBeenCalledWith("toggle-select", gallery, false);

      // 손을 떼면 클릭이 온다. 이걸 흘리면 방금 고른 카드가 바로 풀린다
      const click = mouse();
      gestures.onClickCapture(click);
      expect(click.stopPropagation).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledOnce();
    });

    it("마우스로는 길게 눌러도 반응하지 않는다", () => {
      const { emit, gestures } = setup({});
      gestures.onPointerDown(pointer({ pointerType: "mouse" }));
      vi.advanceTimersByTime(LONG_PRESS_MS * 2);
      expect(emit).not.toHaveBeenCalled();
    });

    it("그 전에 손을 떼면 취소된다", () => {
      const { emit, gestures } = setup({});
      gestures.onPointerDown(pointer());
      vi.advanceTimersByTime(LONG_PRESS_MS - 50);
      gestures.onPointerEnd();
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(emit).not.toHaveBeenCalled();
    });

    it("손가락이 움직이면 스크롤로 보고 취소한다", () => {
      const { emit, gestures } = setup({});
      gestures.onPointerDown(pointer());
      gestures.onPointerMove(pointer({ clientY: 130 }));
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(emit).not.toHaveBeenCalled();
    });

    it("살짝 떨리는 정도는 취소하지 않는다", () => {
      const { emit, gestures } = setup({});
      gestures.onPointerDown(pointer());
      gestures.onPointerMove(pointer({ clientX: 104, clientY: 103 }));
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(emit).toHaveBeenCalledOnce();
    });

    it("새로 누르기 시작하면 삼키기 상태가 풀린다", () => {
      const { gestures } = setup({});
      gestures.onPointerDown(pointer());
      vi.advanceTimersByTime(LONG_PRESS_MS);
      gestures.onPointerEnd();

      // 길게 누른 뒤 클릭이 오지 않는 브라우저가 있다. 다음 탭이 먹히면 안 된다
      gestures.onPointerDown(pointer());
      gestures.onPointerEnd();
      const click = mouse();
      gestures.onClickCapture(click);
      expect(click.stopPropagation).not.toHaveBeenCalled();
    });

    it("터치의 컨텍스트 메뉴는 막고 마우스 우클릭은 둔다", () => {
      const { gestures } = setup({});
      gestures.onPointerDown(pointer());
      const touchMenu = mouse();
      gestures.onContextMenu(touchMenu);
      expect(touchMenu.preventDefault).toHaveBeenCalled();

      gestures.onPointerDown(pointer({ pointerType: "mouse" }));
      const mouseMenu = mouse();
      gestures.onContextMenu(mouseMenu);
      expect(mouseMenu.preventDefault).not.toHaveBeenCalled();
    });

    it("컴포넌트가 사라지면 대기 중인 타이머도 사라진다", () => {
      const { emit, gestures, scope } = setup({});
      gestures.onPointerDown(pointer());
      scope.stop();
      vi.advanceTimersByTime(LONG_PRESS_MS);
      expect(emit).not.toHaveBeenCalled();
    });
  });
});
