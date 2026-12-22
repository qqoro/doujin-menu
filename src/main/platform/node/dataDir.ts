import { accessSync, constants, mkdirSync, readdirSync } from "fs";
import { join } from "path";

/**
 * 데이터 폴더를 만들고 쓸 수 있는지 본다. 문제가 있으면 안내 문구를 돌려준다.
 * 폴더만 쓸 수 있고 안의 DB나 설정이 다른 계정 소유인 경우까지 잡으려고 바로 아래 항목도 확인한다.
 */
export function prepareDataDir(dataDir: string): string | null {
  let target = dataDir;
  try {
    mkdirSync(dataDir, { recursive: true });
    accessSync(dataDir, constants.W_OK);
    for (const name of readdirSync(dataDir)) {
      target = join(dataDir, name);
      accessSync(target, constants.W_OK);
    }
    return null;
  } catch {
    const message = `데이터 폴더에 쓸 수 없습니다: ${target}`;
    if (!process.getuid || !process.getgid) return message;
    const owner = `${process.getuid()}:${process.getgid()}`;
    return [
      `${message} (실행 계정 ${owner})`,
      `폴더 소유자를 실행 계정에 맞추거나(Docker라면 호스트에서 sudo chown -R ${owner} data),`,
      "Docker의 .env에 적은 PUID와 PGID를 폴더 소유자에 맞추세요.",
    ].join("\n");
  }
}
