'use client';

import type { Pergunta } from '@bayeux/core';
import { GitBranch } from 'lucide-react';
import { Botao } from '@/componentes/ui/botao';
import type { Responder } from './CartaoPergunta';

const TITULO = {
  comentario: 'Comentar no GitHub',
  campos: 'Mudar campos no GitHub',
  publicar: 'Publicar no GitHub (push e PR)',
  'tirar-rascunho': 'Tirar o PR de rascunho',
} as const;

/**
 * Pergunta da porta única (v0.14): o Bayeux só escreve no GitHub depois do sim. Mostra a prévia (resumo do diff, título e
 * corpo do PR, texto do comentário ou campos que mudam) e o alvo. Sem hooks: quem chama cuida do envio.
 */
export function CartaoGithubVisao({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  if (c.tipo !== 'github') return null;
  return (
    <>
      <p className="flex items-center gap-1.5 text-[13px] text-texto">
        <GitBranch size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" aria-hidden />
        <strong className="font-medium">{TITULO[c.acao]}</strong>
        <span className="min-w-0 truncate font-mono text-[12px] text-texto-2" title={c.alvo}>
          {c.alvo}
        </span>
      </p>
      <pre
        aria-label="Prévia do que vai ao GitHub"
        className="max-h-72 overflow-auto rounded-md bg-superficie-2 px-2 py-1.5 font-mono text-[12px] whitespace-pre-wrap break-words text-texto"
      >
        {c.previa}
      </pre>
      {aberta && (
        <div className="flex gap-2">
          <Botao tamanho="pequeno" variante="primaria" className="flex-1" onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir', motivo: '' })}>
            Permitir
          </Botao>
          <Botao tamanho="pequeno" className="flex-1" onClick={() => void responder({ tipo: 'permissao', decisao: 'negar', motivo: '' })}>
            Negar
          </Botao>
        </div>
      )}
    </>
  );
}

export function CartaoGithub(props: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  return <CartaoGithubVisao {...props} />;
}
