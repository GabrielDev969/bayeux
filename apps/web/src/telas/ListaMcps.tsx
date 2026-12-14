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
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="w-full">
        <button
          type="button"
          aria-expanded={aberta}
          onClick={() => setAberta(!aberta)}
          className="flex w-full items-center gap-1.5 text-left text-[13px] font-medium text-texto"
        >
          {aberta ? (
            <ChevronDown size={14} strokeWidth={1.5} />
          ) : (
            <ChevronRight size={14} strokeWidth={1.5} />
          )}
          {titulo}
          <span className="ml-auto text-[12px] font-normal text-texto-2">
            {quantos === visiveis.length
              ? `todos os ${visiveis.length} ligados`
              : `${quantos} de ${visiveis.length} ligados`}
          </span>
        </button>
      </legend>
      {aberta && (
        <>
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
                placeholder="Buscar…"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="h-7 pl-7 text-[12px]"
              />
            </div>
          )}
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-md border border-borda p-2">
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
                    className="flex min-w-0 items-center gap-1.5 text-[13px] text-texto"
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
        </>
      )}
    </fieldset>
  );
}
