import type {
  PluginClientContext,
  PluginComposer,
  PluginComposerAttachment,
} from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSyncExternalStore } from "react";
import {
  ANNOTATION_ATTACHMENT_SOURCE_ID,
  buildAnnotationAttachmentItem,
  formatAnnotationsForPrompt,
  parseAttachmentAgentId,
  syncAnnotationsRpc,
  type Annotation,
} from "../shared/annotations";

export interface AddAnnotationInput {
  agentId: string;
  selectedText: string;
  comment: string;
  contextBefore?: string;
  contextAfter?: string;
}

interface AgentAttachmentState {
  version: number;
  attachedItemId: string | null;
  confirmedInComposer: boolean;
  syncDepth: number;
}

type Listener = () => void;

const EMPTY_ANNOTATIONS: readonly Annotation[] = Object.freeze([]);

function createAnnotationId(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `ann_${Date.now().toString(36)}_${randomPart}`;
}

export interface AnnotationStoreDeps {
  getComposers: PluginClientContext["composers"];
  getWorkspaceLayout?: PluginClientContext["workspaceLayout"];
  syncToDaemon?: (agentId: string, annotations: Annotation[]) => Promise<unknown>;
  getLocationHint?: () => string;
}

export class AnnotationStore {
  private readonly annotationsByAgent = new Map<string, readonly Annotation[]>();
  private readonly attachmentStateByAgent = new Map<string, AgentAttachmentState>();
  private readonly agentWorkspaceMap = new Map<string, string>();
  private readonly listeners = new Set<Listener>();
  private readonly themeListeners = new Set<Listener>();
  private currentTheme: PluginTheme | null = null;
  private lastActiveWorkspaceId: string | null = null;
  private lastFocusedAgentId: string | null = null;
  private readonly deps: AnnotationStoreDeps;

  constructor(deps: AnnotationStoreDeps) {
    this.deps = deps;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  subscribeTheme = (listener: Listener): (() => void) => {
    this.themeListeners.add(listener);
    return () => {
      this.themeListeners.delete(listener);
    };
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  setTheme(theme: PluginTheme): void {
    if (
      this.currentTheme &&
      this.currentTheme.colors.surface0 === theme.colors.surface0 &&
      this.currentTheme.colors.foreground === theme.colors.foreground &&
      this.currentTheme.colors.accent === theme.colors.accent
    ) {
      return;
    }
    this.currentTheme = theme;
    for (const listener of this.themeListeners) {
      listener();
    }
  }

  getTheme(): PluginTheme | null {
    return this.currentTheme;
  }

  setAgentWorkspace(agentId: string, workspaceId: string): void {
    this.agentWorkspaceMap.set(agentId, workspaceId);
  }

  removeTrackedAgent(agentId: string): void {
    this.agentWorkspaceMap.delete(agentId);
    if (this.lastFocusedAgentId === agentId) {
      this.lastFocusedAgentId = null;
    }
    if (this.annotationsByAgent.has(agentId)) {
      this.annotationsByAgent.delete(agentId);
      this.attachmentStateByAgent.delete(agentId);
      this.emit();
    }
  }

  replaceTrackedAgents(entries: ReadonlyArray<{ agentId: string; workspaceId: string }>): void {
    const validIds = new Set<string>();
    this.agentWorkspaceMap.clear();
    for (const entry of entries) {
      validIds.add(entry.agentId);
      this.agentWorkspaceMap.set(entry.agentId, entry.workspaceId);
    }
    let changed = false;
    for (const agentId of this.annotationsByAgent.keys()) {
      if (!validIds.has(agentId)) {
        this.annotationsByAgent.delete(agentId);
        this.attachmentStateByAgent.delete(agentId);
        changed = true;
      }
    }
    if (changed) {
      this.emit();
    }
  }

  noteActiveWorkspace(workspaceId: string): void {
    this.lastActiveWorkspaceId = workspaceId;
  }

  noteFocusedAgent(agentId: string): void {
    this.lastFocusedAgentId = agentId;
    const ws = this.agentWorkspaceMap.get(agentId);
    if (ws) this.lastActiveWorkspaceId = ws;
  }

  getTrackedWorkspaces(): readonly string[] {
    return Array.from(new Set(this.agentWorkspaceMap.values()));
  }

  getAnnotations(agentId: string): readonly Annotation[] {
    return this.annotationsByAgent.get(agentId) ?? EMPTY_ANNOTATIONS;
  }

  getAnnotationById(agentId: string, annotationId: string): Annotation | undefined {
    return this.getAnnotations(agentId).find((item) => item.id === annotationId);
  }

  getAttachmentState(agentId: string): Readonly<AgentAttachmentState> {
    return this.getOrCreateAttachmentState(agentId);
  }

  private getOrCreateAttachmentState(agentId: string): AgentAttachmentState {
    let state = this.attachmentStateByAgent.get(agentId);
    if (!state) {
      state = {
        version: 0,
        attachedItemId: null,
        confirmedInComposer: false,
        syncDepth: 0,
      };
      this.attachmentStateByAgent.set(agentId, state);
    }
    return state;
  }

  addAnnotation(input: AddAnnotationInput): Annotation {
    const selectedText = input.selectedText.trim();
    if (!selectedText) {
      throw new Error("Cannot annotate empty text.");
    }
    const now = Date.now();
    const annotation: Annotation = {
      id: createAnnotationId(),
      agentId: input.agentId,
      selectedText,
      comment: input.comment.trim(),
      createdAt: now,
      updatedAt: now,
      contextBefore: input.contextBefore,
      contextAfter: input.contextAfter,
    };
    const next = Object.freeze([...this.getAnnotations(input.agentId), annotation]);
    this.annotationsByAgent.set(input.agentId, next);
    this.syncAgent(input.agentId);
    this.emit();
    return annotation;
  }

  updateAnnotation(agentId: string, annotationId: string, comment: string): Annotation | null {
    const current = this.getAnnotations(agentId);
    const index = current.findIndex((item) => item.id === annotationId);
    if (index === -1) return null;
    const updated: Annotation = {
      ...current[index],
      comment: comment.trim(),
      updatedAt: Date.now(),
    };
    const next = Object.freeze([
      ...current.slice(0, index),
      updated,
      ...current.slice(index + 1),
    ]);
    this.annotationsByAgent.set(agentId, next);
    this.syncAgent(agentId);
    this.emit();
    return updated;
  }

  removeAnnotation(agentId: string, annotationId: string): boolean {
    const current = this.getAnnotations(agentId);
    const nextList = current.filter((item) => item.id !== annotationId);
    if (nextList.length === current.length) return false;
    if (nextList.length === 0) {
      this.annotationsByAgent.delete(agentId);
    } else {
      this.annotationsByAgent.set(agentId, Object.freeze(nextList));
    }
    this.syncAgent(agentId);
    this.emit();
    return true;
  }

  clearForAgent(agentId: string, options?: { skipComposerRemove?: boolean }): void {
    const hadAny = (this.annotationsByAgent.get(agentId)?.length ?? 0) > 0;
    const state = this.getOrCreateAttachmentState(agentId);
    const hadAttachment = state.attachedItemId !== null;
    this.annotationsByAgent.delete(agentId);
    if (!options?.skipComposerRemove) {
      this.syncComposer(agentId, EMPTY_ANNOTATIONS);
    } else {
      state.attachedItemId = null;
      state.confirmedInComposer = false;
    }
    this.pushToDaemon(agentId, []);
    if (hadAny || hadAttachment) {
      this.emit();
    }
  }

  /**
   * Re-attaches current annotations into the agent's composer draft.
   * Useful if the user manually detached or if the composer wasn't ready earlier.
   */
  reattachToComposer(agentId: string): boolean {
    const list = this.getAnnotations(agentId);
    if (list.length === 0) return false;
    return this.syncComposer(agentId, list);
  }

  /**
   * Inserts formatted annotations directly into the composer text input and clears them.
   */
  async insertIntoComposerPrompt(agentId: string): Promise<boolean> {
    const list = this.getAnnotations(agentId);
    if (list.length === 0) return false;
    const [composer] = this.deps.getComposers({ agentId });
    if (!composer) return false;

    const formatted = formatAnnotationsForPrompt(list);
    const prefix =
      composer.prompt.length > 0 && !composer.prompt.endsWith("\n") ? "\n\n" : "";
    composer.insertText(`${prefix}${formatted}\n\n`);
    this.clearForAgent(agentId);
    try {
      await composer.focus();
    } catch {
      // Focus is best-effort.
    }
    return true;
  }

  /**
   * Called by the headless composer item when a composer's attachment list updates.
   * Detects when the user submits the message or clicks [x] on the annotation chip.
   */
  observeComposerAttachments(
    attachments: readonly PluginComposerAttachment[],
    previouslySeenAgentId: string | null,
  ): string | null {
    const ownAttachments = attachments.filter(
      (att) => att.sourceId === ANNOTATION_ATTACHMENT_SOURCE_ID,
    );

    if (ownAttachments.length > 0) {
      let activeAgentId: string | null = null;
      for (const att of ownAttachments) {
        const parsedAgentId = parseAttachmentAgentId(att.item.id);
        if (!parsedAgentId) continue;
        activeAgentId = parsedAgentId;
        const state = this.getOrCreateAttachmentState(parsedAgentId);
        if (state.attachedItemId === att.item.id) {
          state.confirmedInComposer = true;
        }
      }
      return activeAgentId;
    }

    if (previouslySeenAgentId) {
      const state = this.attachmentStateByAgent.get(previouslySeenAgentId);
      if (state && state.confirmedInComposer && state.syncDepth === 0) {
        this.clearForAgent(previouslySeenAgentId, { skipComposerRemove: true });
      }
    }
    return null;
  }

  /**
   * Resolves the currently focused agent ID when an agent composer is active.
   */
  resolveFocusedAgentId(): string | null {
    const [focused] = this.deps.getComposers({ focused: true });
    if (!focused || focused.context !== "agent") {
      return null;
    }

    // 1. If our attachment is already on the focused composer, its ID encodes the exact agentId.
    for (const att of focused.attachments) {
      if (att.sourceId === ANNOTATION_ATTACHMENT_SOURCE_ID) {
        const parsed = parseAttachmentAgentId(att.item.id);
        if (parsed) {
          this.noteFocusedAgent(parsed);
          return parsed;
        }
      }
    }

    // 2. Collect candidate focused agents from workspace layouts.
    const candidates: Array<{ agentId: string; workspaceId: string }> = [];
    const workspaceIds = this.getTrackedWorkspaces();
    if (this.deps.getWorkspaceLayout) {
      for (const workspaceId of workspaceIds) {
        try {
          const layout = this.deps.getWorkspaceLayout(workspaceId).get();
          const focusedTab = layout.focusedTabId
            ? layout.tabs.find((tab) => tab.id === layout.focusedTabId)
            : undefined;
          const tabAgentId = focusedTab?.params?.agentId;
          if (typeof tabAgentId === "string" && tabAgentId.length > 0) {
            candidates.push({ agentId: tabAgentId, workspaceId });
          }
        } catch {
          // Workspace may not be available on this client yet.
        }
      }
    }

    if (candidates.length === 1) {
      this.noteFocusedAgent(candidates[0].agentId);
      return candidates[0].agentId;
    }

    const searchPool =
      candidates.length > 0
        ? candidates
        : Array.from(this.agentWorkspaceMap.entries()).map(([agentId, workspaceId]) => ({
            agentId,
            workspaceId,
          }));

    // 3. Check URL/location hint on web if available.
    const locationHint = this.deps.getLocationHint?.() ?? "";
    if (locationHint) {
      const exactAgentMatch = searchPool.find((c) => locationHint.includes(c.agentId));
      if (exactAgentMatch) {
        this.noteFocusedAgent(exactAgentMatch.agentId);
        return exactAgentMatch.agentId;
      }
      const wsMatches = searchPool.filter((c) => locationHint.includes(c.workspaceId));
      if (wsMatches.length === 1) {
        this.noteFocusedAgent(wsMatches[0].agentId);
        return wsMatches[0].agentId;
      }
    }

    // 4. Match focused composer reference or signature against candidate composers.
    const matchedByRef = searchPool.find((c) => {
      const [candidateComposer] = this.deps.getComposers({ agentId: c.agentId });
      return candidateComposer === focused;
    });
    if (matchedByRef) {
      this.noteFocusedAgent(matchedByRef.agentId);
      return matchedByRef.agentId;
    }

    const matchedByState = searchPool.filter((c) => {
      const [candidateComposer] = this.deps.getComposers({ agentId: c.agentId });
      return candidateComposer ? composersLookEquivalent(focused, candidateComposer) : false;
    });
    if (matchedByState.length === 1) {
      this.noteFocusedAgent(matchedByState[0].agentId);
      return matchedByState[0].agentId;
    }

    // 5. Prefer last active workspace or last known focused agent.
    if (this.lastActiveWorkspaceId) {
      const fromActiveWs = (matchedByState.length > 0 ? matchedByState : searchPool).find(
        (c) => c.workspaceId === this.lastActiveWorkspaceId,
      );
      if (fromActiveWs) {
        this.noteFocusedAgent(fromActiveWs.agentId);
        return fromActiveWs.agentId;
      }
    }

    if (
      this.lastFocusedAgentId &&
      searchPool.some((c) => c.agentId === this.lastFocusedAgentId)
    ) {
      return this.lastFocusedAgentId;
    }

    return searchPool[0]?.agentId ?? null;
  }

  private syncAgent(agentId: string): void {
    const list = this.getAnnotations(agentId);
    this.syncComposer(agentId, list);
    this.pushToDaemon(agentId, [...list]);
  }

  private syncComposer(agentId: string, annotations: readonly Annotation[]): boolean {
    const [composer] = this.deps.getComposers({ agentId });
    const state = this.getOrCreateAttachmentState(agentId);
    if (!composer) {
      if (annotations.length === 0) {
        state.attachedItemId = null;
        state.confirmedInComposer = false;
      }
      return false;
    }

    state.syncDepth += 1;
    try {
      // Remove any existing annotation attachment(s) on this composer so the updated snapshot replaces them cleanly.
      const existingOwn = composer.attachments.filter(
        (att) => att.sourceId === ANNOTATION_ATTACHMENT_SOURCE_ID,
      );
      for (const att of existingOwn) {
        try {
          composer.removeAttachment({
            sourceId: ANNOTATION_ATTACHMENT_SOURCE_ID,
            itemId: att.item.id,
          });
        } catch {
          // Ignore if already removed.
        }
      }
      if (
        state.attachedItemId &&
        !existingOwn.some((att) => att.item.id === state.attachedItemId)
      ) {
        try {
          composer.removeAttachment({
            sourceId: ANNOTATION_ATTACHMENT_SOURCE_ID,
            itemId: state.attachedItemId,
          });
        } catch {
          // Ignore if already removed.
        }
      }

      if (annotations.length === 0) {
        state.attachedItemId = null;
        state.confirmedInComposer = false;
        return true;
      }

      state.version += 1;
      const item = buildAnnotationAttachmentItem(agentId, annotations, state.version);
      composer.addAttachment({
        sourceId: ANNOTATION_ATTACHMENT_SOURCE_ID,
        item,
      });
      state.attachedItemId = item.id;
      state.confirmedInComposer = false;
      return true;
    } catch {
      return false;
    } finally {
      state.syncDepth = Math.max(0, state.syncDepth - 1);
    }
  }

  private pushToDaemon(agentId: string, annotations: Annotation[]): void {
    if (!this.deps.syncToDaemon) return;
    void this.deps.syncToDaemon(agentId, annotations).catch(() => {
      // Daemon sync is best-effort; local client state remains authoritative.
    });
  }
}

function composersLookEquivalent(a: PluginComposer, b: PluginComposer): boolean {
  if (a.prompt !== b.prompt) return false;
  if (a.agent.provider !== b.agent.provider) return false;
  if (a.agent.model !== b.agent.model) return false;
  if (a.agent.mode !== b.agent.mode) return false;
  if (a.agent.thinking !== b.agent.thinking) return false;
  if (a.attachments.length !== b.attachments.length) return false;
  for (let i = 0; i < a.attachments.length; i += 1) {
    if (a.attachments[i].item.id !== b.attachments[i].item.id) return false;
  }
  return true;
}

export function createClientAnnotationStore(
  client: PluginClientContext,
  getLocationHint?: () => string,
): AnnotationStore {
  return new AnnotationStore({
    getComposers: (selector) => client.composers(selector),
    getWorkspaceLayout: (workspaceId) => client.workspaceLayout(workspaceId),
    syncToDaemon: (agentId, annotations) =>
      client.rpc(syncAnnotationsRpc, { agentId, annotations }),
    getLocationHint,
  });
}

export function useAgentAnnotations(
  store: AnnotationStore,
  agentId: string,
): readonly Annotation[] {
  return useSyncExternalStore(
    store.subscribe,
    () => store.getAnnotations(agentId),
    () => store.getAnnotations(agentId),
  );
}
