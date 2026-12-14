'use client';

import {
  SUGESTOES_ASSISTENTE,
  type ConversaAssistente,
  type PropostaAssistente,
} from '@bayeux/core';
import { Send, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { diffLinhas } from './modelo';

interface PropsChat {
  escopo: 'equipe' | 'agente';
  destino: 'projeto' | 'biblioteca';
  projetoId?: string;
  /** Id da equipe ou do agente em edição (`undefined` = criando). */
  alvo?: string;
  /** O que está no editor agora (vai como rascunho e é a base das diferenças). */
  rascunho: () => string;
  /** Leva a proposta para o editor (sem gravar). */
  aoUsarNoEditor: (p: PropostaAssistente) => void;
  /** Depois de aplicar ou desfazer (recarregar listas e o editor). */
  aoGravar?: (p: PropostaAssistente) => void;
}

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * "Montar com IA" (ajuste da v0.10): conversa ao lado do editor. A IA pergunta o que falta e propõe;
 * a proposta mostra as diferenças e só é gravada em "Aplicar" (no projeto) ou levada ao editor. O mesmo
 * componente serve ao Bay (v0.11).
 */
export function ChatAssistente({
  escopo,
  destino,
  projetoId,
  alvo,
  rascunho,
  aoUsarNoEditor,
  aoGravar,
}: PropsChat) {
  const { cliente } = useApp();
  const [conversa, setConversa] = useState<ConversaAssistente | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fim.current?.scrollIntoView?.({ block: 'end' });
  }, [conversa?.mensagens.length, enviando]);

  async function garantirConversa(): Promise<ConversaAssistente> {
    if (conversa) return conversa;
    const c = await cliente!.novaConversaAssistente({
      escopo,
      destino,
      ...(projetoId ? { projetoId } : {}),
      ...(alvo ? { alvo } : {}),
    });
    setConversa(c);
    return c;
  }

  async function enviar(t: string) {
    const msg = t.trim();
    if (!cliente || !msg || enviando) return;
    setEnviando(true);
    setErro(null);
    setTexto('');
    try {
      const c = await garantirConversa();
      setConversa({
        ...c,
        mensagens: [
          ...c.mensagens,
          { papel: 'usuario', texto: msg, propostas: [], em: new Date().toISOString() },
        ],
      });
      setConversa(await cliente.falarComAssistente(c.id, msg, rascunho()));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível falar com a IA.'));
      setTexto(msg);
    } finally {
      setEnviando(false);
    }
  }

  async function agir(p: PropostaAssistente, acao: 'aplicar' | 'desfazer') {
    if (!cliente || !conversa) return;
    setErro(null);
    try {
      const c =
        acao === 'aplicar'
          ? await cliente.aplicarProposta(conversa.id, p.n)
          : await cliente.desfazerProposta(conversa.id, p.n);
      setConversa(c);
      aoGravar?.(c.propostas[p.n]!);
    } catch (e) {
      setErro(
        mensagem(
          e,
          acao === 'aplicar' ? 'Não foi possível aplicar.' : 'Não foi possível desfazer.',
        ),
      );
    }
  }

  return (
    <section
      className="flex min-h-0 flex-col gap-2"
      aria-label="Montar com IA"
      data-testid="chat-assistente"
    >
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-texto">
        <Sparkles size={14} strokeWidth={1.5} aria-hidden />
        Montar com IA
        {conversa && conversa.custoUsd > 0 && (
          <span className="ml-auto text-xs font-normal text-texto-2">
            US$ {conversa.custoUsd.toFixed(3)}
          </span>
        )}
      </h3>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-md border border-borda bg-superficie-2 p-2">
        {!conversa?.mensagens.length && (
          <div className="flex flex-col gap-1.5 text-[13px] text-texto-2">
            <p>
              Diga o que você quer, do seu jeito. A IA pergunta o que faltar e propõe; nada é
              gravado até você aplicar.
            </p>
            {SUGESTOES_ASSISTENTE[escopo].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void enviar(s)}
                className="rounded-md border border-borda bg-superficie px-2 py-1 text-left text-texto hover:bg-superficie-2"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {conversa?.mensagens.map((m, i) => (
          <div
            key={`${m.em}#${i}`}
            className={cn(
              'flex flex-col gap-1.5 rounded-md px-2 py-1.5 text-[13px]',
              m.papel === 'usuario'
                ? 'self-end bg-superficie text-texto'
                : 'bg-superficie text-texto',
              m.papel === 'erro' && 'text-status-falhou',
            )}
            data-papel={m.papel}
          >
            <p className="whitespace-pre-wrap">{m.texto}</p>
            {m.propostas.map((n) => {
              const p = conversa.propostas[n];
              return p ? (
                <CartaoProposta
                  key={n}
                  p={p}
                  escopo={escopo}
                  destino={destino}
                  base={
                    p.tipo === escopo && (!alvo || alvo === p.id) ? rascunho() : (p.anterior ?? '')
                  }
                  usar={() => aoUsarNoEditor(p)}
                  aplicar={() => void agir(p, 'aplicar')}
                  desfazer={() => void agir(p, 'desfazer')}
                />
              ) : null;
            })}
          </div>
        ))}
        {enviando && (
          <p className="text-[13px] text-texto-2" aria-live="polite">
            Pensando…
          </p>
        )}
        <div ref={fim} />
      </div>
      {erro && <Aviso>{erro}</Aviso>}
      <form
        className="flex items-end gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar(texto);
        }}
      >
        <textarea
          aria-label="Mensagem para a IA"
          placeholder={
            escopo === 'equipe'
              ? 'Ex.: quero uma etapa de UX depois da execução'
              : 'Ex.: deixe este agente mais barato'
          }
          value={texto}
          rows={2}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void enviar(texto);
            }
          }}
          className="min-w-0 flex-1 resize-none rounded-md border border-borda bg-superficie px-2 py-1 text-[13px] text-texto placeholder:text-texto-2"
        />
        <Botao
          type="submit"
          variante="primaria"
          tamanho="icone"
          aria-label="Enviar para a IA"
          disabled={!texto.trim() || enviando}
        >
          <Send strokeWidth={1.5} />
        </Botao>
      </form>
    </section>
  );
}

function CartaoProposta({
  p,
  escopo,
  destino,
  base,
  usar,
  aplicar,
  desfazer,
}: {
  p: PropostaAssistente;
  escopo: 'equipe' | 'agente';
  destino: 'projeto' | 'biblioteca';
  base: string;
  usar: () => void;
  aplicar: () => void;
  desfazer: () => void;
}) {
  const [aberto, setAberto] = useState(true);
  const linhas = diffLinhas(base, p.texto);
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-borda bg-superficie-2 p-1.5"
      data-testid={`proposta-${p.tipo}-${p.id}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-texto">
          {p.tipo === 'equipe' ? 'Equipe' : 'Agente'} <span className="font-mono">{p.id}</span>
        </span>
        <span className="text-xs text-texto-2">
          {p.estado === 'aplicada' ? '· aplicada' : p.estado === 'desfeita' ? '· desfeita' : ''}
        </span>
        <button
          type="button"
          className="ml-auto text-xs text-texto-2 hover:text-texto"
          onClick={() => setAberto((v) => !v)}
        >
          {aberto ? 'Esconder' : 'Ver diferenças'}
        </button>
      </div>
      {p.erros.length > 0 && <p className="text-xs text-status-falhou">{p.erros.join(' ')}</p>}
      {p.achados.length > 0 && (
        <p className="text-xs text-status-falhou">
          Trechos que parecem instruções escondidas: {p.achados.slice(0, 3).join('; ')}
        </p>
      )}
      {aberto && (
        <pre
          className="max-h-56 overflow-auto rounded bg-superficie p-1.5 font-mono text-[11px] leading-snug"
          aria-label="Diferenças da proposta"
        >
          {linhas.map((l, i) => (
            <span
              key={i}
              className={cn(
                'block',
                l.tipo === 'mais' && 'text-uso-ok',
                l.tipo === 'menos' && 'text-status-falhou line-through',
              )}
            >
              {l.tipo === 'mais' ? '+ ' : l.tipo === 'menos' ? '- ' : '  '}
              {l.texto}
            </span>
          ))}
        </pre>
      )}
      <div className="flex flex-wrap gap-1.5">
        {p.tipo === escopo && p.estado !== 'aplicada' && (
          <Botao
            tamanho="pequeno"
            variante="secundaria"
            onClick={usar}
            disabled={p.erros.length > 0}
          >
            Ver no editor
          </Botao>
        )}
        {destino === 'projeto' && p.estado !== 'aplicada' && (
          <Botao
            tamanho="pequeno"
            variante="primaria"
            onClick={aplicar}
            disabled={p.erros.length > 0}
          >
            Aplicar
          </Botao>
        )}
        {p.estado === 'aplicada' && (
          <Botao tamanho="pequeno" variante="secundaria" onClick={desfazer}>
            Desfazer
          </Botao>
        )}
      </div>
    </div>
  );
}
