import { ipcRenderer } from "@/api";
import { useQuery, useQueryClient } from "@tanstack/vue-query";
import {
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  watch,
} from "vue";
import { useRoute } from "vue-router";
import type { IpcChannels } from "../../types/ipc";

type Config = IpcChannels["get-config"]["response"];

type ViewSettingsKey =
  | "libraryViewSettings"
  | "seriesViewSettings"
  | "historyViewSettings"
  | "browseViewSettings";

export type ViewSettings<K extends ViewSettingsKey> = NonNullable<Config[K]>;

/**
 * 화면의 보기 상태(정렬·필터·보기 방식)를 설정에 저장하고 다음 실행 때 되살린다.
 *
 * 설정에서 읽어 온 값을 화면에 넣는 것도 "변경"으로 잡히므로, 그 대입이 끝난
 * 다음 틱부터의 변경만 저장한다.
 */
export function useViewSettings<K extends ViewSettingsKey>(
  key: K,
  options: {
    /** 저장돼 있던 값을 화면 상태에 넣는다 */
    restore: (saved: ViewSettings<K>) => void;
    /** 지금 화면 상태에서 저장할 값을 만든다 */
    current: () => ViewSettings<K>;
    /** 저장을 미루는 시간(ms). 0이면 바뀌는 즉시 저장한다 */
    debounce?: number;
  },
) {
  const { restore, current, debounce = 0 } = options;
  const queryClient = useQueryClient();
  const route = useRoute();
  const ownPath = route.path;

  const { data: config, isSuccess: isConfigLoaded } = useQuery({
    queryKey: ["config"],
    queryFn: () => ipcRenderer.invoke("get-config"),
  });

  const canSave = ref(false);

  watch(
    isConfigLoaded,
    (loaded) => {
      if (!loaded) return;
      const saved = config.value?.[key];
      if (saved) restore(saved as ViewSettings<K>);
      nextTick(() => {
        canSave.value = true;
      });
    },
    { immediate: true },
  );

  const save = async (value: ViewSettings<K>) => {
    // 뷰어에 다녀오면 화면이 새로 만들어지며 캐시의 설정으로 되살아난다.
    // 저장 응답을 기다리면 그때 옛 값이 읽힌다
    queryClient.setQueryData<Config>(["config"], (cached) =>
      cached ? { ...cached, [key]: value } : cached,
    );
    await ipcRenderer.invoke("set-config", { key, value });
    queryClient.invalidateQueries({ queryKey: ["config"] });
  };

  // 저장을 기다리는 값. 변경 시점의 값을 잡아 둬야 떠나는 순간 그대로 내보낼 수 있다
  let pending: { value: ViewSettings<K>; timer: number } | null = null;

  const flushPending = () => {
    if (!pending) return;
    window.clearTimeout(pending.timer);
    const { value } = pending;
    pending = null;
    void save(value);
  };

  watch(
    () => JSON.stringify(current()),
    () => {
      if (!canSave.value) return;
      // 다른 화면으로 넘어가는 순간의 주소 쿼리가 이 화면의 상태에 섞여 들 수 있다.
      // 그 값은 사용자가 고른 것이 아니므로 저장하지 않는다
      if (route.path !== ownPath) return;

      const value = current();
      if (pending) window.clearTimeout(pending.timer);
      if (debounce <= 0) {
        pending = null;
        void save(value);
        return;
      }
      pending = { value, timer: window.setTimeout(flushPending, debounce) };
    },
  );

  // 저장을 미루는 사이 화면을 떠나면 그 변경이 설정에 남지 않는다
  onDeactivated(() => {
    flushPending();
    canSave.value = false;
  });
  onBeforeUnmount(flushPending);

  onActivated(() => {
    if (isConfigLoaded.value) canSave.value = true;
  });

  return { config, isConfigLoaded };
}
