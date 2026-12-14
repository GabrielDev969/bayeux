'use client';

import type { AchadoInjecao, ArquivoItem } from '@bayeux/core';
import { ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { agruparArquivosPacote, nomeArquivoPacote, ROTULO_GRUPO_PACOTE } from './modelos';

/** Selo "verificado" / "não verificado" (cor só no ponto; o texto fica no token de texto). */
export function SeloVerificado({ verificado, className }: { verificado: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-md border border-borda px-1.5 py-0.5 text-[11px] text-texto', className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', verificado ? 'bg-status-pronto' : 'bg-status-aguardando')} />
      {verificado ? 'Verificado' : 'Não verificado'}
    </span>
  );
}

/** Lista dos trechos suspeitos de prompt injection, com arquivo e linha. */
export function ListaAchados({ achados, titulo }: { achados: AchadoInjecao[]; titulo: string }) {
  if (achados.length === 0) return null;
  return (
    <section aria-label={titulo} className="rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px]">
      <h3 className="flex items-center gap-2 font-medium text-texto">
        <ShieldAlert size={16} strokeWidth={1.5} className="text-status-falhou" />
        {titulo}
      </h3>
      <p className="mt-1 text-texto-2">
        Trechos que parecem instruções para a IA. A documentação é sempre entregue como dado, mas leia e apague o que não for documentação antes de salvar.
      </p>
      <ul className="mt-2 max-h-40 space-y-1 overflow-auto">
        {achados.map((a, i) => (
          <li key={`${a.arquivo}:${a.linha}:${i}`} className="text-texto">
            <span className="font-mono text-[12px]">
              {a.arquivo}:{a.linha}
            </span>{' '}
            <span className="text-texto-2">· {a.regra}</span>
            <div className="truncate font-mono text-[12px] text-texto-2">{a.trecho}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Arquivos do pacote agrupados (geral, tópicos, exemplos), com marca nos que têm achados. */
export function ArvoreArquivos({
  arquivos,
  atual,
  achados,
  aoEscolher,
}: {
  arquivos: Pick<ArquivoItem, 'caminho'>[];
  atual: string | null;
  achados: AchadoInjecao[];
  aoEscolher: (caminho: string) => void;
}) {
  const comAchado = new Set(achados.map((a) => a.arquivo));
  return (
    <nav aria-label="Arquivos do pacote" className="flex flex-col gap-2">
      {agruparArquivosPacote(arquivos).map(([grupo, lista]) => (
        <div key={grupo}>
          <h4 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{ROTULO_GRUPO_PACOTE[grupo]}</h4>
          <ul>
            {lista.map((a) => (
              <li key={a.caminho}>
                <button
                  type="button"
                  onClick={() => aoEscolher(a.caminho)}
                  aria-current={atual === a.caminho ? 'true' : undefined}
                  title={a.caminho}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] transicao transition-colors',
                    atual === a.caminho ? 'bg-azul-claro text-item-ativo' : 'text-texto hover:bg-superficie-2',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{nomeArquivoPacote(a.caminho)}</span>
                  {comAchado.has(a.caminho) && <ShieldAlert size={14} strokeWidth={1.5} className="shrink-0 text-status-falhou" aria-label="Tem trecho suspeito" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
