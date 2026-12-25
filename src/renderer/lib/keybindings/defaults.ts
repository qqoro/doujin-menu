import type { ActionDefinition } from "./types";

export const defaultActions: ActionDefinition[] = [
  // === 뷰어 ===
  {
    id: "viewer:next-page",
    description: "다음 페이지",
    context: "viewer",
    defaultKeys: ["ArrowRight", "ArrowDown", "PageDown", " "],
  },
  {
    id: "viewer:prev-page",
    description: "이전 페이지",
    context: "viewer",
    defaultKeys: ["ArrowLeft", "ArrowUp", "PageUp"],
  },
  {
    id: "viewer:first-page",
    description: "첫 페이지",
    context: "viewer",
    defaultKeys: ["Home"],
  },
  {
    id: "viewer:last-page",
    description: "마지막 페이지",
    context: "viewer",
    defaultKeys: ["End"],
  },
  {
    id: "viewer:next-book",
    description: "다음 책",
    context: "viewer",
    defaultKeys: ["]"],
  },
  {
    id: "viewer:prev-book",
    description: "이전 책",
    context: "viewer",
    defaultKeys: ["["],
  },
  {
    id: "viewer:next-series",
    description: "시리즈 다음 권",
    context: "viewer",
    defaultKeys: ["}"],
  },
  {
    id: "viewer:prev-series",
    description: "시리즈 이전 권",
    context: "viewer",
    defaultKeys: ["{"],
  },
  {
    id: "viewer:random-book",
    description: "랜덤 책",
    context: "viewer",
    defaultKeys: ["\\"],
  },
  {
    id: "viewer:toggle-auto-next",
    description: "자동 다음 책 토글",
    context: "viewer",
    defaultKeys: ["a"],
  },
  {
    id: "viewer:toggle-next-book-mode",
    description: "재생 순서 전환 (순차/랜덤)",
    context: "viewer",
    defaultKeys: ["m"],
  },
  {
    id: "viewer:zoom-in",
    description: "확대",
    context: "viewer",
    defaultKeys: ["+", "="],
  },
  {
    id: "viewer:zoom-out",
    description: "축소",
    context: "viewer",
    defaultKeys: ["-", "_"],
  },
  {
    id: "viewer:zoom-reset",
    description: "확대/축소 초기화",
    context: "viewer",
    defaultKeys: ["0"],
  },
  {
    id: "viewer:auto-flip-1",
    description: "자동 넘김 1초",
    context: "viewer",
    defaultKeys: ["Ctrl+1"],
  },
  {
    id: "viewer:auto-flip-2",
    description: "자동 넘김 2초",
    context: "viewer",
    defaultKeys: ["Ctrl+2"],
  },
  {
    id: "viewer:auto-flip-3",
    description: "자동 넘김 3초",
    context: "viewer",
    defaultKeys: ["Ctrl+3"],
  },
  {
    id: "viewer:auto-flip-4",
    description: "자동 넘김 4초",
    context: "viewer",
    defaultKeys: ["Ctrl+4"],
  },
  {
    id: "viewer:auto-flip-5",
    description: "자동 넘김 5초",
    context: "viewer",
    defaultKeys: ["Ctrl+5"],
  },
  {
    id: "viewer:auto-flip-6",
    description: "자동 넘김 6초",
    context: "viewer",
    defaultKeys: ["Ctrl+6"],
  },
  {
    id: "viewer:auto-flip-7",
    description: "자동 넘김 7초",
    context: "viewer",
    defaultKeys: ["Ctrl+7"],
  },
  {
    id: "viewer:auto-flip-8",
    description: "자동 넘김 8초",
    context: "viewer",
    defaultKeys: ["Ctrl+8"],
  },
  {
    id: "viewer:auto-flip-9",
    description: "자동 넘김 9초",
    context: "viewer",
    defaultKeys: ["Ctrl+9"],
  },
  {
    id: "viewer:auto-flip-stop",
    description: "자동 넘김 중지",
    context: "viewer",
    defaultKeys: ["Ctrl+0"],
  },
  {
    id: "viewer:book-info",
    description: "책 정보 보기/숨기기",
    context: "viewer",
    defaultKeys: ["`"],
  },
  {
    id: "viewer:delete-book",
    description: "현재 책 삭제",
    context: "viewer",
    defaultKeys: ["Shift+Delete"],
  },
  {
    id: "viewer:escape",
    description: "라이브러리로 돌아가기",
    context: "viewer",
    defaultKeys: ["Escape"],
  },
  {
    id: "viewer:maximize-toggle",
    description: "창 최대화/원래 크기",
    context: "viewer",
    defaultKeys: ["Enter"],
  },
  {
    id: "viewer:fullscreen",
    description: "전체화면 전환",
    context: "viewer",
    defaultKeys: ["F11"],
  },
  {
    id: "viewer:toggle-favorite",
    description: "즐겨찾기 추가/제거",
    context: "viewer",
    defaultKeys: ["f"],
  },
  {
    id: "viewer:cycle-sort",
    description: "정렬 기준 순환",
    context: "viewer",
    defaultKeys: ["d"],
  },
  {
    id: "viewer:toggle-sort-order",
    description: "정렬 순서 전환 (오름/내림)",
    context: "viewer",
    defaultKeys: ["s"],
  },
  {
    id: "viewer:toggle-page-overlay",
    description: "페이지 번호 오버레이 표시/숨김",
    context: "viewer",
    defaultKeys: ["Tab"],
  },
  {
    id: "viewer:single-page",
    description: "싱글 페이지 보기",
    context: "viewer",
    defaultKeys: ["1"],
  },
  {
    id: "viewer:double-page",
    description: "더블 페이지 보기",
    context: "viewer",
    defaultKeys: ["2"],
  },
  {
    id: "viewer:toggle-cover-alone",
    description: "펼침 짝 전환 (표지 따로 보기)",
    context: "viewer",
    defaultKeys: ["3"],
  },
  {
    id: "viewer:toggle-reading-direction",
    description: "읽기 방향 전환 (좌↔우)",
    context: "viewer",
    defaultKeys: ["r"],
  },

  // === 라이브러리 ===
  {
    id: "library:search-focus",
    description: "검색창 포커스",
    context: "library",
    defaultKeys: ["Ctrl+f"],
  },
  {
    id: "library:cycle-sort",
    description: "정렬 기준 순환",
    context: "library",
    defaultKeys: ["d"],
  },
  {
    id: "library:sort-order-toggle",
    description: "정렬 순서 전환 (오름차순/내림차순)",
    context: "library",
    defaultKeys: ["s"],
  },
  {
    id: "library:quit-app",
    description: "앱 종료",
    context: "library",
    defaultKeys: ["Ctrl+q"],
  },
  {
    id: "library:toggle-favorite",
    description: "즐겨찾기 필터 토글",
    context: "library",
    defaultKeys: ["f"],
  },
  {
    id: "library:cycle-read-status",
    description: "읽음 상태 순환 (모두→안읽음→읽는중→완독)",
    context: "library",
    defaultKeys: ["r"],
  },
  {
    id: "library:cycle-preset",
    description: "프리셋 순환",
    context: "library",
    defaultKeys: ["p"],
  },
  {
    id: "library:prev-library",
    description: "이전 라이브러리 폴더",
    context: "library",
    defaultKeys: ["["],
  },
  {
    id: "library:next-library",
    description: "다음 라이브러리 폴더",
    context: "library",
    defaultKeys: ["]"],
  },
  {
    id: "library:focus-left",
    description: "왼쪽 책 선택",
    context: "library",
    defaultKeys: ["ArrowLeft"],
  },
  {
    id: "library:focus-right",
    description: "오른쪽 책 선택",
    context: "library",
    defaultKeys: ["ArrowRight"],
  },
  {
    id: "library:focus-up",
    description: "위쪽 책 선택",
    context: "library",
    defaultKeys: ["ArrowUp"],
  },
  {
    id: "library:focus-down",
    description: "아래쪽 책 선택",
    context: "library",
    defaultKeys: ["ArrowDown"],
  },
  {
    id: "library:open-focused",
    description: "선택한 책 열기",
    context: "library",
    defaultKeys: ["Enter"],
  },
  {
    id: "library:open-focused-new-window",
    description: "선택한 책 새 창으로 열기",
    context: "library",
    defaultKeys: ["Ctrl+Enter"],
  },
  {
    // 선택한 책이 없으면 처리하지 않고 넘겨, 레이아웃의 창 최소화가 그대로 걸린다
    id: "library:clear-focus",
    description: "선택 해제",
    context: "library",
    defaultKeys: ["Escape"],
  },

  // === 레이아웃 ===
  {
    id: "layout:fullscreen",
    description: "전체화면 전환",
    context: "layout",
    defaultKeys: ["F11"],
  },
  {
    id: "layout:minimize",
    description: "창 최소화",
    context: "layout",
    defaultKeys: ["Escape"],
  },

  // === 다운로더 ===
  {
    id: "downloader:preview-toggle",
    description: "미리보기 토글",
    context: "downloader",
    defaultKeys: ["v"],
  },
  {
    // 선택한 작품이 없으면 처리하지 않고 넘겨, 레이아웃의 창 최소화가 그대로 걸린다
    id: "downloader:clear-selection",
    description: "선택 해제",
    context: "downloader",
    defaultKeys: ["Escape"],
  },
  {
    id: "downloader:search-back",
    description: "이전 검색",
    context: "downloader",
    defaultKeys: ["Alt+ArrowLeft"],
  },
  {
    id: "downloader:search-forward",
    description: "다음 검색",
    context: "downloader",
    defaultKeys: ["Alt+ArrowRight"],
  },

  // === 전역 ===
  {
    id: "global:refresh",
    description: "페이지 새로고침",
    context: "global",
    defaultKeys: ["Ctrl+r", "F5"],
  },
  {
    id: "global:close-window",
    description: "창 닫기",
    context: "global",
    defaultKeys: ["Ctrl+w"],
  },
];

/** Electron 창을 다루는 액션. 브라우저에서는 눌러도 할 일이 없어 설정 목록에서 뺀다 */
export const DESKTOP_ONLY_ACTION_IDS: ReadonlySet<string> = new Set([
  "library:quit-app",
  "layout:minimize",
  "global:close-window",
]);
