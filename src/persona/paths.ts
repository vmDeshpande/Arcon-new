// Path safety for the persona data root.
//
// All persona reads and writes resolve inside the configured root. Absolute
// paths, ".." segments, and symlinks that escape the root are rejected.

import { resolve, sep } from "node:path";
import { realpathSync } from "node:fs";

export const DEFAULT_PERSONA_ROOT = "data/persona";

export function resolvePersonaPath(root: string, relativePath: string): string {
  if (typeof root !== "string" || root.length === 0) {
    throw new Error("Persona data root must be a non-empty string.");
  }
  if (typeof relativePath !== "string" || relativePath.length === 0) {
    throw new Error("Persona relative path must be a non-empty string.");
  }
  if (relativePath.includes("\0")) {
    throw new Error("Persona relative path contains a NUL byte.");
  }
  if (isAbsolutePath(relativePath)) {
    throw new Error("Persona relative path must not be absolute.");
  }

  const normalized = relativePath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === ".." || segment === ".")) {
    throw new Error("Persona relative path must not contain '.' or '..' segments.");
  }

  const rootResolved = resolve(root);
  const candidate = resolve(rootResolved, normalized);
  if (!isWithinRoot(rootResolved, candidate)) {
    throw new Error("Persona path resolves outside the configured data root.");
  }
  return candidate;
}

export function isAbsolutePath(value: string): boolean {
  if (value.startsWith("/")) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return false;
}

export function isWithinRoot(rootResolved: string, candidate: string): boolean {
  const rootWithSep = rootResolved.endsWith(sep) ? rootResolved : rootResolved + sep;
  return candidate === rootResolved || candidate.startsWith(rootWithSep);
}

/** Resolve an existing path and re-check containment to block symlink escapes. */
export function resolveSafeExistingPath(root: string, relativePath: string): string {
  const candidate = resolvePersonaPath(root, relativePath);
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    return candidate;
  }
  const rootReal = realpathSync(rootResolvedRoot(root));
  if (!isWithinRoot(rootReal, real)) {
    throw new Error("Persona path resolves outside the configured data root via symlink.");
  }
  return candidate;
}

function rootResolvedRoot(root: string): string {
  return resolve(root);
}

export function isSafeRecordId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
}