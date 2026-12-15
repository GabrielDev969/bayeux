'use client';

import { ROTULO_ESFORCO, ROTULO_MODELO, rotuloPadraoDaEtapa, type Orquestracao } from '@bayeux/core';
import { Check, CircleDot, Hand, Play, ShieldAlert, Users, X } from 'lucide-react';
import { Botao } from '@/componentes/ui/botao';
import { cn } from '@/lib/utils';
import {
  custoDaEquipe,
  linhaDaEquipe,
  podeAssumir,
  podeContinuar,
  resumoDe,
} from '@/tarefas/equipe';

/**
 * Faixa da equipe no topo da aba da tarefa (v0.10): uma pílula por etapa e rodada. A da vez acompanha o
 * agente ao vivo; as outras abrem a conversa daquele agente, só leitura. Embaixo, o estado do orquestrador
 * e os botões "Continuar" e "Assumir eu" quando a equipe parou.
 */
export function FaixaEquipe({
  orquestracao,
  vendo,
  aoVer,
  aoContinuar,
  aoAssumir,
  aoVerificar,
  ocupado,
}: {
  orquestracao: Orquestracao;
  /** Sessão aberta; `null` = a da vez. */
  vendo: string | null;
  aoVer: (sessaoId: string | null) => void;
  aoContinuar: () => void;
  aoAssumir: () => void;
  /** "Rodar verificação mesmo assim" (manifestos alterados pelo agente, D-018). */
  aoVerificar: () => void;
  ocupado: boolean;
}) {
  const o = orquestracao;
  // A da vez é a que o orquestrador marcou (um retorno pode continuar uma conversa mais antiga).
  const ultima = o.sessaoId ?? o.rodadas.at(-1)?.sessaoId ?? null;
  const aberta = vendo ?? ultima;
  return (
    <div className="border-b border-borda px-3 py-2" data-testid="faixa-equipe">
      <div className="flex items-center gap-1.5 text-[11px] text-texto-2">
        <Users size={12} strokeWidth={1.5} aria-hidden />
        <span className="truncate">
          Equipe <span className="text-texto">{o.equipe.nome}</span> · {linhaDaEquipe(resumoDe(o))}
        </span>
        <span className="ml-auto shrink-0" title="Gasto da tarefa com a equipe e o orçamento">
          {custoDaEquipe(o)}
        </span>
      </div>
      {o.rodadas.length > 0 && (
        <ol className="mt-1.5 flex flex-wrap gap-1" aria-label="Etapas e rodadas da equipe">
          {o.rodadas.map((r) => {
            const daVez = r.sessaoId === ultima;
            const ativa = r.sessaoId === aberta;
            const titulo = [
              `${r.nome || rotuloPadraoDaEtapa(r.etapa)} · ${r.agente}${r.rodada > 1 ? ` · rodada ${r.rodada}` : ''}`,
              r.modelo
                ? `${ROTULO_MODELO[r.modelo as keyof typeof ROTULO_MODELO] ?? r.modelo}${r.esforco ? ` · ${ROTULO_ESFORCO[r.esforco as keyof typeof ROTULO_ESFORCO] ?? r.esforco}` : ''}`
                : '',
              r.degrau > 0 ? `escalada +${r.degrau}` : '',
              r.resultado === 'reprovado' && r.motivo ? `Reprovou: ${r.motivo}` : '',
            ]
              .filter(Boolean)
              .join('\n');
            return (
              <li key={r.sessaoId}>
                <button
                  type="button"
                  onClick={() => aoVer(daVez ? null : r.sessaoId)}
                  aria-pressed={ativa}
                  title={titulo}
                  className={cn(
                    'flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] transicao transition-colors',
                    ativa
                      ? 'border-primaria bg-superficie-2 text-texto'
                      : 'border-borda text-texto-2 hover:bg-superficie-2 hover:text-texto',
                  )}
                >
                  {r.resultado === 'reprovado' ? (
                    <X size={11} strokeWidth={1.75} aria-label="reprovou" />
                  ) : daVez && r.estado === 'rodando' ? (
                    <CircleDot
                      size={11}
                      strokeWidth={1.75}
                      className="animate-pulse"
                      aria-label="trabalhando"
                    />
                  ) : (
                    <Check size={11} strokeWidth={1.75} aria-hidden />
                  )}
                  {r.nome || rotuloPadraoDaEtapa(r.etapa)}
                  {r.rodada > 1 && <span className="text-texto-2">{r.rodada}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {o.aviso && (
        <p className="mt-1.5 text-[11px] break-words whitespace-pre-line text-texto-2">{o.aviso}</p>
      )}
      {(podeContinuar(o.estado) || (podeAssumir(o.estado) && o.estado !== 'rodando')) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {o.estado === 'aguardando' && o.verificacaoPendente && (
            <Botao
              tamanho="pequeno"
              variante="secundaria"
              disabled={ocupado}
              onClick={aoVerificar}
              title={`Arquivos alterados: ${o.verificacaoPendente.join(', ')}`}
            >
              <ShieldAlert strokeWidth={1.5} />
              Rodar verificação mesmo assim
            </Botao>
          )}
          {podeContinuar(o.estado) && (
            <Botao tamanho="pequeno" variante="secundaria" disabled={ocupado} onClick={aoContinuar}>
              <Play strokeWidth={1.5} />
              {o.estado === 'aguardando' && o.retornos > o.equipe.maxRetornos
                ? 'Mais uma rodada'
                : 'Continuar'}
            </Botao>
          )}
          {podeAssumir(o.estado) && o.estado !== 'rodando' && (
            <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={aoAssumir}>
              <Hand strokeWidth={1.5} />
              Assumir eu
            </Botao>
          )}
        </div>
      )}
    </div>
  );
}
