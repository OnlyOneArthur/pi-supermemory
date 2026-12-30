import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SupermemoryClientLike } from "./format.js";
import { formatError, stripPrivate } from "./privacy.js";
import type { MemoryScope, NamespaceContext } from "./scope.js";

function parseScopedArgs(rawArgs: string): { scope: MemoryScope; text: string } {
  const trimmed = rawArgs.trim();
  if (trimmed === "--user") {
    return { scope: "user", text: "" };
  }
  if (trimmed.startsWith("--user ")) {
    return { scope: "user", text: trimmed.slice("--user ".length).trim() };
  }
  return { scope: "project", text: trimmed };
}

function truncateLabel(text: string, maxLen = 100): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return singleLine.slice(0, maxLen - 1) + "…";
}

export function registerSupermemoryCommands(
  pi: ExtensionAPI,
  client: SupermemoryClientLike,
  getNamespaces: () => NamespaceContext,
): void {
  pi.registerCommand("remember", {
    description: "Store a memory in Supermemory (prefix with --user for user scope)",
    async handler(args, ctx) {
      const { scope, text } = parseScopedArgs(args);
      if (!text) {
        ctx.ui.notify("Usage: /remember [--user] <text>", "warning");
        return;
      }

      const cleaned = stripPrivate(text);
      if (!cleaned) {
        ctx.ui.notify("Nothing to store after stripping <private> blocks.", "warning");
        return;
      }

      const namespaces = getNamespaces();
      const ns = scope === "user" ? namespaces.userNs : namespaces.projectNs;

      try {
        const res = await client.add(ns, {
          content: cleaned,
          metadata: { source: "pi" },
        });
        ctx.ui.notify(
          `Remembered in ${scope} scope (${res.id}, ${res.status}).`,
          "info",
        );
      } catch (err) {
        ctx.ui.notify(`Failed to store memory: ${formatError(err)}`, "error");
      }
    },
  });

  pi.registerCommand("forget", {
    description: "Search and delete memories from Supermemory (prefix with --user for user scope)",
    async handler(args, ctx) {
      if (!ctx.hasUI) {
        ctx.ui.notify("/forget requires an interactive UI.", "warning");
        return;
      }

      const { scope, text } = parseScopedArgs(args);
      if (!text) {
        ctx.ui.notify("Usage: /forget [--user] <query>", "warning");
        return;
      }

      const namespaces = getNamespaces();
      const ns = scope === "user" ? namespaces.userNs : namespaces.projectNs;

      try {
        const preview = await client.memories.forgetMatching(ns, {
          query: text,
          dryRun: true,
        });
        const matches = preview.matches ?? [];
        if (matches.length === 0) {
          ctx.ui.notify("No matching memories found.", "info");
          return;
        }

        const itemOptions = matches.map(
          (m) => `${truncateLabel(m.memory, 100)} (${m.id.slice(0, 8)})`,
        );
        const allOption = `All ${matches.length} matches`;
        const cancelOption = "Cancel";
        const options = [...itemOptions, allOption, cancelOption];

        const choice = await ctx.ui.select(
          `Select memory to forget (${scope} scope):`,
          options,
        );
        if (!choice || choice === cancelOption) {
          return;
        }

        let idsToDelete: string[];
        let confirmMessage: string;
        if (choice === allOption) {
          idsToDelete = matches.map((m) => m.id);
          confirmMessage = `Delete all ${idsToDelete.length} matching memories from ${scope} scope?`;
        } else {
          const idx = itemOptions.indexOf(choice);
          if (idx < 0) return;
          const match = matches[idx];
          idsToDelete = [match.id];
          confirmMessage = `Delete memory "${truncateLabel(match.memory, 100)}" (${match.id})?`;
        }

        const confirmed = await ctx.ui.confirm("Confirm forget", confirmMessage);
        if (!confirmed) {
          return;
        }

        const res = await client.memories.forget(ns, { ids: idsToDelete });
        ctx.ui.notify(
          `Forgot ${res.count ?? idsToDelete.length} memory item(s) from ${scope} scope.`,
          "info",
        );
      } catch (err) {
        ctx.ui.notify(`Failed to forget memory: ${formatError(err)}`, "error");
      }
    },
  });

  pi.registerCommand("supermemory-org", {
    description:
      "View, edit, or clear Supermemory org-wide context (no args opens editor; pass <text> or clear)",
    async handler(args, ctx) {
      const trimmed = args.trim();
      try {
        if (trimmed === "clear") {
          await client.organization.update({ organizationalContext: null });
          ctx.ui.notify("Cleared Supermemory organizational context.", "info");
          return;
        }

        if (trimmed) {
          await client.organization.update({ organizationalContext: trimmed });
          ctx.ui.notify("Updated Supermemory organizational context.", "info");
          return;
        }

        const current = (await client.organization.get()).organizationalContext ?? "";
        if (!ctx.hasUI) {
          ctx.ui.notify(
            current
              ? `Organizational context:\n${current}`
              : "Organizational context is not set.",
            "info",
          );
          return;
        }

        const edited = await ctx.ui.editor(
          "Supermemory organizational context (empty to clear)",
          current,
        );
        if (edited === undefined) {
          return;
        }

        const next = edited.trim();
        if (next === current.trim()) {
          ctx.ui.notify("No changes to organizational context.", "info");
          return;
        }

        await client.organization.update({
          organizationalContext: next || null,
        });
        ctx.ui.notify(
          next
            ? "Updated Supermemory organizational context."
            : "Cleared Supermemory organizational context.",
          "info",
        );
      } catch (err) {
        ctx.ui.notify(
          `Failed to update organizational context: ${formatError(err)}`,
          "error",
        );
      }
    },
  });
}
