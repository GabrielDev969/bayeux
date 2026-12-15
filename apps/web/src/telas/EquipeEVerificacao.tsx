'use client';

import {
  AGENTE_UNICO,
  ID_EQUIPE_PADRAO,
  type EquipeDoProjeto,
} from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { GerenciarEquipes } from '@/equipes/GerenciarEquipes';
import { useApp } from '@/estado/AppContexto';
import { EditorVerificacao } from './EditorVerificacao';
import { Carregando } from '@/componentes/Carregando';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * Cartão "Equipe e verificação" da tela do projeto (v0.10): a equipe padrão das tarefas e os comandos da
 * verificação determinística, que só rodam depois de confirmados aqui (sem shell, no worktree da tarefa).
 */
export function EquipeEVerificacao({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [equipes, setEquipes] = useState<EquipeDoProjeto | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente
      .equipeDoProjeto(projetoId)
      .then((e) => ativo && setEquipes(e))
      .catch((e: unknown) => ativo && setErro(mensagem(e, 'Não foi possível carregar a equipe.')));
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId]);

  async function mudarPadrao(valor: string) {
    if (!cliente) return;
    setErro(null);
    try {
      setEquipes(
        await cliente.mudarEquipePadrao(projetoId, valor === ID_EQUIPE_PADRAO ? null : valor),
      );
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível trocar a equipe padrão.'));
    }
  }

  if (!equipes) {
    return (
      <section className="flex flex-col gap-2" aria-label="Equipe e verificação">
        <h2 className="text-[13px] font-medium text-texto">Equipe e verificação</h2>
        {erro ? <Aviso>{erro}</Aviso> : <Carregando tamanho="bloco" />}
      </section>
    );
  }

  const padrao = equipes.padrao ?? ID_EQUIPE_PADRAO;

  return (
    <section className="flex flex-col gap-3" aria-label="Equipe e verificação">
      <h2 className="text-[13px] font-medium text-texto">Equipe e verificação</h2>
      {erro && <Aviso>{erro}</Aviso>}

      <div className="flex flex-col gap-1">
        <label className="flex flex-wrap items-center gap-2 text-[13px] text-texto">
          Equipe padrão das tarefas
          <select
            aria-label="Equipe padrão das tarefas"
            value={padrao}
            onChange={(e) => void mudarPadrao(e.target.value)}
            className="h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto"
          >
            <option value={ID_EQUIPE_PADRAO}>Padrão do Bayeux</option>
            {equipes.equipes
              .filter((x) => x.equipe)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.equipe!.nome}
                </option>
              ))}
            <option value={AGENTE_UNICO}>Agente único</option>
          </select>
        </label>
        <p className="text-xs text-texto-2">
          {padrao === AGENTE_UNICO
            ? 'Um agente faz estudo, execução, revisão e testes numa conversa só.'
            : `Cada etapa é um agente numa conversa própria: ${(padrao === ID_EQUIPE_PADRAO
                ? equipes.embutida
                : (equipes.equipes.find((x) => x.id === padrao)?.equipe ?? equipes.embutida)
              ).etapas
                .map((e) => `${e.nome} (${e.agente})`)
                .join(' → ')}.`}
        </p>
        {equipes.equipes
          .filter((x) => !x.equipe)
          .map((x) => (
            <Aviso key={x.id}>
              .bayeux/equipes/{x.id}.yaml não pode rodar: {x.erros.join(' ')}
            </Aviso>
          ))}
      </div>

      <GerenciarEquipes projetoId={projetoId} equipes={equipes} aoMudarEquipes={setEquipes} />

      <EditorVerificacao projetoId={projetoId} />
    </section>
  );
}
