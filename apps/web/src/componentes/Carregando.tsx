'use client';

import { useId, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/*
 * Um pedaço de malha visto em perspectiva e uma agulha costurando: o fio sai de um furo, passa por cima,
 * entra no furo seguinte e corre por baixo do tecido até o próximo. O que fica por baixo aparece apagado,
 * atrás da trama. Tudo em px de uma caixa de 160 × 80 (a agulha anda pelo mesmo caminho, em CSS).
 */

const LARGURA = 160;
const ALTURA = 80;
/** Linha da costura (a fileira de furos por onde o fio passa). */
const COSTURA = 44;
/** Furos da costura, da esquerda para a direita. */
const FUROS = [28, 50, 72, 94, 116, 138];

/** Caminho do fio: chega de cima, alterna por cima (para o alto) e por baixo (para baixo) entre os furos e sai. */
const FIO = (() => {
  let d = `M14 22 Q22 30 ${FUROS[0]} ${COSTURA}`;
  for (let i = 1; i < FUROS.length; i++) {
    const meio = (FUROS[i - 1]! + FUROS[i]!) / 2;
    const porBaixo = i % 2 === 1;
    d += ` Q${meio} ${porBaixo ? COSTURA + 14 : COSTURA - 22} ${FUROS[i]} ${COSTURA}`;
  }
  return `${d} Q144 34 150 22`;
})();

/** Fileiras da malha em perspectiva: as de trás mais estreitas e mais juntas. */
const FILEIRAS = [
  { y: 26, x0: 34, x1: 126 },
  { y: 34, x0: 26, x1: 134 },
  { y: COSTURA, x0: 16, x1: 144 },
  { y: 56, x0: 6, x1: 154 },
];
const COLUNAS = 9;

function pontoDaMalha(f: (typeof FILEIRAS)[number], c: number): [number, number] {
  return [f.x0 + ((f.x1 - f.x0) * c) / (COLUNAS - 1), f.y];
}

function Malha() {
  return (
    <g className="stroke-borda" strokeWidth={1}>
      {FILEIRAS.map((f) => (
        <line key={f.y} x1={f.x0} y1={f.y} x2={f.x1} y2={f.y} />
      ))}
      {Array.from({ length: COLUNAS }, (_, c) => {
        const [xa, ya] = pontoDaMalha(FILEIRAS[0]!, c);
        const [xb, yb] = pontoDaMalha(FILEIRAS.at(-1)!, c);
        return <line key={c} x1={xa} y1={ya} x2={xb} y2={yb} />;
      })}
      {FUROS.map((x) => (
        <ellipse key={x} cx={x} cy={COSTURA} rx={3} ry={1.6} className="fill-fundo stroke-texto-2" />
      ))}
    </g>
  );
}

/**
 * Carregamento do Bayeux, no centro da área que espera. Só a animação; o texto fica para leitores de tela.
 * Sem animação quando o sistema pede menos movimento (o fio aparece inteiro, parado).
 */
export function Carregando({
  texto = 'Carregando…',
  tamanho = 'pagina',
  className,
}: {
  texto?: string;
  /** `pagina`: ocupa a área e centraliza; `bloco`: menor, para um cartão ou painel. */
  tamanho?: 'pagina' | 'bloco';
  className?: string;
}) {
  const id = useId().replace(/:/g, '');
  const acima = `costura-acima-${id}`;
  const abaixo = `costura-abaixo-${id}`;
  const agulha = { offsetPath: `path('${FIO}')` } as CSSProperties;
  return (
    <div
      role="status"
      className={cn(
        'flex w-full flex-1 items-center justify-center',
        tamanho === 'pagina' ? 'min-h-[60vh]' : 'py-6',
        className,
      )}
    >
      <span className="sr-only">{texto}</span>
      <div
        aria-hidden="true"
        className="relative"
        style={{ width: LARGURA, height: ALTURA, transform: tamanho === 'bloco' ? 'scale(0.6)' : undefined }}
      >
        <svg width={LARGURA} height={ALTURA} viewBox={`0 0 ${LARGURA} ${ALTURA}`} fill="none" className="absolute inset-0">
          <defs>
            <clipPath id={acima}>
              <rect x={0} y={0} width={LARGURA} height={COSTURA} />
            </clipPath>
            <clipPath id={abaixo}>
              <rect x={0} y={COSTURA} width={LARGURA} height={ALTURA - COSTURA} />
            </clipPath>
          </defs>
          {/* Por baixo do tecido: apagado, atrás da malha. */}
          <g opacity={0.35}>
            <path
              d={FIO}
              pathLength={100}
              clipPath={`url(#${abaixo})`}
              className="costura stroke-primaria"
              strokeWidth={1.75}
              strokeLinecap="round"
            />
          </g>
          <Malha />
          {/* Por cima do tecido. */}
          <path
            d={FIO}
            pathLength={100}
            clipPath={`url(#${acima})`}
            className="costura stroke-primaria"
            strokeWidth={1.75}
            strokeLinecap="round"
          />
        </svg>
        {/* A agulha: por cima ela brilha; por baixo do tecido, some atrás da malha. */}
        <div className="absolute inset-0" style={{ clipPath: `inset(0 0 ${ALTURA - COSTURA}px 0)` }}>
          <span className="agulha" style={agulha} />
        </div>
        <div className="absolute inset-0 opacity-35" style={{ clipPath: `inset(${COSTURA}px 0 0 0)` }}>
          <span className="agulha" style={agulha} />
        </div>
      </div>
    </div>
  );
}
