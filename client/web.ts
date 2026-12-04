import { Platform } from "react-native";
import type { Annotation } from "../shared/annotations";
import type { AnnotationStore } from "./store";

// This plugin typechecks without the DOM library. Declare only the minimal DOM shapes used here.

interface WebRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface WebStyle {
  [prop: string]: string;
}

interface WebNode {
  nodeType: number;
  textContent: string | null;
  parentElement: WebElement | null;
  isConnected?: boolean;
}

interface WebElement extends WebNode {
  tagName: string;
  style: WebStyle;
  className: string;
  innerHTML: string;
  scrollHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
  value?: string;
  placeholder?: string;
  rows?: number;
  title: string;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  closest(selector: string): WebElement | null;
  contains(node: WebNode | null): boolean;
  appendChild<T extends WebNode>(child: T): T;
  remove(): void;
  focus(): void;
  select?(): void;
  getBoundingClientRect(): WebRect;
  addEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
  querySelectorAll(selector: string): Iterable<WebElement>;
}

interface WebEvent {
  type: string;
  target: WebNode | null;
  key?: string;
  keyCode?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface WebRange {
  collapsed: boolean;
  startContainer: WebNode;
  startOffset: number;
  endContainer: WebNode;
  endOffset: number;
  commonAncestorContainer: WebNode;
  cloneRange(): WebRange;
  toString(): string;
  getBoundingClientRect(): WebRect;
  getClientRects(): { length: number; [index: number]: WebRect };
  setStart(node: WebNode, offset: number): void;
  setEnd(node: WebNode, offset: number): void;
}

interface WebSelection {
  isCollapsed: boolean;
  rangeCount: number;
  anchorNode: WebNode | null;
  focusNode: WebNode | null;
  toString(): string;
  getRangeAt(index: number): WebRange;
  removeAllRanges(): void;
}

interface WebTreeWalker {
  nextNode(): WebNode | null;
}

interface WebDocument {
  body: WebElement | null;
  createElement(tagName: string): WebElement;
  createRange(): WebRange;
  createTreeWalker(root: WebNode, whatToShow: number): WebTreeWalker;
  addEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
}

interface WebWindow {
  innerWidth: number;
  innerHeight: number;
  location?: { href?: string };
  getSelection(): WebSelection | null;
  getComputedStyle(el: WebElement): { overflowY?: string; overflowX?: string; overflow?: string };
  requestAnimationFrame(cb: () => void): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(cb: () => void, ms: number): number;
  clearTimeout(id: number): void;
  addEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: WebEvent) => void, capture?: boolean): void;
}

const UI_ATTR = "data-paseo-annotation-ui";
const NODE_FILTER_SHOW_TEXT = 4;
const CONTEXT_WINDOW_CHARS = 32;

function getWebGlobals(): { win: WebWindow; doc: WebDocument } | null {
  if (Platform.OS !== "web") return null;
  const g = globalThis as unknown as { window?: WebWindow; document?: WebDocument };
  if (!g.window || !g.document || !g.document.body) return null;
  return { win: g.window, doc: g.document };
}

export function getWebLocationHint(): string {
  const globals = getWebGlobals();
  return globals?.win.location?.href ?? "";
}

export function getCurrentWebSelectionText(): string {
  const globals = getWebGlobals();
  if (!globals) return "";
  const sel = globals.win.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  const range = sel.getRangeAt(0);
  if (isExcludedNode(range.commonAncestorContainer)) return "";
  return sel.toString().trim();
}

function nodeToElement(node: WebNode | null): WebElement | null {
  if (!node) return null;
  if (node.nodeType === 1) return node as WebElement;
  return node.parentElement;
}

function isExcludedNode(node: WebNode | null): boolean {
  const el = nodeToElement(node);
  if (!el) return true;
  if (el.closest(`[${UI_ATTR}="true"]`)) return true;
  if (
    el.closest(
      'input, textarea, select, option, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="dialog"], [aria-modal="true"], nav, [role="navigation"]',
    )
  ) {
    return true;
  }
  return false;
}

function extractSelectionContext(range: WebRange): {
  contextBefore?: string;
  contextAfter?: string;
} {
  const startText = range.startContainer.textContent ?? "";
  const endText = range.endContainer.textContent ?? "";
  const before = startText
    .slice(Math.max(0, range.startOffset - CONTEXT_WINDOW_CHARS), range.startOffset)
    .trim();
  const after = endText
    .slice(range.endOffset, range.endOffset + CONTEXT_WINDOW_CHARS)
    .trim();
  return {
    contextBefore: before.length > 0 ? before : undefined,
    contextAfter: after.length > 0 ? after : undefined,
  };
}

function findScrollContainer(win: WebWindow, node: WebNode): WebElement | null {
  let el = nodeToElement(node);
  while (el && el.tagName !== "BODY" && el.tagName !== "HTML") {
    const computed = win.getComputedStyle(el);
    const overflowY = computed.overflowY ?? computed.overflow ?? "";
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      el.scrollHeight > el.clientHeight + 2
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function intersectRect(a: WebRect, b: WebRect): WebRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  const width = right - left;
  const height = bottom - top;
  if (width < 1 || height < 1) return null;
  return { left, top, right, bottom, width, height };
}

function isRangeLive(range: WebRange): boolean {
  try {
    if (range.startContainer.isConnected === false || range.endContainer.isConnected === false) {
      return false;
    }
    const rect = range.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  } catch {
    return false;
  }
}

/**
 * Re-anchors an annotation in the current DOM if React remounted its message node
 * (for example after switching tabs and coming back).
 */
function reanchorAnnotationRange(doc: WebDocument, annotation: Annotation): WebRange | null {
  if (!doc.body) return null;
  const needle = annotation.selectedText;
  if (!needle) return null;

  interface TextSegment {
    node: WebNode;
    start: number;
    end: number;
  }

  const segments: TextSegment[] = [];
  const parts: string[] = [];
  let cursor = 0;

  const walker = doc.createTreeWalker(doc.body, NODE_FILTER_SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent ?? "";
    if (text.length > 0 && !isExcludedNode(node)) {
      segments.push({ node, start: cursor, end: cursor + text.length });
      parts.push(text);
      cursor += text.length;
    }
    node = walker.nextNode();
  }

  if (segments.length === 0) return null;
  const fullText = parts.join("");

  // Find all candidate occurrences and pick the best context match.
  let bestIdx = -1;
  let bestScore = -1;
  let searchFrom = 0;
  while (searchFrom <= fullText.length - needle.length) {
    const idx = fullText.indexOf(needle, searchFrom);
    if (idx === -1) break;
    let score = 0;
    if (annotation.contextBefore) {
      const beforeSlice = fullText.slice(Math.max(0, idx - CONTEXT_WINDOW_CHARS * 2), idx);
      if (beforeSlice.includes(annotation.contextBefore)) score += 2;
    }
    if (annotation.contextAfter) {
      const afterSlice = fullText.slice(
        idx + needle.length,
        idx + needle.length + CONTEXT_WINDOW_CHARS * 2,
      );
      if (afterSlice.includes(annotation.contextAfter)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
    searchFrom = idx + 1;
  }

  if (bestIdx === -1) return null;
  const matchEnd = bestIdx + needle.length;

  let startSeg: TextSegment | null = null;
  let endSeg: TextSegment | null = null;
  for (const seg of segments) {
    if (!startSeg && bestIdx >= seg.start && bestIdx < seg.end) {
      startSeg = seg;
    }
    if (matchEnd > seg.start && matchEnd <= seg.end) {
      endSeg = seg;
      break;
    }
  }
  if (!startSeg || !endSeg) return null;

  try {
    const range = doc.createRange();
    range.setStart(startSeg.node, bestIdx - startSeg.start);
    range.setEnd(endSeg.node, matchEnd - endSeg.start);
    return range;
  } catch {
    return null;
  }
}

interface Palette {
  isDark: boolean;
  surface: string;
  surfaceHover: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  danger: string;
  highlightFill: string;
  badgeBg: string;
  badgeFg: string;
  checkBg: string;
  checkFg: string;
  shadow: string;
}

function parseHexLuminance(color: string): number | null {
  const hex = color.trim().replace(/^#/, "");
  if (hex.length !== 3 && hex.length !== 6) return null;
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function getPalette(store: AnnotationStore): Palette {
  const colors = store.getTheme()?.colors;
  const surface0 = colors?.surface0 ?? "#ffffff";
  const lum = parseHexLuminance(surface0);
  const isDark = lum !== null ? lum < 0.45 : false;

  return {
    isDark,
    surface: colors?.surface1 ?? (isDark ? "#1f1f23" : "#ffffff"),
    surfaceHover: colors?.surface2 ?? (isDark ? "#2c2c31" : "#f4f4f5"),
    border: colors?.border ?? (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.10)"),
    foreground: colors?.foreground ?? (isDark ? "#f4f4f5" : "#111111"),
    foregroundMuted: colors?.foregroundMuted ?? (isDark ? "#a1a1aa" : "#71717a"),
    accent: colors?.accent ?? "#0A84FF",
    accentForeground: colors?.accentForeground ?? "#ffffff",
    danger: colors?.statusDanger ?? "#ef4444",
    highlightFill: isDark ? "rgba(59, 130, 246, 0.30)" : "rgba(59, 130, 246, 0.24)",
    badgeBg: "#0A84FF",
    badgeFg: "#ffffff",
    checkBg: isDark ? "#f4f4f5" : "#111111",
    checkFg: isDark ? "#111111" : "#ffffff",
    shadow: isDark
      ? "0 8px 28px rgba(0, 0, 0, 0.48), 0 2px 6px rgba(0, 0, 0, 0.32)"
      : "0 6px 24px rgba(0, 0, 0, 0.12), 0 1px 4px rgba(0, 0, 0, 0.06)",
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function setStyles(el: WebElement, styles: Record<string, string>): void {
  for (const [k, v] of Object.entries(styles)) {
    el.style[k] = v;
  }
}

const CHECK_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
const PENCIL_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg>`;
const TRASH_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>`;
const CLOSE_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>`;

interface PendingDraft {
  agentId: string;
  range: WebRange;
  selectedText: string;
  contextBefore?: string;
  contextAfter?: string;
}

export interface WebAnnotationController {
  openForCurrentSelection(initialComment?: string): boolean;
  refresh(): void;
  dispose(): void;
}

export function startWebAnnotationOverlay(store: AnnotationStore): WebAnnotationController {
  const globals = getWebGlobals();
  if (!globals) {
    return {
      openForCurrentSelection: () => false,
      refresh: () => {},
      dispose: () => {},
    };
  }

  const { win, doc } = globals;
  const rangesByAnnotationId = new Map<string, WebRange>();

  let selectionPillEl: WebElement | null = null;
  let commentBarEl: WebElement | null = null;
  let badgeCardEl: WebElement | null = null;
  let pendingDraft: PendingDraft | null = null;
  let editingBadgeId: string | null = null;
  let selectionTimer: number | null = null;
  let rafId: number | null = null;
  let disposed = false;

  // Root overlay container owned solely by this plugin.
  const root = doc.createElement("div");
  root.setAttribute(UI_ATTR, "true");
  setStyles(root, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "9990",
    overflow: "visible",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  });

  const highlightsLayer = doc.createElement("div");
  highlightsLayer.setAttribute(UI_ATTR, "true");
  setStyles(highlightsLayer, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "9990",
  });

  const badgesLayer = doc.createElement("div");
  badgesLayer.setAttribute(UI_ATTR, "true");
  setStyles(badgesLayer, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "9992",
  });

  const floatingLayer = doc.createElement("div");
  floatingLayer.setAttribute(UI_ATTR, "true");
  setStyles(floatingLayer, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "9995",
  });

  root.appendChild(highlightsLayer);
  root.appendChild(badgesLayer);
  root.appendChild(floatingLayer);
  doc.body!.appendChild(root);

  function clearElement(el: WebElement): void {
    el.innerHTML = "";
  }

  function closeSelectionPill(): void {
    if (selectionPillEl) {
      selectionPillEl.remove();
      selectionPillEl = null;
    }
  }

  function closeCommentBar(): void {
    if (commentBarEl) {
      commentBarEl.remove();
      commentBarEl = null;
    }
    pendingDraft = null;
    scheduleRenderOverlays();
  }

  function closeBadgeCard(): void {
    if (badgeCardEl) {
      badgeCardEl.remove();
      badgeCardEl = null;
    }
    editingBadgeId = null;
  }

  function closeAllPopovers(): void {
    closeSelectionPill();
    closeCommentBar();
    closeBadgeCard();
  }

  function positionFloatingAboveRect(
    el: WebElement,
    anchorRect: WebRect,
    estimatedWidth: number,
    estimatedHeight: number,
    gap = 10,
  ): void {
    const centerX = anchorRect.left + anchorRect.width / 2;
    const left = clamp(
      centerX - estimatedWidth / 2,
      12,
      Math.max(12, win.innerWidth - estimatedWidth - 12),
    );
    const fitsAbove = anchorRect.top - estimatedHeight - gap >= 10;
    const top = fitsAbove
      ? anchorRect.top - estimatedHeight - gap
      : clamp(
          anchorRect.bottom + gap,
          10,
          Math.max(10, win.innerHeight - estimatedHeight - 10),
        );
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function getClippedRects(range: WebRange): WebRect[] {
    const raw = range.getClientRects();
    if (!raw || raw.length === 0) return [];
    const scroller = findScrollContainer(win, range.commonAncestorContainer);
    const viewport: WebRect = {
      left: 0,
      top: 0,
      right: win.innerWidth,
      bottom: win.innerHeight,
      width: win.innerWidth,
      height: win.innerHeight,
    };
    const clipRect = scroller ? intersectRect(scroller.getBoundingClientRect(), viewport) : viewport;
    if (!clipRect) return [];

    const out: WebRect[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const r = raw[i];
      if (!r || r.width < 1 || r.height < 1) continue;
      const clipped = intersectRect(r, clipRect);
      if (clipped) out.push(clipped);
    }
    return out;
  }

  function paintRects(rects: readonly WebRect[], fill: string): void {
    for (const r of rects) {
      const box = doc.createElement("div");
      box.setAttribute(UI_ATTR, "true");
      setStyles(box, {
        position: "fixed",
        left: `${Math.round(r.left)}px`,
        top: `${Math.round(r.top)}px`,
        width: `${Math.round(r.width)}px`,
        height: `${Math.round(r.height)}px`,
        backgroundColor: fill,
        borderRadius: "2px",
        pointerEvents: "none",
      });
      highlightsLayer.appendChild(box);
    }
  }

  function renderOverlays(): void {
    if (disposed) return;
    rafId = null;

    clearElement(highlightsLayer);
    clearElement(badgesLayer);

    const palette = getPalette(store);

    // 1. Render temporary highlight for active comment draft.
    if (pendingDraft && isRangeLive(pendingDraft.range)) {
      const rects = getClippedRects(pendingDraft.range);
      paintRects(rects, palette.highlightFill);
      if (commentBarEl && rects.length > 0) {
        const anchor = pendingDraft.range.getBoundingClientRect();
        const barRect = commentBarEl.getBoundingClientRect();
        positionFloatingAboveRect(
          commentBarEl,
          anchor,
          barRect.width || 360,
          barRect.height || 48,
          12,
        );
      }
    }

    // 2. Render persistent highlights + numbered blue badges for focused agent.
    const focusedAgentId = store.resolveFocusedAgentId();
    if (!focusedAgentId) return;

    const annotations = store.getAnnotations(focusedAgentId);
    const activeIds = new Set(annotations.map((a) => a.id));

    // Prune stale range entries for deleted annotations.
    for (const id of rangesByAnnotationId.keys()) {
      if (!activeIds.has(id)) {
        rangesByAnnotationId.delete(id);
      }
    }

    annotations.forEach((annotation, idx) => {
      let range = rangesByAnnotationId.get(annotation.id);
      if (!range || !isRangeLive(range)) {
        const reanchored = reanchorAnnotationRange(doc, annotation);
        if (reanchored) {
          range = reanchored;
          rangesByAnnotationId.set(annotation.id, reanchored);
        } else {
          return;
        }
      }

      const rects = getClippedRects(range);
      if (rects.length === 0) return;

      paintRects(rects, palette.highlightFill);

      // Anchor the numbered blue bubble at the top-right of the highlight's last line rect.
      const anchor = rects[rects.length - 1];
      const badge = doc.createElement("button");
      badge.setAttribute(UI_ATTR, "true");
      badge.setAttribute("type", "button");
      badge.setAttribute(
        "aria-label",
        `Annotation ${idx + 1}${annotation.comment ? `: ${annotation.comment}` : ""}`,
      );
      badge.title = annotation.comment
        ? `#${idx + 1}: ${annotation.comment}`
        : `#${idx + 1}: ${annotation.selectedText.slice(0, 60)}`;
      badge.textContent = String(idx + 1);

      const badgeLeft = clamp(anchor.right - 8, 4, win.innerWidth - 28);
      const badgeTop = clamp(anchor.top - 18, 4, win.innerHeight - 28);

      setStyles(badge, {
        position: "fixed",
        left: `${Math.round(badgeLeft)}px`,
        top: `${Math.round(badgeTop)}px`,
        minWidth: "22px",
        height: "22px",
        padding: "0 6px",
        borderRadius: "11px 11px 11px 3px",
        border: "none",
        backgroundColor: palette.badgeBg,
        color: palette.badgeFg,
        fontSize: "12px",
        fontWeight: "600",
        lineHeight: "22px",
        textAlign: "center",
        cursor: "pointer",
        pointerEvents: "auto",
        boxShadow: "0 2px 8px rgba(10, 132, 255, 0.35)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      });

      badge.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      badge.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openBadgeEditorCard(focusedAgentId, annotation, idx + 1, badge.getBoundingClientRect());
      });

      badgesLayer.appendChild(badge);
    });
  }

  function scheduleRenderOverlays(): void {
    if (disposed || rafId !== null) return;
    rafId = win.requestAnimationFrame(renderOverlays);
  }

  function openBadgeEditorCard(
    agentId: string,
    annotation: Annotation,
    indexNumber: number,
    badgeRect: WebRect,
  ): void {
    closeSelectionPill();
    closeCommentBar();
    if (editingBadgeId === annotation.id && badgeCardEl) {
      closeBadgeCard();
      return;
    }
    closeBadgeCard();
    editingBadgeId = annotation.id;

    const palette = getPalette(store);
    const card = doc.createElement("div");
    card.setAttribute(UI_ATTR, "true");
    setStyles(card, {
      position: "fixed",
      width: "320px",
      maxWidth: "calc(100vw - 24px)",
      backgroundColor: palette.surface,
      border: `1px solid ${palette.border}`,
      borderRadius: "14px",
      boxShadow: palette.shadow,
      padding: "12px 14px",
      pointerEvents: "auto",
      color: palette.foreground,
      display: "flex",
      flexDirection: "column",
      gap: "8px",
    });

    // Header row
    const header = doc.createElement("div");
    header.setAttribute(UI_ATTR, "true");
    setStyles(header, {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "8px",
    });

    const title = doc.createElement("span");
    title.setAttribute(UI_ATTR, "true");
    title.textContent = `${indexNumber}. Selected text:`;
    setStyles(title, {
      fontSize: "12px",
      fontWeight: "600",
      color: palette.foregroundMuted,
    });

    const actions = doc.createElement("div");
    actions.setAttribute(UI_ATTR, "true");
    setStyles(actions, {
      display: "flex",
      alignItems: "center",
      gap: "4px",
    });

    const deleteBtn = doc.createElement("button");
    deleteBtn.setAttribute(UI_ATTR, "true");
    deleteBtn.setAttribute("type", "button");
    deleteBtn.title = "Delete annotation";
    deleteBtn.innerHTML = TRASH_SVG;
    setStyles(deleteBtn, {
      border: "none",
      background: "transparent",
      color: palette.danger,
      cursor: "pointer",
      padding: "4px",
      borderRadius: "6px",
      display: "inline-flex",
      alignItems: "center",
    });
    deleteBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      rangesByAnnotationId.delete(annotation.id);
      store.removeAnnotation(agentId, annotation.id);
      closeBadgeCard();
    });

    const closeBtn = doc.createElement("button");
    closeBtn.setAttribute(UI_ATTR, "true");
    closeBtn.setAttribute("type", "button");
    closeBtn.title = "Close";
    closeBtn.innerHTML = CLOSE_SVG;
    setStyles(closeBtn, {
      border: "none",
      background: "transparent",
      color: palette.foregroundMuted,
      cursor: "pointer",
      padding: "4px",
      borderRadius: "6px",
      display: "inline-flex",
      alignItems: "center",
    });
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeBadgeCard();
    });

    actions.appendChild(deleteBtn);
    actions.appendChild(closeBtn);
    header.appendChild(title);
    header.appendChild(actions);

    // Selected text preview
    const quote = doc.createElement("div");
    quote.setAttribute(UI_ATTR, "true");
    quote.textContent =
      annotation.selectedText.length > 180
        ? `${annotation.selectedText.slice(0, 180)}…`
        : annotation.selectedText;
    setStyles(quote, {
      fontSize: "13px",
      lineHeight: "1.45",
      color: palette.foreground,
      borderLeft: `2px solid ${palette.badgeBg}`,
      paddingLeft: "8px",
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
    });

    // Comment editor
    const commentLabel = doc.createElement("div");
    commentLabel.setAttribute(UI_ATTR, "true");
    commentLabel.textContent = "User comment:";
    setStyles(commentLabel, {
      fontSize: "12px",
      fontWeight: "600",
      color: palette.foregroundMuted,
    });

    const textarea = doc.createElement("textarea");
    textarea.setAttribute(UI_ATTR, "true");
    textarea.value = annotation.comment;
    textarea.placeholder = "Add an optional comment...";
    textarea.rows = 2;
    setStyles(textarea, {
      width: "100%",
      boxSizing: "border-box",
      border: `1px solid ${palette.border}`,
      borderRadius: "8px",
      backgroundColor: palette.surfaceHover,
      color: palette.foreground,
      fontSize: "13px",
      lineHeight: "1.4",
      padding: "8px 10px",
      resize: "none",
      outline: "none",
      fontFamily: "inherit",
    });

    const footer = doc.createElement("div");
    footer.setAttribute(UI_ATTR, "true");
    setStyles(footer, {
      display: "flex",
      justifyContent: "flex-end",
      gap: "8px",
    });

    const saveComment = () => {
      store.updateAnnotation(agentId, annotation.id, textarea.value ?? "");
      closeBadgeCard();
    };

    const saveBtn = doc.createElement("button");
    saveBtn.setAttribute(UI_ATTR, "true");
    saveBtn.setAttribute("type", "button");
    saveBtn.textContent = "Save";
    setStyles(saveBtn, {
      border: "none",
      borderRadius: "8px",
      backgroundColor: palette.checkBg,
      color: palette.checkFg,
      fontSize: "12px",
      fontWeight: "600",
      padding: "6px 12px",
      cursor: "pointer",
    });
    saveBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      saveComment();
    });

    textarea.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeBadgeCard();
        return;
      }
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        saveComment();
      }
    });

    footer.appendChild(saveBtn);
    card.appendChild(header);
    card.appendChild(quote);
    card.appendChild(commentLabel);
    card.appendChild(textarea);
    card.appendChild(footer);

    positionFloatingAboveRect(card, badgeRect, 320, 210, 10);
    floatingLayer.appendChild(card);
    badgeCardEl = card;
    win.setTimeout(() => textarea.focus(), 0);
  }

  function openCommentBarForDraft(draft: PendingDraft, initialComment = ""): void {
    closeSelectionPill();
    closeBadgeCard();
    closeCommentBar();

    pendingDraft = draft;
    const palette = getPalette(store);

    const bar = doc.createElement("div");
    bar.setAttribute(UI_ATTR, "true");
    setStyles(bar, {
      position: "fixed",
      minWidth: "310px",
      maxWidth: "min(440px, calc(100vw - 24px))",
      width: "360px",
      backgroundColor: palette.surface,
      border: `1px solid ${palette.border}`,
      borderRadius: "26px",
      boxShadow: palette.shadow,
      padding: "6px 8px 6px 18px",
      display: "flex",
      alignItems: "center",
      gap: "10px",
      pointerEvents: "auto",
    });

    const input = doc.createElement("textarea");
    input.setAttribute(UI_ATTR, "true");
    input.placeholder = "Add an optional comment...";
    input.rows = 1;
    input.value = initialComment;
    setStyles(input, {
      flex: "1",
      border: "none",
      outline: "none",
      background: "transparent",
      color: palette.foreground,
      fontSize: "14px",
      lineHeight: "20px",
      resize: "none",
      padding: "6px 0",
      maxHeight: "88px",
      overflowY: "auto",
      fontFamily: "inherit",
    });

    const autoResize = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(88, Math.max(32, input.scrollHeight))}px`;
    };
    input.addEventListener("input", autoResize);

    const submit = () => {
      if (!pendingDraft) return;
      const current = pendingDraft;
      const created = store.addAnnotation({
        agentId: current.agentId,
        selectedText: current.selectedText,
        comment: input.value ?? "",
        contextBefore: current.contextBefore,
        contextAfter: current.contextAfter,
      });
      rangesByAnnotationId.set(created.id, current.range);
      closeCommentBar();
      const sel = win.getSelection();
      sel?.removeAllRanges();
    };

    const submitBtn = doc.createElement("button");
    submitBtn.setAttribute(UI_ATTR, "true");
    submitBtn.setAttribute("type", "button");
    submitBtn.setAttribute("aria-label", "Add annotation");
    submitBtn.title = "Add annotation (Enter)";
    submitBtn.innerHTML = CHECK_SVG;
    setStyles(submitBtn, {
      width: "34px",
      height: "34px",
      borderRadius: "50%",
      border: "none",
      backgroundColor: palette.checkBg,
      color: palette.checkFg,
      cursor: "pointer",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
    });

    submitBtn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    submitBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      submit();
    });

    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeCommentBar();
        return;
      }
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        submit();
      }
    });

    bar.appendChild(input);
    bar.appendChild(submitBtn);

    const anchorRect = draft.range.getBoundingClientRect();
    positionFloatingAboveRect(bar, anchorRect, 360, 48, 12);
    floatingLayer.appendChild(bar);
    commentBarEl = bar;

    scheduleRenderOverlays();
    win.setTimeout(() => {
      input.focus();
      autoResize();
    }, 0);
  }

  function showSelectionPill(draft: PendingDraft): void {
    closeSelectionPill();
    if (commentBarEl || badgeCardEl) return;

    const palette = getPalette(store);
    const pill = doc.createElement("div");
    pill.setAttribute(UI_ATTR, "true");
    setStyles(pill, {
      position: "fixed",
      display: "inline-flex",
      alignItems: "center",
      backgroundColor: palette.surface,
      border: `1px solid ${palette.border}`,
      borderRadius: "9999px",
      boxShadow: palette.shadow,
      overflow: "hidden",
      pointerEvents: "auto",
      userSelect: "none",
    });

    const createPillButton = (label: string, onTrigger: () => void): WebElement => {
      const btn = doc.createElement("button");
      btn.setAttribute(UI_ATTR, "true");
      btn.setAttribute("type", "button");
      btn.textContent = label;
      setStyles(btn, {
        border: "none",
        background: "transparent",
        color: palette.foreground,
        fontSize: "13px",
        fontWeight: "500",
        padding: "8px 14px",
        cursor: "pointer",
        whiteSpace: "nowrap",
        fontFamily: "inherit",
        transition: "background-color 120ms ease",
      });
      btn.addEventListener("mouseenter", () => {
        btn.style.backgroundColor = palette.surfaceHover;
      });
      btn.addEventListener("mouseleave", () => {
        btn.style.backgroundColor = "transparent";
      });
      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onTrigger();
      });
      return btn;
    };

    const addBtn = createPillButton("Add to chat", () => {
      openCommentBarForDraft(draft);
    });

    const divider = doc.createElement("div");
    divider.setAttribute(UI_ATTR, "true");
    setStyles(divider, {
      width: "1px",
      height: "18px",
      backgroundColor: palette.border,
      flexShrink: "0",
    });

    const quickBtn = createPillButton("Quick add", () => {
      const created = store.addAnnotation({
        agentId: draft.agentId,
        selectedText: draft.selectedText,
        comment: "",
        contextBefore: draft.contextBefore,
        contextAfter: draft.contextAfter,
      });
      rangesByAnnotationId.set(created.id, draft.range);
      closeSelectionPill();
      win.getSelection()?.removeAllRanges();
    });

    pill.appendChild(addBtn);
    pill.appendChild(divider);
    pill.appendChild(quickBtn);

    const anchorRect = draft.range.getBoundingClientRect();
    positionFloatingAboveRect(pill, anchorRect, 206, 36, 10);
    floatingLayer.appendChild(pill);
    selectionPillEl = pill;
  }

  function captureCurrentSelectionDraft(): PendingDraft | null {
    const agentId = store.resolveFocusedAgentId();
    if (!agentId) return null;

    const sel = win.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

    const selectedText = sel.toString().trim();
    if (!selectedText) return null;

    const range = sel.getRangeAt(0);
    if (
      isExcludedNode(range.commonAncestorContainer) ||
      isExcludedNode(range.startContainer) ||
      isExcludedNode(range.endContainer)
    ) {
      return null;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width < 1 && rect.height < 1) return null;

    const ctx = extractSelectionContext(range);
    return {
      agentId,
      range: range.cloneRange(),
      selectedText,
      contextBefore: ctx.contextBefore,
      contextAfter: ctx.contextAfter,
    };
  }

  function evaluateSelection(): void {
    if (disposed || commentBarEl) return;
    const draft = captureCurrentSelectionDraft();
    if (!draft) {
      closeSelectionPill();
      return;
    }
    showSelectionPill(draft);
  }

  function scheduleSelectionCheck(delayMs = 40): void {
    if (selectionTimer !== null) {
      win.clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    selectionTimer = win.setTimeout(() => {
      selectionTimer = null;
      evaluateSelection();
    }, delayMs);
  }

  const onMouseUp = (ev: WebEvent) => {
    if (nodeToElement(ev.target)?.closest(`[${UI_ATTR}="true"]`)) return;
    scheduleSelectionCheck(30);
  };

  const onKeyUp = (ev: WebEvent) => {
    if (ev.shiftKey) {
      scheduleSelectionCheck(30);
    }
  };

  const onKeyDown = (ev: WebEvent) => {
    if (ev.key === "Escape") {
      if (commentBarEl || badgeCardEl || selectionPillEl) {
        closeAllPopovers();
      }
      return;
    }
    // Alt+A or Cmd/Ctrl+Shift+A opens annotation bar for current text selection.
    const isAltA = Boolean(ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.key === "a" || ev.key === "A"));
    const isModShiftA = Boolean(
      (ev.metaKey || ev.ctrlKey) && ev.shiftKey && (ev.key === "a" || ev.key === "A"),
    );
    if (isAltA || isModShiftA) {
      const draft = captureCurrentSelectionDraft();
      if (draft) {
        ev.preventDefault();
        openCommentBarForDraft(draft);
      }
    }
  };

  const onMouseDown = (ev: WebEvent) => {
    const insideOverlay = Boolean(nodeToElement(ev.target)?.closest(`[${UI_ATTR}="true"]`));
    if (insideOverlay) return;
    if (commentBarEl) closeCommentBar();
    if (badgeCardEl) closeBadgeCard();
    if (selectionPillEl) closeSelectionPill();
  };

  const onSelectionChange = () => {
    if (commentBarEl) return;
    const sel = win.getSelection();
    if (!sel || sel.isCollapsed) {
      closeSelectionPill();
    }
  };

  const onScrollOrResize = () => {
    if (selectionPillEl) {
      closeSelectionPill();
    }
    scheduleRenderOverlays();
  };

  doc.addEventListener("mouseup", onMouseUp, true);
  doc.addEventListener("mousedown", onMouseDown, true);
  doc.addEventListener("keyup", onKeyUp, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("selectionchange", onSelectionChange, false);
  doc.addEventListener("scroll", onScrollOrResize, true);
  win.addEventListener("resize", onScrollOrResize, false);

  const unsubStore = store.subscribe(() => {
    scheduleRenderOverlays();
  });
  const unsubTheme = store.subscribeTheme(() => {
    scheduleRenderOverlays();
  });

  // Also keep SVG icon reference used only if needed by future edit flows.
  void PENCIL_SVG;

  scheduleRenderOverlays();

  return {
    openForCurrentSelection(initialComment = ""): boolean {
      const draft = captureCurrentSelectionDraft();
      if (!draft) return false;
      openCommentBarForDraft(draft, initialComment);
      return true;
    },
    refresh(): void {
      scheduleRenderOverlays();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (selectionTimer !== null) {
        win.clearTimeout(selectionTimer);
        selectionTimer = null;
      }
      if (rafId !== null) {
        win.cancelAnimationFrame(rafId);
        rafId = null;
      }
      doc.removeEventListener("mouseup", onMouseUp, true);
      doc.removeEventListener("mousedown", onMouseDown, true);
      doc.removeEventListener("keyup", onKeyUp, true);
      doc.removeEventListener("keydown", onKeyDown, true);
      doc.removeEventListener("selectionchange", onSelectionChange, false);
      doc.removeEventListener("scroll", onScrollOrResize, true);
      win.removeEventListener("resize", onScrollOrResize, false);
      unsubStore();
      unsubTheme();
      rangesByAnnotationId.clear();
      root.remove();
    },
  };
}
