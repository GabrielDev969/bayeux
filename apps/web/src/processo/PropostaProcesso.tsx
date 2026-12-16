'use client';

import { NOTA_CONFLITO, processoParaYaml, type Processo, type PropostaProcesso as Proposta } from '@bayeux/core';
import { useMemo } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { diffLinhas, type LinhaDiff } from '@/equipes/modelo';
import { cn } from '@/lib/utils';
import { ConflitosDasSkills } from './ConflitosDasSkills';

const MARCA: Record<LinhaDiff['tipo'], string> = { igual: ' ', mais: '+', menos: '-' };
const COR: Record<LinhaDiff['tipo'], string> = { igual: 'text-texto-2', mais: 'bg-status-pronto/15 text-texto', menos: 'bg-status-falhou/15 text-texto' };

export function DiffYaml({ antes, depois }: { antes: string; depois: string }) {
  const linhas = useMemo(() => diffLinhas(antes, depois), [antes, depois]);
  return (
    <pre aria-label="Mudanças no processo.yaml" className="max-h-80 overflow-auto rounded-md border border-borda bg-superficie-2 py-1 font-mono text-[12px] leading-relaxed">
      {linhas.map((l, i) => (
        <div key={i} className={cn('px-2 whitespace-pre-wrap break-all', COR[l.tipo])}>
          <span aria-hidden className="mr-2 select-none">
            {MARCA[l.tipo]}
          </span>
          {l.texto}
        </div>
      ))}
    </pre>
  );
}

/** A proposta do Bay: o que muda no `processo.yaml` (diff de linhas), os avisos e os trechos das skills que o Bayeux faz. */
export function PropostaProcesso({
  atual,
  proposta,
  ocupado,
  aoAplicar,
  aoDescartar,
}: {
  atual: Processo;
  proposta: Proposta;
  ocupado: boolean;
  aoAplicar: () => void;
  aoDescartar: () => void;
}) {
  const antes = useMemo(() => processoParaYaml(atual), [atual]);
  const igual = antes === proposta.yaml;
  return (
    <section aria-label="Proposta do Bay" className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie p-3">
      <h3 className="text-[13px] font-medium text-texto">O Bay propõe este processo: {proposta.processo.nome}</h3>
      {igual ? <p className="text-[13px] text-texto-2">A proposta é igual ao processo atual.</p> : <DiffYaml antes={antes} depois={proposta.yaml} />}
      {proposta.avisos.map((a) => (
        <Aviso key={a}>{a}</Aviso>
      ))}
      <ConflitosDasSkills conflitos={proposta.conflitos} />
      <p className="text-[11px] text-texto-2">Nada foi gravado: “Aplicar” grava o processo.yaml e “Desfazer” volta para a versão anterior. {NOTA_CONFLITO.charAt(0).toUpperCase() + NOTA_CONFLITO.slice(1)}, e a skill nunca é reescrita.</p>
      <div className="flex gap-2">
        <Botao tamanho="pequeno" variante="primaria" disabled={ocupado || igual} onClick={aoAplicar}>
          Aplicar
        </Botao>
        <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={aoDescartar}>
          Descartar
        </Botao>
      </div>
    </section>
  );
}
