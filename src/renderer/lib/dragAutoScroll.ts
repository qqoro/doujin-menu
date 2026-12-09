/** 가장자리에서 이만큼 안쪽부터 스크롤이 시작된다 */
export const DRAG_SCROLL_ZONE = 60;
/** 가장자리에 닿았을 때의 프레임당 스크롤 양 */
export const DRAG_SCROLL_MAX_STEP = 18;

/**
 * 드래그 중 포인터 위치에 맞는 프레임당 스크롤 양. 음수면 위로 간다.
 *
 * `top`은 목록이 실제로 보이기 시작하는 선이다. sticky 헤더가 있으면 그 아래
 * 끝을 넘겨야 한다 — 스크롤 영역의 위 끝을 쓰면 띠가 헤더 밑에 깔려 닿지 않는다.
 * 선 바깥(헤더 위, 창 제목 위)으로 나가면 가장 빠르게 스크롤한다.
 */
export function dragScrollStep(
  pointerY: number,
  top: number,
  bottom: number,
  zone = DRAG_SCROLL_ZONE,
  maxStep = DRAG_SCROLL_MAX_STEP,
): number {
  if (pointerY < top + zone) {
    const depth = Math.min(1, (top + zone - pointerY) / zone);
    return -Math.ceil(maxStep * depth);
  }
  if (pointerY > bottom - zone) {
    const depth = Math.min(1, (pointerY - (bottom - zone)) / zone);
    return Math.ceil(maxStep * depth);
  }
  return 0;
}
