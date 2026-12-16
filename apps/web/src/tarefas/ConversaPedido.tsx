'use client';

import type { ConversaPedido as Conversa } from '@bayeux/core';
import { Send } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { diffLinhas } from '@/equipes/modelo';
import { cn, formatarData } from '@/lib/utils';
import { LinhasDoDiff } from './HistoricoPedido';

/** Conversa sobre o pedido (v0.14): as mensagens, a proposta com o diff e as ações. Sem estado: a tela abaixo liga à API. */
export function VisaoConversaPedido({
  conversa,
  pedidoAtual,
  aoAceitar,
  aoEstaBom,
  aoDesfazer,
  aoEnviar,
  ocupado = false,
  rascunho = '',
  aoMudarRascunho,
}: {
  conversa: Conversa;
  pedidoAtual: string;
  aoAceitar: () => void;
  aoEstaBom: () => void;
  aoDesfazer: () => void;
  aoEnviar: () => void;
  ocupado?: boolean;
  rascunho?: string;
  aoMudarRascunho?: (texto: string) => void;
}) {
  const proposta = conversa.proposta;
  const linhas = proposta ? diffLinhas(pedidoAtual, proposta.pedido) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3 text-[13px]">
      {conversa.mensagens.length === 0 && (
        <p className="text-texto-2">
          Converse com a IA sobre o pedido antes de começar: ela aponta o que está ambíguo, pergunta
          uma coisa por vez e propõe o texto novo. Nada muda até você aceitar.
        </p>
      )}
      <ol aria-label="Conversa sobre o pedido" className="flex flex-col gap-2">
        {conversa.mensagens.map((m, i) => (
          <li
            key={i}
            className={cn(
              'max-w-[85%] rounded-lg border border-borda px-3 py-2 whitespace-pre-wrap text-texto',
              m.papel === 'usuario' ? 'self-end bg-item-ativo' : 'self-start bg-superficie-2',
            )}
          >
            {m.texto}
          </li>
        ))}
      </ol>

      {proposta && linhas && (
        <section
          aria-label="Proposta de pedido"
          className="flex flex-col gap-2 rounded-lg border border-borda p-3"
        >
          <h3 className="text-[13px] font-medium text-texto">Proposta: {proposta.resumo}</h3>
          <LinhasDoDiff linhas={linhas} rotulo="Mudanças propostas no pedido" />
          <div className="flex items-center gap-2">
            <Botao tamanho="pequeno" variante="primaria" disabled={ocupado} onClick={aoAceitar}>
              Aceitar
            </Botao>
            <span className="text-[12px] text-texto-2">
              Grava o pedido.md e guarda a versão anterior.
            </span>
          </div>
        </section>
      )}

      {conversa.aceitaEm && (
        <p className="text-[12px] text-texto-2">
          Pedido aceito em {formatarData(conversa.aceitaEm)}.
        </p>
      )}

      <div className="flex items-center gap-2">
        <Botao tamanho="pequeno" disabled={ocupado} onClick={aoEstaBom}>
          O pedido está bom
        </Botao>
        <Botao tamanho="pequeno" disabled={ocupado} onClick={aoDesfazer}>
          Desfazer
        </Botao>
      </div>

      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          aoEnviar();
        }}
      >
        <textarea
          aria-label="Mensagem sobre o pedido"
          value={rascunho}
          rows={2}
          onChange={(e) => aoMudarRascunho?.(e.target.value)}
          className="min-w-0 flex-1 resize-none rounded-md border border-borda bg-superficie px-2 py-1.5 text-[13px] text-texto"
        />
        <Botao
          tamanho="pequeno"
          variante="primaria"
          disabled={ocupado || !rascunho.trim()}
          onClick={aoEnviar}
          type="submit"
        >
          <Send strokeWidth={1.5} />
          Enviar
        </Botao>
      </form>
    </div>
  );
}

export function ConversaPedido({
  projetoId,
  tarefaId,
  pedidoAtual,
  aoMudarPedido,
}: {
  projetoId: string;
  tarefaId: string;
  pedidoAtual: string;
  /** Depois de aceitar ou desfazer: a tela da tarefa recarrega o pedido. */
  aoMudarPedido: () => void;
}) {
  const { cliente } = useApp();
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [rascunho, setRascunho] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!cliente) return;
    let vivo = true;
    cliente
      .conversaDoPedido(projetoId, tarefaId)
      .then((c) => vivo && setConversa(c))
      .catch(
        (e: unknown) =>
          vivo &&
          setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível abrir a conversa.'),
      );
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId]);

  const rodar = useMemo(
    () => async (acao: () => Promise<unknown>, depois?: () => void) => {
      setOcupado(true);
      setErro(null);
      try {
        await acao();
        depois?.();
      } catch (e) {
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível concluir.');
      } finally {
        setOcupado(false);
      }
    },
    [],
  );

  if (!cliente || !conversa) return erro ? <Aviso>{erro}</Aviso> : null;
  const c = cliente;
  return (
    <>
      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      <VisaoConversaPedido
        conversa={conversa}
        pedidoAtual={pedidoAtual}
        ocupado={ocupado}
        rascunho={rascunho}
        aoMudarRascunho={setRascunho}
        aoEnviar={() =>
          void rodar(async () => {
            const texto = rascunho.trim();
            if (!texto) return;
            setConversa(await c.conversarSobreOPedido(projetoId, tarefaId, texto));
            setRascunho('');
          })
        }
        aoAceitar={() =>
          void rodar(
            async () => setConversa(await c.aceitarPropostaDoPedido(projetoId, tarefaId)),
            aoMudarPedido,
          )
        }
        aoEstaBom={() =>
          void rodar(async () => setConversa(await c.pedidoEstaBom(projetoId, tarefaId)))
        }
        aoDesfazer={() =>
          void rodar(async () => {
            await c.desfazerPedido(projetoId, tarefaId);
            setConversa(await c.conversaDoPedido(projetoId, tarefaId));
          }, aoMudarPedido)
        }
      />
    </>
  );
}
