import { describe, expect, it } from "vitest";
import {
  pairRelocatedBooks,
  type RelinkCandidate,
} from "../../../src/main/services/bookRelink/pairing.js";

let nextId = 1;
const book = (overrides: Partial<RelinkCandidate>): RelinkCandidate => ({
  id: nextId++,
  path: `D:\\lib\\book-${nextId}`,
  page_count: 30,
  file_mtime: 1000,
  file_size: null,
  hitomi_id: null,
  ...overrides,
});

describe("pairRelocatedBooks", () => {
  it("폴더: 수정 시각과 페이지 수가 같은 짝을 잇는다", () => {
    const missing = book({ path: "D:\\lib\\[작가] 제목 (1)" });
    const added = book({ path: "D:\\lib\\제목 1권" });

    expect(pairRelocatedBooks([missing], [added])).toEqual([
      {
        missingId: missing.id,
        addedId: added.id,
        oldPath: missing.path,
        newPath: added.path,
      },
    ]);
  });

  it("ZIP: 크기·수정 시각·페이지 수가 모두 같아야 잇는다", () => {
    const missing = book({ path: "D:\\lib\\a.cbz", file_size: 5000 });
    const sameSize = book({ path: "D:\\lib\\b.cbz", file_size: 5000 });
    const otherSize = book({ path: "D:\\lib\\c.cbz", file_size: 5001 });

    expect(pairRelocatedBooks([missing], [sameSize])).toHaveLength(1);
    expect(pairRelocatedBooks([missing], [otherSize])).toEqual([]);
  });

  it("폴더와 ZIP은 내용 값이 같아도 잇지 않는다", () => {
    const missing = book({ path: "D:\\lib\\folder" });
    const added = book({ path: "D:\\lib\\folder.cbz", file_size: null });

    expect(pairRelocatedBooks([missing], [added])).toEqual([]);
  });

  it("같은 값의 후보가 여럿이면 어느 것도 잇지 않는다", () => {
    const missingA = book({});
    const missingB = book({});
    const added = book({});

    expect(pairRelocatedBooks([missingA, missingB], [added])).toEqual([]);
    expect(pairRelocatedBooks([added], [missingA, missingB])).toEqual([]);
  });

  it("값이 비어 있으면 내용으로 잇지 않는다", () => {
    const missing = book({ file_mtime: null });
    const added = book({ file_mtime: null });

    expect(pairRelocatedBooks([missing], [added])).toEqual([]);
  });

  it("내용이 다르면 hitomi id가 1:1일 때 잇는다", () => {
    const missing = book({ file_mtime: 1000, hitomi_id: "123" });
    const added = book({ file_mtime: 2000, page_count: 31, hitomi_id: "123" });

    expect(pairRelocatedBooks([missing], [added])).toEqual([
      expect.objectContaining({ missingId: missing.id, addedId: added.id }),
    ]);
  });

  it("hitomi id로는 폴더를 ZIP으로 바꾼 경우도 잇는다", () => {
    const missing = book({ path: "D:\\lib\\work", hitomi_id: "123" });
    const added = book({
      path: "D:\\lib\\work.cbz",
      file_size: 9000,
      file_mtime: 2000,
      hitomi_id: "123",
    });

    expect(pairRelocatedBooks([missing], [added])).toHaveLength(1);
  });

  it("hitomi id가 겹치는 후보가 여럿이면 잇지 않는다", () => {
    const missing = book({ file_mtime: 1, hitomi_id: "123" });
    const addedA = book({ file_mtime: 2, hitomi_id: "123" });
    const addedB = book({ file_mtime: 3, hitomi_id: "123" });

    expect(pairRelocatedBooks([missing], [addedA, addedB])).toEqual([]);
  });

  it("내용으로 이어진 책은 hitomi id 단계의 후보에서 빠진다", () => {
    // A는 내용이 같아 먼저 이어지고, 남은 B와 C가 id로 1:1이 된다
    const missingA = book({ file_mtime: 10, hitomi_id: "123" });
    const missingB = book({ file_mtime: 20, hitomi_id: "123" });
    const addedA = book({ file_mtime: 10, hitomi_id: "123" });
    const addedC = book({ file_mtime: 30, hitomi_id: "123" });

    const pairs = pairRelocatedBooks([missingA, missingB], [addedA, addedC]);

    expect(pairs).toEqual([
      expect.objectContaining({ missingId: missingA.id, addedId: addedA.id }),
      expect.objectContaining({ missingId: missingB.id, addedId: addedC.id }),
    ]);
  });

  it("빈 hitomi id는 같은 값으로 치지 않는다", () => {
    const missing = book({ file_mtime: 1, hitomi_id: "" });
    const added = book({ file_mtime: 2, hitomi_id: "" });

    expect(pairRelocatedBooks([missing], [added])).toEqual([]);
  });

  it("지문이 같으면 수정 시각이 달라도 잇는다", () => {
    const missing = book({ file_mtime: 1, fingerprint: "f1" });
    const added = book({ file_mtime: 2, fingerprint: "f1" });

    expect(pairRelocatedBooks([missing], [added])).toHaveLength(1);
  });

  it("수정 시각이 우연히 같은 책보다 지문이 같은 책을 먼저 잇는다", () => {
    const missing = book({ fingerprint: "f1" });
    const sameTime = book({ fingerprint: "f2" });
    const sameContent = book({ file_mtime: 2, fingerprint: "f1" });

    expect(pairRelocatedBooks([missing], [sameTime, sameContent])).toEqual([
      expect.objectContaining({ addedId: sameContent.id }),
    ]);
  });

  it("지문이 없는 책은 수정 시각 기준으로 계속 이어진다", () => {
    const missing = book({ fingerprint: "f1" });
    const added = book({ fingerprint: null });

    expect(pairRelocatedBooks([missing], [added])).toHaveLength(1);
  });
});
