# 동인메뉴판 서버. Electron 없이 Node만으로 뜬다.
# glibc 기반 이미지를 쓴다. better-sqlite3, sharp, impit의 프리빌트가 musl(Alpine)과 맞지 않을 수 있다.

# 빌드와 설치는 빌드하는 기기의 CPU로 돌리고 마지막 단계는 복사만 한다.
# 마지막 단계에 RUN을 넣으면 다른 CPU용으로 빌드할 때 에뮬레이터가 필요해진다.

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
# 빌드에는 Electron 실행 파일이 필요 없다. 타입만 쓴다
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 HUSKY=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build:server

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS deps
ARG TARGETARCH
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# 개발 의존성(Electron 포함) 없이 설치한다. prepare 스크립트(husky)는 돌리지 않는다.
# 네이티브 모듈은 전부 프리빌트라 대상 CPU용을 골라 받기만 하면 된다
RUN case "$TARGETARCH" in \
      amd64) cpu=x64 ;; \
      arm64) cpu=arm64 ;; \
      *) echo "지원하지 않는 CPU입니다: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    pnpm install --prod --frozen-lockfile --ignore-scripts --os=linux --cpu="$cpu" --libc=glibc

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DM_DATA_DIR=/data
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/build ./build
VOLUME /data
EXPOSE 47900
CMD ["node", "build/main/main/server.js"]
