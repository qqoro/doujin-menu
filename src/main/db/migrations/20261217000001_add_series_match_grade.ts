import { Knex } from "knex";

/**
 * 자동 시리즈의 등급(certain / likely / loose). 수동 시리즈는 null이다.
 * 자동 시리즈는 앱을 켤 때마다 다시 묶이므로 기존 행의 값은 채우지 않는다.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("SeriesCollection", (table) => {
    table.string("match_grade").nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("SeriesCollection", (table) => {
    table.dropColumn("match_grade");
  });
}
