/**
 * 시놀로지가 만드는 폴더. 만화가 아닌데 이미지나 압축 파일이 들어 있어 책으로 잡힌다.
 * `@eaDir`은 모든 폴더 안에 생기는 썸네일 보관함, `#recycle`은 공유 폴더의 휴지통이다.
 */
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set(["@eaDir", "#recycle"]);

export const isSystemFolder = (name: string): boolean =>
  SYSTEM_FOLDERS.has(name);

/** 라이브러리를 fast-glob으로 훑을 때 건너뛸 경로 */
export const IGNORED_GLOBS: string[] = [...SYSTEM_FOLDERS].flatMap((name) => [
  `**/${name}`,
  `**/${name}/**`,
]);
