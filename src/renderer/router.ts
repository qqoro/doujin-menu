import { createRouter, createWebHashHistory, RouteRecordRaw } from "vue-router";
import electronLog from "electron-log";
import Layout from "./components/layout/Layout.vue";
import Downloader from "./components/pages/Downloader.vue";
import Library from "./components/pages/Library.vue";
import Settings from "./components/pages/Settings.vue";
import Viewer from "./components/pages/Viewer.vue";
import { IS_REMOTE, IS_SERVER } from "./lib/runtime";

// 휴대폰 브라우저에는 electron-log를 받아 줄 메인 프로세스 연결이 없다
const log = IS_REMOTE ? console : electronLog;

log.log("[Router] 모듈 로드 시작");

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    redirect: "/library",
    component: Layout,
    children: [
      {
        path: "/library",
        name: "Library",
        component: Library,
      },
      {
        path: "/downloader",
        name: "Downloader",
        component: Downloader,
      },
      {
        path: "/settings",
        name: "Settings",
        component: Settings,
      },
      {
        path: "/statistics",
        name: "Statistics",
        component: () => import("./components/pages/Statistics.vue"),
      },
      // 연결 코드와 기기 관리는 PC에서 한다. 서버에는 PC가 없어 기기 목록만 보여 준다
      ...(IS_REMOTE
        ? [
            {
              path: "/mobile",
              name: "ServerDevices",
              component: () => import("./components/pages/ServerDevices.vue"),
              beforeEnter: () => (IS_SERVER ? true : "/library"),
            },
          ]
        : [
            {
              path: "/mobile",
              name: "Mobile",
              component: () => import("./components/pages/Mobile.vue"),
            },
          ]),
      {
        path: "/history",
        name: "History",
        component: () => import("./components/pages/History.vue"),
      },
      {
        path: "/series-manager",
        name: "SeriesManager",
        component: () => import("./components/pages/SeriesManager.vue"),
      },
      {
        path: "/browse",
        name: "Browse",
        component: () => import("./components/pages/Browse.vue"),
      },
      {
        path: "/duplicates",
        name: "Duplicates",
        component: () => import("./components/pages/Duplicates.vue"),
      },
    ],
  },
  {
    path: "/viewer/:id",
    name: "Viewer",
    component: Viewer,
  },
  // 받지 않은 히토미 갤러리를 바로 본다. 책 id와 겹치지 않게 경로를 한 칸 더 둔다
  {
    path: "/viewer/hitomi/:galleryId",
    name: "GalleryViewer",
    component: Viewer,
  },
  // 히토미에 없는 EX 갤러리. 토큰은 쿼리(token)로 받는다
  {
    path: "/viewer/ehentai/:gid",
    name: "EhGalleryViewer",
    component: Viewer,
  },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

log.log("[Router] 라우터 생성 완료");

router.beforeEach((to, from, next) => {
  log.log(`[Router] beforeEach: ${from.path} → ${to.path}`);
  next();
});

router.afterEach((to) => {
  log.log(`[Router] afterEach: ${to.path} 이동 완료`);
});
