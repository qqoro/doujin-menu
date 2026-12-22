import eslint from "@eslint/js";
import pluginTs from "@typescript-eslint/eslint-plugin";
import eslintConfigPrettier from "eslint-config-prettier";
import pluginPrettier from "eslint-plugin-prettier";
import eslintPluginVue from "eslint-plugin-vue";
import globals from "globals";
import typescriptEslint from "typescript-eslint";
import parserVue from "vue-eslint-parser";

const electronImports = () =>
  [
    "electron",
    "electron-log",
    "electron-store",
    "electron-updater",
    "electron-window-state",
  ].map((name) => ({
    name,
    message:
      "electron은 platform/electron, desktop, main.ts에서만 import합니다. 그 밖에서는 platform/index.js를 쓰세요.",
  }));

const processImports = () =>
  ["child_process", "node:child_process"].map((name) => ({
    name,
    message:
      "프로세스 실행은 desktop에서만 합니다. 서버에 열리면 접속한 쪽이 서버에서 프로그램을 띄울 수 있습니다.",
  }));

export default typescriptEslint.config(
  {
    ignores: [
      "*.d.ts",
      "**/coverage",
      "**/dist",
      "**/components/ui",
      "**/build",
    ],
  },
  {
    extends: [
      eslint.configs.recommended,
      ...typescriptEslint.configs.recommended,
      ...eslintPluginVue.configs["flat/recommended"],
    ],
    files: ["**/*.{ts,vue}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
      parser: parserVue,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        extraFileExtensions: [".vue"],
        parser: typescriptEslint.parser,
      },
    },
    plugins: {
      vue: eslintPluginVue,
      "@typescript-eslint": pluginTs,
      prettier: pluginPrettier,
    },
    rules: {
      "vue/component-name-in-template-casing": ["error", "PascalCase"],
      "vue/attribute-hyphenation": ["error", "always"],
      "vue/multi-word-component-names": "off",
      "vue/require-default-prop": "off",

      "prettier/prettier": [
        "warn",
        {
          endOfLine: "auto",
        },
      ],

      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "all",
          argsIgnorePattern: "^_",
          caughtErrors: "all",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // 맨 console은 main.log에 남지 않아 제보받은 디버그 파일에서 오류가 보이지 않는다
    files: ["src/**/*.{ts,vue}"],
    ignores: ["src/main/db/migrations/**"],
    rules: {
      "no-console": "error",
    },
  },
  {
    // 메인 프로세스 코드는 Electron 없이 서버로도 돌아야 한다
    files: ["src/main/**/*.ts"],
    ignores: [
      "src/main/platform/electron/**",
      "src/main/desktop/**",
      "src/main/main.ts",
      "src/main/updater.ts",
      "src/main/preload.ts",
      "src/main/handlers/windowHandler.ts",
      "src/main/workers/**",
      "src/main/web/tailscale.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [...electronImports(), ...processImports()] },
      ],
    },
  },
  {
    // electron 허용 목록에 있어도 프로세스 실행은 따로 막는다.
    // tailscale.ts는 고정된 CLI 이름만 실행하고 PC의 모바일 페이지에서만 불린다
    files: [
      "src/main/updater.ts",
      "src/main/preload.ts",
      "src/main/main.ts",
      "src/main/handlers/windowHandler.ts",
      "src/main/platform/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", { paths: processImports() }],
    },
  },
  {
    // 같은 이름의 규칙은 합쳐지지 않고 뒤의 것이 이기므로 워커용 규칙에 둘을 함께 적는다
    files: ["src/main/workers/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...electronImports(), ...processImports()],
          patterns: [
            {
              group: ["**/platform/index.js", "**/platform/index"],
              message: "워커 스레드에는 플랫폼이 설치되지 않습니다.",
            },
          ],
        },
      ],
    },
  },
  {
    // 서버는 화면이 없는 곳에서 뜬다. 이 모듈들을 끌어오면 PC 앱은 멀쩡하고 서버만 죽는다
    files: [
      "src/main/server.ts",
      "src/main/web/serverController.ts",
      "src/main/platform/node/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...electronImports(), ...processImports()],
          patterns: [
            {
              group: [
                "**/desktop/**",
                "**/updater.js",
                "**/windowHandler.js",
                "**/platform/electron/**",
                "**/web/tailscale.js",
                "**/web/mobileWebController.js",
              ],
              message:
                "서버 진입점은 Electron에 기대는 모듈을 import하지 않습니다.",
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
