import electronLog from "electron-log";
import { IS_REMOTE } from "./runtime";

/** main.log에 남는 로거. 브라우저로 접속한 화면에는 받아 줄 메인 프로세스 연결이 없다 */
export const log = IS_REMOTE ? console : electronLog;
