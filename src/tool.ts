import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import type { SupermemoryConfig } from "./config.js";
import {
  formatProfileToolOutput,
  formatSearchToolOutput,
  truncateOutput,
  type SupermemoryClientLike,
} from "./format.js";
import { formatError, stripPrivate } from "./privacy.js";
import type { MemoryScope, NamespaceContext } from "./scope.js";

export interface SupermemoryToolParams {
  action: "search" | "add" | "forget" | "profile";
  query?: string;
  content?: string;
  memory_id?: string;
  scope?: MemoryScope;
  limit?: number;
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return 5;
  return Math.max(1, Math.min(20, Math.floor(limit)));
}

export function buildToolExecute(
  client: SupermemoryClientLike,
  getNamespaces: () => NamespaceContext,
  config: SupermemoryConfig,
): (
  params: SupermemoryToolParams,
  signal?: AbortSignal,
) => Promise<{
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}> {
  return async (params: SupermemoryToolParams, signal?: AbortSignal) => {
    const scope: MemoryScope = params.scope === "user" ? "user" : "project";
    const namespaces = getNamespaces();
    const ns = scope === "user" ? namespaces.userNs : namespaces.projectNs;
    const reqOpts = signal ? { abortSignal: signal } : undefined;

    try {
      switch (params.action) {
        case "search": {
          if (!params.query?.trim()) {
            throw new Error("query is required for search");
          }
          const limit = clampLimit(params.limit);
          const res = await client.search(
            ns,
            {
              query: params.query.trim(),
              limit,
              threshold: config.searchThreshold,
            },
            reqOpts,
          );
          const results = res.results ?? [];
          return {
            content: [{ type: "text" as const, text: formatSearchToolOutput(results) }],
            details: { scope, namespace: ns, matchCount: results.length },
          };
        }

        case "add": {
          if (!params.content) {
            throw new Error("content is required for add");
          }
          const cleaned = stripPrivate(params.content);
          if (!cleaned) {
            throw new Error("Nothing to store after stripping <private> blocks.");
          }
          const res = await client.add(
            ns,
            {
              content: cleaned,
              metadata: { source: "pi" },
            },
            reqOpts,
          );
          return {
            content: [
              {
                type: "text" as const,
                text: `Memory queued in ${scope} scope (${ns}). id=${res.id} status=${res.status}`,
              },
            ],
            details: { scope, namespace: ns, id: res.id, status: res.status },
          };
        }

        case "forget": {
          if (params.memory_id?.trim()) {
            const id = params.memory_id.trim();
            const res = await client.memories.forget(ns, { ids: [id] }, reqOpts);
            const count = res.count ?? 0;
            const errNote =
              res.errors && res.errors.length > 0
                ? ` Errors: ${res.errors.map((e) => `${e.id}: ${e.error}`).join("; ")}`
                : "";
            return {
              content: [
                {
                  type: "text" as const,
                  text: truncateOutput(
                    `Forgot ${count} memory item(s) in ${scope} scope (${ns}).${errNote}`,
                  ),
                },
              ],
              details: { scope, namespace: ns, count, errors: res.errors ?? [] },
            };
          }

          if (!params.query?.trim()) {
            throw new Error("memory_id or query is required for forget");
          }

          const preview = await client.memories.forgetMatching(
            ns,
            { query: params.query.trim(), dryRun: true },
            reqOpts,
          );
          const matches = preview.matches ?? [];
          if (matches.length === 0) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: `No matching memories found to forget in ${scope} scope (${ns}).`,
                },
              ],
              details: { scope, namespace: ns, dryRun: true, matchCount: 0 },
            };
          }

          const lines = matches.map((m) => `- [${m.id}] ${m.memory}`);
          const text = truncateOutput(
            [
              `Candidate memories in ${scope} scope (${ns}):`,
              ...lines,
              "",
              "Dry run only. Call again with memory_id to delete.",
            ].join("\n"),
          );
          return {
            content: [{ type: "text" as const, text }],
            details: {
              scope,
              namespace: ns,
              dryRun: true,
              matchCount: matches.length,
              candidates: matches.map((m) => m.id),
            },
          };
        }

        case "profile": {
          const res = await client.profile(ns, undefined, reqOpts);
          return {
            content: [
              {
                type: "text" as const,
                text: formatProfileToolOutput(scope, ns, res.profile),
              },
            ],
            details: {
              scope,
              namespace: ns,
              staticCount: res.profile?.static?.length ?? 0,
              dynamicCount: res.profile?.dynamic?.length ?? 0,
            },
          };
        }
      }
    } catch (err) {
      throw new Error(formatError(err));
    }
  };
}

export function registerSupermemoryTool(
  pi: ExtensionAPI,
  client: SupermemoryClientLike,
  getNamespaces: () => NamespaceContext,
  config: SupermemoryConfig,
): void {
  const exec = buildToolExecute(client, getNamespaces, config);
  const promptGuidelines = [
    'Use supermemory with action "search" when recalling prior project decisions, conventions, or context not in the current conversation',
    'Use supermemory with action "add" to store one concise, standalone durable fact per call (preferences, architectural decisions, conventions, or gotchas with concrete names/paths/versions; skip debug chatter and never store secrets)',
    'Use supermemory with action "profile" to inspect the maintained static/dynamic profile for a scope',
    'Use supermemory with action "forget" by memory_id to remove outdated or wrong memories; passing only query runs a dry-run preview without deleting',
    'Default scope is "project"; use scope "user" only for cross-project personal preferences',
    ...(config.addInstructions
      ? [`Additional rules for action "add": ${config.addInstructions}`]
      : []),
  ];

  pi.registerTool({
    name: "supermemory",
    label: "Supermemory",
    description:
      "Search, add, inspect profile, or forget persistent memories via Supermemory v5. Default scope is 'project' (this repository); use 'user' only for cross-project personal preferences.",
    promptSnippet: "Persistent project and user memory via Supermemory",
    promptGuidelines,
    parameters: Type.Object({
      action: StringEnum(["search", "add", "forget", "profile"] as const, {
        description:
          'Operation: "search" (semantic search), "add" (store memory), "forget" (delete by memory_id, or dry-run preview by query), "profile" (get static/dynamic profile).',
      }),
      query: Type.Optional(
        Type.String({
          description: 'Search text for action "search" or dry-run preview for action "forget".',
        }),
      ),
      content: Type.Optional(
        Type.String({
          description: 'Memory text to store for action "add". <private> blocks are stripped.',
        }),
      ),
      memory_id: Type.Optional(
        Type.String({
          description: 'Memory ID to delete for action "forget".',
        }),
      ),
      scope: Type.Optional(
        StringEnum(["project", "user"] as const, {
          description:
            'Namespace scope: "project" (default, current repository) or "user" (cross-project preferences).',
        }),
      ),
      limit: Type.Optional(
        Type.Number({
          description: 'Max search results (1-20, default 5). Used by action "search".',
        }),
      ),
    }),
    async execute(_toolCallId, params, signal) {
      return exec(params as SupermemoryToolParams, signal);
    },
  });
}
