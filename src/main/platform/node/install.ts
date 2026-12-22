import { readServerEnv, type ServerEnv } from "../../web/serverEnv.js";
import { installPlatform } from "../index.js";
import { prepareDataDir } from "./dataDir.js";
import { createNodePlatform } from "./nodePlatform.js";

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};

const parsed = readServerEnv(process.env);
if (!parsed.ok) fail(parsed.message);

/** 서버 진입점이 쓰는 실행 설정. 이 모듈이 import될 때 한 번 읽는다 */
export const serverEnv: ServerEnv = (parsed as { value: ServerEnv }).value;

const dataDirProblem = prepareDataDir(serverEnv.dataDir);
if (dataDirProblem) fail(dataDirProblem);

installPlatform(createNodePlatform({ dataDir: serverEnv.dataDir }));
