import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  DEFAULT_PERSONA_ROOT,
  isAbsolutePath,
  isSafeRecordId,
  isWithinRoot,
  resolvePersonaPath,
  resolveSafeExistingPath,
} from "../../../src/persona/paths.js";

describe("persona paths", () => {
  const root = "C:/Projects/Arcon-new/data/persona";

  it("exports the default persona root", () => {
    expect(DEFAULT_PERSONA_ROOT).toBe("data/persona");
  });

  it("resolves a safe relative path inside the root", () => {
    const resolved = resolvePersonaPath(root, "characters/arcon.json");
    expect(resolved).toContain(path.join("data", "persona"));
    expect(resolved).toContain(path.join("characters", "arcon.json"));
  });

  it("rejects absolute paths", () => {
    expect(() => resolvePersonaPath(root, "/etc/passwd")).toThrow();
    expect(() => resolvePersonaPath(root, "C:/Windows/System32")).toThrow();
  });

  it("rejects path traversal segments", () => {
    expect(() => resolvePersonaPath(root, "../secret.json")).toThrow();
    expect(() => resolvePersonaPath(root, "characters/../../secret.json")).toThrow();
    expect(() => resolvePersonaPath(root, "./characters/arcon.json")).toThrow();
  });

  it("rejects NUL bytes", () => {
    expect(() => resolvePersonaPath(root, "characters\0/arcon.json")).toThrow();
  });

  it("rejects empty root and relative path", () => {
    expect(() => resolvePersonaPath("", "characters/arcon.json")).toThrow();
    expect(() => resolvePersonaPath(root, "")).toThrow();
  });

  it("isWithinRoot returns true for the root itself", () => {
    const resolvedRoot = path.resolve(root);
    expect(isWithinRoot(resolvedRoot, resolvedRoot)).toBe(true);
    expect(isWithinRoot(resolvedRoot, path.join(resolvedRoot, "characters", "arcon.json"))).toBe(true);
    expect(isWithinRoot(resolvedRoot, "C:/other/secret.json")).toBe(false);
  });

  it("isAbsolutePath detects drive-letter and POSIX absolute paths", () => {
    expect(isAbsolutePath("/etc/passwd")).toBe(true);
    expect(isAbsolutePath("C:/Windows")).toBe(true);
    expect(isAbsolutePath("characters/arcon.json")).toBe(false);
  });

  it("isSafeRecordId validates stable IDs", () => {
    expect(isSafeRecordId("arcon")).toBe(true);
    expect(isSafeRecordId("char_001")).toBe(true);
    expect(isSafeRecordId("a.b-c_d")).toBe(true);
    expect(isSafeRecordId("")).toBe(false);
    expect(isSafeRecordId("../escape")).toBe(false);
    expect(isSafeRecordId("/etc/passwd")).toBe(false);
    expect(isSafeRecordId("a".repeat(129))).toBe(false);
    expect(isSafeRecordId("a".repeat(128))).toBe(true);
  });
});


