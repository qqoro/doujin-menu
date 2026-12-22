import chalk from "chalk";
import { rmSync } from "fs";
import { join } from "path";
import { build } from "vite";
import { buildLicenseInfo } from "./license.js";
import compileTs from "./private/tsc.js";
const { blueBright, greenBright, redBright } = chalk;

// 서버용 빌드. PC 앱 빌드(build.js)에서 electron-builder 단계가 없는 것이다
const root = join(import.meta.dirname, "..");

console.log(blueBright("Cleaning build directory..."));
rmSync(join(root, "build"), { recursive: true, force: true });

console.log(blueBright("Transpiling renderer & main..."));

try {
  await buildLicenseInfo();
  await Promise.all([
    build({
      configFile: join(root, "vite.config.js"),
      base: "./",
      mode: "production",
    }),
    compileTs(join(root, "src", "main")),
  ]);
  console.log(
    greenBright("Server build ready: node build/main/main/server.js"),
  );
} catch (error) {
  console.error(redBright("Server build failed."), error);
  process.exit(1);
}
