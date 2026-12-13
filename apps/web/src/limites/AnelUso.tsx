'use client';

import type { CorUso } from '@bayeux/core';
import { cn } from '@/lib/utils';

/**
 * Anel de uso: o externo mostra a janela de limite mais perto de acabar; o interno (opcional, mais fino)
 * mostra quanto do contexto da conversa está ocupado. Sem dado, o anel fica só com o trilho.
 */
export function AnelUso({
  fracao,
  cor,
  contexto,
  tamanho = 28,
  className,
}: {
  /** 0 a 1, ou `null` sem dado. */
  fracao: number | null;
  cor: CorUso;
  /** Fração do contexto ocupada (anel interno); `undefined` não desenha. */
  contexto?: number | null;
  tamanho?: number;
  className?: string;
}) {
  const traco = tamanho >= 24 ? 3 : 2.5;
  const r = (tamanho - traco) / 2;
  const c = 2 * Math.PI * r;
  const ri = r - traco - 1.5;
  const ci = 2 * Math.PI * ri;
  const corTraco = { ok: 'stroke-uso-ok', atencao: 'stroke-uso-atencao', critico: 'stroke-uso-critico' }[cor];
  const limitar = (v: number) => Math.min(1, Math.max(0, v));
  return (
    <svg width={tamanho} height={tamanho} viewBox={`0 0 ${tamanho} ${tamanho}`} aria-hidden="true" className={cn('-rotate-90 shrink-0', className)}>
      <circle cx={tamanho / 2} cy={tamanho / 2} r={r} fill="none" strokeWidth={traco} className="stroke-borda" />
      {fracao !== null && (
        <circle
          cx={tamanho / 2}
          cy={tamanho / 2}
          r={r}
          fill="none"
          strokeWidth={traco}
          strokeLinecap="round"
          strokeDasharray={`${limitar(fracao) * c} ${c}`}
          className={cn(corTraco, 'transicao transition-[stroke-dasharray]')}
        />
      )}
      {contexto !== undefined && ri > 2 && (
        <>
          <circle cx={tamanho / 2} cy={tamanho / 2} r={ri} fill="none" strokeWidth={1.5} className="stroke-borda" />
          {contexto !== null && (
            <circle
              cx={tamanho / 2}
              cy={tamanho / 2}
              r={ri}
              fill="none"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeDasharray={`${limitar(contexto) * ci} ${ci}`}
              className="stroke-texto-2"
            />
          )}
        </>
      )}
    </svg>
  );
}
