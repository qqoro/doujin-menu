import { spawnSync } from "child_process";
import fs from "fs/promises";
import { exit } from "process";
import { gte, prerelease, valid } from "semver";

const file = await fs.readFile("package.json");
const json = JSON.parse(file.toString());
const version = "v" + json.version;

// electron-updater는 alpha·beta 설치본만 정식판으로 올려 준다. 다른 이름(-rc 등)으로
// 내면 그 설치본은 같은 이름의 다음 시험판만 찾고 정식판 알림을 받지 못한다
const prereleaseName = prerelease(json.version)?.[0];
if (prereleaseName !== undefined && prereleaseName !== "beta") {
  console.log(
    `시험판은 -beta만 사용합니다. (예: 1.33.0-beta.1) 현재 버전: ${json.version}`,
  );
  exit(1);
}

const git = spawnSync("git", ["tag", "--list"]);
const tags = git.stdout
  .toString()
  .trim()
  .split("\n")
  .map((tag) => tag.trim());

if (!tags.every((tag) => !valid(tag) || gte(version, tag))) {
  console.log(
    "버전을 확인해주세요! package.json버전이 태그에 지정된 버전으로 업데이트되지 않았습니다.",
  );
  exit(1);
}
