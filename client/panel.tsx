import type { PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { AnnotationsListView } from "./popover";
import type { AnnotationStore } from "./store";

export function createAnnotationPanelComponent(store: AnnotationStore) {
  return function AnnotationPanel({ params, theme, layout }: PluginAgentPanelProps) {
    return (
      <AnnotationsListView
        store={store}
        agentId={params.agentId}
        theme={theme}
        layout={layout}
      />
    );
  };
}
