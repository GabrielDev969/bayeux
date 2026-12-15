'use client';

import type { CamposTarefa, EditarCamposTarefa } from '@bayeux/core';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { labelsDoTexto, pontosDoTexto, type OpcoesCampos } from './campos';

const caixa =
  'h-7 w-full min-w-0 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto disabled:opacity-50';

/** Texto (labels, datas, pontos) que só vira mudança ao sair do campo: digitar não normaliza o que está no meio. */
function useTextoAoSair(
  valor: string,
  aoSalvar: (v: string, campo: HTMLInputElement, mudou: boolean) => void,
) {
  const [texto, setTexto] = useState(valor);
  useEffect(() => setTexto(valor), [valor]);
  return {
    value: texto,
    onChange: (e: { target: { value: string } }) => setTexto(e.target.value),
    onBlur: (e: { target: HTMLInputElement }) => {
      aoSalvar(texto, e.target, texto !== valor);
    },
  };
}

function Linha({
  modo,
  id,
  rotulo,
  children,
}: {
  modo: 'formulario' | 'detalhe';
  id: string;
  rotulo: string;
  children: ReactNode;
}) {
  if (modo === 'detalhe') {
    return (
      <>
        <dt className="self-center text-texto-2">
          <label htmlFor={id}>{rotulo}</label>
        </dt>
        <dd className="min-w-0 text-texto">{children}</dd>
      </>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[12px] font-medium text-texto">
        {rotulo}
      </label>
      {children}
    </div>
  );
}

function Lista({
  id,
  valor,
  opcoes,
  aoMudar,
  desativado,
  vazio,
}: {
  id: string;
  valor: string | null;
  opcoes: string[];
  aoMudar: (v: string | null) => void;
  desativado?: boolean;
  vazio: string;
}) {
  // Um valor vindo do board que saiu da lista continua visível.
  const todas = valor && !opcoes.includes(valor) ? [valor, ...opcoes] : opcoes;
  return (
    <select
      id={id}
      className={caixa}
      value={valor ?? ''}
      disabled={desativado}
      onChange={(e) => aoMudar(e.target.value || null)}
    >
      <option value="">{vazio}</option>
      {todas.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/**
 * Campos da tarefa (labels, datas, prioridade, tamanho, pontos, Item Type), no formulário ou no `<dl>` do detalhe:
 * textos, datas e números valem ao sair do campo; listas e labels do board, ao escolher.
 */
export function CamposDaTarefa({
  valor,
  opcoes,
  aoMudar,
  modo,
  desativado,
}: {
  valor: CamposTarefa;
  opcoes: OpcoesCampos;
  aoMudar: (mudanca: EditarCamposTarefa) => void;
  modo: 'formulario' | 'detalhe';
  desativado?: boolean;
}) {
  const base = useId();
  const id = (c: string) => `${base}-${c}`;
  const labelsTexto = useTextoAoSair(
    valor.labels.join(', '),
    (t, _campo, mudou) => mudou && aoMudar({ labels: labelsDoTexto(t) }),
  );
  const [erroPontos, setErroPontos] = useState<string | null>(null);
  const pontos = useTextoAoSair(
    valor.pontos === null ? '' : String(valor.pontos),
    (t, campo, mudou) => {
      // `badInput`: o navegador não entendeu o número e entrega '' (não é "sem pontos").
      const r = pontosDoTexto(t, campo.validity.badInput);
      // Todo sair válido limpa o erro, inclusive voltando ao valor de antes.
      setErroPontos(r.ok ? null : r.erro);
      if (r.ok && mudou) aoMudar({ pontos: r.valor });
    },
  );
  const inicio = useTextoAoSair(
    valor.inicio ?? '',
    (t, campo, mudou) => mudou && !campo.validity.badInput && aoMudar({ inicio: t || null }),
  );
  const entrega = useTextoAoSair(
    valor.entrega ?? '',
    (t, campo, mudou) => mudou && !campo.validity.badInput && aoMudar({ entrega: t || null }),
  );

  const labelsDisponiveis = opcoes.labels
    ? [...new Set([...valor.labels, ...opcoes.labels])]
    : null;
  const alternarLabel = (l: string, marcada: boolean) =>
    aoMudar({ labels: marcada ? [...valor.labels, l] : valor.labels.filter((x) => x !== l) });

  const linhas = (
    <>
      <Linha modo={modo} id={id('labels')} rotulo="Labels">
        {labelsDisponiveis ? (
          labelsDisponiveis.length === 0 ? (
            <span id={id('labels')} className="text-[12px] text-texto-2">
              O board não tem labels.
            </span>
          ) : (
            <div
              id={id('labels')}
              role="group"
              aria-label="Labels"
              className="flex max-h-28 flex-wrap gap-1 overflow-y-auto"
            >
              {labelsDisponiveis.map((l) => {
                const marcada = valor.labels.includes(l);
                return (
                  <label
                    key={l}
                    className={cn(
                      'flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primaria',
                      marcada
                        ? 'border-primaria bg-azul-claro text-item-ativo'
                        : 'border-borda text-texto',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={marcada}
                      disabled={desativado}
                      onChange={(e) => alternarLabel(l, e.target.checked)}
                    />
                    {l}
                  </label>
                );
              })}
            </div>
          )
        ) : (
          <input
            id={id('labels')}
            className={caixa}
            placeholder="bug, ui"
            disabled={desativado}
            {...labelsTexto}
          />
        )}
      </Linha>
      <Linha modo={modo} id={id('inicio')} rotulo="Início">
        <input id={id('inicio')} type="date" className={caixa} disabled={desativado} {...inicio} />
      </Linha>
      <Linha modo={modo} id={id('entrega')} rotulo="Entrega">
        <input
          id={id('entrega')}
          type="date"
          className={caixa}
          disabled={desativado}
          {...entrega}
        />
      </Linha>
      <Linha modo={modo} id={id('prioridade')} rotulo="Prioridade">
        <Lista
          id={id('prioridade')}
          valor={valor.prioridade}
          opcoes={opcoes.prioridades}
          aoMudar={(v) => aoMudar({ prioridade: v })}
          desativado={desativado}
          vazio="Sem prioridade"
        />
      </Linha>
      <Linha modo={modo} id={id('tamanho')} rotulo="Tamanho">
        <Lista
          id={id('tamanho')}
          valor={valor.tamanho}
          opcoes={opcoes.tamanhos}
          aoMudar={(v) => aoMudar({ tamanho: v })}
          desativado={desativado}
          vazio="Sem tamanho"
        />
      </Linha>
      <Linha modo={modo} id={id('pontos')} rotulo="Pontos">
        <input
          id={id('pontos')}
          type="number"
          min={0}
          max={1000}
          step="any"
          inputMode="decimal"
          className={caixa}
          disabled={desativado}
          aria-invalid={erroPontos ? true : undefined}
          aria-describedby={erroPontos ? id('pontos-erro') : undefined}
          {...pontos}
        />
        {erroPontos && (
          <span id={id('pontos-erro')} role="alert" className="mt-0.5 block text-[11px] text-texto">
            {erroPontos}
          </span>
        )}
      </Linha>
      {opcoes.itemTypes && (
        <Linha modo={modo} id={id('tipo')} rotulo="Item Type">
          <Lista
            id={id('tipo')}
            valor={valor.tipoNoBoard}
            opcoes={opcoes.itemTypes}
            aoMudar={(v) => aoMudar({ tipoNoBoard: v })}
            desativado={desativado}
            vazio="Sem tipo"
          />
        </Linha>
      )}
    </>
  );

  if (modo === 'detalhe') return linhas;
  return <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{linhas}</div>;
}
