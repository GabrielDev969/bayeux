'use client';

import { MessageSquare, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PainelChat } from '@/chat/PainelChat';
import { useApp } from '@/estado/AppContexto';
import { LARGURA_MINIMA, LARGURA_PADRAO, lerLargura, limitarLargura, PASSO_TECLADO, salvarLargura } from './larguraPainel';

/** Tarefa cuja conversa o painel mostra: a da aba de agente ativa ou a da página de tarefa aberta. */
function useTarefaDoPainel(): { projetoId: string; tarefaId: string } | null {
  const { abas, navegacao } = useApp();
  const aba = abas.abas.find((a) => a.id === abas.ativa);
  if (aba) return { projetoId: aba.destino.projetoId, tarefaId: aba.destino.tarefaId };
  if (navegacao.pagina.tipo === 'tarefa' && navegacao.projetoId) return { projetoId: navegacao.projetoId, tarefaId: navegacao.pagina.tarefaId };
  return null;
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

export function PainelDireito({ aoFechar }: { aoFechar: () => void }) {
  const alvo = useTarefaDoPainel();
  const tamanho = useLargura();
  return (
    <aside
      aria-label="Painel do agente"
      style={{ width: tamanho.largura }}
      className="relative flex shrink-0 flex-col border-l border-borda bg-superficie-2"
    >
      <Divisor {...tamanho} />
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-borda px-3">
        <span className="text-[13px] font-medium">Agente</span>
        <button
          type="button"
          aria-label="Fechar painel"
          onClick={aoFechar}
          className="rounded-md p-1 text-texto-2 hover:bg-superficie hover:text-texto"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </header>
      {alvo ? (
        <PainelChat key={alvo.tarefaId} projetoId={alvo.projetoId} tarefaId={alvo.tarefaId} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <MessageSquare size={18} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-60 text-[13px] text-texto-2">Abra uma tarefa e escolha “Iniciar com agente”. A conversa com o agente aparece aqui.</p>
        </div>
      )}
    </aside>
  );
}
