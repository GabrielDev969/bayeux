'use client';

import { porcentagem, rotuloRoteamento, type LimitesConta, type Sessao } from '@bayeux/core';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { AnelUso } from '@/limites/AnelUso';
import { formatarUsd, fracaoContexto, idadeDoDado, linhaJanela, resumoDaConta } from '@/limites/textos';

function TextoDica({ sessao, conta }: { sessao: Sessao; conta: LimitesConta | undefined }) {
  const contexto = fracaoContexto(sessao);
  const visto = conta?.janelas.map((j) => j.vistoEm).sort().at(-1);
  return (
    <div className="flex max-w-72 flex-col gap-0.5">
      <div className="font-medium">{conta?.nome ?? 'Conta'}</div>
      {conta?.janelas.length ? (
        conta.janelas.map((j) => <div key={j.janela}>{linhaJanela(j)}</div>)
      ) : (
        <div className="text-texto-2">{conta && !conta.temLimites ? 'Chave de API: sem limites de assinatura.' : 'Limites ainda não lidos.'}</div>
      )}
      <div className="mt-1">
        Contexto: {contexto === null ? 'sem dado' : `${porcentagem(contexto)}% (${sessao.contextoTokens.toLocaleString('pt-BR')} tokens)`}
      </div>
      <div>Custo da conversa: {formatarUsd(sessao.custoUsd)}</div>
      <div className="text-texto-2">{visto ? `Limites de ${idadeDoDado(visto)}.` : ''} Clique para o painel de limites.</div>
    </div>
  );
}

/**
 * Anel ao lado do campo de mensagem: o externo é a janela de limite mais perto de acabar na conta
 * da conversa; o interno, o contexto ocupado.
 */
export function AnelConversa({ sessao }: { sessao: Sessao }) {
  const { limites, ir } = useApp();
  const conta = limites?.find((l) => l.contaId === sessao.contaId);
  const r = resumoDaConta(conta);
  const contexto = fracaoContexto(sessao);
  const rotulo = [
    r.janela ? `Limite mais perto de acabar: ${linhaJanela(r.janela)}` : 'Limites ainda não lidos',
    contexto === null ? null : `contexto ${porcentagem(contexto)}%`,
  ]
    .filter(Boolean)
    .join('; ');
  return (
    <Dica texto={<TextoDica sessao={sessao} conta={conta} />} lado="top">
      <button
        type="button"
        aria-label={rotulo}
        data-testid="anel-conversa"
        onClick={() => ir({ tipo: 'limites' })}
        className="flex h-8 items-center gap-1 rounded-lg px-1.5 text-[12px] text-texto-2 transicao transition-colors hover:bg-superficie-2"
      >
        <AnelUso fracao={r.janela ? r.janela.utilizacao : null} cor={r.cor} contexto={contexto} tamanho={24} />
        {r.porcentagem !== null && <span className="font-mono">{r.porcentagem}%</span>}
      </button>
    </Dica>
  );
}

/** "Sonnet · baixo" no cabeçalho do chat: modelo e esforço fixados no início da conversa. */
export function ModeloDaConversa({ sessao }: { sessao: Pick<Sessao, 'modelo' | 'esforco'> }) {
  if (!sessao.modelo) return null;
  return (
    <span
      className="rounded-md border border-borda px-1.5 py-px text-[11px] text-texto-2"
      title="Modelo e esforço desta conversa (fixos até ela acabar, para aproveitar o cache)"
      data-testid="modelo-da-conversa"
    >
      {rotuloRoteamento(sessao.modelo, sessao.esforco)}
    </span>
  );
}
