'use client';

import { MessageSquare, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PainelChat } from '@/chat/PainelChat';
import { useApp } from '@/estado/AppContexto';
import { colunasDeConversa } from '@/estado/abas';
import { cn } from '@/lib/utils';
import { LARGURA_MINIMA, LARGURA_PADRAO, lerLargura, limitarLargura, PASSO_TECLADO, salvarLargura } from './larguraPainel';

interface Coluna {
  /** Aba da coluna (ausente quando o painel segue a página da tarefa aberta). */
  abaId?: string;
  projetoId: string;
  tarefaId: string;
  codigo?: string;
}

/**
 * Conversas que o painel mostra: a da aba ativa e as abertas ao lado dela, em colunas; sem aba
 * ativa, a da página de tarefa aberta.
 */
function useColunas(): Coluna[] {
  const { abas, navegacao } = useApp();
  const ids = colunasDeConversa(abas);
  if (ids.length) {
    return ids.flatMap((id) => {
      const aba = abas.abas.find((a) => a.id === id);
      return aba ? [{ abaId: aba.id, projetoId: aba.destino.projetoId, tarefaId: aba.destino.tarefaId, codigo: aba.titulo }] : [];
    });
  }
  if (navegacao.pagina.tipo === 'tarefa' && navegacao.projetoId) return [{ projetoId: navegacao.projetoId, tarefaId: navegacao.pagina.tarefaId }];
  return [];
}

/** Painel da direita: o chat do agente da tarefa em foco. */
function useLargura() {
  const [largura, setLargura] = useState(LARGURA_PADRAO);
  const [janela, setJanela] = useState(1280);
  useEffect(() => {
    setLargura(lerLargura());
    const medir = () => setJanela(window.innerWidth);
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, []);
  const mudar = (l: number) => {
    const limitada = limitarLargura(l, window.innerWidth);
    setLargura(limitada);
    salvarLargura(limitada);
  };
  return { largura: limitarLargura(largura, janela), maxima: limitarLargura(Number.MAX_SAFE_INTEGER, janela), mudar };
}

/** Borda arrastável à esquerda do painel (também pelo teclado; duplo clique volta ao padrão). */
function Divisor({ largura, maxima, mudar }: ReturnType<typeof useLargura>) {
  const inicio = useRef<{ x: number; largura: number } | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const aoPressionar = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    inicio.current = { x: e.clientX, largura };
    setArrastando(true);
  };
  const aoMover = (e: PointerEvent<HTMLDivElement>) => {
    if (inicio.current) mudar(inicio.current.largura + inicio.current.x - e.clientX);
  };
  const aoSoltar = () => {
    inicio.current = null;
    setArrastando(false);
  };
  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) => {
    const novas: Record<string, number> = {
      ArrowLeft: largura + PASSO_TECLADO,
      ArrowRight: largura - PASSO_TECLADO,
      Home: LARGURA_MINIMA,
      End: maxima,
    };
    const nova = novas[e.key];
    if (nova === undefined) return;
    e.preventDefault();
    mudar(nova);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura do painel do agente"
      aria-valuenow={largura}
      aria-valuemin={LARGURA_MINIMA}
      aria-valuemax={maxima}
      tabIndex={0}
      title="Arraste para mudar a largura · duplo clique volta ao padrão"
      onPointerDown={aoPressionar}
      onPointerMove={aoMover}
      onPointerUp={aoSoltar}
      onPointerCancel={aoSoltar}
      onDoubleClick={() => mudar(LARGURA_PADRAO)}
      onKeyDown={aoTeclar}
      className={`absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-primaria/40 focus-visible:bg-primaria/60 ${arrastando ? 'bg-primaria/60' : ''}`}
    />
  );
}

export function PainelDireito({ aoFechar, foco = false }: { aoFechar: () => void; foco?: boolean }) {
  const { abas, despacharAbas } = useApp();
  const colunas = useColunas();
  const tamanho = useLargura();
  // Lado a lado, cada coluna tem a largura escolhida (até o limite da janela); no modo foco, ocupa tudo.
  const largura = Math.min(tamanho.largura * Math.max(1, colunas.length), tamanho.maxima);
  return (
    <aside
      aria-label="Painel do agente"
      style={foco ? undefined : { width: largura }}
      className={cn('relative flex min-h-0 flex-col border-l border-borda bg-superficie-2', foco ? 'min-w-0 flex-1' : 'shrink-0')}
    >
      {!foco && <Divisor {...tamanho} largura={tamanho.largura} />}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-borda px-3">
        <span className="text-[13px] font-medium">{colunas.length > 1 ? `Agentes · ${colunas.length} lado a lado` : 'Agente'}</span>
        <div className="flex items-center gap-1">
          {foco && (
            <button
              type="button"
              onClick={() => despacharAbas({ tipo: 'foco', ligado: false })}
              className="rounded-md px-2 py-1 text-[12px] text-texto-2 hover:bg-superficie hover:text-texto"
            >
              Sair do modo foco (Esc)
            </button>
          )}
          {!foco && (
            <button
              type="button"
              aria-label="Fechar painel"
              onClick={aoFechar}
              className="rounded-md p-1 text-texto-2 hover:bg-superficie hover:text-texto"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </header>
      {colunas.length > 1 ? (
        <div className="flex min-h-0 flex-1 divide-x divide-borda" data-testid="colunas-conversa">
          {colunas.map((c) => (
            <section key={c.tarefaId} aria-label={`Conversa ${c.codigo ?? ''}`} className={cn('flex min-h-0 min-w-0 flex-1 flex-col', c.abaId === abas.ativa && 'bg-superficie-2')}>
              <div className="flex h-7 shrink-0 items-center gap-1 border-b border-borda px-2 text-[11px] text-texto-2">
                <button
                  type="button"
                  onClick={() => c.abaId && despacharAbas({ tipo: 'ativar', id: c.abaId })}
                  className={cn('min-w-0 flex-1 truncate text-left hover:text-texto', c.abaId === abas.ativa && 'font-medium text-texto')}
                >
                  {c.codigo}
                </button>
                {c.abaId && c.abaId !== abas.ativa && (
                  <button
                    type="button"
                    aria-label={`Tirar ${c.codigo ?? 'a conversa'} da divisão`}
                    onClick={() => c.abaId && despacharAbas({ tipo: 'desdividir', id: c.abaId })}
                    className="rounded p-0.5 hover:bg-superficie hover:text-texto"
                  >
                    <X size={12} strokeWidth={1.5} />
                  </button>
                )}
              </div>
              <PainelChat projetoId={c.projetoId} tarefaId={c.tarefaId} />
            </section>
          ))}
        </div>
      ) : colunas[0] ? (
        <PainelChat key={colunas[0].tarefaId} projetoId={colunas[0].projetoId} tarefaId={colunas[0].tarefaId} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <MessageSquare size={18} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-60 text-[13px] text-texto-2">Abra uma tarefa e escolha “Iniciar com agente”. A conversa com o agente aparece aqui.</p>
        </div>
      )}
    </aside>
  );
}
