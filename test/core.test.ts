import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { stripPrivate } from "../src/privacy.js";
import {
  findProjectRoot,
  resolveProjectNamespace,
  resolveUserNamespace,
  sanitizeSegment,
} from "../src/scope.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("loadConfig", () => {
  it("returns defaults when no file or env vars exist", () => {
    const home = makeTempDir("sm-cfg-");
    const cfg = loadConfig({ env: {}, home, warn: vi.fn() });
    expect(cfg.apiKey).toBe("");
    expect(cfg.baseUrl).toBe("https://api.supermemory.ai");
    expect(cfg.autoRecall).toBe("hybrid");
    expect(cfg.autoSearchPerTurn).toBe(false);
    expect(cfg.autoCapture).toBe(false);
    expect(cfg.maxContextChars).toBe(4000);
    expect(cfg.searchThreshold).toBe(0.5);
    expect(cfg.addInstructions).toBeUndefined();
    expect(cfg.userId.length).toBeGreaterThan(0);
  });

  it("applies precedence: env > file > defaults", () => {
    const home = makeTempDir("sm-cfg-");
    const cfgDir = path.join(home, ".pi", "agent");
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, "supermemory.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        apiKey: "sm_file_key",
        baseUrl: "https://file.example.com",
        userId: "alice",
        autoRecall: "off",
        autoSearchPerTurn: false,
        autoCapture: false,
        maxContextChars: 2500,
        searchThreshold: 0.7,
        addInstructions: "  Keep memories under 15 words.  ",
      }),
      { mode: 0o600 },
    );

    const warn = vi.fn();
    const cfg = loadConfig({
      home,
      warn,
      env: {
        SUPERMEMORY_API_KEY: "sm_env_key",
        SUPERMEMORY_BASE_URL: "https://env.example.com",
        SUPERMEMORY_AUTO_SEARCH_PER_TURN: "true",
        SUPERMEMORY_AUTO_CAPTURE: "1",
      },
    });

    expect(cfg.apiKey).toBe("sm_env_key");
    expect(cfg.baseUrl).toBe("https://env.example.com");
    expect(cfg.userId).toBe("alice");
    expect(cfg.autoRecall).toBe("off");
    expect(cfg.autoSearchPerTurn).toBe(true);
    expect(cfg.autoCapture).toBe(true);
    expect(cfg.maxContextChars).toBe(2500);
    expect(cfg.searchThreshold).toBe(0.7);
    expect(cfg.addInstructions).toBe("Keep memories under 15 words.");
    expect(warn).not.toHaveBeenCalled();
  });

  it("treats blank/whitespace API key as missing", () => {
    const home = makeTempDir("sm-cfg-");
    const cfgDir = path.join(home, ".pi", "agent");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(
      path.join(cfgDir, "supermemory.json"),
      JSON.stringify({ apiKey: "   \t\n  ", addInstructions: "   " }),
      { mode: 0o600 },
    );

    const cfg = loadConfig({
      home,
      env: { SUPERMEMORY_API_KEY: "   " },
      warn: vi.fn(),
    });
    expect(cfg.apiKey).toBe("");
    expect(cfg.addInstructions).toBeUndefined();
  });

  it("warns and falls back to defaults on invalid JSON", () => {
    const home = makeTempDir("sm-cfg-");
    const cfgDir = path.join(home, ".pi", "agent");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, "supermemory.json"), "{ bad json", {
      mode: 0o600,
    });

    const warn = vi.fn();
    const cfg = loadConfig({ home, env: {}, warn });
    expect(cfg.baseUrl).toBe("https://api.supermemory.ai");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Invalid JSON"));
  });

  it("warns once when config file permissions are looser than 0600", () => {
    const home = makeTempDir("sm-cfg-");
    const cfgDir = path.join(home, ".pi", "agent");
    fs.mkdirSync(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, "supermemory.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ apiKey: "sm_test" }), {
      mode: 0o644,
    });
    fs.chmodSync(cfgPath, 0o644);

    const warn = vi.fn();
    loadConfig({ home, env: {}, warn });
    loadConfig({ home, env: {}, warn });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("0600"));
  });
});

describe("scope", () => {
  it("finds project root with .git directory from nested subdir", () => {
    const root = makeTempDir("sm-repo-");
    fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "packages", "app");
    fs.mkdirSync(nested, { recursive: true });

    expect(findProjectRoot(nested)).toBe(root);
    expect(resolveProjectNamespace(nested)).toBe(resolveProjectNamespace(root));
  });

  it("finds project root with .git file (worktree)", () => {
    const root = makeTempDir("sm-wt-");
    fs.writeFileSync(path.join(root, ".git"), "gitdir: /tmp/somewhere\n");
    const nested = path.join(root, "src");
    fs.mkdirSync(nested, { recursive: true });

    expect(findProjectRoot(nested)).toBe(root);
  });

  it("falls back to cwd when no .git exists and uses MCP-aligned sm_project_ prefix", () => {
    const dir = makeTempDir("sm-nogit-");
    expect(findProjectRoot(dir)).toBe(dir);
    const ns = resolveProjectNamespace(dir);
    expect(ns).toBe(`sm_project_${sanitizeSegment(path.basename(dir), 80)}`);
    expect(ns).toMatch(/^sm_project_[a-z0-9_-]+$/);
  });

  it("maps identically named repos to the same sm_project_ namespace", () => {
    const a = path.join(makeTempDir("sm-a-"), "MyApp");
    const b = path.join(makeTempDir("sm-b-"), "MyApp");
    fs.mkdirSync(path.join(a, ".git"), { recursive: true });
    fs.mkdirSync(path.join(b, ".git"), { recursive: true });

    expect(resolveProjectNamespace(a)).toBe("sm_project_myapp");
    expect(resolveProjectNamespace(b)).toBe("sm_project_myapp");
  });

  it("sanitizes segments and user namespaces", () => {
    expect(sanitizeSegment("My Repo!! Name__1")).toBe("my-repo-name__1");
    expect(sanitizeSegment("a".repeat(60), 40).length).toBeLessThanOrEqual(40);
    expect(resolveUserNamespace("Arthur@Home")).toBe("user_arthur-home");
  });
});

describe("stripPrivate", () => {
  it("strips closed private blocks case-insensitively and across newlines", () => {
    const input =
      "Keep this.\n<PRIVATE>\nsecret token\nline 2\n</private>\nKeep that.";
    expect(stripPrivate(input)).toBe("Keep this.\n\nKeep that.");
  });

  it("strips unclosed <private> tag through end of string", () => {
    expect(stripPrivate("Public info <private>secret never closed")).toBe(
      "Public info",
    );
  });

  it("returns empty string when content is entirely private", () => {
    expect(stripPrivate("  <private>only secret</private>  ")).toBe("");
  });
});
