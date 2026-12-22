import type { Knex } from "knex";

const isWindows = (os: NodeJS.Platform) => os === "win32";

/**
 * fast-glob이 주는 `/` 구분 경로를 그 OS의 구분자로 바꾼다.
 * 리눅스에서는 `\`가 파일 이름에 들어갈 수 있는 보통 글자라서 건드리지 않는다.
 */
export function toNativePath(
  raw: string,
  os: NodeJS.Platform = process.platform,
): string {
  return isWindows(os) ? raw.replaceAll("/", "\\") : raw;
}

const WINDOWS_MAX_PATH = 260;

/** 전체 경로 길이 제한(MAX_PATH)은 윈도우에만 있다 */
export function isPathTooLong(
  target: string,
  os: NodeJS.Platform = process.platform,
): boolean {
  return isWindows(os) && target.length >= WINDOWS_MAX_PATH;
}

/** 비교용으로 다듬는다. 윈도우는 구분자와 대소문자를 구분하지 않는다 */
const normalize = (value: string, os: NodeJS.Platform) =>
  isWindows(os)
    ? value.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase()
    : value.replace(/\/+$/, "");

/**
 * target이 root 폴더 자체이거나 그 하위 경로인지. whereUnderPath의 JS판이다.
 * os 인자는 리눅스 규칙을 윈도우에서도 테스트하기 위한 것이다.
 */
export function isPathUnder(
  target: string,
  root: string,
  os: NodeJS.Platform = process.platform,
): boolean {
  const separator = isWindows(os) ? "\\" : "/";
  const normalizedTarget = normalize(target, os);
  const normalizedRoot = normalize(root, os);
  if (!normalizedTarget || !normalizedRoot) return false;

  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}${separator}`)
  );
}

/**
 * column이 root 폴더 자체이거나 그 하위 경로인 행을 고르는 where 콜백.
 *
 * `LIKE 'root%'`는 `D:\Comics2`까지 잡고 root의 `_`·`%`를 와일드카드로 읽는다.
 * 그래서 와일드카드 없는 앞부분 비교(substr)로 경계를 `root\`에 맞춘다.
 * 길이는 SQL의 length()로 잰다 — JS length는 이모지를 2글자로 세어 어긋난다.
 *
 * 윈도우에서는 COLLATE NOCASE로 ASCII 대소문자를 구분하지 않는다.
 * 리눅스에서는 `/library/Comics`와 `/library/comics`가 다른 폴더라서 구분한다.
 * 여기서 섞으면 한쪽 폴더를 지울 때 다른 쪽 책까지 지워진다.
 */
export function whereUnderPath(
  column: string,
  root: string,
  os: NodeJS.Platform = process.platform,
) {
  if (!isWindows(os)) {
    const trimmed = root.replace(/\/+$/, "");
    const prefix = `${trimmed}/`;
    return (builder: Knex.QueryBuilder) => {
      // 루트(`/`)나 빈 값은 아무 행도 고르지 않는다
      if (!trimmed) {
        builder.whereRaw("0 = 1");
        return;
      }
      builder
        .whereRaw(`?? = ?`, [column, trimmed])
        .orWhereRaw(`substr(??, 1, length(?)) = ?`, [column, prefix, prefix]);
    };
  }

  const trimmed = root.replaceAll("/", "\\").replace(/\\+$/, "");
  const prefix = `${trimmed}\\`;

  return (builder: Knex.QueryBuilder) => {
    builder
      .whereRaw(`replace(??, '/', '\\') = ? COLLATE NOCASE`, [column, trimmed])
      .orWhereRaw(
        `substr(replace(??, '/', '\\'), 1, length(?)) = ? COLLATE NOCASE`,
        [column, prefix, prefix],
      );
  };
}
