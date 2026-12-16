'use client';

import type { IssueNova, QuadroBoard } from '@bayeux/core';
import { useCallback, useEffect, useState } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';

/** "3 issues novas para você no PainelWave" (singular: "1 issue nova para você no …"). */
export function textoIssuesNovas(quantidade: number, quadro: string): string {
  return `${quantidade} ${quantidade === 1 ? 'issue nova' : 'issues novas'} para você no ${quadro}`;
}

/** Aviso do Kanban com as issues novas do usuário no board: importar todas, ou dispensar cada uma. */
export function VisaoIssuesNovas({
  issues,
  quadro,
  ocupado = false,
  aoImportar,
  aoDispensar,
}: {
  issues: IssueNova[];
  quadro: string;
  ocupado?: boolean;
  aoImportar: () => void;
  aoDispensar: (issue: IssueNova) => void;
}) {
  if (!issues.length) return null;
  return (
    <div data-testid="issues-novas">
      <Aviso>
        <span className="flex flex-col gap-2">
          <span className="flex flex-wrap items-center gap-2">
            <span className="flex-1 font-medium">{textoIssuesNovas(issues.length, quadro)}</span>
            <Botao tamanho="pequeno" variante="primaria" disabled={ocupado} onClick={aoImportar}>
              Importar {issues.length === 1 ? 'a issue' : 'todas'}
            </Botao>
          </span>
          <ul className="flex flex-col gap-1 text-[12px] text-texto-2">
            {issues.map((i) => (
              <li key={`${i.repo}#${i.numero}`} className="flex items-center gap-2">
                <a href={i.url} target="_blank" rel="noreferrer" className="flex-1 truncate underline underline-offset-2 hover:text-texto">
                  {i.repo}#{i.numero} {i.titulo}
                </a>
                <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => aoDispensar(i)}>
                  Dispensar
                </Botao>
              </li>
            ))}
          </ul>
        </span>
      </Aviso>
    </div>
  );
}

/** Lê as issues novas do quadro do GitHub e acompanha o evento `board.issues-novas`. */
export function AvisoIssuesNovas({
  projetoId,
  quadro,
  aoImportar,
}: {
  projetoId: string;
  quadro: QuadroBoard;
  aoImportar: () => void;
}) {
  const { cliente, ouvirEventos } = useApp();
  const [issues, setIssues] = useState<IssueNova[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    setIssues(await cliente.issuesNovas(projetoId, quadro.id).catch(() => []));
  }, [cliente, projetoId, quadro.id]);

  useEffect(() => {
    void carregar();
    return ouvirEventos((e) => {
      if (e.tipo === 'board.issues-novas' && e.quadroId === quadro.id) void carregar();
    });
  }, [carregar, ouvirEventos, quadro.id]);

  return (
    <VisaoIssuesNovas
      issues={issues}
      quadro={quadro.nome}
      ocupado={ocupado}
      aoImportar={() => {
        if (!cliente) return;
        setOcupado(true);
        void cliente
          .importarIssuesNovas(projetoId, quadro.id)
          .then(aoImportar)
          .catch(() => undefined)
          .finally(() => {
            setOcupado(false);
            void carregar();
          });
      }}
      aoDispensar={(i) => {
        if (!cliente) return;
        setIssues((l) => l.filter((x) => x !== i));
        void cliente.dispensarIssueNova(projetoId, quadro.id, i).catch(() => carregar());
      }}
    />
  );
}
