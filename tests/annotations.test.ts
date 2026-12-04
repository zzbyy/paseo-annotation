import { describe, expect, it } from "bun:test";
import {
  PluginAttachmentItemSchema,
  PluginAttachmentSearchPayloadSchema,
  type PluginAttachmentItem,
} from "@getpaseo/plugin";
import type { PluginComposer, PluginComposerAttachment } from "@getpaseo/plugin/client";
import { AnnotationStore } from "../client/store";
import { ServerAnnotationStore } from "../server/store";
import {
  ANNOTATION_ATTACHMENT_SOURCE_ID,
  buildAnnotationAttachmentItem,
  buildAttachmentItemId,
  formatAnnotationCountLabel,
  formatAnnotationsForPrompt,
  parseAttachmentAgentId,
  type Annotation,
} from "../shared/annotations";

function createMockComposer(
  overrides: Partial<{
    context: "agent" | "draft" | "new-workspace";
    prompt: string;
    provider: string | null;
    model: string | null;
  }> = {},
) {
  let prompt = overrides.prompt ?? "";
  let attachments: PluginComposerAttachment[] = [];
  let focusCalls = 0;

  const composer: PluginComposer = {
    context: overrides.context ?? "agent",
    get prompt() {
      return prompt;
    },
    get attachments() {
      return attachments;
    },
    agent: {
      provider: overrides.provider ?? "codex",
      model: overrides.model ?? "gpt-5.4",
      mode: "default",
      thinking: null,
      options: {},
      metadata: {},
    },
    setPrompt(text: string) {
      prompt = text;
    },
    insertText(text: string) {
      prompt += text;
    },
    async focus() {
      focusCalls += 1;
    },
    addAttachment(input: { sourceId: string; item: PluginAttachmentItem }) {
      attachments = [...attachments, { sourceId: input.sourceId, item: input.item }];
    },
    removeAttachment(input: { sourceId: string; itemId: string }) {
      attachments = attachments.filter(
        (att) => !(att.sourceId === input.sourceId && att.item.id === input.itemId),
      );
    },
    async setProvider() {},
    async setModel() {},
    async setMode() {},
    async setThinking() {},
    async setOptions() {},
    async setMetadata() {},
  };

  return {
    composer,
    getPrompt: () => prompt,
    getAttachments: () => attachments,
    clearAttachments: () => {
      attachments = [];
    },
    getFocusCalls: () => focusCalls,
  };
}

describe("shared/annotations", () => {
  it("formats single and multiple annotations cleanly including CJK and multiline quotes", () => {
    const sample: Annotation[] = [
      {
        id: "a1",
        agentId: "agt_1",
        selectedText: "个任务现在各有且仅有 1",
        comment: "回家就回家",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "a2",
        agentId: "agt_1",
        selectedText: "Line one\nLine two",
        comment: "test",
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: "a3",
        agentId: "agt_1",
        selectedText: "Quoted without comment",
        comment: "   ",
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const formatted = formatAnnotationsForPrompt(sample);
    expect(formatted).toBe(
      [
        "<annotations>",
        "1. Selected text:",
        "> 个任务现在各有且仅有 1",
        "User comment:",
        "回家就回家",
        "",
        "2. Selected text:",
        "> Line one",
        "> Line two",
        "User comment:",
        "test",
        "",
        "3. Selected text:",
        "> Quoted without comment",
        "</annotations>",
      ].join("\n"),
    );
  });

  it("builds valid Paseo PluginAttachmentItem payloads", () => {
    const sample: Annotation[] = [
      {
        id: "a1",
        agentId: "agt_123",
        selectedText: "Selected snippet",
        comment: "Fix this logic",
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const item = buildAnnotationAttachmentItem("agt_123", sample, 2);
    const parsed = PluginAttachmentItemSchema.parse(item);
    expect(parsed.id).toBe(buildAttachmentItemId("agt_123", 2));
    expect(parsed.identifier).toBe("1 annotation");
    expect(parsed.title).toBe("1 annotation");
    expect(parsed.text).toContain("Selected snippet");
    expect(parsed.text).toContain("Fix this logic");
    expect(parseAttachmentAgentId(parsed.id)).toBe("agt_123");
    expect(parseAttachmentAgentId("other:id")).toBeNull();
    expect(formatAnnotationCountLabel(1)).toBe("1 annotation");
    expect(formatAnnotationCountLabel(3)).toBe("3 annotations");
  });
});

describe("server/store", () => {
  it("syncs, searches, validates schema, and clears annotations", () => {
    const store = new ServerAnnotationStore();
    const res = store.sync({
      agentId: "agt_alpha",
      annotations: [
        {
          id: "a1",
          agentId: "agt_alpha",
          selectedText: "载已经核验了 125 个任务",
          comment: "核对一下总数",
          createdAt: 10,
          updatedAt: 10,
        },
      ],
    });
    expect(res.count).toBe(1);
    expect(store.list({ agentId: "agt_alpha" }).annotations).toHaveLength(1);

    const searchHit = store.search({ query: "125" });
    const validated = PluginAttachmentSearchPayloadSchema.parse(searchHit);
    expect(validated.items).toHaveLength(1);
    expect(validated.items[0].title).toBe("1 annotation");

    const searchMiss = store.search({ query: "nonexistent" });
    expect(searchMiss.items).toHaveLength(0);

    store.clear("agt_alpha");
    expect(store.list({ agentId: "agt_alpha" }).annotations).toHaveLength(0);
  });
});

describe("client/store", () => {
  it("syncs composer attachments across add, edit, delete, and dismissal", async () => {
    const mock = createMockComposer();
    const syncedPayloads: Array<{ agentId: string; count: number }> = [];

    const store = new AnnotationStore({
      getComposers: (selector) => {
        if ("agentId" in selector && selector.agentId === "agt_1") return [mock.composer];
        if ("focused" in selector) return [mock.composer];
        return [];
      },
      syncToDaemon: async (agentId, annotations) => {
        syncedPayloads.push({ agentId, count: annotations.length });
      },
    });

    store.setAgentWorkspace("agt_1", "wks_1");

    // 1. Add first annotation -> attached to composer
    const first = store.addAnnotation({
      agentId: "agt_1",
      selectedText: "First snippet",
      comment: "First comment",
    });
    expect(store.getAnnotations("agt_1")).toHaveLength(1);
    expect(mock.getAttachments()).toHaveLength(1);
    expect(mock.getAttachments()[0].sourceId).toBe(ANNOTATION_ATTACHMENT_SOURCE_ID);
    expect(mock.getAttachments()[0].item.title).toBe("1 annotation");

    // Premature empty observation before confirmation must NOT wipe annotations.
    store.observeComposerAttachments([], "agt_1");
    expect(store.getAnnotations("agt_1")).toHaveLength(1);

    // Confirm attachment observed in composer.
    const seen1 = store.observeComposerAttachments(mock.getAttachments(), null);
    expect(seen1).toBe("agt_1");

    // 2. Add second annotation -> replaces attachment cleanly with version 2 ("2 annotations")
    const second = store.addAnnotation({
      agentId: "agt_1",
      selectedText: "Second snippet",
      comment: "Second comment",
    });
    expect(store.getAnnotations("agt_1")).toHaveLength(2);
    expect(mock.getAttachments()).toHaveLength(1);
    expect(mock.getAttachments()[0].item.title).toBe("2 annotations");
    expect(mock.getAttachments()[0].item.text).toContain("First comment");
    expect(mock.getAttachments()[0].item.text).toContain("Second comment");

    // 3. Edit first annotation
    store.updateAnnotation("agt_1", first.id, "Updated first comment");
    expect(mock.getAttachments()[0].item.text).toContain("Updated first comment");

    // 4. Delete second annotation -> returns to "1 annotation"
    store.removeAnnotation("agt_1", second.id);
    expect(store.getAnnotations("agt_1")).toHaveLength(1);
    expect(mock.getAttachments()[0].item.title).toBe("1 annotation");

    // Confirm latest attachment, then simulate user clicking [x] or submitting prompt
    const seenLatest = store.observeComposerAttachments(mock.getAttachments(), "agt_1");
    expect(seenLatest).toBe("agt_1");
    mock.clearAttachments();
    const seenAfterSubmit = store.observeComposerAttachments(mock.getAttachments(), seenLatest);
    expect(seenAfterSubmit).toBeNull();
    expect(store.getAnnotations("agt_1")).toHaveLength(0);
    expect(syncedPayloads[syncedPayloads.length - 1]).toEqual({ agentId: "agt_1", count: 0 });
  });

  it("inserts formatted annotations into prompt and focuses composer", async () => {
    const mock = createMockComposer({ prompt: "Please check these:" });
    const store = new AnnotationStore({
      getComposers: () => [mock.composer],
    });
    store.addAnnotation({
      agentId: "agt_1",
      selectedText: "return null;",
      comment: "Should throw an error instead",
    });

    const ok = await store.insertIntoComposerPrompt("agt_1");
    expect(ok).toBe(true);
    expect(store.getAnnotations("agt_1")).toHaveLength(0);
    expect(mock.getAttachments()).toHaveLength(0);
    expect(mock.getPrompt()).toContain("Please check these:");
    expect(mock.getPrompt()).toContain("<annotations>");
    expect(mock.getPrompt()).toContain("Should throw an error instead");
    expect(mock.getFocusCalls()).toBe(1);
  });

  it("resolves focused agent across multiple workspaces using URL hint and composer match", () => {
    const composerA = createMockComposer({ prompt: "Draft A", model: "model-a" });
    const composerB = createMockComposer({ prompt: "Draft B", model: "model-b" });

    let location = "https://app.paseo.sh/w/wks_b";
    let focused = composerB.composer;

    const store = new AnnotationStore({
      getComposers: (selector) => {
        if ("focused" in selector) return [focused];
        if (selector.agentId === "agt_a") return [composerA.composer];
        if (selector.agentId === "agt_b") return [composerB.composer];
        return [];
      },
      getLocationHint: () => location,
    });

    store.setAgentWorkspace("agt_a", "wks_a");
    store.setAgentWorkspace("agt_b", "wks_b");

    expect(store.resolveFocusedAgentId()).toBe("agt_b");

    location = "";
    focused = composerA.composer;
    expect(store.resolveFocusedAgentId()).toBe("agt_a");
  });
});
