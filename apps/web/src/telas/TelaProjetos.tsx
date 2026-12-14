'use client';

import { FolderClosed, FolderOpen, FolderPlus } from 'lucide-react';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { useAcoesProjeto } from '@/layout/useAcoesProjeto';
import { formatarData } from '@/lib/utils';

export function TelaProjetos({ aoCriarProjeto }: { aoCriarProjeto: () => void }) {
  const { projetosVisiveis: projetos, cliente } = useApp();
  const { abrirPasta, abrirProjeto } = useAcoesProjeto();
  const pronto = cliente !== null;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-64 flex-1">
          <h1 className="text-xl font-semibold text-texto">Projetos</h1>
          <p className="mt-1 text-texto-2">
            Pastas abertas no Bayeux, da mais recente para a mais antiga.
          </p>
        </div>
        <div className="flex gap-2">
          <Botao onClick={aoCriarProjeto} disabled={!pronto}>
            <FolderPlus strokeWidth={1.5} /> Criar projeto
          </Botao>
          <Botao variante="primaria" onClick={() => void abrirPasta()} disabled={!pronto}>
            <FolderOpen strokeWidth={1.5} /> Abrir pasta
          </Botao>
        </div>
      </header>

      {projetos.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-borda px-6 py-14 text-center">
          <FolderClosed size={18} strokeWidth={1.5} className="text-texto-2" />
          <p className="text-texto-2">
            Nenhum projeto ainda. Abra uma pasta existente para começar.
          </p>
          <Botao variante="primaria" onClick={() => void abrirPasta()} disabled={!pronto}>
            <FolderOpen strokeWidth={1.5} /> Abrir pasta
          </Botao>
        </div>
      ) : (
        <ul
          aria-label="Lista de projetos"
          className="divide-y divide-borda overflow-hidden rounded-lg border border-borda"
        >
          {projetos.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => abrirProjeto(p.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transicao transition-colors hover:bg-superficie-2"
              >
                <FolderClosed size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-texto">{p.nome}</span>
                  <span className="block truncate font-mono text-xs text-texto-2">{p.caminho}</span>
                </span>
                <span className="shrink-0 text-xs text-texto-2">
                  {formatarData(p.ultimaAbertura)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
