'use client';

import type { AtividadeSessao } from '@bayeux/core';
import { Loader2, Square, TerminalSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { formatarDuracao } from './duracao';

/** Relógio que anda a cada segundo enquanto `ligado`. */
export function useAgora(ligado: boolean): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    if (!ligado) return;
    setAgora(Date.now());
    const id = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ligado]);
  return agora;
}

const desde = (iso: string, agora: number) => formatarDuracao(agora - Date.parse(iso));

/**
 * Faixa acima do campo de mensagem: há quanto tempo o agente trabalha, a ferramenta que está rodando,
 * o que ficou em segundo plano (com "Parar" em cada um) e o botão de parar o agente.
 */
export function AtividadeAgente({
  atividade,
  vivo,
  ocupado,
  aoParar,
  aoPararFundo,
}: {
  atividade: AtividadeSessao | undefined;
  vivo: boolean;
  ocupado: boolean;
  aoParar: () => void;
  aoPararFundo: (id: string) => void;
}) {
  const fundo = atividade?.fundo ?? [];
  const mostrar = vivo || fundo.length > 0;
  const agora = useAgora(mostrar);
  if (!mostrar) return null;
  const ferramenta = atividade?.ferramenta ?? null;

  return (
    <div
      className="border-t border-borda bg-superficie px-3 py-2 text-[12px]"
      data-testid="atividade-agente"
      aria-live="polite"
    >
      <div className="flex items-center gap-2">
        <Loader2
          size={14}
          strokeWidth={1.5}
          className="shrink-0 animate-spin text-primaria"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="text-texto">
            Trabalhando
            {atividade?.vezDesde ? (
              <>
                {' '}
                há <span className="tabular-nums">{desde(atividade.vezDesde, agora)}</span>
              </>
            ) : null}
          </p>
          <p className="flex min-w-0 items-center gap-1 text-texto-2">
            {ferramenta ? (
              <>
                <span className="shrink-0">Rodando</span>
                <span className="shrink-0 font-medium text-texto">{ferramenta.nome}</span>
                <span className="min-w-0 truncate font-mono text-[11px]" title={ferramenta.resumo}>
                  {ferramenta.resumo}
                </span>
                <span className="shrink-0 tabular-nums">· {desde(ferramenta.desde, agora)}</span>
              </>
            ) : (
              <span>Pensando ou escrevendo…</span>
            )}
          </p>
        </div>
        {vivo && (
          <Botao
            tamanho="pequeno"
            variante="secundaria"
            disabled={ocupado}
            onClick={aoParar}
            title="Para o agente e tudo o que ele deixou rodando"
          >
            <Square strokeWidth={1.5} />
            Parar agente
          </Botao>
        )}
      </div>

      {fundo.length > 0 && (
        <div className="mt-2 border-t border-borda pt-2">
          <p className="mb-1 text-[11px] font-medium text-texto-2">
            Em segundo plano ({fundo.length})
          </p>
          <ul className="flex flex-col gap-1">
            {fundo.map((t) => (
              <li key={t.id} className="flex min-w-0 items-center gap-2">
                <TerminalSquare
                  size={13}
                  strokeWidth={1.5}
                  className="shrink-0 text-texto-2"
                  aria-hidden="true"
                />
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-texto"
                  title={t.descricao}
                >
                  {t.descricao}
                </span>
                <span className="shrink-0 tabular-nums text-texto-2">
                  há {desde(t.desde, agora)}
                </span>
                <Botao
                  tamanho="pequeno"
                  variante="fantasma"
                  disabled={ocupado}
                  onClick={() => aoPararFundo(t.id)}
                  aria-label={`Parar ${t.descricao}`}
                >
                  Parar
                </Botao>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
