'use client';

import type { McpsProjeto } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { useApp } from '@/estado/AppContexto';
import { ListaMcps } from './ListaMcps';

/**
 * Servidores MCP ligados por padrão nas tarefas do projeto (v0.6). A lista vem das conversas: o
 * servidor aparece aqui depois de a primeira conversa do projeto o encontrar. O do Bayeux nunca desliga.
 */
export function McpsPadrao({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [mcps, setMcps] = useState<McpsProjeto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    cliente
      ?.obterMcps(projetoId)
      .then(setMcps)
      .catch(() => setMcps(null));
  }, [cliente, projetoId]);

  if (!mcps) return null;
  const ligados = mcps.padrao ?? mcps.conjuntoPadrao?.mcps ?? mcps.vistos;
  const definir = (novos: string[] | null) => {
    if (!cliente) return;
    setErro(null);
    cliente
      .mudarMcpsPadrao(projetoId, novos)
      .then(setMcps)
      .catch((e: unknown) =>
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar.'),
      );
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Servidores MCP padrão">
      <h2 className="text-[13px] font-medium text-texto">Servidores MCP padrão</h2>
      {mcps.vistos.length === 0 ? (
        <p className="text-[13px] text-texto-2">
          Nenhum servidor visto ainda. Eles aparecem aqui depois da primeira conversa com o agente.
        </p>
      ) : (
        <>
          <ListaMcps
            titulo="Ligados nas tarefas"
            visiveis={mcps.vistos}
            ligados={ligados}
            aoMudar={definir}
            gerenciar
            abertaNoInicio
          />
          <p className="text-[12px] text-texto-2">
            Ligados nas tarefas novas. Cada tarefa pode mudar os seus. Servidores desligados não
            ocupam contexto. O do Bayeux fica sempre ligado.{' '}
            {mcps.padrao === null
              ? mcps.conjuntoPadrao
                ? `Seguindo o conjunto padrão "${mcps.conjuntoPadrao.nome}".`
                : 'Todos ligados (sem lista própria nem conjunto padrão).'
              : ''}
            {mcps.padrao !== null && (
              <button
                type="button"
                className="underline hover:text-texto"
                onClick={() => definir(null)}
              >
                {mcps.conjuntoPadrao
                  ? `Seguir o conjunto padrão "${mcps.conjuntoPadrao.nome}"`
                  : 'Voltar a ligar todos'}
              </button>
            )}
          </p>
        </>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </section>
  );
}
