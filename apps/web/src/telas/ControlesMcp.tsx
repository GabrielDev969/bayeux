'use client';

import type { ConjuntoMcp, ConjuntosMcp } from '@bayeux/core';
import { Bookmark, CheckSquare, Square, Star, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { idDoConjunto } from './conjuntos';

const VAZIO: ConjuntosMcp = { conjuntos: [], padrao: null };

/** Conjuntos salvos de servidores MCP (comuns a todos os projetos), com recarga quando outro controle salva. */
function useConjuntosMcp() {
  const { cliente } = useApp();
  const [conjuntos, setConjuntos] = useState<ConjuntosMcp>(VAZIO);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    cliente
      ?.conjuntosMcp()
      .then((c) => vivo && setConjuntos(c))
      .catch(() => undefined);
    const aoMudar = (e: Event) => setConjuntos((e as CustomEvent<ConjuntosMcp>).detail);
    window.addEventListener('bayeux:conjuntos-mcp', aoMudar);
    return () => {
      vivo = false;
      window.removeEventListener('bayeux:conjuntos-mcp', aoMudar);
    };
  }, [cliente]);
  const salvar = useCallback(
    async (novos: ConjuntosMcp) => {
      if (!cliente) return;
      setErro(null);
      try {
        const salvos = await cliente.salvarConjuntosMcp(novos);
        setConjuntos(salvos);
        window.dispatchEvent(new CustomEvent('bayeux:conjuntos-mcp', { detail: salvos }));
      } catch (e) {
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar o conjunto.');
      }
    },
    [cliente],
  );
  return { conjuntos, salvar, erro };
}

/**
 * Atalhos dos servidores MCP (ajuste da v0.9): marcar e desmarcar todos, aplicar um conjunto salvo e
 * salvar a seleção atual como conjunto. Com `gerenciar`, lista os conjuntos para escolher o padrão dos
 * projetos novos e apagar.
 */
export function ControlesMcp({
  visiveis,
  ligados,
  aoMudar,
  desativado = false,
  gerenciar = false,
}: {
  visiveis: string[];
  ligados: string[];
  aoMudar: (lista: string[]) => void;
  desativado?: boolean;
  gerenciar?: boolean;
}) {
  const { conjuntos, salvar, erro } = useConjuntosMcp();
  const [nomeNovo, setNomeNovo] = useState<string | null>(null);

  const salvarAtual = () => {
    const nome = (nomeNovo ?? '').trim();
    if (!nome) return;
    const existente = conjuntos.conjuntos.find((c) => c.nome.toLowerCase() === nome.toLowerCase());
    const conjunto: ConjuntoMcp = existente
      ? { ...existente, mcps: ligados }
      : {
          id: idDoConjunto(
            nome,
            conjuntos.conjuntos.map((c) => c.id),
          ),
          nome,
          mcps: ligados,
        };
    void salvar({
      ...conjuntos,
      conjuntos: existente
        ? conjuntos.conjuntos.map((c) => (c.id === existente.id ? conjunto : c))
        : [...conjuntos.conjuntos, conjunto],
    }).then(() => setNomeNovo(null));
  };

  const chip =
    'inline-flex h-7 items-center gap-1 rounded-md border border-borda bg-superficie px-2 text-[12px] text-texto transition-colors hover:bg-superficie-2 disabled:opacity-50';
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={chip}
          disabled={desativado}
          onClick={() => aoMudar([...visiveis])}
        >
          <CheckSquare size={12} strokeWidth={1.5} /> Todos
        </button>
        <button type="button" className={chip} disabled={desativado} onClick={() => aoMudar([])}>
          <Square size={12} strokeWidth={1.5} /> Nenhum
        </button>
        {conjuntos.conjuntos.length > 0 && (
          <select
            aria-label="Usar um conjunto salvo"
            className="h-7 max-w-40 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto"
            disabled={desativado}
            value=""
            onChange={(e) => {
              const c = conjuntos.conjuntos.find((x) => x.id === e.target.value);
              if (c) aoMudar(c.mcps);
            }}
          >
            <option value="">Aplicar conjunto…</option>
            {conjuntos.conjuntos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} ({c.mcps.length})
              </option>
            ))}
          </select>
        )}
        {nomeNovo === null ? (
          <button
            type="button"
            className={chip}
            disabled={desativado}
            onClick={() => setNomeNovo('')}
          >
            <Bookmark size={12} strokeWidth={1.5} /> Salvar conjunto
          </button>
        ) : (
          <form
            className="flex w-full items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              salvarAtual();
            }}
          >
            <Entrada
              aria-label="Nome do conjunto"
              placeholder="ex.: Front com navegador"
              value={nomeNovo}
              onChange={(e) => setNomeNovo(e.target.value)}
              className="h-7 min-w-0 flex-1 text-[12px]"
              autoFocus
            />
            <Botao type="submit" tamanho="pequeno" className="h-7" disabled={!nomeNovo.trim()}>
              Salvar
            </Botao>
            <Botao
              type="button"
              tamanho="pequeno"
              variante="fantasma"
              className="h-7"
              onClick={() => setNomeNovo(null)}
            >
              Cancelar
            </Botao>
          </form>
        )}
      </div>
      {gerenciar && conjuntos.conjuntos.length > 0 && (
        <ul
          className="flex flex-col gap-0.5 border-t border-borda pt-1.5"
          aria-label="Conjuntos salvos"
        >
          <li className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">
            Conjuntos salvos
          </li>
          {conjuntos.conjuntos.map((c) => {
            const padrao = conjuntos.padrao === c.id;
            return (
              <li key={c.id} className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  aria-pressed={padrao}
                  title={
                    padrao
                      ? 'Padrão dos projetos sem lista própria (clique para tirar)'
                      : 'Usar como padrão nos projetos sem lista própria'
                  }
                  className={padrao ? 'text-status-pronto' : 'text-texto-2 hover:text-texto'}
                  onClick={() => void salvar({ ...conjuntos, padrao: padrao ? null : c.id })}
                >
                  <Star size={13} strokeWidth={1.5} fill={padrao ? 'currentColor' : 'none'} />
                </button>
                <span className="text-texto">{c.nome}</span>
                <span className="text-texto-2">
                  {c.mcps.length} {c.mcps.length === 1 ? 'servidor' : 'servidores'}
                  {padrao ? ' · padrão dos projetos novos' : ''}
                </span>
                <button
                  type="button"
                  aria-label={`Apagar o conjunto ${c.nome}`}
                  className="ml-auto text-texto-2 hover:text-texto"
                  onClick={() =>
                    void salvar({
                      conjuntos: conjuntos.conjuntos.filter((x) => x.id !== c.id),
                      padrao: padrao ? null : conjuntos.padrao,
                    })
                  }
                >
                  <Trash2 size={13} strokeWidth={1.5} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  );
}
