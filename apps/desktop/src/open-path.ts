import { realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";

/**
 * Resolve a renderer-supplied file path only if it points to an existing regular
 * file strictly inside one of the currently open repositories.
 *
 * Resolving symlinks on both the target and each repo root prevents `..` and
 * symlink-escape tricks from turning `psq:openInEditor` into an arbitrary file
 * launcher.
 */
export function resolveAllowedEditorPath(
  file: unknown,
  openRepoPaths: readonly string[],
): string | null {
  if (typeof file !== "string" || file.length === 0 || file.includes("\0")) return null;
  if (!isAbsolute(file)) return null;

  let realTarget: string;
  try {
    realTarget = realpathSync(file);
    if (!statSync(realTarget).isFile()) return null;
  } catch {
    return null;
  }

  for (const root of openRepoPaths) {
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      continue;
    }
    const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
    if (realTarget.startsWith(prefix)) return realTarget;
  }

  return null;
}

export function formatEditorTarget(realPath: string, line: unknown): string {
  if (typeof line === "number" && Number.isInteger(line) && line > 0) {
    return `${realPath}:${line}`;
  }
  return realPath;
}
