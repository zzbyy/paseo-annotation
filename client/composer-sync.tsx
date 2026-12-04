import { useComposer, type PluginComposerItemProps } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import type { AnnotationStore } from "./store";

/**
 * Headless composer item that keeps the active host theme in sync and detects
 * when the user submits the composer or clicks [x] on the annotation attachment chip.
 * Renders null so it occupies zero toolbar space and creates no overflow entry.
 */
export function createComposerSyncComponent(store: AnnotationStore) {
  return function AnnotationComposerSync({ theme }: PluginComposerItemProps) {
    const composer = useComposer();
    const lastAgentIdRef = useRef<string | null>(null);

    useEffect(() => {
      store.setTheme(theme);
    }, [theme]);

    useEffect(() => {
      if (composer.context !== "agent") return;
      const seen = store.observeComposerAttachments(
        composer.attachments,
        lastAgentIdRef.current,
      );
      lastAgentIdRef.current = seen;
    }, [composer.context, composer.attachments]);

    return null;
  };
}
