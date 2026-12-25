import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import type { ResolvedTheme } from "../types";

interface SourceViewProps {
  content: string;
  theme: ResolvedTheme;
}

export interface SourceViewHandle {
  scrollToLine: (line: number) => void;
  getTopLine: () => number;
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
      },
      { dark: theme === "dark" },
    ),
    syntaxHighlighting(theme === "dark" ? darkHighlight : lightHighlight),
  ];
}

export const SourceView = forwardRef<SourceViewHandle, SourceViewProps>(function SourceView(
  { content, theme },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartment = useRef(new Compartment());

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
      const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 8);
      return view.state.doc.lineAt(block.from).number;
    },
  }));

  useEffect(() => {
    if (!hostRef.current) {
      return;
    }
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: content,
        extensions: [
          markdown(),
          themeCompartment.current.of(editorTheme(theme)),
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
        ],
      }),
    });
    viewRef.current = view;
    return () => {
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
