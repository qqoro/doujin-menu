import { isArchivePath } from "../bookInfo/infoFile.js";

/** 짝 판정에 쓰는 책 한 권. 모두 Book에 이미 저장된 컬럼이다 */
export interface RelinkCandidate {
  id: number;
  path: string;
  page_count: number | null;
  file_mtime: number | null;
  file_size: number | null;
  hitomi_id: string | null;
  fingerprint?: string | null;
}

export interface RelinkPair {
  /** 경로가 사라진 옛 행. 이 행을 살린다 */
  missingId: number;
  /** 이번 스캔이 새 경로로 만든 행. 지운다 */
  addedId: number;
  oldPath: string;
  newPath: string;
}

/**
 * 이름을 바꿔도 변하지 않는 값.
 *
 * 폴더는 이미지 이름이 작품마다 `001.webp`… 로 같아서 지문이 못 되지만,
 * 폴더 자체의 수정 시각은 이름을 바꿔도 그대로이고 안의 파일이 바뀔 때만 바뀐다.
 */
function contentKey(book: RelinkCandidate): string | null {
  const { page_count, file_mtime, file_size } = book;
  if (page_count == null || file_mtime == null) return null;
  if (isArchivePath(book.path)) {
    if (file_size == null) return null;
    return `archive:${file_size}:${file_mtime}:${page_count}`;
  }
  return `folder:${file_mtime}:${page_count}`;
}

function fingerprintKey(book: RelinkCandidate): string | null {
  return book.fingerprint ? `fingerprint:${book.fingerprint}` : null;
}

function hitomiKey(book: RelinkCandidate): string | null {
  return book.hitomi_id ? `hitomi:${book.hitomi_id}` : null;
}

function groupByKey(
  books: RelinkCandidate[],
  keyOf: (book: RelinkCandidate) => string | null,
): Map<string, RelinkCandidate[]> {
  const groups = new Map<string, RelinkCandidate[]>();
  for (const book of books) {
    const key = keyOf(book);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(book);
    else groups.set(key, [book]);
  }
  return groups;
}

/** 양쪽에 정확히 한 권씩 있는 키만 짝으로 삼는다. hitomi id는 유일하지 않아서다 */
function pairOneToOne(
  missing: RelinkCandidate[],
  added: RelinkCandidate[],
  keyOf: (book: RelinkCandidate) => string | null,
): RelinkPair[] {
  const addedGroups = groupByKey(added, keyOf);
  const pairs: RelinkPair[] = [];
  for (const [key, missingGroup] of groupByKey(missing, keyOf)) {
    const addedGroup = addedGroups.get(key);
    if (missingGroup.length !== 1 || addedGroup?.length !== 1) continue;
    const [from] = missingGroup;
    const [to] = addedGroup;
    pairs.push({
      missingId: from.id,
      addedId: to.id,
      oldPath: from.path,
      newPath: to.path,
    });
  }
  return pairs;
}

/**
 * 한 번의 스캔에서 경로가 사라진 책과 새로 나타난 책을 짝짓는다.
 *
 * 지문, 내용 값, hitomi id 순으로 잇고, 앞 단계에서 이어진 책은 뒤 단계에서 뺀다.
 * 지문이 아직 없는 책(폴더 책은 스캔 뒤에 채운다)은 뒤의 두 기준이 받친다.
 * 어느 단계든 후보가 둘 이상이면 잇지 않는다 — 틀리게 잇느니 새 책으로 두는 편이 낫다.
 */
export function pairRelocatedBooks(
  missing: RelinkCandidate[],
  added: RelinkCandidate[],
): RelinkPair[] {
  const pairs: RelinkPair[] = [];
  for (const keyOf of [fingerprintKey, contentKey, hitomiKey]) {
    const pairedMissing = new Set(pairs.map((pair) => pair.missingId));
    const pairedAdded = new Set(pairs.map((pair) => pair.addedId));
    pairs.push(
      ...pairOneToOne(
        missing.filter((book) => !pairedMissing.has(book.id)),
        added.filter((book) => !pairedAdded.has(book.id)),
        keyOf,
      ),
    );
  }
  return pairs;
}
