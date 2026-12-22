<p align="center">
  <img src="src/main/static/logo.png" width="96" alt="동인메뉴판 로고" />
</p>

<h1 align="center">동인메뉴판</h1>

<p align="center">
  만화책 라이브러리를 정리하고, 읽고, 모으는 Windows 데스크톱 앱<br />
  서버에 띄워 브라우저로도 볼 수 있습니다
</p>

<p align="center">
  <a href="https://github.com/qqoro/doujin-menu/releases/latest"><img src="https://img.shields.io/github/v/release/qqoro/doujin-menu?label=release" alt="최신 릴리즈" /></a>
  <a href="https://github.com/qqoro/doujin-menu/releases"><img src="https://img.shields.io/github/downloads/qqoro/doujin-menu/total" alt="누적 다운로드" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 라이선스" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2B-0078D4" alt="Windows 10 이상" />
</p>

<p align="center">
  <img src="screenshots.webp" alt="동인메뉴판 화면" />
</p>

## ✨ 주요 기능

| 기능                | 설명                                                                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **라이브러리**      | 폴더와 ZIP/CBZ를 그대로 읽고, [Hitomi-Downloader](https://github.com/KurtBestor/Hitomi-Downloader)의 `info.txt`에서 메타데이터를 자동으로 가져옵니다. `artist:` `tag:` `-tag:` 같은 접두어 검색, 읽음 상태·폴더별 필터, 별점·즐겨찾기, 검색 프리셋, 책 정보 직접 수정을 지원합니다. |
| **둘러보기 · 통계** | 작가·태그·시리즈·그룹·캐릭터별로 컬렉션을 탐색하고, 읽기 기록과 이용 통계를 확인합니다.                                                                                                                                                                                             |
| **시리즈 관리**     | 제목과 메타데이터를 분석해 시리즈를 자동으로 묶고, 수동 편집·병합·분할도 가능합니다. 시리즈 안에서 이전/다음 책으로 바로 이동합니다.                                                                                                                                                |
| **뷰어**            | 좌→우, 우→좌, 웹툰 스크롤 읽기 방향과 더블 페이지를 지원합니다. 이어읽기·북마크, 마지막 장에서 다음 책 자동 이동, 별도 창 열람, 단축키 재설정까지 갖췄습니다.                                                                                                                       |
| **다운로더**        | hitomi와 ExHentai를 함께 검색해 지정한 폴더로 내려받습니다. 받지 않고 바로 볼 수도 있습니다. 일시정지·재개·재시도가 되는 큐, 앱 재시작 시 자동 복구, CBZ 자동 압축, 검색어 구독으로 신작 알림을 받습니다.                                                                           |
| **휴대폰 접속**     | PC에서 켜 두면 휴대폰 브라우저로 라이브러리를 보고 읽을 수 있습니다.                                                                                                                                                                                                                |
| **중복 정리**       | 같은 ID·제목·표지를 기준으로 중복 사본을 찾아 한 번에 정리합니다.                                                                                                                                                                                                                   |
| **그 외**           | 40종 이상의 테마, 앱 잠금, 데이터베이스 백업·복원, 자동 업데이트를 제공합니다.                                                                                                                                                                                                      |

## 🚀 설치

### Windows

[릴리즈 페이지](https://github.com/qqoro/doujin-menu/releases/latest)에서 원하는 형식을 내려받아 실행하면 됩니다. Windows 10 이상을 지원합니다.

| 파일                             | 설명                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| `doujin-menu-setup-x.x.x.exe`    | **설치형.** 시작 메뉴에 등록되고, 새 버전이 나오면 앱 안에서 자동으로 업데이트됩니다.             |
| `doujin-menu-portable-x.x.x.exe` | **무설치형.** 설치 없이 바로 실행됩니다. 새 버전이 나오면 알림과 함께 릴리즈 페이지로 안내합니다. |

### 서버

Docker로 띄워 두고 휴대폰이나 다른 PC의 브라우저로 볼 수 있습니다.

```bash
mkdir doujin-menu && cd doujin-menu
curl -fL -o docker-compose.yml https://raw.githubusercontent.com/qqoro/doujin-menu/master/docker-compose.example.yml
mkdir data library
```

같은 폴더에 `.env` 파일을 만듭니다.

```ini
# 접속 비밀번호 (8자 이상)
DM_PASSWORD=
# 리버스 프록시로 연결하면 127.0.0.1, 직접 접속하면 0.0.0.0
DM_HOST=127.0.0.1
# 파일을 소유할 계정. 터미널에서 id -u, id -g로 확인
PUID=1000
PGID=1000
```

`docker compose up -d`로 실행하고 `http://서버주소:47900`(리버스 프록시라면 그 주소)에 접속합니다. 만화는 `library` 폴더에 넣고, 설정 → 라이브러리에서 `/library`를 추가하세요.

업데이트할 때는 `docker compose pull && docker compose up -d`를 실행합니다.

> [!NOTE]
> `0.0.0.0`은 공인 IP가 있는 서버라면 암호화 없이 인터넷에도 열립니다.

## 🛠️ 기술 스택

| 영역          | 기술                                                                 |
| ------------- | -------------------------------------------------------------------- |
| 데스크톱 셸   | Electron 44 (서버는 Node.js)                                         |
| UI            | Vue 3 (Composition API) · Vue Router · Pinia                         |
| 스타일        | Tailwind CSS 4 · shadcn-vue (Reka UI) · Iconify (Solar)              |
| 데이터        | SQLite 3 (better-sqlite3) · Knex · TanStack Vue Query                |
| 파일 처리     | yauzl (ZIP 읽기) · archiver (CBZ 생성) · sharp (썸네일, 워커 스레드) |
| 다운로더      | node-hitomi · impit (ExHentai)                                       |
| 빌드 · 테스트 | Vite · electron-builder · Vitest · ESLint · Prettier                 |

## 🧑‍💻 개발하기

Node.js 22와 pnpm이 필요합니다. 정확한 버전은 `.node-version`과 `package.json`의 `packageManager`를 따릅니다.

```bash
pnpm install
pnpm dev
```

| 명령                          | 설명                                                    |
| ----------------------------- | ------------------------------------------------------- |
| `pnpm dev`                    | Vite 개발 서버와 Electron을 함께 실행합니다 (핫 리로드) |
| `pnpm build`                  | 타입 검사 후 Windows 인스톨러(NSIS)를 만듭니다          |
| `pnpm build:port`             | 타입 검사 후 Windows 포터블 버전을 만듭니다             |
| `pnpm build:server`           | 서버를 빌드합니다. Docker 이미지도 이 명령을 씁니다     |
| `pnpm start:server`           | 빌드한 서버를 `.env` 설정으로 실행합니다                |
| `pnpm test`                   | Vitest 단위 테스트를 실행합니다                         |
| `pnpm typecheck`              | `vue-tsc --noEmit`으로 타입을 검사합니다                |
| `pnpm lint` / `pnpm lint:fix` | ESLint 검사 / 자동 수정                                 |
| `pnpm format`                 | Prettier로 `src`를 포맷합니다                           |

## 📄 라이선스

[MIT](LICENSE) © qqoro
