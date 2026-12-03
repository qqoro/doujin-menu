/**
 * 날짜를 한국어 형식(YYYY.MM.DD)으로 포맷합니다.
 * @param date - Date 객체, 날짜 문자열, 또는 타임스탬프
 * @returns 포맷된 날짜 문자열 (예: "2024.01.15") 또는 빈 문자열
 */
export function formatPublishDate(
  date: Date | string | number | undefined | null,
): string {
  if (!date) return "";

  const d = date instanceof Date ? date : new Date(date);

  // 유효하지 않은 날짜인 경우 (NaN 체크)
  if (isNaN(d.getTime())) return "";

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");

  return `${year}.${month}.${day}`;
}

const SQLITE_DATETIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * DB 날짜 문자열을 Date로 읽는다.
 * SQLite `CURRENT_TIMESTAMP`(`db.fn.now()`)는 시간대 표시 없는 UTC
 * (`2026-12-03 01:00:00`)라서 `new Date()`에 그대로 넘기면 로컬 시간으로 읽혀
 * 한국에서는 9시간 이르게 보인다.
 */
export function parseDbDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = SQLITE_DATETIME.test(value)
    ? new Date(`${value.replace(" ", "T")}Z`)
    : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}
