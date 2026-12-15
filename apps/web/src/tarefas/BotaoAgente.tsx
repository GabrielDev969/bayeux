'use client';

import { tarefaDeAcompanhamento, type Tarefa } from '@bayeux/core';
import { MessageSquare, Play } from 'lucide-react';
import { useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { useConfirmarInicio } from '@/limites/useConfirmarInicio';

/**
 * "Iniciar com agente" numa tarefa sem conversa (a raiz, que só acompanha as sub-issues, mostra um texto no lugar); "Abrir conversa" quando o agente já trabalhou nela
 * (abre a aba do agente e o chat no painel da direita).
 */
export function BotaoAgente({
  projetoId,
  tarefa,
  aoErro,
}: {
  projetoId: string;
  tarefa: Tarefa;
  aoErro: (m: string | null) => void;
}) {
  const { sessoes, iniciarAgente, abrirAgente } = useApp();
  const [ocupado, setOcupado] = useState(false);
  const { confirmar, dialogo } = useConfirmarInicio();
  const temConversa = sessoes.some((s) => s.sessao.tarefaId === tarefa.id);

  if (temConversa) {
    return (
      <Botao
        tamanho="pequeno"
        onClick={() => void abrirAgente({ projetoId, tarefaId: tarefa.id }, tarefa)}
      >
        <MessageSquare strokeWidth={1.5} />
        Abrir conversa
      </Botao>
    );
  }
  if (tarefaDeAcompanhamento(tarefa)) {
    return (
      <span className="text-[12px] text-texto-2" data-testid="raiz-sem-agente">
        Tarefa raiz: os agentes trabalham nas sub-issues.
      </span>
    );
  }
  return (
    <>
      {dialogo}
      <Botao
        tamanho="pequeno"
        variante="primaria"
        disabled={ocupado}
        onClick={async () => {
          setOcupado(true);
          aoErro(null);
          try {
            if (!(await confirmar(projetoId, tarefa.id))) return;
            await iniciarAgente(projetoId, tarefa.id);
          } catch (e) {
            aoErro(e instanceof ErroDaemon ? e.message : 'Não foi possível iniciar o agente.');
          } finally {
            setOcupado(false);
          }
        }}
      >
        <Play strokeWidth={1.5} />
        {ocupado ? 'Iniciando…' : 'Iniciar com agente'}
      </Botao>
    </>
  );
}
