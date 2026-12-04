import {
  defineAttachmentSource,
  defineRpc,
  PluginAttachmentSearchPayloadSchema,
  type PluginAttachmentItem,
} from "@getpaseo/plugin";
import { z } from "zod";

export const ANNOTATION_ATTACHMENT_SOURCE_ID = "annotations";
export const ANNOTATION_ATTACHMENT_PREFIX = "paseo-annotations:";
export const ANNOTATION_RESOURCE_TYPE = "annotations";

export const AnnotationSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  selectedText: z.string().min(1),
  comment: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  contextBefore: z.string().optional(),
  contextAfter: z.string().optional(),
});

export type Annotation = z.infer<typeof AnnotationSchema>;

export const searchAnnotationsRpc = defineRpc({
  name: "annotations.search",
  input: z.object({
    query: z.string(),
  }),
  output: PluginAttachmentSearchPayloadSchema,
});

export const syncAnnotationsRpc = defineRpc({
  name: "annotations.sync",
  input: z.object({
    agentId: z.string().min(1),
    annotations: z.array(AnnotationSchema),
  }),
  output: z.object({
    count: z.number().int().nonnegative(),
  }),
});

export const listAnnotationsRpc = defineRpc({
  name: "annotations.list",
  input: z.object({
    agentId: z.string().min(1),
  }),
  output: z.object({
    annotations: z.array(AnnotationSchema),
  }),
});

export const annotationsAttachmentSource = defineAttachmentSource({
  id: ANNOTATION_ATTACHMENT_SOURCE_ID,
  title: "Annotations",
  icon: "MessageSquareText",
  pickerTitle: "Annotations",
  searchPlaceholder: "Filter annotations...",
  search: searchAnnotationsRpc,
});

export function formatAnnotationCountLabel(count: number): string {
  return count === 1 ? "1 annotation" : `${count} annotations`;
}

export function buildAttachmentItemId(agentId: string, version: number): string {
  return `${ANNOTATION_ATTACHMENT_PREFIX}${agentId}:v${version}`;
}

export function parseAttachmentAgentId(itemId: string): string | null {
  if (!itemId.startsWith(ANNOTATION_ATTACHMENT_PREFIX)) return null;
  const rest = itemId.slice(ANNOTATION_ATTACHMENT_PREFIX.length);
  const versionSep = rest.lastIndexOf(":v");
  if (versionSep <= 0) return null;
  return rest.slice(0, versionSep);
}

function truncateInline(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1))}…`;
}

function formatBlockquote(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}

/**
 * Formats annotations into a clean, structured block sent to the agent.
 * Matches the Codex "Selected text / User comment" structure.
 */
export function formatAnnotationsForPrompt(annotations: readonly Annotation[]): string {
  if (annotations.length === 0) return "";
  const blocks = annotations.map((item, idx) => {
    const lines = [
      `${idx + 1}. Selected text:`,
      formatBlockquote(item.selectedText.trim()),
    ];
    const trimmedComment = item.comment.trim();
    if (trimmedComment.length > 0) {
      lines.push("User comment:", trimmedComment);
    }
    return lines.join("\n");
  });
  return `<annotations>\n${blocks.join("\n\n")}\n</annotations>`;
}

export function buildAnnotationAttachmentItem(
  agentId: string,
  annotations: readonly Annotation[],
  version: number,
): PluginAttachmentItem {
  const count = annotations.length;
  const label = formatAnnotationCountLabel(count);
  const previewParts = annotations.slice(0, 2).map((item, idx) => {
    const body = item.comment.trim() || item.selectedText.trim();
    return `${idx + 1}. ${truncateInline(body, 28)}`;
  });
  const subtitle =
    previewParts.length > 0
      ? previewParts.join(" · ") + (count > 2 ? ` (+${count - 2})` : "")
      : undefined;

  return {
    id: buildAttachmentItemId(agentId, version),
    identifier: label,
    title: label,
    subtitle,
    url: `https://paseo.sh/plugins/paseo-annotation#${encodeURIComponent(agentId)}`,
    text: formatAnnotationsForPrompt(annotations),
    resourceType: ANNOTATION_RESOURCE_TYPE,
  };
}
