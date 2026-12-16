/**
 * 세션 동안 본 EX 전용 작품의 정보(gdata). 구독 피드는 id만 넘기고 렌더러가
 * 작품마다 get-gallery-details를 부르는데, EX 작품은 그때마다 gdata를 1초 간격으로
 * 받으면 화면이 한참 비어 있게 된다. 구독 사이클이 받아 둔 것을 여기서 꺼내 쓴다.
 */
import type { GalleryDto } from "../../../types/ipc.js";
import { getEhToken, rememberEhToken } from "./tokens.js";

const MAX_GALLERIES = 2000;

const galleries = new Map<number, GalleryDto>();

export const rememberEhGallery = (dto: GalleryDto): void => {
  galleries.delete(dto.id);
  galleries.set(dto.id, dto);
  if (dto.ehToken) rememberEhToken(dto.id, dto.ehToken);
  while (galleries.size > MAX_GALLERIES) {
    const oldest = galleries.keys().next();
    if (oldest.done) break;
    galleries.delete(oldest.value);
  }
};

export const getKnownEhGallery = (gid: number): GalleryDto | null =>
  galleries.get(gid) ?? null;

/** 테스트 전용 */
export const __clearKnownEhGalleries = (): void => galleries.clear();

/**
 * 히토미에서 못 찾은 id를 EX에서 찾는다. 이번 세션에 토큰을 본 적이 없으면 null
 * (검색·구독에 나온 적 없는 id를 EX로 넘겨 짐작하지 않는다)
 */
export const findEhGallery = async (
  gid: number,
  fetchDto: (gid: number, token: string) => Promise<GalleryDto>,
): Promise<GalleryDto | null> => {
  const known = getKnownEhGallery(gid);
  if (known) return known;
  const token = getEhToken(gid);
  if (!token) return null;
  const dto = await fetchDto(gid, token);
  rememberEhGallery(dto);
  return dto;
};
