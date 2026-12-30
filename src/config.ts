import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type AutoRecallMode = "hybrid" | "off";

export interface SupermemoryConfig {
  apiKey: string;
  baseUrl: string;
  userId: string;
  autoRecall: AutoRecallMode;
  autoSearchPerTurn: boolean;
  autoCapture: boolean;
  maxContextChars: number;
  searchThreshold: number;
  addInstructions?: string;
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  warn?: (msg: string) => void;
}

const DEFAULT_BASE_URL = "https://api.supermemory.ai";
const warnedPermissionPaths = new Set<string>();

function defaultUserId(): string {
  try {
    return os.userInfo().username || "default";
  } catch {
    return "default";
  }
}

function parseEnvBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "1" || normalized === "true") return true;
  if (normalized === "0" || normalized === "false") return false;
  return undefined;
}

function normalizeKey(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

export function loadConfig(options: LoadConfigOptions = {}): SupermemoryConfig {
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const warn = options.warn ?? ((msg: string) => console.warn(msg));

  const config: SupermemoryConfig = {
    apiKey: "",
    baseUrl: DEFAULT_BASE_URL,
    userId: defaultUserId(),
    autoRecall: "hybrid",
    autoSearchPerTurn: false,
    autoCapture: false,
    maxContextChars: 4000,
    searchThreshold: 0.5,
  };

  const configPath = path.join(home, ".pi", "agent", "supermemory.json");
  if (fs.existsSync(configPath)) {
    try {
      const stat = fs.statSync(configPath);
      if ((stat.mode & 0o077) !== 0 && !warnedPermissionPaths.has(configPath)) {
        warnedPermissionPaths.add(configPath);
        warn(
          `[supermemory] Config file ${configPath} has permissions wider than 0600. Run: chmod 600 "${configPath}"`,
        );
      }
    } catch {
      // ignore stat errors
    }

    try {
      const raw = fs.readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const fileKey = normalizeKey(parsed.apiKey);
        if (fileKey) config.apiKey = fileKey;

        if (typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()) {
          config.baseUrl = parsed.baseUrl.trim();
        }
        if (typeof parsed.userId === "string" && parsed.userId.trim()) {
          config.userId = parsed.userId.trim();
        }
        if (parsed.autoRecall === "hybrid" || parsed.autoRecall === "off") {
          config.autoRecall = parsed.autoRecall;
        }
        if (typeof parsed.autoSearchPerTurn === "boolean") {
          config.autoSearchPerTurn = parsed.autoSearchPerTurn;
        }
        if (typeof parsed.autoCapture === "boolean") {
          config.autoCapture = parsed.autoCapture;
        }
        if (
          typeof parsed.maxContextChars === "number" &&
          Number.isFinite(parsed.maxContextChars) &&
          parsed.maxContextChars > 0
        ) {
          config.maxContextChars = Math.floor(parsed.maxContextChars);
        }
        if (
          typeof parsed.searchThreshold === "number" &&
          Number.isFinite(parsed.searchThreshold) &&
          parsed.searchThreshold >= 0 &&
          parsed.searchThreshold <= 1
        ) {
          config.searchThreshold = parsed.searchThreshold;
        }
        if (typeof parsed.addInstructions === "string" && parsed.addInstructions.trim()) {
          config.addInstructions = parsed.addInstructions.trim();
        }
      }
    } catch {
      warn(`[supermemory] Invalid JSON in ${configPath}; using defaults.`);
    }
  }

  const envKey = normalizeKey(env.SUPERMEMORY_API_KEY);
  if (envKey) {
    config.apiKey = envKey;
  }

  if (typeof env.SUPERMEMORY_BASE_URL === "string" && env.SUPERMEMORY_BASE_URL.trim()) {
    config.baseUrl = env.SUPERMEMORY_BASE_URL.trim();
  }

  const envAutoSearch = parseEnvBool(env.SUPERMEMORY_AUTO_SEARCH_PER_TURN);
  if (envAutoSearch !== undefined) {
    config.autoSearchPerTurn = envAutoSearch;
  }

  const envAutoCapture = parseEnvBool(env.SUPERMEMORY_AUTO_CAPTURE);
  if (envAutoCapture !== undefined) {
    config.autoCapture = envAutoCapture;
  }

  return config;
}
