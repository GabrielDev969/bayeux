'use client';

import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { AnelUso } from '@/limites/AnelUso';
import { linhaJanela, resumoDaConta, rotuloDoAnel } from '@/limites/textos';
import { cn } from '@/lib/utils';

/**
 * Rodapé da barra lateral: um anel pequeno por conta, com a janela de limite mais perto de acabar.
 * Clicar abre o painel de limites.
 */
export function AneisContas({ recolhida, ativo }: { recolhida: boolean; ativo: boolean }) {
  const { contas, limites, espaco, ir } = useApp();
  if (!contas || contas.contas.length === 0) return null;
  // Com um espaço escolhido, só a conta dele.
  const lista = contas.contas.filter((c) => espaco === null || c.id === espaco);
  const dica = (
    <div className="flex flex-col gap-1">
      {lista.map((c) => {
        const l = limites?.find((x) => x.contaId === c.id);
        return (
          <div key={c.id}>
            <div className="font-medium">{c.nome}</div>
            {l?.janelas.length ? (
              l.janelas.map((j) => (
                <div key={j.janela} className="text-texto-2">
                  {linhaJanela(j)}
                </div>
              ))
            ) : (
              <div className="text-texto-2">{l && !l.temLimites ? 'Chave de API: só custo estimado' : 'Limites ainda não lidos'}</div>
            )}
          </div>
        );
      })}
      <div className="text-texto-2">Clique para ver o painel de limites.</div>
    </div>
  );
  const rotulo = `Limites: ${lista.map((c) => rotuloDoAnel(c.nome, limites?.find((x) => x.contaId === c.id))).join('. ')}`;
  return (
    <Dica texto={dica}>
      <button
        type="button"
        aria-label={rotulo}
        aria-current={ativo ? 'page' : undefined}
        onClick={() => ir({ tipo: 'limites' })}
        className={cn(
          'mb-1 flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-left transicao transition-colors',
          recolhida ? 'flex-col justify-center px-0' : 'flex-wrap',
          ativo ? 'bg-azul-claro' : 'hover:bg-superficie',
        )}
      >
        {lista.map((c) => {
          const r = resumoDaConta(limites?.find((x) => x.contaId === c.id));
          return (
            <span key={c.id} className="flex items-center gap-1.5" data-conta={c.id}>
              <AnelUso fracao={r.janela ? r.janela.utilizacao : null} cor={r.cor} tamanho={16} />
              {!recolhida && lista.length === 1 && (
                <span className="text-[13px] text-texto-2">{r.porcentagem === null ? 'Limites' : `${r.porcentagem}%`}</span>
              )}
            </span>
          );
        })}
        {!recolhida && lista.length > 1 && <span className="text-[13px] text-texto-2">Limites</span>}
      </button>
    </Dica>
  );
}
