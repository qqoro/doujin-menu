import type { Knex } from "knex";
import type { ReadStatus } from "../../types/ipc.js";

/**
 * 완독 판정. 읽는 중·안 읽음은 이 조건의 부정 위에 세워지므로, 세 구간은
 * 정의상 서로 겹치지 않고 전체를 덮는다.
 *
 * COALESCE로 NULL을 먼저 0으로 눌러두는 것이 핵심이다. NULL이 남으면 `NOT`의
 * 결과가 참도 거짓도 아닌 NULL이 되어, page_count를 모르는 책이 세 구간
 * 어디에도 잡히지 않고 사라진다. page_count가 0이거나 NULL이면 끝을 알 수 없어
 * 완독이 될 수 없고, 그런 책은 읽은 만큼에 따라 안 읽음이나 읽는 중으로 간다.
 */
const COMPLETED_CONDITION =
  "(COALESCE(sub.page_count, 0) > 0 AND COALESCE(sub.current_page, 0) >= sub.page_count)";

/**
 * 읽음 상태 구간별 조건. Book을 `sub` 별칭으로 둔 쿼리에 쓴다.
 *
 * `last_read_at`이 아니라 `current_page`로 가른다. 책을 열기만 해도
 * `last_read_at`은 채워지므로, 그 기준으로는 1페이지에서 멈춘 책까지 읽은 책이
 * 되어버린다. 라이브러리 필터와 통계 화면이 이 한 벌을 같이 쓴다.
 */
export const READ_STATUS_CONDITIONS: Record<ReadStatus, string> = {
  completed: COMPLETED_CONDITION,
  reading: `(COALESCE(sub.current_page, 0) > 1 AND NOT ${COMPLETED_CONDITION})`,
  unread: `(COALESCE(sub.current_page, 0) <= 1 AND NOT ${COMPLETED_CONDITION})`,
};

/** 읽음 상태별 권수. 세 값의 합은 전체 권수와 같다 */
export async function countByReadStatus(
  db: Knex,
): Promise<Record<ReadStatus, number>> {
  const sumOf = (status: ReadStatus) =>
    db.raw(
      `COALESCE(SUM(CASE WHEN ${READ_STATUS_CONDITIONS[status]} THEN 1 ELSE 0 END), 0) as ${status}`,
    );
  const row = await db("Book as sub")
    .select(sumOf("completed"), sumOf("reading"), sumOf("unread"))
    .first();
  return {
    completed: Number(row?.completed ?? 0),
    reading: Number(row?.reading ?? 0),
    unread: Number(row?.unread ?? 0),
  };
}
