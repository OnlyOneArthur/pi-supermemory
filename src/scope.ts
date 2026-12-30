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
  // shortcut: omits path hash to match Supermemory MCP `sm_project_<name>`; two repos with identical folder names share a namespace.
  const base = sanitizeSegment(path.basename(root), 80);
  return `sm_project_${base}`;
}

export function resolveUserNamespace(userId: string): string {
  return `user_${sanitizeSegment(userId)}`;
}
