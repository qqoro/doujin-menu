import { describe, expect, it } from "vitest";
import {
  DRAG_SCROLL_MAX_STEP,
  dragScrollStep,
} from "../../../src/renderer/lib/dragAutoScroll";

// 헤더 아래 끝이 156, 스크롤 영역 아래 끝이 724인 실제 창 크기
const TOP = 156;
const BOTTOM = 724;

describe("dragScrollStep", () => {
  it("가운데에서는 스크롤하지 않는다", () => {
    expect(dragScrollStep(440, TOP, BOTTOM)).toBe(0);
  });

  it("헤더 바로 아래 첫 행에 대면 위로 스크롤한다", () => {
    expect(dragScrollStep(TOP + 5, TOP, BOTTOM)).toBeLessThan(0);
  });

  it("마지막 행에 대면 아래로 스크롤한다", () => {
    expect(dragScrollStep(BOTTOM - 5, TOP, BOTTOM)).toBeGreaterThan(0);
  });

  it("가장자리에 가까울수록 빠르다", () => {
    const near = dragScrollStep(TOP + 5, TOP, BOTTOM);
    const far = dragScrollStep(TOP + 50, TOP, BOTTOM);
    expect(Math.abs(near)).toBeGreaterThan(Math.abs(far));
  });

  it("헤더나 창 제목 위로 벗어나면 가장 빠르게 위로 간다", () => {
    expect(dragScrollStep(TOP - 30, TOP, BOTTOM)).toBe(-DRAG_SCROLL_MAX_STEP);
    expect(dragScrollStep(TOP - 200, TOP, BOTTOM)).toBe(-DRAG_SCROLL_MAX_STEP);
  });

  it("아래로 벗어나도 가장 빠르게 아래로 간다", () => {
    expect(dragScrollStep(BOTTOM + 20, TOP, BOTTOM)).toBe(DRAG_SCROLL_MAX_STEP);
  });
});
