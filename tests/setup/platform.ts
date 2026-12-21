import { installTestPlatform } from "../../src/main/platform/test-utils.js";

// 메인 프로세스 모듈은 최상위에서 platform()을 읽으므로 테스트 파일보다 먼저 깔아 둔다
installTestPlatform();
