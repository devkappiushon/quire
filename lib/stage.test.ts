import { describe, expect, it } from "vitest";
import { stageFrame, stageOrigin, stageSandbox } from "./stage";

describe("stageOrigin", () => {
  it("keeps only the origin of an https address", () => {
    expect(stageOrigin("https://stage.example.com/stage/x?y=1")).toBe("https://stage.example.com");
  });

  it("allows plain http only on this machine", () => {
    expect(stageOrigin("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(stageOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(stageOrigin("http://stage.example.com")).toBe("");
  });

  it("ignores a missing or broken value", () => {
    expect(stageOrigin(undefined)).toBe("");
    expect(stageOrigin("")).toBe("");
    expect(stageOrigin("not a url")).toBe("");
    expect(stageOrigin("javascript:alert(1)")).toBe("");
  });
});

describe("stageFrame", () => {
  const app = "https://app.example.com";

  it("keeps the stage on the app's origin and opaque when no stage origin is set", () => {
    const frame = stageFrame("", app);
    expect(frame.src("/stage/a/index.html?c=x")).toBe("/stage/a/index.html?c=x");
    expect(frame.sandbox).toBe(stageSandbox(false));
    expect(frame.sandbox).not.toContain("allow-same-origin");
    expect(frame.trusts("null")).toBe(true);
    expect(frame.trusts(app)).toBe(true);
    expect(frame.trusts("https://evil.example")).toBe(false);
  });

  it("loads the stage from its own origin and trusts only that origin", () => {
    const frame = stageFrame("https://stage.example.net", app);
    expect(frame.src("/stage/a/index.html?c=x")).toBe("https://stage.example.net/stage/a/index.html?c=x");
    expect(frame.sandbox).toBe(stageSandbox(true));
    expect(frame.sandbox).toContain("allow-same-origin");
    expect(frame.trusts("https://stage.example.net")).toBe(true);
    expect(frame.trusts("null")).toBe(false);
    expect(frame.trusts(app)).toBe(false);
  });

  it("never gives the stage the app's own origin", () => {
    const frame = stageFrame(app, app);
    expect(frame.src("/stage/a/index.html")).toBe("/stage/a/index.html");
    expect(frame.sandbox).not.toContain("allow-same-origin");
  });
});
