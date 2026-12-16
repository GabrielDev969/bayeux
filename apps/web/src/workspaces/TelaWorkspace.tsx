'use client';

import type { ProjetoDetalhe } from '@bayeux/core';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { useApp } from '@/estado/AppContexto';
import { ListaRepositorios } from './ListaRepositorios';
import { StatusNasIssues } from './StatusNasIssues';
import { Carregando } from '@/componentes/Carregando';
import { SecaoBoard } from '@/quadros/SecaoBoard';
import { temBoardLigado } from '@/quadros/proposta';
import { useQuadros } from '@/quadros/useQuadros';
import { TelaProcesso } from '@/processo/TelaProcesso';

/** Tela de um workspace: nome, pasta, avisos e os repositórios com o clone ao vivo. */
export function TelaWorkspace({ id, secao }: { id: string; secao?: 'board' | 'processo' }) {
  const { quadros } = useQuadros(id);
  const { cliente } = useApp();
  const [detalhe, setDetalhe] = useState<ProjetoDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const recarregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setDetalhe(await cliente.obterProjeto(id));
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível carregar o workspace.');
    }
  }, [cliente, id]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  if (erro && !detalhe) return <p className="px-8 py-10 text-texto-2">{erro}</p>;
  if (!detalhe) return <Carregando />;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-10">
      <header>
        <h1 className="text-xl font-semibold text-texto">{detalhe.projeto.nome}</h1>
        <p className="mt-1 truncate font-mono text-xs text-texto-2" title={detalhe.projeto.caminho}>
          {detalhe.projeto.caminho}
        </p>
      </header>
      {erro && <Aviso>{erro}</Aviso>}
      {detalhe.avisos?.map((a) => (
        <Aviso key={a}>{a}</Aviso>
      ))}
      <ListaRepositorios workspaceId={id} repositorios={detalhe.repositorios ?? []} recarregar={recarregar} />
      <SecaoBoard projetoId={id} quadros={quadros} rolar={secao === 'board'} />
      {quadros && !temBoardLigado(quadros) && <StatusNasIssues projetoId={id} />}
      <TelaProcesso projetoId={id} rolar={secao === 'processo'} />
    </div>
  );
}
