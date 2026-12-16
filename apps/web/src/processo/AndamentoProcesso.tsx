'use client';

import type { AndamentoProcesso as Andamento, EstadoPasso } from '@bayeux/core';
import { CircleCheck, CircleDashed, CircleSlash, CircleX, LoaderCircle, Hourglass, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { acoesDoPasso, ROTULO_ACAO_DO_PASSO, ROTULO_ESTADO, type AcaoDoPassoNaTela } from './modelo';

const ICONE: Record<EstadoPasso, typeof CircleDashed> = {
  pendente: CircleDashed,
  'esperando-gatilho': Hourglass,
  rodando: LoaderCircle,
  'aguardando-usuario': UserRound,
  concluido: CircleCheck,
  falhou: CircleX,
  pulado: CircleSlash,
};

const COR: Record<EstadoPasso, string> = {
  pendente: 'text-texto-2',
  'esperando-gatilho': 'text-status-aguardando',
  rodando: 'text-status-trabalhando',
  'aguardando-usuario': 'text-status-aguardando',
  concluido: 'text-status-pronto',
  falhou: 'text-status-falhou',
  pulado: 'text-texto-2',
};

export interface RevisaoRetida {
  passo: string;
  numero: number;
}

interface PropsLista {
  andamento: Andamento;
  /** Revisão no PR que não acordou o passo (de fora ou com trecho suspeito): o usuário lê na aba do PR. */
  retida: RevisaoRetida | null;
  ocupado: boolean;
  aoAgir: (passo: string, acao: AcaoDoPassoNaTela) => void;
  aoAbrirPr: () => void;
}

/** Passos da tarefa e o estado de cada um, com as ações (Continuar, Pular, Feito). Só desenha: os dados vêm do andamento. */
export function ListaAndamento({ andamento, retida, ocupado, aoAgir, aoAbrirPr }: PropsLista) {
  return (
    <section aria-label="Andamento do processo" className="flex flex-col gap-1.5 border-b border-borda px-4 py-2">
      <h2 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">
        Processo: {andamento.processo.nome}
        {andamento.padrao && <span className="ml-1.5 font-normal normal-case">(padrão do Bayeux)</span>}
      </h2>
      <ol className="flex flex-wrap gap-x-4 gap-y-1.5">
        {andamento.processo.passos.map((passo) => {
          const estado = andamento.passos.find((p) => p.id === passo.id);
          const e: EstadoPasso = estado?.estado ?? 'pendente';
          const Icone = ICONE[e];
          const acoes = acoesDoPasso(passo, e);
          return (
            <li key={passo.id} data-passo={passo.id} data-estado={e} className="flex min-w-0 flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[13px] text-texto">
                <Icone size={14} strokeWidth={1.5} className={cn('shrink-0', COR[e], e === 'rodando' && 'animate-spin')} aria-hidden />
                <span className="font-medium">{passo.nome}</span>
                <span className="text-[12px] text-texto-2">
                  {ROTULO_ESTADO[e]}
                  {estado && estado.rodadas > 1 ? ` · rodada ${estado.rodadas}` : ''}
                </span>
                {acoes.map((a) => (
                  <Botao key={a} tamanho="pequeno" variante={a === 'pular' ? 'fantasma' : 'secundaria'} disabled={ocupado} onClick={() => aoAgir(passo.id, a)}>
                    {ROTULO_ACAO_DO_PASSO[a]}
                  </Botao>
                ))}
              </span>
              {estado?.aviso && <span className="pl-5 text-[12px] text-texto-2">{estado.aviso}</span>}
              {passo.quem === 'usuario' && passo.acao === 'confirmar' && e === 'aguardando-usuario' && passo.texto && (
                <span className="pl-5 text-[12px] text-texto">{passo.texto}</span>
              )}
              {retida && retida.passo === passo.id && (
                <span className="flex flex-wrap items-center gap-2 pl-5 text-[12px] text-texto">
                  Revisão retida: de fora ou suspeita
                  <Botao tamanho="pequeno" variante="secundaria" onClick={aoAbrirPr}>
                    Ver no PR
                  </Botao>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Faixa do andamento na tarefa: carrega o andamento e o mantém pelo evento `tarefa.processo`. */
export function AndamentoProcesso({ projetoId, tarefaId, aoAbrirPr }: { projetoId: string; tarefaId: string; aoAbrirPr: () => void }) {
  const { cliente, ouvirEventos } = useApp();
  const [andamento, setAndamento] = useState<Andamento | null>(null);
  const [retida, setRetida] = useState<RevisaoRetida | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setAndamento(await cliente.andamentoDaTarefa(projetoId, tarefaId));
    } catch {
      // Sem andamento a faixa some; o resto da tarefa não depende dela.
    }
  }, [cliente, projetoId, tarefaId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((e) => {
        if (e.tipo === 'tarefa.processo' && e.tarefaId === tarefaId) {
          setAndamento(e.andamento);
          // O passo seguiu: a revisão que estava retida deixa de ser pendência dele.
          setRetida((r) => (r && !['esperando-gatilho', 'aguardando-usuario', 'pendente'].includes(e.andamento.passos.find((p) => p.id === r.passo)?.estado ?? 'pendente') ? null : r));
        }
        if (e.tipo === 'processo.revisao-retida' && e.tarefaId === tarefaId) setRetida({ passo: e.passo, numero: e.numero });
      }),
    [ouvirEventos, tarefaId],
  );

  async function agir(passo: string, acao: AcaoDoPassoNaTela) {
    if (!cliente) return;
    setErro(null);
    setOcupado(true);
    try {
      await cliente.acaoDoPasso(projetoId, tarefaId, passo, acao);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível fazer isso agora.');
    } finally {
      setOcupado(false);
    }
  }

  if (!andamento) return null;
  return (
    <>
      <ListaAndamento andamento={andamento} retida={retida} ocupado={ocupado} aoAgir={(p, a) => void agir(p, a)} aoAbrirPr={aoAbrirPr} />
      {erro && (
        <div className="px-4 pt-2">
          <Aviso>{erro}</Aviso>
        </div>
      )}
    </>
  );
}
