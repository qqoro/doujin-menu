export interface BookName {
  /** 히토미 태그 이름으로 바꾼 작가(또는 그룹) 후보. 앞의 것부터 시도한다 */
  creators: string[];
  /** 비교에 쓸 제목. "영문｜한글"이면 양쪽이 따로 들어간다 */
  titles: string[];
}

const toTagName = (name: string): string =>
  name.trim().toLowerCase().replace(/\s+/g, "_");

/**
 * "그룹 (작가)"는 작가를 먼저, 그룹을 다음으로 시도한다.
 * "작가, 작가"처럼 여럿이면 하나씩 따로 시도한다
 */
const toCreators = (raw: string): string[] => {
  const grouped = /^(.+?)\s*\((.+)\)$/.exec(raw.trim());
  const names = grouped ? [grouped[2], grouped[1]] : [raw];
  return names
    .flatMap((name) => name.split(","))
    .map(toTagName)
    .filter(Boolean);
};

const splitTitles = (raw: string): string[] =>
  raw
    .replace(/\s*\(\d+\)\s*$/, "")
    .split(/[｜│|]|\s{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * 확장자를 뺀 책 이름에서 작가와 제목을 뽑는다.
 *
 * `[작가] 제목`, `(행사) [작가] 제목`, `작가-제목` 세 가지를 읽는다. 어느 것도
 * 아니면 작가 없이 제목만 돌려준다.
 */
export const parseBookName = (name: string): BookName => {
  const bracketed = /^(?:\([^)]*\)\s*)?\[([^\]]+)\]\s*(.+)$/.exec(name.trim());
  if (bracketed) {
    return {
      creators: toCreators(bracketed[1]),
      titles: splitTitles(bracketed[2]),
    };
  }

  const dashIndex = name.indexOf("-");
  if (dashIndex > 0 && dashIndex < name.length - 1) {
    return {
      creators: toCreators(name.slice(0, dashIndex)),
      titles: splitTitles(name.slice(dashIndex + 1)),
    };
  }

  return { creators: [], titles: splitTitles(name) };
};
