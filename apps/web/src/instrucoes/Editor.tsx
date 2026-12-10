'use client';

import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { unifiedMergeView } from '@codemirror/merge';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { Linguagem } from './modelos';

/** Cores só por tokens CSS (especificação → Paleta de cores). */
const tema = EditorView.theme({
  '&': { height: '100%', color: 'var(--texto)', backgroundColor: 'var(--superficie)', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontVariantLigatures: 'none', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--primaria)', padding: '12px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--primaria)' },
  '.cm-gutters': { backgroundColor: 'var(--superficie)', color: 'var(--texto-2)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--azul-claro) !important' },
  '.cm-changedLine': { backgroundColor: 'color-mix(in srgb, var(--status-pronto) 15%, transparent) !important' },
  '.cm-changedText': { background: 'color-mix(in srgb, var(--status-pronto) 30%, transparent) !important' },
  '.cm-deletedChunk': { backgroundColor: 'color-mix(in srgb, var(--status-falhou) 15%, transparent) !important' },
  '.cm-deletedChunk .cm-deletedText': { background: 'color-mix(in srgb, var(--status-falhou) 30%, transparent) !important' },
  '.cm-insertedLine': { backgroundColor: 'color-mix(in srgb, var(--status-pronto) 15%, transparent) !important' },
});

const destaque = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--texto)', fontWeight: '600' },
  { tag: [tags.keyword, tags.propertyName, tags.definition(tags.propertyName)], color: 'var(--primaria)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--no-entidade)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--no-rota-api)' },
  { tag: [tags.comment, tags.meta, tags.processingInstruction], color: 'var(--texto-2)' },
  { tag: [tags.link, tags.url], color: 'var(--primaria)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--no-servico-externo)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
]);

function extensaoDaLinguagem(linguagem: Linguagem): Extension {
  if (linguagem === 'markdown') return markdown();
  if (linguagem === 'json') return json();
  if (linguagem === 'yaml') return yaml();
  return [];
}

interface PropsEditor {
  valor: string;
  linguagem: Linguagem;
  rotulo: string;
  somenteLeitura?: boolean;
  /** Mostra o diff entre `original` e `valor` (linhas removidas inline). */
  original?: string;
  aoMudar?: (valor: string) => void;
  aoSalvar?: () => void;
  className?: string;
}

/**
 * Editor CodeMirror 6. O documento inicial vem de `valor`; para carregar outro conteúdo,
 * troque a `key` do componente.
 */
export function Editor({ valor, linguagem, rotulo, somenteLeitura, original, aoMudar, aoSalvar, className }: PropsEditor) {
  const caixa = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ aoMudar, aoSalvar });
  callbacks.current = { aoMudar, aoSalvar };

  useEffect(() => {
    if (!caixa.current) return;
    const extensoes: Extension[] = [
      lineNumbers(),
      history(),
      EditorView.lineWrapping,
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => (callbacks.current.aoSalvar?.(), true) },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      tema,
      syntaxHighlighting(destaque),
      extensaoDaLinguagem(linguagem),
      EditorView.contentAttributes.of({ 'aria-label': rotulo }),
      EditorState.readOnly.of(Boolean(somenteLeitura)),
      EditorView.editable.of(!somenteLeitura),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) callbacks.current.aoMudar?.(u.state.doc.toString());
      }),
    ];
    if (original !== undefined) extensoes.push(unifiedMergeView({ original, mergeControls: false, highlightChanges: true }));
    const view = new EditorView({ parent: caixa.current, state: EditorState.create({ doc: valor, extensions: extensoes }) });
    return () => view.destroy();
    // O editor é recriado só ao trocar de arquivo (via `key`) ou de modo.
  }, [linguagem, somenteLeitura, original, rotulo]);

  return <div ref={caixa} className={cn('h-full min-h-0 overflow-hidden', className)} />;
}
