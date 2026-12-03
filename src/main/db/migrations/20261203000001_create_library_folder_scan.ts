import { Knex } from "knex";

/**
 * 라이브러리 폴더별 마지막 전체 스캔 시각.
 *
 * `Book.added_at` 최댓값으로 대신하지 않는다. 그 값은 "마지막으로 책이 추가된
 * 시각"이라 새 책 없이 스캔하면 그대로이고, 다운로드 한 권만 받아도 바뀐다.
 * scanned_at은 ISO 문자열(UTC, Z 포함)이라 렌더러가 시간대를 잘못 읽지 않는다.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("LibraryFolderScan", (table) => {
    table.string("path").primary();
    table.string("scanned_at").notNullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("LibraryFolderScan");
}
