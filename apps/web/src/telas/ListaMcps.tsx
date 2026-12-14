'use client';

import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';
import { Entrada } from '@/componentes/ui/campo';
import { ControlesMcp } from './ControlesMcp';
import { agruparMcps } from './conjuntos';

/**
 * Lista de servidores MCP com caixas de seleção (projeto e tarefa): fechada mostra só quantos estão
 * ligados; aberta traz os atalhos, a busca e os servidores agrupados, um por linha.
 */
export function ListaMcps({
  titulo,
  visiveis,
  ligados,
  aoMudar,
  desativado = false,
  gerenciar = false,
  abertaNoInicio = false,
}: {
  titulo: string;
  visiveis: string[];
  ligados: string[];
  aoMudar: (lista: string[]) => void;
  desativado?: boolean;
  gerenciar?: boolean;
  abertaNoInicio?: boolean;
}) {
  const [aberta, setAberta] = useState(abertaNoInicio);
  const [busca, setBusca] = useState('');
  const quantos = visiveis.filter((n) => ligados.includes(n)).length;
  const termo = busca.trim().toLowerCase();
  const grupos = agruparMcps(visiveis.filter((n) => !termo || n.toLowerCase().includes(termo)));

  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-borda">
      <button
        type="button"
        aria-expanded={aberta}
        onClick={() => setAberta(!aberta)}
        className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-texto hover:bg-superficie-2"
      >
        {aberta ? (
          <ChevronDown size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
        ) : (
          <ChevronRight size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
        )}
        <span className="truncate">{titulo}</span>
        <span
          className="ml-auto shrink-0 rounded-full border border-borda bg-superficie-2 px-2 py-px text-[11px] font-normal text-texto-2"
          title={`${quantos} de ${visiveis.length} servidores ligados`}
        >
          {quantos}/{visiveis.length} ligados
        </span>
      </button>
      {aberta && (
        <div className="flex flex-col gap-2 border-t border-borda p-2.5">
          <ControlesMcp
            visiveis={visiveis}
            ligados={ligados}
            aoMudar={aoMudar}
            desativado={desativado}
            gerenciar={gerenciar}
          />
          {visiveis.length > 10 && (
            <div className="relative">
              <Search
                size={13}
                strokeWidth={1.5}
                className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-texto-2"
              />
              <Entrada
                aria-label="Buscar servidor MCP"
                placeholder="Buscar servidor…"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="h-7 pl-7 text-[12px]"
              />
            </div>
          )}
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
            {grupos.length === 0 && (
              <p className="text-[12px] text-texto-2">Nenhum servidor com esse nome.</p>
            )}
            {grupos.map((g) => (
              <div key={g.grupo} className="flex flex-col gap-0.5">
                {grupos.length > 1 && (
                  <span className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">
                    {g.grupo}
                  </span>
                )}
                {g.itens.map((item) => (
                  <label
                    key={item.nome}
                    className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-[13px] text-texto hover:bg-superficie-2"
                    title={item.nome}
                  >
                    <input
                      type="checkbox"
                      className="shrink-0 accent-primaria"
                      disabled={desativado}
                      checked={ligados.includes(item.nome)}
                      onChange={(e) =>
                        aoMudar(
                          e.target.checked
                            ? [...ligados, item.nome]
                            : ligados.filter((n) => n !== item.nome),
                        )
                      }
                    />
                    <span className="truncate">{item.rotulo}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
