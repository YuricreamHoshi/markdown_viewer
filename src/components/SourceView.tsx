import { forwardRef, useEffect, useLayoutEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { SearchQuery, getSearchQuery, search, setSearchQuery } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { locateSourceLine, sourceKey } from "../position";
import type { ReadingPosition } from "../types";
import type { FindResult } from "../find";
import type { FindMark, FindOptions, ResolvedTheme } from "../types";

interface SourceViewProps {
  content: string;
  theme: ResolvedTheme;
  onScroll?: () => void;
}

export interface SourceViewHandle {
  scrollToLine: (line: number) => void;
  getTopLine: () => number;
  getScrollTop: () => number;
  getLineKey: (line: number) => string | null;
  getLineOffset: () => number;
  restoreLine: (position: ReadingPosition, headingLine: number | undefined, isPending: () => boolean, done: () => void) => void;
  getScrollProgress: () => number;
  getSelectedText: () => string;
  applyFind: (query: string, currentIndex: number, options: FindOptions) => FindResult;
  clearFind: () => void;
  collectFindMarks: () => FindMark[];
}

const lightHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "700", color: "#1b1f24" },
  { tag: tags.keyword, color: "#7c3aed" },
  { tag: tags.comment, color: "#6b7280", fontStyle: "italic" },
  { tag: tags.string, color: "#0f766e" },
  { tag: tags.number, color: "#b45309" },
  { tag: tags.link, color: "#2563eb", textDecoration: "underline" },
  { tag: tags.monospace, color: "#9f1239" },
]);

const darkHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "700", color: "#e7edf4" },
  { tag: tags.keyword, color: "#c4b5fd" },
  { tag: tags.comment, color: "#93a0ad", fontStyle: "italic" },
  { tag: tags.string, color: "#5eead4" },
  { tag: tags.number, color: "#fbbf24" },
  { tag: tags.link, color: "#60a5fa", textDecoration: "underline" },
  { tag: tags.monospace, color: "#fda4af" },
]);

function editorTheme(theme: ResolvedTheme) {
  return [
    EditorView.theme(
      {
        "&": {
          height: "100%",
          backgroundColor: "var(--panel)",
          color: "var(--text)",
        },
        ".cm-scroller": {
          fontFamily: 'Consolas, "Courier New", monospace',
        },
        ".cm-content": {
          caretColor: "var(--text)",
          padding: "18px 8px 32px",
        },
        ".cm-gutters": {
          backgroundColor: "var(--panel-2)",
          color: "var(--muted)",
          borderRight: "1px solid var(--border)",
        },
        ".cm-activeLine": {
          backgroundColor: "var(--hover)",
        },
        ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
          backgroundColor: "var(--accent-soft) !important",
        },
        ".cm-panels": {
          display: "none",
        },
        ".cm-searchMatch": {
          backgroundColor: "#fde68a",
        },
        ".cm-searchMatch-selected": {
          backgroundColor: "#fb923c",
        },
      },
      { dark: theme === "dark" },
    ),
    syntaxHighlighting(theme === "dark" ? darkHighlight : lightHighlight),
  ];
}

function collectMatches(view: EditorView, query: SearchQuery) {
  const matches: Array<{ from: number; to: number }> = [];
  if (!query.valid || !query.search) {
    return matches;
  }
  const cursor = query.getCursor(view.state);
  for (let result = cursor.next(); !result.done; result = cursor.next()) {
    matches.push({ from: result.value.from, to: result.value.to });
  }
  return matches;
}

export const SourceView = forwardRef<SourceViewHandle, SourceViewProps>(function SourceView(
  { content, theme, onScroll },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const pendingRestore = useRef<(() => boolean) | null>(null);
  const themeCompartment = useRef(new Compartment());
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;

  useImperativeHandle(ref, () => ({
    scrollToLine(line: number) {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      const safeLine = Math.min(Math.max(1, line), view.state.doc.lines);
      const info = view.state.doc.line(safeLine);
      view.dispatch({
        effects: EditorView.scrollIntoView(info.from, { y: "start", yMargin: 24 }),
      });
    },
    getTopLine() {
      const view = viewRef.current;
      if (!view) {
        return 1;
      }
      // Scroll offsets round to device pixels, while CodeMirror uses fractional line heights.
      const block = view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top + 0.5));
      return view.state.doc.lineAt(block.from).number;
    },
    getScrollTop() {
      return viewRef.current?.scrollDOM.scrollTop ?? 0;
    },
    getLineKey(line: number) {
      const doc = viewRef.current?.state.doc;
      return doc ? sourceKey(doc.line(line).text) : null;
    },
    getLineOffset() {
      const view = viewRef.current;
      if (!view) return 0;
      const top = view.scrollDOM.scrollTop - view.documentPadding.top;
      return Math.max(0, top - view.lineBlockAtHeight(Math.max(0, top + 0.5)).top);
    },
    restoreLine(position, headingLine, isPending, done) {
      const view = viewRef.current;
      if (!view) return;
      const doc = view.state.doc;
      const safeLine = locateSourceLine(position, doc.lines, (line) => doc.line(line).text, headingLine);
      if (safeLine === 1 && (position.mode !== "source" || position.scrollTop === 0)) {
        pendingRestore.current = null;
        view.scrollDOM.scrollTop = 0;
        done();
        return;
      }
      const offset = position.mode === "source" ? position.blockOffset : 0;
      const { from } = doc.line(safeLine);
      // Let CodeMirror bring the line into its virtual viewport before
      // applying the offset. It adjusts its own scroll anchor during measure.
      pendingRestore.current = isPending;
      view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 0 }) });
      requestAnimationFrame(() => {
        if (pendingRestore.current !== isPending) return;
        pendingRestore.current = null;
        if (!isPending() || viewRef.current !== view || view.state.doc !== doc) return;
        const block = view.lineBlockAt(from);
        view.scrollDOM.scrollTop = block.top + view.documentPadding.top + Math.min(offset, block.height - 1);
        done();
        onScrollRef.current?.();
      });
    },
    getScrollProgress() {
      const view = viewRef.current;
      if (!view) {
        return 0;
      }
      const max = view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight;
      return max <= 0 ? 0 : view.scrollDOM.scrollTop / max;
    },
    getSelectedText() {
      const view = viewRef.current;
      if (!view) {
        return "";
      }
      const range = view.state.selection.main;
      return view.state.sliceDoc(range.from, range.to);
    },
    applyFind(query: string, currentIndex: number, options: FindOptions) {
      const view = viewRef.current;
      if (!view) {
        return { total: 0, current: 0 };
      }
      const searchQuery = new SearchQuery({
        search: query.trim(),
        caseSensitive: options.caseSensitive,
        wholeWord: options.wholeWord,
      });
      view.dispatch({ effects: setSearchQuery.of(searchQuery) });
      const matches = collectMatches(view, searchQuery);
      if (matches.length === 0) {
        return { total: 0, current: 0 };
      }
      const current = ((currentIndex % matches.length) + matches.length) % matches.length;
      const match = matches[current];
      view.dispatch({
        selection: { anchor: match.from, head: match.to },
        effects: EditorView.scrollIntoView(match.from, { y: "center" }),
      });
      return { total: matches.length, current: current + 1 };
    },
    clearFind() {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      view.dispatch({
        effects: setSearchQuery.of(new SearchQuery({ search: "" })),
      });
    },
    collectFindMarks() {
      const view = viewRef.current;
      if (!view) {
        return [];
      }
      const matches = collectMatches(view, getSearchQuery(view.state));
      const height = Math.max(1, view.scrollDOM.scrollHeight);
      const selected = view.state.selection.main;
      return matches.map((match) => {
        const line = view.state.doc.lineAt(match.from);
        const block = view.lineBlockAt(line.from);
        return {
          ratio: Math.min(1, Math.max(0, block.top / height)),
          current: match.from === selected.from && match.to === selected.to,
        };
      });
    },
  }));

  useLayoutEffect(() => {
    if (!hostRef.current) {
      return;
    }
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: content,
        extensions: [
          lineNumbers(),
          markdown(),
          search({
            createPanel: () => ({ dom: document.createElement("div") }),
          }),
          themeCompartment.current.of(editorTheme(theme)),
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
        ],
      }),
    });
    viewRef.current = view;
    const onScrollDom = () => onScrollRef.current?.();
    view.scrollDOM.addEventListener("scroll", onScrollDom, { passive: true });
    return () => {
      view.scrollDOM.removeEventListener("scroll", onScrollDom);
      pendingRestore.current = null;
      view.destroy();
      viewRef.current = null;
    };
    // Create the editor once; later updates go through the compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const current = view.state.doc.toString();
    if (current !== content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
      });
    }
  }, [content]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    view.dispatch({
      effects: themeCompartment.current.reconfigure(editorTheme(theme)),
    });
  }, [theme]);

  return <div className="source-view" ref={hostRef} />;
});
