/**
 * 검색 결과에서 본 gid → token.
 *
 * EX는 gid만으로는 갤러리를 열 수 없다. 바로보기·다운로드가 토큰을 다시 찾지 않도록
 * 메인 프로세스가 세션 동안 기억한다.
 */
const tokens = new Map<number, string>();

export const rememberEhToken = (gid: number, token: string): void => {
  tokens.set(gid, token);
};

export const getEhToken = (gid: number): string | null =>
  tokens.get(gid) ?? null;

/** 렌더러가 넘긴 토큰인지. EX 토큰은 16진수 10자리다 */
export const isEhToken = (token: unknown): token is string =>
  typeof token === "string" && /^[0-9a-f]{10}$/.test(token);

/** 다운로드 큐 source_key 형식 */
export const toEhSourceKey = (gid: number, token: string): string =>
  `${gid}/${token}`;

export const parseEhSourceKey = (
  sourceKey: string,
): { gid: number; token: string } | null => {
  const match = sourceKey.match(/^(\d+)\/([0-9a-f]{10})$/);
  return match ? { gid: Number(match[1]), token: match[2] } : null;
};
