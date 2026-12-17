import type { SeriesMatchGrade } from "../../types/ipc";

const BADGES: Record<SeriesMatchGrade, { label: string; class: string }> = {
  certain: { label: "확실", class: "bg-green-500/80" },
  likely: { label: "보통", class: "bg-yellow-500/80" },
  loose: { label: "느슨", class: "bg-red-500/80" },
};

/** 시리즈 카드와 상세 창에 띄울 등급 배지. 손으로 고친 시리즈에는 없다 */
export const seriesGradeBadge = (
  series:
    | { is_manually_edited: boolean; match_grade: SeriesMatchGrade | null }
    | null
    | undefined,
) =>
  series && !series.is_manually_edited && series.match_grade
    ? BADGES[series.match_grade]
    : null;
