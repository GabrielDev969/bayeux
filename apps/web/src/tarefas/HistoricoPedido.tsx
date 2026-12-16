'use client';

import type { VersaoPedido } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { useApp } from '@/estado/AppContexto';
import type { LinhaDiff } from '@/equipes/modelo';
import { cn, formatarData } from '@/lib/utils';

const MARCA: Record<LinhaDiff['tipo'], string> = { igual: ' ', mais: '+', menos: '-' };
const COR: Record<LinhaDiff['tipo'], string> = {
  igual: 'text-texto-2',
  mais: 'bg-status-pronto/15 text-texto',
  menos: 'bg-status-falhou/15 text-texto',
};

/** Linhas de um diff (`+` entrou, `-` saiu). */
export function LinhasDoDiff({ linhas, rotulo }: { linhas: LinhaDiff[]; rotulo: string }) {
  return (
    <pre
      aria-label={rotulo}
      className="max-h-80 overflow-auto rounded-md border border-borda bg-superficie-2 py-1 font-mono text-[12px] leading-relaxed"
    >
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

/** Lista das versões do pedido e o diff entre as duas escolhidas (sem estado: a tela abaixo busca os dados). */
export function VisaoHistoricoPedido({
  versoes,
  de,
  para,
  diff,
  aoEscolher,
}: {
  versoes: VersaoPedido[];
  de: string | null;
  para: string | null;
  diff: LinhaDiff[] | null;
  aoEscolher: (de: string, para: string) => void;
}) {
  if (!versoes.length) {
    return (
      <p className="px-4 py-3 text-[13px] text-texto-2">
        Ainda não há versões do pedido guardadas.
      </p>
    );
  }
  const opcoes = (valor: string | null, aoMudar: (v: string) => void, rotulo: string) => (
    <label className="flex items-center gap-1.5 text-[12px] text-texto-2">
      {rotulo}
      <select
        value={valor ?? ''}
        onChange={(e) => aoMudar(e.target.value)}
        className="rounded-md border border-borda bg-superficie px-1.5 py-1 font-mono text-[12px] text-texto"
      >
        {versoes.map((v) => (
          <option key={v.arquivo} value={v.arquivo}>
            {v.arquivo}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3">
      <ul aria-label="Versões do pedido" className="text-[13px] text-texto">
        {versoes.map((v) => (
          <li key={v.arquivo} className="flex items-center gap-2 py-0.5">
            <span className="font-mono text-[12px]">{v.arquivo}</span>
            <span className="text-texto-2">{formatarData(v.em)}</span>
          </li>
        ))}
      </ul>
      {versoes.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          {opcoes(de, (v) => aoEscolher(v, para ?? v), 'De')}
          {opcoes(para, (v) => aoEscolher(de ?? v, v), 'Para')}
        </div>
      )}
      {diff && <LinhasDoDiff linhas={diff} rotulo="Diferença entre as versões do pedido" />}
    </div>
  );
}

export function HistoricoPedido({
  projetoId,
  tarefaId,
  versao,
}: {
  projetoId: string;
  tarefaId: string;
  versao: string;
}) {
  const { cliente } = useApp();
  const [versoes, setVersoes] = useState<VersaoPedido[]>([]);
  const [de, setDe] = useState<string | null>(null);
  const [para, setPara] = useState<string | null>(null);
  const [diff, setDiff] = useState<LinhaDiff[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // `versao` muda quando o pedido muda (aceitar, desfazer, salvar): a lista é buscada de novo.
  useEffect(() => {
    if (!cliente) return;
    let vivo = true;
    cliente
      .versoesDoPedido(projetoId, tarefaId)
      .then((lista) => {
        if (!vivo) return;
        setVersoes(lista);
        setDe(lista.length > 1 ? lista[lista.length - 2]!.arquivo : (lista[0]?.arquivo ?? null));
        setPara(lista.at(-1)?.arquivo ?? null);
      })
      .catch(
        (e: unknown) =>
          vivo &&
          setErro(
            e instanceof ErroDaemon ? e.message : 'Não foi possível ler as versões do pedido.',
          ),
      );
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, versao]);

  useEffect(() => {
    if (!cliente || !de || !para || de === para) {
      setDiff(null);
      return;
    }
    let vivo = true;
    cliente
      .diffDoPedido(projetoId, tarefaId, de, para)
      .then((d) => vivo && setDiff(d.linhas))
      .catch(
        (e: unknown) =>
          vivo &&
          setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível comparar as versões.'),
      );
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, de, para]);

  return (
    <>
      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      <VisaoHistoricoPedido
        versoes={versoes}
        de={de}
        para={para}
        diff={diff}
        aoEscolher={(a, b) => {
          setDe(a);
          setPara(b);
        }}
      />
    </>
  );
}
