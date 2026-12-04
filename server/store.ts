import type { PluginAttachmentItem, RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  buildAnnotationAttachmentItem,
  type Annotation,
  type listAnnotationsRpc,
  type searchAnnotationsRpc,
  type syncAnnotationsRpc,
} from "../shared/annotations";

interface StoredAgentAnnotations {
  annotations: Annotation[];
  version: number;
}

export class ServerAnnotationStore {
  private readonly byAgent = new Map<string, StoredAgentAnnotations>();

  sync({ agentId, annotations }: RpcInput<typeof syncAnnotationsRpc>): RpcOutput<typeof syncAnnotationsRpc> {
    if (annotations.length === 0) {
      this.byAgent.delete(agentId);
      return { count: 0 };
    }
    const existing = this.byAgent.get(agentId);
    const version = (existing?.version ?? 0) + 1;
    this.byAgent.set(agentId, {
      annotations: annotations.map((item) => ({ ...item, agentId })),
      version,
    });
    return { count: annotations.length };
  }

  list({ agentId }: RpcInput<typeof listAnnotationsRpc>): RpcOutput<typeof listAnnotationsRpc> {
    const existing = this.byAgent.get(agentId);
    return {
      annotations: existing ? existing.annotations.map((item) => ({ ...item })) : [],
    };
  }

  clear(agentId: string): void {
    this.byAgent.delete(agentId);
  }

  search({ query }: RpcInput<typeof searchAnnotationsRpc>): RpcOutput<typeof searchAnnotationsRpc> {
    const trimmed = query.trim().toLowerCase();
    const items: PluginAttachmentItem[] = [];

    for (const [agentId, entry] of this.byAgent.entries()) {
      if (entry.annotations.length === 0) continue;
      if (trimmed.length > 0) {
        const matches =
          agentId.toLowerCase().includes(trimmed) ||
          entry.annotations.some(
            (a) =>
              a.selectedText.toLowerCase().includes(trimmed) ||
              a.comment.toLowerCase().includes(trimmed),
          );
        if (!matches) continue;
      }
      items.push(buildAnnotationAttachmentItem(agentId, entry.annotations, entry.version));
    }

    return { items };
  }
}
