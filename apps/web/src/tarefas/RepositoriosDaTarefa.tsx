'use client';

import type { LocalTarefa } from '@bayeux/core';
import { ChevronDown, ChevronUp, FolderGit2, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { agruparLocaisPorRepositorio, moverNaLista, type RepositorioDoOnde } from './repositorios';

/**
 * "Repositórios desta tarefa" (workspace, v0.12): sai dos lugares escolhidos, na ordem por papel, e o usuário
 * muda a ordem (é a ordem de execução), tira ou põe repositórios. `escolha = null` segue a sugestão.
 */
export function RepositoriosDaTarefa({
  repositorios,
  locais,
  lista,
  personalizada,
  aoMudar,
}: {
  repositorios: RepositorioDoOnde[];
  locais: LocalTarefa[];
  /** Lista em vigor (a sugestão ou a do usuário). */
  lista: string[];
  personalizada: boolean;
  /** `null` volta para a sugestão. */
  aoMudar: (lista: string[] | null) => void;
}) {
  const [novo, setNovo] = useState('');
  const fora = repositorios.filter((r) => !lista.includes(r.repoId));
  const papel = new Map(repositorios.map((r) => [r.repoId, r.papel]));
  const lugares = new Map(agruparLocaisPorRepositorio(locais, repositorios).map((g) => [g.repoId, g.locais.length]));

  return (
    <section aria-labelledby="repos-da-tarefa" className="flex flex-col gap-2 rounded-lg border border-borda p-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 id="repos-da-tarefa" className="text-[13px] font-medium text-texto">
          Repositórios desta tarefa
        </h2>
        <span className="text-[12px] text-texto-2">
          {personalizada ? 'Escolhidos por você. ' : 'Dos lugares escolhidos (sem lugar, todos). '}A ordem é a de execução: um worktree e um PR em cada.
        </span>
      </div>
      <ol className="flex flex-col gap-1">
        {lista.map((id, i) => (
          <li key={id} className="flex items-center gap-2 rounded-md bg-superficie-2 px-2 py-1 text-[13px] text-texto">
            <span className="w-4 text-right text-[12px] text-texto-2">{i + 1}.</span>
            <FolderGit2 size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
            <span className="min-w-0 flex-1 truncate">
              {id}
              <span className="text-texto-2">
                {papel.get(id) ? ` · ${papel.get(id)}` : ''}
                {lugares.get(id) ? ` · ${lugares.get(id)} ${lugares.get(id) === 1 ? 'lugar' : 'lugares'}` : ''}
              </span>
            </span>
            <Botao variante="fantasma" tamanho="icone" className="size-6" aria-label={`Subir ${id}`} disabled={i === 0} onClick={() => aoMudar(moverNaLista(lista, id, -1))}>
              <ChevronUp strokeWidth={1.5} />
            </Botao>
            <Botao
              variante="fantasma"
              tamanho="icone"
              className="size-6"
              aria-label={`Descer ${id}`}
              disabled={i === lista.length - 1}
              onClick={() => aoMudar(moverNaLista(lista, id, 1))}
            >
              <ChevronDown strokeWidth={1.5} />
            </Botao>
            <Botao
              variante="fantasma"
              tamanho="icone"
              className="size-6"
              aria-label={`Tirar ${id} da tarefa`}
              disabled={lista.length === 1}
              onClick={() => aoMudar(lista.filter((x) => x !== id))}
            >
              <X strokeWidth={1.5} />
            </Botao>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {fora.length > 0 && (
          <>
            <select
              aria-label="Repositório para acrescentar"
              value={novo}
              onChange={(e) => setNovo(e.target.value)}
              className="h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto"
            >
              <option value="">Acrescentar repositório…</option>
              {fora.map((r) => (
                <option key={r.repoId} value={r.repoId}>
                  {r.repoId} · {r.papel}
                </option>
              ))}
            </select>
            <Botao
              tamanho="pequeno"
              disabled={!novo}
              onClick={() => {
                aoMudar([...lista, novo]);
                setNovo('');
              }}
            >
              <Plus strokeWidth={1.5} /> Acrescentar
            </Botao>
          </>
        )}
        {personalizada && (
          <Botao tamanho="pequeno" variante="fantasma" onClick={() => aoMudar(null)}>
            Voltar à sugestão
          </Botao>
        )}
      </div>
    </section>
  );
}
