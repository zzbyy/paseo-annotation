import type {
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { createComposerSyncComponent } from "./client/composer-sync";
import { createAnnotationPanelComponent } from "./client/panel";
import { createAnnotationPopoverComponent } from "./client/popover";
import { createClientAnnotationStore } from "./client/store";
import {
  getCurrentWebSelectionText,
  getWebLocationHint,
  startWebAnnotationOverlay,
} from "./client/web";
import {
  annotationsAttachmentSource,
  formatAnnotationCountLabel,
} from "./shared/annotations";

const PANEL_ID = "annotations";
const PILL_ID = "annotations";

export default function contribute(client: PluginClientContext) {
  const store = createClientAnnotationStore(client, getWebLocationHint);
  const webOverlay = startWebAnnotationOverlay(store);

  const AnnotationPopover = createAnnotationPopoverComponent(store);
  const AnnotationPanel = createAnnotationPanelComponent(store);
  const AnnotationComposerSync = createComposerSyncComponent(store);

  client.addAttachmentSource(annotationsAttachmentSource);
  client.addComposerItem({
    id: "annotation-sync",
    Component: AnnotationComposerSync,
  });
  client.addAgentPanel({
    id: PANEL_ID,
    title: "Annotations",
    icon: "MessageSquareText",
    Component: AnnotationPanel,
  });

  // Track live agents and manage one composer pill per agent.
  const pills = new Map<string, PluginButtonRegistration>();
  const layoutUnsubs = new Map<string, () => void>();
  let stopped = false;
  const lifetime = new AbortController();

  const isWeb = Platform.OS === "web";

  const pillPresentation = (agentId: string) => {
    const count = store.getAnnotations(agentId).length;
    const label = count > 0 ? formatAnnotationCountLabel(count) : "Annotate";
    const visible = isWeb ? count > 0 : true;
    return {
      title: count > 0 ? `${label} (click to review or edit)` : "Annotate conversation",
      label,
      visible,
    };
  };

  const watchWorkspaceLayout = (workspaceId: string) => {
    if (stopped || layoutUnsubs.has(workspaceId)) return;
    try {
      const handle = client.workspaceLayout(workspaceId);
      const unsub = handle.subscribe(() => {
        if (stopped) return;
        store.noteActiveWorkspace(workspaceId);
        const state = handle.get();
        const focusedTab = state.focusedTabId
          ? state.tabs.find((t) => t.id === state.focusedTabId)
          : undefined;
        const tabAgentId = focusedTab?.params?.agentId;
        if (typeof tabAgentId === "string" && tabAgentId.length > 0) {
          store.noteFocusedAgent(tabAgentId);
        }
        webOverlay.refresh();
      });
      layoutUnsubs.set(workspaceId, unsub);
    } catch {
      // Workspace may not be ready on this client yet.
    }
  };

  const registerAgentPill = (agent: { id: string; workspaceId?: string | null }) => {
    if (stopped || !agent.workspaceId) return;
    const workspaceId = agent.workspaceId;
    store.setAgentWorkspace(agent.id, workspaceId);
    watchWorkspaceLayout(workspaceId);

    const existing = pills.get(agent.id);
    if (existing) {
      existing.update(pillPresentation(agent.id));
      return;
    }

    const presentation = pillPresentation(agent.id);
    const registration = client.addComposerPill({
      id: PILL_ID,
      workspaceId,
      agentId: agent.id,
      button: {
        title: presentation.title,
        icon: "MessageSquareText",
        label: presentation.label,
        visible: presentation.visible,
        behavior: {
          kind: "popover",
          Content: AnnotationPopover,
        },
      },
    });
    pills.set(agent.id, registration);
  };

  const removeAgentPill = (agentId: string) => {
    pills.get(agentId)?.remove();
    pills.delete(agentId);
    store.removeTrackedAgent(agentId);
  };

  const unsubStore = store.subscribe(() => {
    if (stopped) return;
    for (const [agentId, pill] of pills.entries()) {
      pill.update(pillPresentation(agentId));
    }
  });

  void client.paseo.agents
    .list({ subscribe: {}, signal: lifetime.signal })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          if (stopped) return;
          const nextIds = new Set<string>();
          const tracked: Array<{ agentId: string; workspaceId: string }> = [];
          for (const { agent } of entries) {
            if (!agent.workspaceId) continue;
            nextIds.add(agent.id);
            tracked.push({ agentId: agent.id, workspaceId: agent.workspaceId });
            registerAgentPill(agent);
          }
          for (const agentId of Array.from(pills.keys())) {
            if (!nextIds.has(agentId)) {
              removeAgentPill(agentId);
            }
          }
          store.replaceTrackedAgents(tracked);
        },
        update: (message) => {
          if (stopped || message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "remove") {
            removeAgentPill(update.agentId);
          } else {
            registerAgentPill(update.agent);
          }
        },
      });
    })
    .catch((error) => {
      if (!stopped) console.error("[paseo-annotation] Agent observation failed", error);
    });

  // Slash command: /annotate [optional comment]
  client.addSlashCommand({
    name: "annotate",
    description: "Annotate selected text or open the annotations panel",
    argumentHint: "[comment]",
    context: "agent",
    onSubmit({ args, agent, workspaceLayout }) {
      store.noteFocusedAgent(agent.id);
      const selected = getCurrentWebSelectionText();
      if (selected) {
        if (args.trim().length > 0) {
          store.addAnnotation({
            agentId: agent.id,
            selectedText: selected,
            comment: args.trim(),
          });
          return;
        }
        if (webOverlay.openForCurrentSelection()) {
          return;
        }
      }
      workspaceLayout.open(
        { panelId: PANEL_ID, params: { agentId: agent.id } },
        { placement: { type: "beside" } },
      );
    },
  });

  // Command Center actions for agent context.
  client.addCommandCenterItem({
    id: "annotate-selection",
    title: "Annotate selected text",
    icon: "MessageSquareText",
    keywords: ["comment", "quote", "review", "codex"],
    context: "agent",
    onSelect({ agent, workspaceLayout }) {
      store.noteFocusedAgent(agent.id);
      if (webOverlay.openForCurrentSelection()) {
        return;
      }
      workspaceLayout.open(
        { panelId: PANEL_ID, params: { agentId: agent.id } },
        { placement: { type: "beside" } },
      );
    },
  });

  client.addCommandCenterItem({
    id: "insert-annotations",
    title: "Insert annotations into prompt",
    icon: "CornerDownLeft",
    keywords: ["annotations", "comment", "submit"],
    context: "agent",
    async onSelect({ agent }) {
      await store.insertIntoComposerPrompt(agent.id);
    },
  });

  client.addCommandCenterItem({
    id: "clear-annotations",
    title: "Clear all annotations",
    icon: "Trash2",
    keywords: ["annotations", "reset", "remove"],
    context: "agent",
    onSelect({ agent }) {
      store.clearForAgent(agent.id);
    },
  });

  return () => {
    stopped = true;
    lifetime.abort();
    unsubStore();
    webOverlay.dispose();
    for (const unsub of layoutUnsubs.values()) {
      unsub();
    }
    layoutUnsubs.clear();
    for (const pill of pills.values()) {
      pill.remove();
    }
    pills.clear();
  };
}
