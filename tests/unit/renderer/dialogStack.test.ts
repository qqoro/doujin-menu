import { describe, expect, it } from "vitest";
import {
  enterDialog,
  isTopDialog,
  leaveDialog,
} from "../../../src/renderer/lib/dialogStack";

describe("dialogStack", () => {
  it("나중에 열린 창이 맨 위다", () => {
    const lower = Symbol("lower");
    const upper = Symbol("upper");

    enterDialog(lower);
    expect(isTopDialog(lower)).toBe(true);

    enterDialog(upper);
    expect(isTopDialog(upper)).toBe(true);
    expect(isTopDialog(lower)).toBe(false);

    leaveDialog(upper);
    expect(isTopDialog(lower)).toBe(true);

    leaveDialog(lower);
    expect(isTopDialog(lower)).toBe(false);
  });

  it("아래 창이 먼저 닫혀도 위 창은 맨 위로 남는다", () => {
    const lower = Symbol("lower");
    const upper = Symbol("upper");
    enterDialog(lower);
    enterDialog(upper);

    leaveDialog(lower);

    expect(isTopDialog(upper)).toBe(true);
    leaveDialog(upper);
  });

  it("같은 창을 두 번 넣어도 한 번만 들어간다", () => {
    const only = Symbol("only");
    enterDialog(only);
    enterDialog(only);

    leaveDialog(only);

    expect(isTopDialog(only)).toBe(false);
  });
});
