'use client';

import {
  corDoUso,
  porcentagem,
  rotuloJanela,
  tempoAte,
  type AgrupamentoUso,
  type JanelaPainel,
  type LimitesConta,
  type RespostaUso,
} from '@bayeux/core';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { AnelUso } from './AnelUso';
import { CLASSE_FUNDO_USO, CLASSE_TEXTO_USO, formatarUsd, horario, idadeDoDado, resumoDaConta } from './textos';
import { Carregando } from '@/componentes/Carregando';

/** Ritmo em palavras: 1 = no ritmo da janela. */
function textoRitmo(ritmo: number | null): string | null {
  if (ritmo === null) return null;
  if (ritmo < 0.8) return 'abaixo do ritmo';
  if (ritmo <= 1.2) return 'no ritmo';
  return `${ritmo.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}× o ritmo`;
}

function LinhaJanela({ j }: { j: JanelaPainel }) {
  const p = porcentagem(j.utilizacao);
  const cor = corDoUso(j.utilizacao);
  const ritmo = textoRitmo(j.ritmo);
  return (
    <li className="flex flex-col gap-1.5 py-2.5" aria-label={`${rotuloJanela(j.janela)}: ${p}%`}>
      <div className="flex items-baseline justify-between gap-4 text-[13px]">
        <span className="font-medium text-texto">{rotuloJanela(j.janela)}</span>
        <span className={cn('font-mono text-sm font-semibold', CLASSE_TEXTO_USO[cor])}>{p}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-superficie-2" role="presentation">
        <div className={cn('h-full rounded-full', CLASSE_FUNDO_USO[cor])} style={{ width: `${p}%` }} />
      </div>
      <div className="flex flex-wrap gap-x-3 text-xs text-texto-2">
        {j.renovaEm && <span>renova em {tempoAte(j.renovaEm)}</span>}
        {ritmo && <span>{ritmo}</span>}
        {j.projecao && <span className={CLASSE_TEXTO_USO.critico}>chega a 100% às {horario(j.projecao)}</span>}
      </div>
    </li>
  );
}

function CartaoConta({ conta }: { conta: LimitesConta }) {
  const { cliente } = useApp();
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const resumo = resumoDaConta(conta);
  const visto = conta.janelas.map((j) => j.vistoEm).sort().at(-1);

  const atualizar = () => {
    if (!cliente) return;
    setAtualizando(true);
    setErro(null);
    cliente
      .atualizarLimites(conta.contaId)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler os limites agora.'))
      .finally(() => setAtualizando(false));
  };

  return (
    <section aria-label={`Limites da conta ${conta.nome}`} className="rounded-lg border border-borda bg-superficie p-4">
      <header className="flex items-center gap-3">
        <AnelUso fracao={resumo.janela ? resumo.janela.utilizacao : null} cor={resumo.cor} tamanho={32} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium text-texto">{conta.nome}</h2>
          <p className="text-xs text-texto-2">
            {!conta.temLimites
              ? 'Chave de API: sem limites de assinatura, só o custo estimado.'
              : visto
                ? `Dado de ${idadeDoDado(visto)}`
                : 'Ainda não lido: aparece depois da primeira resposta de uma conversa.'}
          </p>
        </div>
        <Botao tamanho="pequeno" onClick={atualizar} disabled={atualizando} title="Faz uma chamada mínima (Haiku, uma resposta) para ler os limites">
          <RefreshCw className={cn(atualizando && 'animate-spin')} /> Atualizar agora
        </Botao>
      </header>
      {erro && (
        <div className="mt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      {conta.janelas.length > 0 && <ul className="mt-2 divide-y divide-borda">{conta.janelas.map((j) => <LinhaJanela key={j.janela} j={j} />)}</ul>}
      <p className="mt-2 text-xs text-texto-2">
        Custo registrado no Bayeux: {formatarUsd(conta.custo5h)} nas últimas 5 horas · {formatarUsd(conta.custo7d)} em 7 dias
      </p>
    </section>
  );
}

const AGRUPAMENTOS: { valor: AgrupamentoUso; rotulo: string }[] = [
  { valor: 'dia', rotulo: 'Por dia' },
  { valor: 'projeto', rotulo: 'Projeto' },
  { valor: 'modelo', rotulo: 'Modelo' },
  { valor: 'tipo', rotulo: 'Tipo de tarefa' },
  { valor: 'etapa', rotulo: 'Etapa' },
];

function Consumo() {
  const { cliente, ouvirEventos } = useApp();
  const [dias, setDias] = useState<'7' | '30'>('7');
  const [agrupar, setAgrupar] = useState<AgrupamentoUso>('dia');
  const [dados, setDados] = useState<RespostaUso | null>(null);

  const carregar = useCallback(() => {
    if (!cliente) return;
    cliente
      .obterUso({ dias: Number(dias), agrupar })
      .then(setDados)
      .catch(() => setDados(null));
  }, [cliente, dias, agrupar]);
  useEffect(carregar, [carregar]);
  // Uso novo chega junto com os limites; relê no máximo uma vez a cada 2 s.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const parar = ouvirEventos((e) => {
      if (e.tipo !== 'limites.atualizados' || timer) return;
      timer = setTimeout(() => {
        timer = null;
        carregar();
      }, 2000);
    });
    return () => {
      parar();
      if (timer) clearTimeout(timer);
    };
  }, [ouvirEventos, carregar]);

  const maximo = Math.max(...(dados?.grupos.map((g) => g.custoUsd) ?? [0]), 0.000001);
  return (
    <section aria-label="Consumo" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-texto">Consumo</h2>
        <div className="flex flex-wrap gap-2">
          <Segmentado<AgrupamentoUso> rotulo="Agrupar consumo" valor={agrupar} aoMudar={setAgrupar} opcoes={AGRUPAMENTOS} />
          <Segmentado<'7' | '30'>
            rotulo="Período"
            valor={dias}
            aoMudar={setDias}
            opcoes={[
              { valor: '7', rotulo: '7 dias' },
              { valor: '30', rotulo: '30 dias' },
            ]}
          />
        </div>
      </div>
      {!dados ? (
        <Carregando tamanho="bloco" />
      ) : dados.grupos.length === 0 ? (
        <p className="text-[13px] text-texto-2">Nenhum uso registrado nesse período.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1.5">
            {dados.grupos.map((g) => (
              <li key={g.chave} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 text-[13px]">
                <span className="truncate text-texto" title={g.rotulo}>
                  {g.rotulo}
                </span>
                <div className="h-2 overflow-hidden rounded-full bg-superficie-2" role="presentation">
                  <div className="h-full rounded-full bg-primaria" style={{ width: `${Math.max(1, (g.custoUsd / maximo) * 100)}%` }} />
                </div>
                <span className="font-mono text-xs text-texto-2">
                  {formatarUsd(g.custoUsd)}
                  {g.estimado ? '*' : ''}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-texto-2">
            Total: {formatarUsd(dados.total.custoUsd)} · {dados.total.tokens.toLocaleString('pt-BR')} tokens
            {dados.total.estimado && ' · * custo estimado (o provedor não informou o valor)'}. Em assinatura, o custo é o equivalente em preço de API.
          </p>
        </>
      )}
    </section>
  );
}

/** Painel de limites: uso de cada conta (5 horas, semanal...) e consumo registrado pelo Bayeux. */
export function PainelLimites() {
  const { limites } = useApp();
  // Atualiza "renova em" e o ritmo a cada minuto.
  const [, setTique] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTique((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-8 py-10">
      <div>
        <h1 className="text-xl font-semibold text-texto">Limites e consumo</h1>
        <p className="mt-1 text-[13px] text-texto-2">
          O último valor visto de cada conta. Ele muda a cada resposta dos agentes; sem conversa rodando, use “Atualizar agora”.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        {limites === null ? (
          <Carregando tamanho="bloco" />
        ) : limites.length === 0 ? (
          <p className="text-[13px] text-texto-2">Nenhuma conta cadastrada.</p>
        ) : (
          limites.map((c) => <CartaoConta key={c.contaId} conta={c} />)
        )}
      </div>
      <Consumo />
    </div>
  );
}
