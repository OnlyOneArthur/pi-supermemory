import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import type { SupermemoryConfig } from "../src/config.js";
import type { SupermemoryClientLike } from "../src/format.js";
import { createExtension } from "../src/index.js";
import { resolveProjectNamespace } from "../src/scope.js";

const DEMO_PROJECT_NS = resolveProjectNamespace("/tmp/demo-project");

function makeConfig(overrides: Partial<SupermemoryConfig> = {}): SupermemoryConfig {
  return {
    apiKey: "sm_test_key",
    baseUrl: "https://api.supermemory.ai",
    autoRecall: "hybrid",
    autoSearchPerTurn: false,
    autoCapture: false,
    maxContextChars: 4000,
    searchThreshold: 0.5,
    ...overrides,
  };
}

function makeFakeClient() {
  const add = vi.fn(async () => ({ id: "doc_1", status: "queued" as const }));
  const search = vi.fn(async () => ({
    results: [
      {
        id: "mem_1",
        memory: "Uses Vitest for testing",
        similarity: 0.91,
        metadata: {},
        isLatest: true,
        isInference: false,
        system: { createdAt: "", updatedAt: "" },
      },
    ],
    searchTime: 12,
  }));
  const profile = vi.fn(async () => ({
    profile: {
      static: [{ id: "p_1", memory: "Prefers TypeScript" }],
      dynamic: [{ id: "p_2", memory: "Working on pi-supermemory" }],
      buckets: {},
    },
  }));
  const forget = vi.fn(async () => ({
    count: 1,
    errors: [],
    matches: [{ id: "mem_1", memory: "Uses Vitest for testing" }],
  }));
  const forgetMatching = vi.fn(async () => ({
    count: 2,
    errors: [],
    matches: [
      { id: "mem_1111aaaa", memory: "First matching memory" },
      { id: "mem_2222bbbb", memory: "Second matching memory" },
    ],
  }));
  const orgGet = vi.fn(async () => ({
    organizationalContext: "Existing org context" as string | null,
    namespaceCount: 2,
  }));
  const orgUpdate = vi.fn(async () => ({
    organizationalContext: "Updated org context" as string | null,
    namespaceCount: 2,
  }));

  const client = {
    add,
    search,
    profile,
    memories: { forget, forgetMatching },
    organization: { get: orgGet, update: orgUpdate },
  } as unknown as SupermemoryClientLike;

  return { client, add, search, profile, forget, forgetMatching, orgGet, orgUpdate };
}

function makeFakePi() {
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const tools = new Map<string, any>();
  const commands = new Map<string, any>();

  const pi = {
    on(event: string, handler: (...args: any[]) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerTool(def: any) {
      tools.set(def.name, def);
    },
    registerCommand(name: string, opts: any) {
      commands.set(name, opts);
    },
  } as unknown as ExtensionAPI;

  async function emit(event: string, payload: any, ctx: any) {
    const list = handlers.get(event) ?? [];
    let last: any;
    for (const h of list) {
      last = await h(payload, ctx);
    }
    return last;
  }

  return { pi, handlers, tools, commands, emit };
}

function makeCtx(overrides: Record<string, any> = {}) {
  return {
    cwd: "/tmp/demo-project",
    hasUI: true,
    ui: {
      notify: vi.fn(),
      select: vi.fn(),
      confirm: vi.fn(),
      editor: vi.fn(),
    },
    ...overrides,
  };
}

describe("no API key", () => {
  it("registers no tools/commands and notifies once on session_start", async () => {
    const fake = makeFakePi();
    const createClient = vi.fn();
    const ext = createExtension({
      loadConfig: () => makeConfig({ apiKey: "" }),
      createClient,
    });

    ext(fake.pi);

    expect(fake.tools.size).toBe(0);
    expect(fake.commands.size).toBe(0);
    expect(createClient).not.toHaveBeenCalled();

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    await fake.emit("session_start", { type: "session_start", reason: "reload" }, ctx);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("No API key"),
      "warning",
    );
  });
});

describe("supermemory tool", () => {
  it("handles search, add, profile, forget by id, and forget dry-run without deleting", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    const ext = createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    });
    ext(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    const tool = fake.tools.get("supermemory");
    expect(tool).toBeDefined();
    expect(tool.parameters.properties.scope).toBeUndefined();

    // search
    const searchRes = await tool.execute("c1", { action: "search", query: "testing", limit: 50 });
    expect(mocks.search).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      expect.objectContaining({ query: "testing", limit: 20, threshold: 0.5 }),
      undefined,
    );
    expect(searchRes.content[0].text).toContain("Uses Vitest for testing");

    // add (stripPrivate)
    const addRes = await tool.execute("c2", {
      action: "add",
      content: "Likes dark mode <private>secret</private>",
    });
    expect(mocks.add).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      { content: "Likes dark mode", metadata: { source: "pi" } },
      undefined,
    );
    expect(addRes.content[0].text).toContain("doc_1");

    // add rejects private-only content
    await expect(
      tool.execute("c3", { action: "add", content: "<private>only secret</private>" }),
    ).rejects.toThrow(/Nothing to store/);

    // profile
    const profRes = await tool.execute("c4", { action: "profile" });
    expect(mocks.profile).toHaveBeenCalledWith(DEMO_PROJECT_NS, undefined, undefined);
    expect(profRes.content[0].text).toContain("Prefers TypeScript");

    // forget with query only -> dryRun: true, memories.forget NOT called
    const dryRes = await tool.execute("c5", { action: "forget", query: "matching" });
    expect(mocks.forgetMatching).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      { query: "matching", dryRun: true },
      undefined,
    );
    expect(mocks.forget).not.toHaveBeenCalled();
    expect(dryRes.content[0].text).toContain("mem_1111aaaa");
    expect(dryRes.content[0].text).toContain("Call again with memory_id to delete");

    // forget with memory_id -> calls memories.forget
    const delRes = await tool.execute("c6", { action: "forget", memory_id: "mem_1" });
    expect(mocks.forget).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      { ids: ["mem_1"] },
      undefined,
    );
    expect(delRes.content[0].text).toContain("Forgot 1");
  });

  it("appends custom addInstructions to promptGuidelines only when configured", () => {
    const fakeDefault = makeFakePi();
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => makeFakeClient().client,
    })(fakeDefault.pi);
    const defaultGuidelines: string[] = fakeDefault.tools.get("supermemory").promptGuidelines;
    expect(defaultGuidelines).toHaveLength(4);

    const fakeCustom = makeFakePi();
    createExtension({
      loadConfig: () => makeConfig({ addInstructions: "One line, max 15 words." }),
      createClient: () => makeFakeClient().client,
    })(fakeCustom.pi);
    const customGuidelines: string[] = fakeCustom.tools.get("supermemory").promptGuidelines;
    expect(customGuidelines).toHaveLength(5);
    expect(customGuidelines[4]).toBe('Additional rules for action "add": One line, max 15 words.');
  });
});

describe("lifecycle", () => {
  it("injects preload once, re-injects after session_compact, never sets systemPrompt", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

    const first = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "hello", systemPrompt: "sys" },
      ctx,
    );
    expect(first?.message?.customType).toBe("supermemory-context");
    expect(first?.message?.display).toBe(false);
    expect(first?.message?.content).not.toContain("User profile");
    expect(first?.message?.content).toContain("Project memories");
    expect(first?.systemPrompt).toBeUndefined();
    expect(mocks.profile).toHaveBeenCalledTimes(1);
    expect(mocks.profile).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      undefined,
      expect.objectContaining({ timeoutInSeconds: 8, maxRetries: 1 }),
    );

    // Second turn: no preload
    const second = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "next turn", systemPrompt: "sys" },
      ctx,
    );
    expect(second).toBeUndefined();
    expect(mocks.profile).toHaveBeenCalledTimes(1);

    // After session_compact: preload again
    await fake.emit("session_compact", { type: "session_compact" }, ctx);
    const third = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "after compact", systemPrompt: "sys" },
      ctx,
    );
    expect(third?.message?.customType).toBe("supermemory-context");
    expect(third?.systemPrompt).toBeUndefined();
    expect(mocks.profile).toHaveBeenCalledTimes(2);
  });

  it("skips preload when autoRecall is off", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig({ autoRecall: "off" }),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    const res = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "hello", systemPrompt: "sys" },
      ctx,
    );
    expect(res).toBeUndefined();
    expect(mocks.profile).not.toHaveBeenCalled();
  });

  it("handles preload errors gracefully without throwing", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    mocks.profile.mockRejectedValue(new Error("network down"));
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    const res = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "hello", systemPrompt: "sys" },
      ctx,
    );
    expect(res).toBeUndefined();
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Preload warning"),
      "warning",
    );
  });

  it("runs autoSearchPerTurn only when enabled and prompt >= 10 chars", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig({ autoRecall: "off", autoSearchPerTurn: true }),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

    // Too short
    const shortRes = await fake.emit(
      "before_agent_start",
      { type: "before_agent_start", messageType: "user", prompt: "hi", systemPrompt: "sys" },
      ctx,
    );
    expect(shortRes).toBeUndefined();
    expect(mocks.search).not.toHaveBeenCalled();

    // Long enough
    const longRes = await fake.emit(
      "before_agent_start",
      {
        type: "before_agent_start",
        messageType: "user",
        prompt: "What testing framework does this repo use?",
        systemPrompt: "sys",
      },
      ctx,
    );
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(longRes?.message?.content).toContain("Relevant memories");
    expect(longRes?.systemPrompt).toBeUndefined();
  });

  it("captures exchanges on agent_end only when autoCapture is enabled, stripping private blocks", async () => {
    // Off by default
    const fakeOff = makeFakePi();
    const mocksOff = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig({ autoCapture: false }),
      createClient: () => mocksOff.client,
    })(fakeOff.pi);
    await fakeOff.emit(
      "agent_end",
      {
        type: "agent_end",
        messages: [
          { role: "user", content: "Remember our architecture choice" },
          { role: "assistant", content: "We chose ESM with NodeNext." },
        ],
      },
      makeCtx(),
    );
    expect(mocksOff.add).not.toHaveBeenCalled();

    // On
    const fakeOn = makeFakePi();
    const mocksOn = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig({ autoCapture: true }),
      createClient: () => mocksOn.client,
    })(fakeOn.pi);
    const ctx = makeCtx();
    await fakeOn.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    await fakeOn.emit(
      "agent_end",
      {
        type: "agent_end",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "We use Vitest <private>secret_token</private>" },
            ],
          },
          {
            role: "assistant",
            content: [{ type: "text", text: "Noted, Vitest is configured." }],
          },
        ],
      },
      ctx,
    );
    expect(mocksOn.add).toHaveBeenCalledTimes(1);
    expect(mocksOn.add).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      expect.objectContaining({
        content: "User: We use Vitest \n\nAssistant: Noted, Vitest is configured.".replace(
          "Vitest \n",
          "Vitest \n",
        ),
        metadata: { source: "pi", kind: "exchange" },
      }),
    );
    const addedContent = (mocksOn.add.mock.calls[0] as any)[1].content as string;
    expect(addedContent).not.toContain("secret_token");
  });
});

describe("commands", () => {
  it("/remember stores memory in project namespace with privacy stripping", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

    const remember = fake.commands.get("remember");
    await remember.handler("Prefers pnpm <private>pw</private>", ctx);

    expect(mocks.add).toHaveBeenCalledWith(DEMO_PROJECT_NS, {
      content: "Prefers pnpm",
      metadata: { source: "pi" },
    });
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Remembered (doc_1, queued)."),
      "info",
    );
  });

  it("/forget runs select -> confirm -> forget(ids), and cancel does not delete", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    await fake.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
    const forgetCmd = fake.commands.get("forget");

    // Cancel path
    ctx.ui.select.mockResolvedValueOnce("Cancel");
    await forgetCmd.handler("matching", ctx);
    expect(mocks.forgetMatching).toHaveBeenCalledTimes(1);
    expect(mocks.forget).not.toHaveBeenCalled();

    // Select first item + confirm
    ctx.ui.select.mockResolvedValueOnce("First matching memory (mem_1111)");
    ctx.ui.confirm.mockResolvedValueOnce(true);
    await forgetCmd.handler("matching", ctx);
    expect(mocks.forget).toHaveBeenCalledWith(
      DEMO_PROJECT_NS,
      { ids: ["mem_1111aaaa"] },
    );

    // No UI
    const headlessCtx = makeCtx({ hasUI: false });
    await forgetCmd.handler("matching", headlessCtx);
    expect(headlessCtx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("interactive UI"),
      "warning",
    );
  });

  it("/supermemory-org supports direct set, clear, interactive editor, cancel, unchanged, and headless view", async () => {
    const fake = makeFakePi();
    const mocks = makeFakeClient();
    createExtension({
      loadConfig: () => makeConfig(),
      createClient: () => mocks.client,
    })(fake.pi);

    const ctx = makeCtx();
    const orgCmd = fake.commands.get("supermemory-org");
    expect(orgCmd).toBeDefined();

    // Direct set
    await orgCmd.handler("Personal + college + coding memory", ctx);
    expect(mocks.orgUpdate).toHaveBeenCalledWith({
      organizationalContext: "Personal + college + coding memory",
    });

    // Clear
    await orgCmd.handler("clear", ctx);
    expect(mocks.orgUpdate).toHaveBeenLastCalledWith({
      organizationalContext: null,
    });

    // Editor cancel -> no update
    mocks.orgUpdate.mockClear();
    ctx.ui.editor.mockResolvedValueOnce(undefined);
    await orgCmd.handler("", ctx);
    expect(mocks.orgGet).toHaveBeenCalledTimes(1);
    expect(ctx.ui.editor).toHaveBeenCalledWith(
      expect.stringContaining("organizational context"),
      "Existing org context",
    );
    expect(mocks.orgUpdate).not.toHaveBeenCalled();

    // Editor unchanged -> no update
    ctx.ui.editor.mockResolvedValueOnce("  Existing org context  ");
    await orgCmd.handler("", ctx);
    expect(mocks.orgUpdate).not.toHaveBeenCalled();

    // Editor edit -> updates
    ctx.ui.editor.mockResolvedValueOnce("New multiline\ncontext");
    await orgCmd.handler("", ctx);
    expect(mocks.orgUpdate).toHaveBeenCalledWith({
      organizationalContext: "New multiline\ncontext",
    });

    // Editor cleared -> null
    ctx.ui.editor.mockResolvedValueOnce("   ");
    await orgCmd.handler("", ctx);
    expect(mocks.orgUpdate).toHaveBeenLastCalledWith({
      organizationalContext: null,
    });

    // Headless view
    const headlessCtx = makeCtx({ hasUI: false });
    await orgCmd.handler("", headlessCtx);
    expect(headlessCtx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Existing org context"),
      "info",
    );
  });
});
