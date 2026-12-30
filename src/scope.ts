import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export type MemoryScope = "project" | "user";

export interface NamespaceContext {
  projectNs: string;
  userNs: string;
}

export function sanitizeSegment(input: string, maxLen?: number): string {
  let s = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (maxLen !== undefined && s.length > maxLen) {
    s = s.slice(0, maxLen).replace(/-+$/g, "");
  }

  return s || "default";
}

export function findProjectRoot(cwd: string): string {
  const start = path.resolve(cwd);
  let dir = start;

  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return start;
    }
    dir = parent;
  }
}

export function resolveProjectNamespace(cwd: string): string {
  const root = findProjectRoot(cwd);
  const base = sanitizeSegment(path.basename(root), 40);
  const hash = crypto.createHash("sha256").update(root).digest("hex").slice(0, 8);
  return `proj_${base}_${hash}`;
}

export function resolveUserNamespace(userId: string): string {
  return `user_${sanitizeSegment(userId)}`;
}
