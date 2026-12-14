'use client';

import {
  Esforco,
  MODELOS_AGENTE,
  ROTULO_ESFORCO,
  ROTULO_MODELO,
  rotear,
  rotuloRoteamento,
  type Complexidade,
  type EconomiaTarefa,
  type McpsProjeto,
  type ModeloAgente,
} from '@bayeux/core';
import { useEffect, useState } from 'react';
import { Rotulo } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { mcpsLigados } from '@/limites/textos';
import { ControlesMcp } from '@/telas/ControlesMcp';

const CLASSE_SELECT =
  'h-8 w-full rounded-lg border border-borda bg-superficie px-2 text-[13px] text-texto transicao transition-colors focus-visible:border-primaria';

/**
 * Modelo, esforço e servidores MCP de uma tarefa. Vazio é automático: modelo e esforço pela
 * complexidade e os servidores do padrão do projeto.
 */
export function SeletorEconomia({
  projetoId,
  complexidade,
  valor,
  aoMudar,
  desativado = false,
  aviso,
}: {
  projetoId: string;
  complexidade: Complexidade;
  valor: EconomiaTarefa;
  aoMudar: (v: EconomiaTarefa) => void;
  desativado?: boolean;
  /** Texto extra embaixo (ex.: "vale para a próxima conversa"). */
  aviso?: string;
}) {
  const { cliente } = useApp();
  const [mcps, setMcps] = useState<McpsProjeto | null>(null);
  useEffect(() => {
    cliente
      ?.obterMcps(projetoId)
      .then(setMcps)
      .catch(() => setMcps(null));
  }, [cliente, projetoId]);

  const auto = rotear(complexidade);
  const efetivo = rotear(complexidade, valor);
  const ligados = mcps ? mcpsLigados(valor, mcps) : [];

  return (
    <div className="flex flex-col gap-3" data-testid="seletor-economia">
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <Rotulo htmlFor="economia-modelo">Modelo</Rotulo>
          <select
            id="economia-modelo"
            className={CLASSE_SELECT}
            disabled={desativado}
            value={valor.modelo ?? ''}
            onChange={(e) =>
              aoMudar({ ...valor, modelo: (e.target.value || null) as ModeloAgente | null })
            }
          >
            <option value="">Automático ({ROTULO_MODELO[auto.modelo]})</option>
            {MODELOS_AGENTE.map((m) => (
              <option key={m} value={m}>
                {ROTULO_MODELO[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Rotulo htmlFor="economia-esforco">Esforço</Rotulo>
          <select
            id="economia-esforco"
            className={CLASSE_SELECT}
            disabled={desativado}
            value={valor.esforco ?? ''}
            onChange={(e) =>
              aoMudar({ ...valor, esforco: (e.target.value || null) as Esforco | null })
            }
          >
            <option value="">Automático ({ROTULO_ESFORCO[auto.esforco]})</option>
            {Esforco.options.map((e) => (
              <option key={e} value={e}>
                {ROTULO_ESFORCO[e]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-[12px] text-texto-2">
        O agente vai rodar com{' '}
        <span className="font-medium text-texto">
          {rotuloRoteamento(efetivo.modelo, efetivo.esforco)}
        </span>
        {efetivo.automatico ? ', escolhido pela complexidade.' : '.'}
        {aviso ? ` ${aviso}` : ''}
      </p>

      {mcps && mcps.vistos.length > 0 && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-[13px] font-medium text-texto">Servidores MCP</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {mcps.vistos.map((nome) => (
              <label key={nome} className="flex items-center gap-1.5 text-[13px] text-texto">
                <input
                  type="checkbox"
                  className="accent-primaria"
                  disabled={desativado}
                  checked={ligados.includes(nome)}
                  onChange={(e) => {
                    const novos = e.target.checked
                      ? [...ligados, nome]
                      : ligados.filter((n) => n !== nome);
                    aoMudar({ ...valor, mcps: novos });
                  }}
                />
                <span className="font-mono text-[12px]">{nome}</span>
              </label>
            ))}
          </div>
          <ControlesMcp
            visiveis={mcps.vistos}
            ligados={ligados}
            desativado={desativado}
            aoMudar={(novos) => aoMudar({ ...valor, mcps: novos })}
          />
          <p className="text-[12px] text-texto-2">
            Desligar o que a tarefa não usa economiza contexto.{' '}
            {valor.mcps === null ? 'Seguindo o padrão do projeto.' : ''}
            {valor.mcps !== null && (
              <button
                type="button"
                className="ml-1 underline hover:text-texto"
                disabled={desativado}
                onClick={() => aoMudar({ ...valor, mcps: null })}
              >
                Voltar ao padrão do projeto
              </button>
            )}
          </p>
        </fieldset>
      )}
    </div>
  );
}
