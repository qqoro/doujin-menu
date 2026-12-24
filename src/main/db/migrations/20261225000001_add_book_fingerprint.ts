import type { Knex } from "knex";

/**
 * 책의 내용 지문과, 사라진 책의 기록을 맡아 두는 보관 테이블.
 *
 * 지문은 유니크가 아니다. 완전히 같은 책이 라이브러리에 두 권 있을 수 있고,
 * 보관함에도 같은 지문의 기록이 둘 있을 수 있다.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("Book", (table) => {
    table.string("fingerprint", 32).nullable();
    table.index("fingerprint", "idx_book_fingerprint");
  });

  await knex.schema.createTable("BookArchive", (table) => {
    table.increments("id").primary();
    table.string("fingerprint", 32).notNullable();
    table.string("hitomi_id").nullable();
    table.integer("current_page").nullable();
    table.dateTime("last_read_at").nullable();
    table.boolean("is_favorite").notNullable().defaultTo(false);
    table.integer("rating").notNullable().defaultTo(0);
    table.dateTime("added_at").nullable();
    // 수동으로 편집한 시리즈의 소속만 담는다. 자동 시리즈는 감지가 다시 만든다
    table.integer("series_collection_id").nullable();
    table.integer("series_order_index").nullable();
    table.dateTime("archived_at").notNullable().defaultTo(knex.fn.now());
    table.index("fingerprint", "idx_book_archive_fingerprint");
    table.index("hitomi_id", "idx_book_archive_hitomi_id");
  });

  await knex.schema.createTable("BookArchiveHistory", (table) => {
    table.increments("id").primary();
    table
      .integer("archive_id")
      .unsigned()
      .notNullable()
      .references("id")
      .inTable("BookArchive")
      .onDelete("CASCADE");
    table.timestamp("viewed_at").notNullable();
    table.index("archive_id", "idx_book_archive_history_archive_id");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("BookArchiveHistory");
  await knex.schema.dropTable("BookArchive");
  await knex.schema.alterTable("Book", (table) => {
    table.dropIndex("fingerprint", "idx_book_fingerprint");
    table.dropColumn("fingerprint");
  });
}
