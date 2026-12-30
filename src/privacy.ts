import { SupermemoryError } from "supermemory";

const CLOSED_PRIVATE_RE = /<private>[\s\S]*?<\/private>/gi;
const UNCLOSED_PRIVATE_RE = /<private>[\s\S]*$/i;

export function stripPrivate(text: string): string {
  return text
    .replace(CLOSED_PRIVATE_RE, "")
    .replace(UNCLOSED_PRIVATE_RE, "")
    .trim();
}

export function formatError(err: unknown): string {
  if (err instanceof SupermemoryError) {
    const code = err.statusCode !== undefined ? ` ${err.statusCode}` : "";
    return `Supermemory error${code}: ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}
