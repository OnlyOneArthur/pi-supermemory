import type {
  ProfileResponse,
  SearchResponse,
  Supermemory,
} from "supermemory";
import type { MemoryScope } from "./scope.js";

export type SupermemoryClientLike = Pick<
  Supermemory,
  "add" | "search" | "profile"
> & {
  memories: Pick<Supermemory["memories"], "forget" | "forgetMatching">;
  organization: Pick<Supermemory["organization"], "get" | "update">;
};

export const MAX_OUTPUT_BYTES = 50_000;

export function truncateOutput(text: string, maxChars = MAX_OUTPUT_BYTES): string {
  if (text.length <= maxChars) return text;
  const suffix = "\n\n[Output truncated]";
  const budget = Math.max(0, maxChars - suffix.length);
  return text.slice(0, budget) + suffix;
}

export function formatProfileSection(
  title: string,
  profile: ProfileResponse["profile"] | null | undefined,
): string {
  if (!profile) return "";
  const lines: string[] = [];

  for (const item of profile.static ?? []) {
    if (item.memory?.trim()) lines.push(`- ${item.memory.trim()}`);
  }
  for (const item of profile.dynamic ?? []) {
    if (item.memory?.trim()) lines.push(`- ${item.memory.trim()}`);
  }

  if (lines.length === 0) return "";
  return `## ${title}\n${lines.join("\n")}`;
}

export function formatSearchSection(
  results: SearchResponse["results"] | null | undefined,
): string {
  if (!results || results.length === 0) return "";
  const lines: string[] = [];
  for (const item of results) {
    const text = (item.memory ?? item.chunk ?? "").trim();
    if (text) lines.push(`- ${text}`);
  }
  if (lines.length === 0) return "";
  return `## Relevant memories\n${lines.join("\n")}`;
}

export function buildContextMessage(sections: string[], maxChars: number): string {
  const nonEmpty = sections.map((s) => s.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return "";
  const full = `# Supermemory Context\n\n${nonEmpty.join("\n\n")}`;
  if (full.length <= maxChars) return full;
  const suffix = "\n\n[Context truncated]";
  if (maxChars <= suffix.length) return full.slice(0, maxChars);
  return full.slice(0, maxChars - suffix.length) + suffix;
}

export function formatProfileToolOutput(
  scope: MemoryScope,
  ns: string,
  profile: ProfileResponse["profile"] | null | undefined,
): string {
  const staticItems = profile?.static ?? [];
  const dynamicItems = profile?.dynamic ?? [];
  if (staticItems.length === 0 && dynamicItems.length === 0) {
    return `No profile memories found in ${scope} scope (${ns}).`;
  }

  const parts: string[] = [`Profile for ${scope} scope (${ns}):`];
  if (staticItems.length > 0) {
    parts.push("\nStatic:");
    for (const item of staticItems) {
      parts.push(`- [${item.id}] ${item.memory}`);
    }
  }
  if (dynamicItems.length > 0) {
    parts.push("\nDynamic:");
    for (const item of dynamicItems) {
      parts.push(`- [${item.id}] ${item.memory}`);
    }
  }
  return truncateOutput(parts.join("\n"));
}

export function formatSearchToolOutput(
  results: SearchResponse["results"] | null | undefined,
): string {
  if (!results || results.length === 0) {
    return "No matching memories found.";
  }

  const lines = results.map((item) => {
    const text = (item.memory ?? item.chunk ?? "").trim();
    const score =
      typeof item.similarity === "number" ? ` (${item.similarity.toFixed(2)})` : "";
    return `- [${item.id}]${score} ${text}`;
  });
  return truncateOutput(lines.join("\n"));
}
