import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Supermemory } from "supermemory";
import { registerSupermemoryCommands } from "./commands.js";
import { loadConfig, type SupermemoryConfig } from "./config.js";
import type { SupermemoryClientLike } from "./format.js";
import { registerSupermemoryLifecycle } from "./lifecycle.js";
import { registerSupermemoryTool } from "./tool.js";

export interface CreateExtensionDeps {
  loadConfig?: () => SupermemoryConfig;
  createClient?: (config: SupermemoryConfig) => SupermemoryClientLike;
}

export function createExtension(deps: CreateExtensionDeps = {}) {
  const resolveConfig = deps.loadConfig ?? (() => loadConfig());
  const createClient =
    deps.createClient ??
    ((config: SupermemoryConfig) =>
      new Supermemory({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
      }));

  return function supermemoryExtension(pi: ExtensionAPI): void {
    const config = resolveConfig();

    if (!config.apiKey) {
      let warned = false;
      pi.on("session_start", async (_event, ctx) => {
        if (!warned) {
          warned = true;
          ctx.ui.notify(
            "[supermemory] No API key configured. Set SUPERMEMORY_API_KEY or add apiKey to ~/.pi/agent/supermemory.json. Extension disabled.",
            "warning",
          );
        }
      });
      return;
    }

    const client = createClient(config);
    const { getProjectNamespace } = registerSupermemoryLifecycle(pi, client, config);
    registerSupermemoryTool(pi, client, getProjectNamespace, config);
    registerSupermemoryCommands(pi, client, getProjectNamespace);
  };
}

export default createExtension();
