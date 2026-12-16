/**
 * hitomi와 EX를 둘 다 켰을 때의 검색. 두 목록을 실제로 각각 검색해 id 내림차순으로 섞는다.
 *
 * hitomi id와 EX gid는 같은 번호 공간이고 둘 다 최신순이 곧 id 내림차순이라 섞을 수 있다.
 * 양쪽에 다 있는 작품은 EX 쪽 결과 하나만 남긴다(EX 검색이 이미 hitomi 작품으로 바꿔 둔다).
 *
 * EX는 "다음 페이지" 커서로만 넘어가서 n번째 페이지를 바로 만들 수 없다. 그래서 검색마다
 * 세션을 두고 두 목록을 앞에서부터 이어 읽는다. 렌더러가 받는 커서는 세션과 페이지 번호다.
 */
import type { GalleryDto, UnifiedSearchPage } from "../../../types/ipc.js";
import type { EhSearchPageResult } from "./search.js";

export const MERGED_PAGE_SIZE = 25;

export const MERGED_EXPIRED_MESSAGE =
  "검색 결과가 만료되었습니다. 다시 검색해 주세요.";

export interface MergedSearchDeps {
  /** EX 한 페이지. seek은 첫 페이지에만 넘어온다 */
  fetchExPage(
    cursor: string | null,
    seek: string | null,
  ): Promise<EhSearchPageResult>;
  /** hitomi 검색 결과 id 전부 */
  fetchHitomiIds(): Promise<number[]>;
  /** hitomi 작품 정보. 없거나 실패하면 null */
  lookupHitomi(id: number): Promise<GalleryDto | null>;
}

type Slot = { kind: "ex"; item: GalleryDto } | { kind: "hitomi"; id: number };

interface Session {
  deps: MergedSearchDeps;
  seek: string | null;
  ex: {
    cursor: string | null;
    started: boolean;
    done: boolean;
    buffer: GalleryDto[];
    /** 지금까지 받은 EX 페이지의 모든 gid. hitomi 쪽에서 같은 작품을 다시 내지 않는다 */
    seen: Set<number>;
  };
  hitomi: { ids: number[] | null; pos: number };
  emitted: Set<number>;
  totalText: string | null;
  pages: Promise<UnifiedSearchPage>[];
}

const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
};

const CURSOR_PATTERN = /^m(\d+)\.(\d+)$/;

export function createMergedSearch({
  maxSessions = 10,
  pageSize = MERGED_PAGE_SIZE,
  lookupConcurrency = 6,
}: {
  maxSessions?: number;
  pageSize?: number;
  lookupConcurrency?: number;
} = {}) {
  const sessions = new Map<number, Session>();
  let nextSessionId = 1;

  const pullEx = async (session: Session) => {
    const { ex } = session;
    const page = await session.deps.fetchExPage(
      ex.cursor,
      ex.started ? null : session.seek,
    );
    const firstPull = !ex.started;
    ex.started = true;
    ex.cursor = page.nextCursor;
    ex.done = !page.nextCursor;
    session.totalText ??= page.totalText;
    for (const gid of page.gids) ex.seen.add(gid);
    ex.buffer.push(
      ...page.items.filter((item) => !session.emitted.has(item.id)),
    );

    // 날짜 이동이면 hitomi는 EX가 그 날짜에서 시작한 id보다 큰 것을 건너뛴다.
    // EX가 그 날짜 뒤로 아무것도 없으면 hitomi도 맞출 기준이 없어 비운다
    if (firstPull && session.seek && session.hitomi.ids) {
      const upper = page.gids.length > 0 ? Math.max(...page.gids) : 0;
      const ids = session.hitomi.ids;
      while (
        session.hitomi.pos < ids.length &&
        ids[session.hitomi.pos] > upper
      ) {
        session.hitomi.pos++;
      }
    }
  };

  /** 다음에 낼 hitomi id. EX에서 이미 본 것과 이미 낸 것은 건너뛴다 */
  const peekHitomi = (session: Session): number | null => {
    const { hitomi } = session;
    const ids = hitomi.ids ?? [];
    while (hitomi.pos < ids.length) {
      const id = ids[hitomi.pos];
      if (!session.ex.seen.has(id) && !session.emitted.has(id)) return id;
      hitomi.pos++;
    }
    return null;
  };

  const hasMore = (session: Session) =>
    session.ex.buffer.length > 0 ||
    !session.ex.done ||
    peekHitomi(session) !== null;

  const buildPage = async (
    session: Session,
    sessionId: number,
    index: number,
  ): Promise<UnifiedSearchPage> => {
    if (session.hitomi.ids === null) {
      const ids = await session.deps.fetchHitomiIds();
      session.hitomi.ids = [...ids].sort((a, b) => b - a);
    }
    if (!session.ex.started) await pullEx(session);

    const slots: Slot[] = [];
    while (slots.length < pageSize) {
      // EX 쪽이 비었으면 다음 페이지를 봐야 hitomi id가 EX에도 있는지 알 수 있다
      if (session.ex.buffer.length === 0 && !session.ex.done) {
        await pullEx(session);
        continue;
      }
      const exHead = session.ex.buffer[0];
      const hitomiHead = peekHitomi(session);
      if (!exHead && hitomiHead === null) break;

      if (exHead && (hitomiHead === null || exHead.id >= hitomiHead)) {
        session.ex.buffer.shift();
        if (session.emitted.has(exHead.id)) continue;
        session.emitted.add(exHead.id);
        slots.push({ kind: "ex", item: exHead });
        continue;
      }
      // EX는 id 내림차순이라, 지금 EX 머리보다 큰 hitomi id는 EX 뒤쪽에 나올 일이 없다
      session.hitomi.pos++;
      session.emitted.add(hitomiHead as number);
      slots.push({ kind: "hitomi", id: hitomiHead as number });
    }

    const resolved = await mapWithConcurrency(
      slots,
      lookupConcurrency,
      async (slot): Promise<GalleryDto | null> => {
        if (slot.kind === "ex") return slot.item;
        const dto = await session.deps.lookupHitomi(slot.id);
        return dto ? { ...dto, source: "hitomi" } : null;
      },
    );

    return {
      items: resolved.filter((item): item is GalleryDto => item !== null),
      nextCursor: hasMore(session) ? `m${sessionId}.${index + 1}` : null,
      totalText: session.totalText,
    };
  };

  /** 세션의 index번째 페이지. 페이지는 앞에서부터 차례로만 만들 수 있다 */
  const pageOf = (
    session: Session,
    sessionId: number,
    index: number,
  ): Promise<UnifiedSearchPage> => {
    const existing = session.pages[index];
    if (existing) return existing;
    if (index !== session.pages.length) {
      return Promise.reject(new Error(MERGED_EXPIRED_MESSAGE));
    }
    const previous = session.pages[index - 1] ?? Promise.resolve(null);
    const pending = previous.then(() => buildPage(session, sessionId, index));
    session.pages[index] = pending;
    // 실패한 페이지는 다시 만들 수 있게 비운다
    pending.catch(() => {
      if (session.pages[index] === pending) session.pages.length = index;
    });
    return pending;
  };

  const start = (deps: MergedSearchDeps, seek: string | null) => {
    const sessionId = nextSessionId++;
    sessions.set(sessionId, {
      deps,
      seek,
      ex: {
        cursor: null,
        started: false,
        done: false,
        buffer: [],
        seen: new Set(),
      },
      hitomi: { ids: null, pos: 0 },
      emitted: new Set(),
      totalText: null,
      pages: [],
    });
    while (sessions.size > maxSessions) {
      const oldest = sessions.keys().next();
      if (oldest.done) break;
      sessions.delete(oldest.value);
    }
    return pageOf(sessions.get(sessionId) as Session, sessionId, 0);
  };

  const search = (
    request: { cursor?: string | null; seek?: string | null },
    deps: MergedSearchDeps,
  ): Promise<UnifiedSearchPage> => {
    if (!request.cursor) return start(deps, request.seek ?? null);

    const match = CURSOR_PATTERN.exec(request.cursor);
    const session = match ? sessions.get(Number(match[1])) : undefined;
    if (!match || !session) {
      return Promise.reject(new Error(MERGED_EXPIRED_MESSAGE));
    }
    return pageOf(session, Number(match[1]), Number(match[2]));
  };

  return { search };
}
