'use client';

import { ROTULO_DO_TIPO, type ArvoreLocal, type ArvoreLocalWorkspace, type LocalTarefa, type NoResumo, type NoResumoWorkspace } from '@bayeux/core';
import { ChevronRight, Component, FolderGit2, Monitor, Search, Server, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { alternarLocal, chaveLocal } from './formulario';
import { ehArvoreDeWorkspace } from './repositorios';

const icone = { size: 14, strokeWidth: 1.5 };

type NoAchado = NoResumo & Partial<Pick<NoResumoWorkspace, 'projetoId' | 'repoId'>>;

/** No workspace, o lugar leva o projeto do repositório (`projetoId`). */
function localDoNo(no: NoResumo, projetoId?: string): LocalTarefa {
  return { noId: no.id, tipo: no.tipo, nome: no.nome, ...(projetoId ? { projetoId } : {}) };
}

function Marcavel({
  local,
  marcados,
  aoMudar,
  icone: Icone,
  detalhe,
}: {
  local: LocalTarefa;
  marcados: LocalTarefa[];
  aoMudar: (locais: LocalTarefa[]) => void;
  icone: React.ReactNode;
  detalhe?: string;
}) {
  const marcado = marcados.some((l) => chaveLocal(l) === chaveLocal(local));
  return (
    <label className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-texto hover:bg-superficie-2">
      <input
        type="checkbox"
        checked={marcado}
        onChange={() => aoMudar(alternarLocal(marcados, local))}
        className="size-3.5 shrink-0 accent-primaria"
      />
      <span className="shrink-0 text-texto-2">{Icone}</span>
      <span className="truncate">{local.componente ?? local.nome}</span>
      {detalhe && <span className="ml-auto truncate pl-2 font-mono text-[11px] text-texto-2">{detalhe}</span>}
    </label>
  );
}

/** Telas → componentes → rotas de uma árvore (a do projeto ou a de um repositório do workspace). */
function ArvoreDeTelas({
  arvore,
  projetoId,
  rotulo,
  abertos,
  alternarAberto,
  marcados,
  aoMudar,
}: {
  arvore: ArvoreLocal;
  /** Repositório do workspace: vai em cada lugar marcado. */
  projetoId?: string;
  rotulo: string;
  abertos: Set<string>;
  alternarAberto: (chave: string) => void;
  marcados: LocalTarefa[];
  aoMudar: (locais: LocalTarefa[]) => void;
}) {
  return (
    <ul aria-label={rotulo}>
      {arvore.map((ramo) => {
        const chave = `${projetoId ?? ''}:${ramo.tela.id}`;
        const aberto = abertos.has(chave);
        const filhos = ramo.componentes.length + ramo.rotas.length;
        return (
          <li key={ramo.tela.id}>
            <div className="flex items-center">
              <button
                type="button"
                aria-label={`${aberto ? 'Recolher' : 'Expandir'} ${ramo.tela.nome}`}
                aria-expanded={aberto}
                disabled={filhos === 0}
                onClick={() => alternarAberto(chave)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-texto-2 hover:bg-superficie-2 disabled:opacity-0"
              >
                <ChevronRight size={14} strokeWidth={1.5} className={cn('transicao transition-transform', aberto && 'rotate-90')} />
              </button>
              <Marcavel local={localDoNo(ramo.tela, projetoId)} marcados={marcados} aoMudar={aoMudar} icone={<Monitor {...icone} />} />
            </div>
            {aberto && (
              <ul className="ml-6 border-l border-borda pl-1">
                {ramo.componentes.map((c) => (
                  <li key={`${c.arquivo}#${c.nome}`} className="flex">
                    <Marcavel
                      local={{ ...localDoNo(ramo.tela, projetoId), componente: c.nome }}
                      marcados={marcados}
                      aoMudar={aoMudar}
                      icone={<Component {...icone} />}
                      detalhe={c.arquivo}
                    />
                  </li>
                ))}
                {ramo.rotas.map((r) => (
                  <li key={r.id} className="flex">
                    <Marcavel local={localDoNo(r, projetoId)} marcados={marcados} aoMudar={aoMudar} icone={<Server {...icone} />} detalhe="Rota de API" />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Seletor "Onde": telas → componentes → rotas de API, alimentado pelo grafo, com seleção múltipla.
 * A busca acha qualquer nó (módulo, entidade, job…). No workspace (v0.12), uma árvore por repositório, na ordem
 * por papel; cada lugar marcado leva o repositório dele.
 */
export function SeletorLocal({
  projetoId,
  marcados,
  aoMudar,
}: {
  projetoId: string;
  marcados: LocalTarefa[];
  aoMudar: (locais: LocalTarefa[]) => void;
}) {
  const { cliente } = useApp();
  const [arvore, setArvore] = useState<ArvoreLocal | ArvoreLocalWorkspace | null>(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState('');
  const [resultados, setResultados] = useState<NoAchado[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!cliente) return;
    cliente
      .arvoreLocal(projetoId)
      .then(setArvore)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o grafo.'));
  }, [cliente, projetoId]);

  useEffect(() => {
    const termo = busca.trim();
    if (!cliente || !termo) {
      setResultados(null);
      return;
    }
    const espera = setTimeout(() => {
      cliente.buscarNos(projetoId, termo).then(setResultados).catch(() => setResultados([]));
    }, 200);
    return () => clearTimeout(espera);
  }, [cliente, projetoId, busca]);

  const repoDoProjeto = new Map(arvore && ehArvoreDeWorkspace(arvore) ? arvore.repositorios.map((r) => [r.projetoId, r.repoId]) : []);

  const alternarAberto = (id: string) =>
    setAbertos((a) => {
      const novo = new Set(a);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });

  return (
    <div className="flex flex-col gap-3">
      {marcados.length > 0 && (
        <ul aria-label="Lugares escolhidos" className="flex flex-wrap gap-1.5">
          {marcados.map((l) => (
            <li key={chaveLocal(l)} className="flex items-center gap-1 rounded-md border border-borda bg-superficie-2 py-0.5 pr-0.5 pl-2 text-[12px] text-texto">
              <span className="max-w-64 truncate">
                {l.projetoId && repoDoProjeto.get(l.projetoId) && <span className="text-texto-2">{repoDoProjeto.get(l.projetoId)} · </span>}
                {l.componente ? `${l.nome} › ${l.componente}` : l.nome}
              </span>
              <button
                type="button"
                aria-label={`Remover ${l.componente ?? l.nome}`}
                onClick={() => aoMudar(alternarLocal(marcados, l))}
                className="rounded p-0.5 text-texto-2 hover:bg-superficie hover:text-texto"
              >
                <X size={12} strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="relative">
        <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-texto-2" />
        <Entrada
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar no grafo (telas, módulos, entidades…)"
          aria-label="Buscar no grafo"
          className="pl-8"
        />
      </div>

      {erro && <Aviso>{erro}</Aviso>}

      <div className="max-h-[420px] overflow-auto rounded-lg border border-borda p-1">
        {resultados ? (
          resultados.length === 0 ? (
            <p className="px-2 py-3 text-[13px] text-texto-2">Nada encontrado.</p>
          ) : (
            <ul aria-label="Resultados da busca">
              {resultados.map((no) => (
                <li key={no.id} className="flex">
                  <Marcavel
                    local={localDoNo(no, no.projetoId)}
                    marcados={marcados}
                    aoMudar={aoMudar}
                    icone={<Search {...icone} />}
                    detalhe={no.repoId ? `${ROTULO_DO_TIPO[no.tipo]} · ${no.repoId}` : ROTULO_DO_TIPO[no.tipo]}
                  />
                </li>
              ))}
            </ul>
          )
        ) : !arvore ? (
          <p className="px-2 py-3 text-[13px] text-texto-2">Carregando o grafo…</p>
        ) : ehArvoreDeWorkspace(arvore) ? (
          arvore.repositorios.length === 0 ? (
            <p className="px-2 py-3 text-[13px] text-texto-2">O workspace ainda não tem repositórios. Adicione-os na tela do workspace.</p>
          ) : (
            <ul aria-label="Repositórios do workspace" className="flex flex-col gap-2">
              {arvore.repositorios.map((repo) => (
                <li key={repo.repoId}>
                  <h3 className="flex items-center gap-1.5 px-2 py-1 text-[12px] font-medium text-texto">
                    <FolderGit2 {...icone} className="text-texto-2" />
                    {repo.repoId}
                    <span className="font-normal text-texto-2">· {repo.papel}</span>
                  </h3>
                  {!repo.disponivel ? (
                    <p className="px-2 pb-1 text-[12px] text-texto-2">A pasta deste repositório não está no disco agora.</p>
                  ) : repo.arvore.length === 0 ? (
                    <p className="px-2 pb-1 text-[12px] text-texto-2">Sem telas no grafo deste repositório. Use a busca para escolher módulos e rotas.</p>
                  ) : (
                    <ArvoreDeTelas
                      arvore={repo.arvore}
                      projetoId={repo.projetoId}
                      rotulo={`Telas de ${repo.repoId}`}
                      abertos={abertos}
                      alternarAberto={alternarAberto}
                      marcados={marcados}
                      aoMudar={aoMudar}
                    />
                  )}
                </li>
              ))}
            </ul>
          )
        ) : arvore.length === 0 ? (
          <p className="px-2 py-3 text-[13px] text-texto-2">
            O grafo não tem telas. Indexe o projeto na aba Grafo ou use a busca para escolher módulos e rotas.
          </p>
        ) : (
          <ArvoreDeTelas arvore={arvore} rotulo="Telas do projeto" abertos={abertos} alternarAberto={alternarAberto} marcados={marcados} aoMudar={aoMudar} />
        )}
      </div>
    </div>
  );
}
