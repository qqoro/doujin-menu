<script setup lang="ts">
import { getAppVersion, ipcRenderer, isFullscreen } from "@/api";
import { useKeybindings } from "@/composables/useKeybindings";
import { cn } from "@/lib/utils";
import { useJobStore } from "@/store/jobStore";
import { useSubscriptionStore } from "@/store/subscriptionStore";
import { useUiStore } from "@/store/uiStore";
import { storeToRefs } from "pinia";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { toast } from "vue-sonner";
import AppLock from "../common/AppLock.vue";
import ChangelogDialog from "../common/ChangelogDialog.vue";
import Header from "./Header.vue";
import MobileNavDrawer from "./MobileNavDrawer.vue";
import Sidebar from "./Sidebar.vue";
import type { IpcListener } from "../../../types/ipc";

const subscriptionStore = useSubscriptionStore();
const jobStore = useJobStore();
const uiStore = useUiStore();
const { isSidebarCollapsed, screenRotation } = storeToRefs(uiStore);

const open = ref(false);
const isNavOpen = ref(false);

// 화면 회전 스타일 계산
const rotationStyle = computed(() => {
  const rotation = screenRotation.value;
  if (rotation === 0) return {};

  if (rotation === 90 || rotation === 270) {
    // 90도/270도 회전 시 width/height 교체 필요
    return {
      transform: `rotate(${rotation}deg)`,
      transformOrigin: "center center",
      width: "100vh",
      height: "100vw",
      position: "fixed" as const,
      top: "50%",
      left: "50%",
      marginLeft: "-50vh",
      marginTop: "-50vw",
    };
  }

  // 180도 회전
  return {
    transform: "rotate(180deg)",
    transformOrigin: "center center",
  };
});

// 레이아웃 전역 단축키 등록
useKeybindings("layout", {
  "layout:fullscreen": () => {
    ipcRenderer.send("fullscreen-toggle-window");
  },
  "layout:minimize": async () => {
    // 전체화면 상태이면 전체화면 해제 후 반환
    if (await isFullscreen()) {
      ipcRenderer.send("set-fullscreen-window", false);
      return;
    }
    ipcRenderer.send("minimize-window");
  },
});

// 구독 상태 리스너는 여기서 건다. Downloader에서 걸면 다운로더를 한 번도
// 열지 않은 세션에서 사이드바 빨간 점이 뜨지 않는다
onMounted(() => {
  subscriptionStore.initialize();
  jobStore.initialize();
});

onUnmounted(() => {
  subscriptionStore.cleanup();
  jobStore.cleanup();
});

// 뷰어 창에는 띄우지 않는다. 메인 창의 Layout 한 곳에서만 받는다
const handleOriginalsPauseChanged: IpcListener<
  "ehentai-originals-pause-changed"
> = (_event, pause) => {
  // 해제는 사용자가 직접 누른 것이라 알리지 않는다
  if (pause.until === null) return;
  toast.warning("GP가 차감되어 24시간 동안 원본 대신 리샘플링으로 받습니다.");
};

onMounted(() => {
  ipcRenderer.on(
    "ehentai-originals-pause-changed",
    handleOriginalsPauseChanged,
  );
});

onUnmounted(() => {
  ipcRenderer.off(
    "ehentai-originals-pause-changed",
    handleOriginalsPauseChanged,
  );
});

onMounted(async () => {
  const config = await ipcRenderer.invoke("get-config");
  const version = await getAppVersion();
  if (config.lastSeenChangelog !== version) {
    open.value = true;
  }
});
</script>

<template>
  <!-- 휴대폰처럼 좁은 폭(@max-2xl/app)에서는 사이드바를 서랍으로 접는다 -->
  <div class="@container/app">
    <div
      :class="
        cn(
          'bg-background grid grid-rows-[auto_1fr] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] transition-[grid-template-columns] duration-300 ease-in-out',
          // 회전된 경우 h-full, 아니면 h-screen 사용
          screenRotation === 90 || screenRotation === 270
            ? 'h-full'
            : 'h-screen',
          isSidebarCollapsed ? 'grid-cols-[4rem_1fr]' : 'grid-cols-[14rem_1fr]',
          '@max-2xl/app:grid-cols-[1fr]',
        )
      "
      :style="rotationStyle"
    >
      <Header
        class="col-span-2 @max-2xl/app:col-span-1"
        @open-nav="isNavOpen = true"
      />
      <Sidebar class="row-start-2 min-h-0 @max-2xl/app:hidden" />
      <AppLock v-if="uiStore.isLocked" />
      <main
        v-else
        class="bg-background col-start-2 row-start-2 overflow-y-auto p-6 @max-2xl/app:col-start-1 @max-2xl/app:p-3 @max-2xl/app:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <router-view v-slot="{ Component }">
          <keep-alive
            :include="['Library', 'Downloader', 'History', 'SeriesManager']"
          >
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </main>
      <ChangelogDialog v-model:open="open" />
      <MobileNavDrawer v-model:open="isNavOpen" />
    </div>
  </div>
</template>
