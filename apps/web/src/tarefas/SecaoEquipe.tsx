'use client';

import {
  AGENTE_UNICO,
  ID_EQUIPE_PADRAO,
  type EquipeDoProjeto,
  type Evento,
  type MensagemQuadro,
  type Orquestracao,
  type Tarefa,
  type TarefaDetalhe,
} from '@bayeux/core';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { useApp } from '@/estado/AppContexto';
import { ROTULO_ESTADO_EQUIPE, custoDaEquipe, linhaDaEquipe, resumoDe } from './equipe';

const titulo = 'mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase';

/**
 * Seção "Equipe" da tela da tarefa (v0.10): a equipe que vai rodar (a do projeto, outra do projeto ou o
 * agente único), urgência, o estado do orquestrador, custo × orçamento e as mensagens entre agentes.
 */
export function SecaoEquipe({
  projetoId,
  tarefa,
  aoAtualizar,
  aoErro,
}: {
  projetoId: string;
  tarefa: Tarefa;
  aoAtualizar: (d: TarefaDetalhe) => void;
  aoErro: (m: string) => void;
}) {
  const { cliente, ouvirEventos } = useApp();
  const [equipes, setEquipes] = useState<EquipeDoProjeto | null>(null);
  const [orq, setOrq] = useState<Orquestracao | null>(null);
  const [mensagens, setMensagens] = useState<MensagemQuadro[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    const [e, o, q] = await Promise.all([
      cliente.equipeDoProjeto(projetoId).catch(() => null),
      cliente.obterOrquestracao(projetoId, tarefa.id).catch(() => null),
      cliente.quadro(projetoId).catch(() => null),
    ]);
    setEquipes(e);
    setOrq(o);
    setMensagens(q?.mensagens.filter((m) => m.tarefaId === tarefa.id) ?? []);
  }, [cliente, projetoId, tarefa.id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((e: Evento) => {
        if (e.tipo === 'orquestracao.atualizada' && e.orquestracao.tarefaId === tarefa.id)
          setOrq(e.orquestracao);
        if (e.tipo === 'quadro.mensagem' && e.mensagem.tarefaId === tarefa.id)
          setMensagens((l) => [...l.filter((m) => m.id !== e.mensagem.id), e.mensagem]);
      }),
    [ouvirEventos, tarefa.id],
  );

  async function mudar(mudanca: { equipe?: string | null; urgente?: boolean }) {
    if (!cliente) return;
    setOcupado(true);
    try {
      aoAtualizar(await cliente.mudarEquipeTarefa(projetoId, tarefa.id, mudanca));
    } catch (e) {
      aoErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mudar a equipe.');
    } finally {
      setOcupado(false);
    }
  }

  const padraoDoProjeto = equipes?.padrao ?? ID_EQUIPE_PADRAO;
  const nomePadrao =
    padraoDoProjeto === AGENTE_UNICO
      ? 'agente único'
      : padraoDoProjeto === ID_EQUIPE_PADRAO
        ? 'padrão do Bayeux'
        : padraoDoProjeto;
  const validas = equipes?.equipes.filter((x) => x.equipe) ?? [];

  return (
    <>
      <h2 className={titulo}>Equipe</h2>
      <label className="flex flex-col gap-1">
        <span className="sr-only">Equipe desta tarefa</span>
        <select
          aria-label="Equipe desta tarefa"
          value={tarefa.equipe ?? ''}
          disabled={ocupado || !!orq}
          onChange={(e) => void mudar({ equipe: e.target.value || null })}
          className="h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto"
          title={orq ? 'A equipe já começou; para trocar, assuma a tarefa.' : undefined}
        >
          <option value="">A do projeto ({nomePadrao})</option>
          {padraoDoProjeto !== ID_EQUIPE_PADRAO && (
            <option value={ID_EQUIPE_PADRAO}>Padrão do Bayeux</option>
          )}
          {validas.map((x) => (
            <option key={x.id} value={x.id}>
              {x.equipe!.nome} (.bayeux/equipes/{x.id}.yaml)
            </option>
          ))}
          <option value={AGENTE_UNICO}>Agente único (um agente faz tudo)</option>
        </select>
      </label>
      <label className="mt-1.5 flex items-center gap-2 text-texto">
        <input
          type="checkbox"
          checked={tarefa.urgente}
          disabled={ocupado}
          onChange={(e) => void mudar({ urgente: e.target.checked })}
        />
        Urgente
        <span className="text-[11px] text-texto-2">(segue perto do limite da conta)</span>
      </label>

      {orq && <ResumoDaEquipe orq={orq} />}

      {mensagens.length > 0 && (
        <>
          <h3 className="mt-3 mb-1 text-[11px] text-texto-2">Mensagens entre agentes</h3>
          <ol className="flex flex-col gap-1.5 text-[12px]" aria-label="Mensagens entre agentes">
            {mensagens.map((m) => (
              <li key={m.id} className="rounded-md border border-borda px-2 py-1">
                <span className="text-texto-2">
                  {m.de} → {m.para}
                </span>
                <p className="text-texto">{m.texto}</p>
                {m.resposta && (
                  <p className="mt-0.5 whitespace-pre-line text-texto-2">↳ {m.resposta}</p>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

/** Estado, etapa de agora, retornos, escalada e gasto: o que o cartão do Kanban deixou só no `title`. */
export function ResumoDaEquipe({ orq }: { orq: Orquestracao }) {
  const { degrau } = resumoDe(orq);
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
      <dt className="text-texto-2">Estado</dt>
      <dd className="text-texto">{ROTULO_ESTADO_EQUIPE[orq.estado]}</dd>
      <dt className="text-texto-2">Agora</dt>
      <dd className="text-texto">{linhaDaEquipe(resumoDe(orq))}</dd>
      <dt className="text-texto-2">Retornos</dt>
      <dd className="text-texto">
        {orq.retornos} de {orq.equipe.maxRetornos}
      </dd>
      {degrau > 0 && (
        <>
          <dt className="text-texto-2">Escalada</dt>
          <dd className="text-texto">{degrau} degrau(s) acima do agente</dd>
        </>
      )}
      <dt className="text-texto-2">Gasto</dt>
      <dd className="text-texto">{custoDaEquipe(orq)}</dd>
    </dl>
  );
}
