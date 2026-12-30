import { execFileSync } from "node:child_process";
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

function runGit(args: string[], cwd: string): string | null {
  try {
    const out = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function normalizeGitRemote(remoteUrl: string): string | null {
  const raw = remoteUrl.trim();
  if (!raw) return null;

  let normalized: string;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "file:") {
        normalized = `file:${decodeURIComponent(parsed.pathname)}`;
      } else {
        normalized = `${parsed.hostname.toLowerCase()}${
          parsed.port ? `:${parsed.port}` : ""
        }/${parsed.pathname.replace(/^\/+/, "")}`;
      }
    } catch {
      normalized = raw;
    }
  } else {
    const scpStyle = raw.match(/^(?:[^@/]+@)?([^:]+):(.+)$/);
    normalized = scpStyle
      ? `${scpStyle[1].toLowerCase()}/${scpStyle[2]}`
      : `file:${path.resolve(raw)}`;
  }

  return normalized
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/\/{2,}/g, "/")
    .toLowerCase();
}

function getGitRepoInfo(cwd: string): {
  name: string | null;
  normalizedRemote: string | null;
} {
  const remoteUrl = runGit(["remote", "get-url", "origin"], cwd);
  if (!remoteUrl) return { name: null, normalizedRemote: null };
  const normalizedRemote = normalizeGitRemote(remoteUrl);
  const displayRemote = remoteUrl.replace(/\/+$/, "").replace(/\.git$/i, "");
  const separator = Math.max(
    displayRemote.lastIndexOf("/"),
    displayRemote.lastIndexOf(":"),
  );
  const name = displayRemote.slice(separator + 1) || null;
  return { name, normalizedRemote };
}

function sanitizeRepoName(name: string): string {
  const sanitized = name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return (sanitized || "unknown").slice(0, 72).replace(/_+$/g, "") || "unknown";
}

export function findProjectRoot(cwd: string): string {
  const start = path.resolve(cwd);
  const isolateWorktrees = process.env.SUPERMEMORY_ISOLATE_WORKTREES === "true";

  if (isolateWorktrees) {
    const top = runGit(["rev-parse", "--show-toplevel"], start);
    if (top) return top;
  } else {
    const gitCommonDir = runGit(["rev-parse", "--git-common-dir"], start);
    if (gitCommonDir) {
      if (gitCommonDir === ".git") {
        const top = runGit(["rev-parse", "--show-toplevel"], start);
        if (top) return top;
      } else {
        const resolved = path.resolve(start, gitCommonDir);
        if (
          path.basename(resolved) === ".git" &&
          !resolved.includes(`${path.sep}.git${path.sep}`)
        ) {
          return path.dirname(resolved);
        }
        const top = runGit(["rev-parse", "--show-toplevel"], start);
        if (top) return top;
      }
    }
  }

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
  const override = process.env.SUPERMEMORY_REPO_TAG?.trim();
  if (override) return override;

  const root = findProjectRoot(cwd);
  const { name: gitRepoName, normalizedRemote } = getGitRepoInfo(root);
  const repoName = gitRepoName || path.basename(root) || "unknown";
  const shortName = sanitizeRepoName(repoName);

  const isolateWorktrees = process.env.SUPERMEMORY_ISOLATE_WORKTREES === "true";
  let localIdentity = root;
  try {
    localIdentity = fs.realpathSync.native(root);
  } catch {}
  const identityInput =
    !isolateWorktrees && normalizedRemote
      ? normalizedRemote
      : `path:${localIdentity}`;
  const hash = crypto
    .createHash("sha256")
    .update(identityInput)
    .digest("hex")
    .slice(0, 16);

  return `repo_${shortName}__${hash}`;
}

export function resolveUserNamespace(userId: string): string {
  return `user_${sanitizeSegment(userId)}`;
}
