import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SupermemoryConfig } from "./config.js";
import {
  buildContextMessage,
  formatProfileSection,
  formatSearchSection,
  type SupermemoryClientLike,
} from "./format.js";
import { formatError, stripPrivate } from "./privacy.js";
import {
  resolveProjectNamespace,
  resolveUserNamespace,
  type NamespaceContext,
} from "./scope.js";

const PRELOAD_REQUEST_OPTS = { timeoutInSeconds: 8, maxRetries: 1 } as const;
const MAX_CAPTURE_CHARS = 8000;
const MIN_CAPTURE_CHARS = 20;
const MIN_AUTO_SEARCH_CHARS = 10;

function extractMessageText(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (
        block &&
        typeof block === "object" &&
        "type" in block &&
        (block as { type?: unknown }).type === "text" &&
        "text" in block &&
        typeof (block as { text?: unknown }).text === "string"
      ) {
        parts.push((block as { text: string }).text);
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}

function extractLastExchange(messages: readonly unknown[]): {
  userText: string;
  assistantText: string;
} {
  let userText = "";
  let assistantText = "";

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object" || !("role" in msg)) continue;
    const role = (msg as { role?: unknown }).role;
    const content = (msg as { content?: unknown }).content;
    if (!assistantText && role === "assistant") {
      assistantText = extractMessageText(content);
    } else if (!userText && role === "user") {
      userText = extractMessageText(content);
    }
    if (userText && assistantText) break;
  }

  return { userText, assistantText };
}

export function registerSupermemoryLifecycle(
  pi: ExtensionAPI,
  client: SupermemoryClientLike,
  config: SupermemoryConfig,
): { getNamespaces: () => NamespaceContext } {
  const namespaces: NamespaceContext = {
    projectNs: resolveProjectNamespace(process.cwd()),
    userNs: resolveUserNamespace(config.userId),
  };

  let needsPreload = true;
  let preloadWarned = false;
  let initializedFromSession = false;

  function updateNamespaces(cwd: string): void {
    namespaces.projectNs = resolveProjectNamespace(cwd);
    namespaces.userNs = resolveUserNamespace(config.userId);
    initializedFromSession = true;
  }

  pi.on("session_start", async (_event, ctx) => {
    needsPreload = true;
    preloadWarned = false;
    updateNamespaces(ctx.cwd);
  });

  pi.on("session_compact", async () => {
    needsPreload = true;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    try {
      if (!initializedFromSession && ctx?.cwd) {
        updateNamespaces(ctx.cwd);
      }

      const sections: string[] = [];

      if (needsPreload && config.autoRecall !== "off") {
        needsPreload = false;
        const [userRes, projectRes] = await Promise.allSettled([
          client.profile(namespaces.userNs, undefined, PRELOAD_REQUEST_OPTS),
          client.profile(namespaces.projectNs, undefined, PRELOAD_REQUEST_OPTS),
        ]);

        const errors: string[] = [];
        if (userRes.status === "fulfilled") {
          const sec = formatProfileSection("User profile", userRes.value?.profile);
          if (sec) sections.push(sec);
        } else {
          errors.push(formatError(userRes.reason));
        }

        if (projectRes.status === "fulfilled") {
          const sec = formatProfileSection("Project memories", projectRes.value?.profile);
          if (sec) sections.push(sec);
        } else {
          errors.push(formatError(projectRes.reason));
        }

        if (errors.length > 0 && !preloadWarned) {
          preloadWarned = true;
          ctx?.ui?.notify(
            `[supermemory] Preload warning: ${errors[0]}`,
            "warning",
          );
        }
      }

      if (config.autoSearchPerTurn && event.messageType === "user") {
        const cleaned = stripPrivate(event.prompt ?? "");
        if (cleaned.length >= MIN_AUTO_SEARCH_CHARS) {
          try {
            const searchRes = await client.search(
              namespaces.projectNs,
              {
                query: cleaned,
                limit: 5,
                threshold: config.searchThreshold,
              },
              PRELOAD_REQUEST_OPTS,
            );
            const sec = formatSearchSection(searchRes?.results);
            if (sec) sections.push(sec);
          } catch {
            // Do not fail turn on auto-search errors
          }
        }
      }

      if (sections.length === 0) {
        return undefined;
      }

      const content = buildContextMessage(sections, config.maxContextChars);
      if (!content) {
        return undefined;
      }

      return {
        message: {
          customType: "supermemory-context",
          content,
          display: false,
        },
      };
    } catch {
      return undefined;
    }
  });

  pi.on("agent_end", async (event) => {
    if (!config.autoCapture) return;
    try {
      const { userText, assistantText } = extractLastExchange(event.messages ?? []);
      if (!userText && !assistantText) return;

      const combined = `User: ${userText}\n\nAssistant: ${assistantText}`;
      const cleaned = stripPrivate(combined);
      if (cleaned.length < MIN_CAPTURE_CHARS) return;

      const content =
        cleaned.length > MAX_CAPTURE_CHARS
          ? cleaned.slice(0, MAX_CAPTURE_CHARS)
          : cleaned;

      await client.add(namespaces.projectNs, {
        content,
        metadata: { source: "pi", kind: "exchange" },
      });
    } catch {
      // Never fail agent_end on capture errors
    }
  });

  return {
    getNamespaces: () => namespaces,
  };
}
