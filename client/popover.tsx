import type { PluginButtonContentProps, PluginHostProps } from "@getpaseo/plugin/client";
import { useComposers, usePaseo } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  ANNOTATION_ATTACHMENT_SOURCE_ID,
  formatAnnotationCountLabel,
  type Annotation,
} from "../shared/annotations";
import { useAgentAnnotations, type AnnotationStore } from "./store";

interface RecentSnippet {
  id: string;
  preview: string;
  text: string;
}

interface AnnotationsViewProps {
  store: AnnotationStore;
  agentId: string;
  theme: PluginHostProps["theme"];
  layout: PluginHostProps["layout"];
  onClose?: () => void;
  compactSurface?: boolean;
}

export function AnnotationsListView({
  store,
  agentId,
  theme,
  layout,
  onClose,
  compactSurface = false,
}: AnnotationsViewProps) {
  const annotations = useAgentAnnotations(store, agentId);
  const [composer] = useComposers({ agentId });
  const paseo = usePaseo();
  const toast = useToast();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState("");
  const [addingManual, setAddingManual] = useState(false);
  const [manualText, setManualText] = useState("");
  const [manualComment, setManualComment] = useState("");
  const [recentSnippets, setRecentSnippets] = useState<RecentSnippet[]>([]);
  const [loadingSnippets, setLoadingSnippets] = useState(false);

  useEffect(() => {
    store.setTheme(theme);
  }, [store, theme]);

  const isAttached = useMemo(
    () =>
      Boolean(
        composer?.attachments.some(
          (att) => att.sourceId === ANNOTATION_ATTACHMENT_SOURCE_ID,
        ),
      ),
    [composer?.attachments],
  );

  const loadRecentSnippets = useCallback(async () => {
    setLoadingSnippets(true);
    try {
      const page = await paseo.agents
        .ref(agentId)
        .timeline.refetch({ direction: "tail", limit: 12 });
      const snippets: RecentSnippet[] = [];
      for (const entry of page.entries) {
        const item = entry.item as { type?: string; text?: unknown };
        if (item.type !== "assistant_message" || typeof item.text !== "string") continue;
        const trimmed = item.text.trim();
        if (!trimmed) continue;
        // Split into meaningful paragraphs so users can pick a specific section easily.
        const paragraphs = trimmed
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter((p) => p.length > 0);
        for (let i = 0; i < paragraphs.length; i += 1) {
          const text = paragraphs[i];
          const oneLine = text.replace(/\s+/g, " ");
          snippets.push({
            id: `${entry.seqStart}_${i}`,
            preview: oneLine.length > 72 ? `${oneLine.slice(0, 71)}…` : oneLine,
            text,
          });
        }
      }
      setRecentSnippets(snippets.slice(-6).reverse());
    } catch {
      setRecentSnippets([]);
    } finally {
      setLoadingSnippets(false);
    }
  }, [agentId, paseo]);

  useEffect(() => {
    if (addingManual && recentSnippets.length === 0) {
      void loadRecentSnippets();
    }
  }, [addingManual, recentSnippets.length, loadRecentSnippets]);

  const styles = useMemo(() => {
    const pad = layout.compact ? 12 : compactSurface ? 14 : 20;
    return {
      container: {
        width: compactSurface && !layout.compact ? 360 : undefined,
        maxHeight: compactSurface && !layout.compact ? 460 : undefined,
        flex: compactSurface ? undefined : 1,
        backgroundColor: compactSurface ? theme.colors.surface1 : theme.colors.surface0,
        padding: pad,
        gap: 12,
      },
      headerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      headerLeft: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        flexShrink: 1,
      },
      headerTitle: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 15 : 14,
        fontWeight: "600" as const,
      },
      headerActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      ghostBtn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
      },
      ghostBtnText: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      dangerText: {
        color: theme.colors.statusDanger,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      list: {
        maxHeight: compactSurface && !layout.compact ? 310 : undefined,
      },
      card: {
        paddingVertical: 10,
        gap: 6,
      },
      divider: {
        height: 1,
        backgroundColor: theme.colors.border,
      },
      rowTop: {
        flexDirection: "row" as const,
        alignItems: "flex-start" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      rowIndexWrap: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        flex: 1,
      },
      rowNumber: {
        color: theme.colors.foregroundMuted,
        fontSize: 13,
        fontWeight: "600" as const,
        minWidth: 18,
      },
      sectionLabel: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      iconActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      iconBtn: {
        padding: 4,
        borderRadius: 6,
      },
      bodyIndent: {
        paddingLeft: 24,
        gap: 6,
      },
      quoteText: {
        color: theme.colors.foreground,
        fontSize: 13,
        lineHeight: 19,
      },
      commentText: {
        color: theme.colors.foreground,
        fontSize: 13,
        lineHeight: 19,
      },
      emptyCommentText: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
        fontStyle: "italic" as const,
      },
      input: {
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        color: theme.colors.foreground,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 13,
        minHeight: 40,
      },
      editActions: {
        flexDirection: "row" as const,
        justifyContent: "flex-end" as const,
        gap: 8,
        marginTop: 4,
      },
      primaryBtn: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: theme.colors.accent,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      primaryBtnText: {
        color: theme.colors.accentForeground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
      secondaryBtn: {
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      secondaryBtnText: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      emptyBox: {
        paddingVertical: 16,
        paddingHorizontal: 8,
        gap: 8,
        alignItems: "flex-start" as const,
      },
      emptyHint: {
        color: theme.colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 19,
      },
      manualForm: {
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        gap: 8,
      },
      snippetChip: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        maxWidth: 260,
      },
      snippetChipText: {
        color: theme.colors.foreground,
        fontSize: 12,
      },
      footer: {
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        paddingTop: 10,
        gap: 8,
      },
      statusRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      statusText: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
        flex: 1,
      },
      footerButtons: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "flex-end" as const,
        gap: 8,
      },
    };
  }, [theme, layout.compact, compactSurface]);

  const startEdit = (item: Annotation) => {
    setEditingId(item.id);
    setEditingComment(item.comment);
  };

  const saveEdit = (itemId: string) => {
    store.updateAnnotation(agentId, itemId, editingComment);
    setEditingId(null);
    setEditingComment("");
  };

  const handleManualAdd = () => {
    const trimmed = manualText.trim();
    if (!trimmed) {
      toast.error("Enter or pick the text you want to annotate.");
      return;
    }
    store.addAnnotation({
      agentId,
      selectedText: trimmed,
      comment: manualComment,
    });
    setManualText("");
    setManualComment("");
    setAddingManual(false);
    toast.show("Annotation added", { variant: "success" });
  };

  const handleInsertIntoPrompt = async () => {
    const inserted = await store.insertIntoComposerPrompt(agentId);
    if (inserted) {
      toast.show("Inserted annotations into prompt", { variant: "success" });
      onClose?.();
    } else {
      toast.error("Composer is not available for this agent.");
    }
  };

  const handleReattach = () => {
    const ok = store.reattachToComposer(agentId);
    if (ok) {
      toast.show("Annotations attached to composer", { variant: "success" });
    } else {
      toast.error("Could not attach to composer.");
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Icon name="MessageSquareText" size={16} color={theme.colors.foreground} />
          <Text style={styles.headerTitle}>
            {annotations.length > 0
              ? formatAnnotationCountLabel(annotations.length)
              : "Annotations"}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add annotation manually"
            style={styles.ghostBtn}
            onPress={() => setAddingManual((prev) => !prev)}
          >
            <Icon name={addingManual ? "X" : "Plus"} size={13} color={theme.colors.foreground} />
            <Text style={styles.ghostBtnText}>{addingManual ? "Cancel" : "Add"}</Text>
          </Pressable>
          {annotations.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear all annotations"
              style={styles.ghostBtn}
              onPress={() => {
                store.clearForAgent(agentId);
                setEditingId(null);
              }}
            >
              <Text style={styles.dangerText}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {addingManual ? (
        <View style={styles.manualForm}>
          <Text style={styles.sectionLabel}>Selected text</Text>
          {recentSnippets.length > 0 ? (
            <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
              {recentSnippets.map((snippet) => (
                <Pressable
                  key={snippet.id}
                  accessibilityRole="button"
                  style={styles.snippetChip}
                  onPress={() => setManualText(snippet.text)}
                >
                  <Text numberOfLines={1} style={styles.snippetChipText}>
                    {snippet.preview}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : loadingSnippets ? (
            <Text style={styles.emptyCommentText}>Loading recent messages…</Text>
          ) : null}
          <TextInput
            value={manualText}
            onChangeText={setManualText}
            placeholder="Paste or pick text from the conversation..."
            placeholderTextColor={theme.colors.foregroundMuted}
            multiline
            style={styles.input}
          />
          <Text style={styles.sectionLabel}>User comment (optional)</Text>
          <TextInput
            value={manualComment}
            onChangeText={setManualComment}
            placeholder="Add an optional comment..."
            placeholderTextColor={theme.colors.foregroundMuted}
            multiline
            style={styles.input}
          />
          <View style={styles.editActions}>
            <Pressable
              accessibilityRole="button"
              style={styles.secondaryBtn}
              onPress={() => setAddingManual(false)}
            >
              <Text style={styles.secondaryBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={styles.primaryBtn}
              onPress={handleManualAdd}
            >
              <Text style={styles.primaryBtnText}>Add annotation</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {annotations.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyHint}>
            {layout.platform === "web"
              ? "Select any text in the conversation and click Add to chat to annotate it. All annotations attach to your composer and submit with your next message."
              : "Tap Add to quote a paragraph from the conversation and attach a comment to your next message."}
          </Text>
        </View>
      ) : (
        <ScrollView style={styles.list}>
          {annotations.map((item, idx) => {
            const isEditing = editingId === item.id;
            return (
              <View key={item.id}>
                {idx > 0 ? <View style={styles.divider} /> : null}
                <View style={styles.card}>
                  <View style={styles.rowTop}>
                    <View style={styles.rowIndexWrap}>
                      <Text style={styles.rowNumber}>{idx + 1}.</Text>
                      <Text style={styles.sectionLabel}>Selected text:</Text>
                    </View>
                    <View style={styles.iconActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Edit annotation ${idx + 1}`}
                        style={styles.iconBtn}
                        onPress={() =>
                          isEditing ? setEditingId(null) : startEdit(item)
                        }
                      >
                        <Icon
                          name="Pencil"
                          size={14}
                          color={theme.colors.foregroundMuted}
                        />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Delete annotation ${idx + 1}`}
                        style={styles.iconBtn}
                        onPress={() => {
                          if (isEditing) setEditingId(null);
                          store.removeAnnotation(agentId, item.id);
                        }}
                      >
                        <Icon
                          name="Trash2"
                          size={14}
                          color={theme.colors.foregroundMuted}
                        />
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.bodyIndent}>
                    <Text style={styles.quoteText} numberOfLines={5}>
                      {item.selectedText}
                    </Text>

                    <Text style={styles.sectionLabel}>User comment:</Text>
                    {isEditing ? (
                      <View style={{ gap: 6 }}>
                        <TextInput
                          value={editingComment}
                          onChangeText={setEditingComment}
                          placeholder="Add an optional comment..."
                          placeholderTextColor={theme.colors.foregroundMuted}
                          multiline
                          autoFocus
                          style={styles.input}
                        />
                        <View style={styles.editActions}>
                          <Pressable
                            accessibilityRole="button"
                            style={styles.secondaryBtn}
                            onPress={() => setEditingId(null)}
                          >
                            <Text style={styles.secondaryBtnText}>Cancel</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            style={styles.primaryBtn}
                            onPress={() => saveEdit(item.id)}
                          >
                            <Text style={styles.primaryBtnText}>Save</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : item.comment.length > 0 ? (
                      <Text style={styles.commentText}>{item.comment}</Text>
                    ) : (
                      <Text style={styles.emptyCommentText}>No comment</Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}

      {annotations.length > 0 ? (
        <View style={styles.footer}>
          <View style={styles.statusRow}>
            <Icon
              name={isAttached ? "Check" : "Info"}
              size={14}
              color={
                isAttached
                  ? theme.colors.statusSuccess
                  : theme.colors.statusWarning
              }
            />
            <Text style={styles.statusText}>
              {isAttached
                ? "Attached to composer. Send your message to submit all annotations."
                : "Not currently attached to composer."}
            </Text>
          </View>
          <View style={styles.footerButtons}>
            {!isAttached ? (
              <Pressable
                accessibilityRole="button"
                style={styles.primaryBtn}
                onPress={handleReattach}
              >
                <Text style={styles.primaryBtnText}>Attach to composer</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              style={styles.secondaryBtn}
              onPress={() => void handleInsertIntoPrompt()}
            >
              <Text style={styles.secondaryBtnText}>Insert as text</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function createAnnotationPopoverComponent(store: AnnotationStore) {
  return function AnnotationPopover(props: PluginButtonContentProps) {
    if (props.context !== "agent") return null;
    return (
      <AnnotationsListView
        store={store}
        agentId={props.agentId}
        theme={props.theme}
        layout={props.layout}
        onClose={props.close}
        compactSurface
      />
    );
  };
}
