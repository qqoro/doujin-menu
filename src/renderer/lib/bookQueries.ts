import type { QueryClient } from "@tanstack/vue-query";

/**
 * 책 목록과 총 권수를 함께 무효화한다.
 *
 * 총 권수는 `books-meta`로 키가 따로라 `books`만 무효화하면 옛 값이 남는다.
 * 권수가 실제보다 크면 목록 끝에 채워지지 않는 자리가 계속 남는다.
 */
export function invalidateBookLists(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["books"] }),
    queryClient.invalidateQueries({ queryKey: ["books-meta"] }),
  ]);
}

/** 책을 지우면 그 책의 열람 기록도 메인에서 함께 지워진다 */
export function invalidateAfterBookDelete(queryClient: QueryClient) {
  return Promise.all([
    invalidateBookLists(queryClient),
    queryClient.invalidateQueries({ queryKey: ["bookHistory"] }),
    queryClient.invalidateQueries({ queryKey: ["bookHistory-meta"] }),
  ]);
}
