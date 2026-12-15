'use client';

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  STATUS_TAREFA,
  type Evento,
  type ResumoOrquestracao,
  type StatusTarefa,
  type Tarefa,
} from '@bayeux/core';
import {
  ArrowUp,
  Download,
  GripVertical,
  ListTodo,
  MessageSquare,
  MoreHorizontal,
  Play,
  Plus,
  Undo2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { PontoStatus, ROTULO_STATUS } from '@/componentes/PontoStatus';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { contaDaTarefa, noEspaco } from '@/estado/contas';
import { cn } from '@/lib/utils';
import { ImportarIssues } from '@/git/ImportarIssues';
import { FUNDO_STATUS } from './EtiquetaStatus';
import { MenuStatus, type AcaoMenu } from './MenuStatus';
import { agruparPorStatus, moverTarefa, juntarTarefa } from './quadro';
import { juntarResumo, linhaDaEquipe, resumoDe } from './equipe';
import { Carregando } from '@/componentes/Carregando';

function Cartao({
  tarefa,
  equipe,
  aoAbrir,
  aoMover,
  acoes,
  fantasma = false,
}: {
  tarefa: Tarefa;
  equipe?: ResumoOrquestracao | undefined;
  aoAbrir?: () => void;
  aoMover?: (status: StatusTarefa) => void;
  acoes?: AcaoMenu[];
  fantasma?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: tarefa.id,
    disabled: fantasma,
  });
  return (
    <article
      ref={fantasma ? undefined : setNodeRef}
      style={fantasma ? undefined : { transform: CSS.Translate.toString(transform) }}
      aria-label={`${tarefa.codigo} ${tarefa.titulo}`}
      className={cn(
        'group flex items-start gap-1 rounded-lg border border-borda bg-superficie p-2 text-[13px] text-texto',
        isDragging && 'opacity-40',
        fantasma && 'shadow-lg',
      )}
    >
      <button
        type="button"
        aria-label={`Arrastar ${tarefa.codigo}`}
        className="mt-0.5 cursor-grab rounded p-0.5 text-texto-2 hover:bg-superficie-2 hover:text-texto active:cursor-grabbing"
        {...listeners}
        {...attributes}
      >
        <GripVertical size={14} strokeWidth={1.5} />
      </button>
      <button type="button" onClick={aoAbrir} className="min-w-0 flex-1 text-left">
        <span className="block font-mono text-[11px] text-texto-2">{tarefa.codigo}</span>
        <span className="line-clamp-2 font-medium">{tarefa.titulo}</span>
        <span className="mt-1 block text-[11px] text-texto-2">
          {ROTULO_TIPO_TAREFA[tarefa.tipo]} · {ROTULO_COMPLEXIDADE[tarefa.complexidade]}
        </span>
        {equipe && (
          <span
            className="mt-1 flex items-center gap-1 text-[11px] text-texto-2"
            data-testid="linha-equipe"
          >
            <Users size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />
            <span className="truncate">{linhaDaEquipe(equipe)}</span>
          </span>
        )}
        {(tarefa.urgente || (equipe && (equipe.retornos > 0 || equipe.degrau > 0))) && (
          <span className="mt-1 flex flex-wrap gap-1 text-[10px]">
            {tarefa.urgente && (
              <span className="rounded border border-borda px-1 text-texto">urgente</span>
            )}
            {equipe && equipe.retornos > 0 && (
              <span
                className="flex items-center gap-0.5 rounded border border-borda px-1 text-texto-2"
                title={`${equipe.retornos} retorno(s) para a execução`}
              >
                <Undo2 size={10} strokeWidth={1.5} aria-hidden />
                {equipe.retornos}
              </span>
            )}
            {equipe && equipe.degrau > 0 && (
              <span
                className="flex items-center gap-0.5 rounded border border-borda px-1 text-texto-2"
                title={`Escalada: ${equipe.degrau} degrau(s) acima do agente`}
              >
                <ArrowUp size={10} strokeWidth={1.5} aria-hidden />
                {equipe.degrau}
              </span>
            )}
          </span>
        )}
      </button>
      {aoMover && (
        <MenuStatus atual={tarefa.status} aoEscolher={aoMover} acoes={acoes}>
          <button
            type="button"
            aria-label={`Mover ${tarefa.codigo}`}
            className="rounded p-0.5 text-texto-2 opacity-0 group-hover:opacity-100 hover:bg-superficie-2 hover:text-texto focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal size={14} strokeWidth={1.5} />
          </button>
        </MenuStatus>
      )}
    </article>
  );
}

function Coluna({
  status,
  children,
  total,
}: {
  status: StatusTarefa;
  children: React.ReactNode;
  total: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      aria-label={ROTULO_STATUS[status]}
      className={cn(
        'flex w-60 shrink-0 flex-col rounded-lg border border-borda bg-superficie-2 transicao transition-colors',
        isOver && FUNDO_STATUS[status],
      )}
    >
      <h2 className="flex items-center gap-2 px-3 py-2 text-[12px] font-medium text-texto">
        <PontoStatus status={status} />
        {ROTULO_STATUS[status]}
        <span className="ml-auto text-texto-2">{total}</span>
      </h2>
      <div className="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-1.5">
        {children}
      </div>
    </section>
  );
}

/** Página "Tarefas": quadro Kanban com as cores de status; o status muda à mão (arrastar ou "Mover para…"). */
export function Kanban({ projetoId, importar = false }: { projetoId: string; importar?: boolean }) {
  const {
    cliente,
    projetos,
    ir,
    ouvirEventos,
    sessoes,
    iniciarAgente,
    abrirAgente,
    contas,
    espaco,
  } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  const [tarefas, setTarefas] = useState<Tarefa[] | null>(null);
  const [equipes, setEquipes] = useState<ResumoOrquestracao[]>([]);
  const [arrastando, setArrastando] = useState<Tarefa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [importando, setImportando] = useState(importar);
  useEffect(() => {
    if (importar) setImportando(true);
  }, [importar]);
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      const [lista, resumos] = await Promise.all([
        cliente.listarTarefas(projetoId),
        cliente.listarOrquestracoes(projetoId).catch(() => []),
      ]);
      setEquipes(resumos);
      setTarefas(lista);
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível carregar as tarefas.');
    }
  }, [cliente, projetoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (
          (evento.tipo === 'tarefa.criada' || evento.tipo === 'tarefa.atualizada') &&
          evento.projetoId === projetoId
        ) {
          setTarefas((lista) => (lista ? juntarTarefa(lista, evento.tarefa) : lista));
        }
        if (evento.tipo === 'orquestracao.atualizada' && evento.projetoId === projetoId) {
          setEquipes((lista) => juntarResumo(lista, resumoDe(evento.orquestracao)));
        }
      }),
    [ouvirEventos, projetoId],
  );

  async function mover(id: string, status: StatusTarefa) {
    if (!cliente || !tarefas) return;
    const antes = tarefas;
    const depois = moverTarefa(tarefas, id, status);
    if (depois === tarefas) return;
    setTarefas(depois);
    setErro(null);
    try {
      const { tarefa } = await cliente.mudarStatusTarefa(projetoId, id, status);
      setTarefas((lista) => (lista ? juntarTarefa(lista, tarefa) : lista));
    } catch (e) {
      setTarefas(antes);
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mudar o status.');
    }
  }

  const aoSoltar = ({ active, over }: DragEndEvent) => {
    setArrastando(null);
    if (over) void mover(String(active.id), over.id as StatusTarefa);
  };

  const codigo = (id: unknown) => tarefas?.find((t) => t.id === id)?.codigo ?? 'tarefa';
  const coluna = (id: unknown) =>
    typeof id === 'string' && id in ROTULO_STATUS ? ROTULO_STATUS[id as StatusTarefa] : '';
  const anuncios: Announcements = {
    onDragStart: ({ active }) => `Movendo ${codigo(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${codigo(active.id)} sobre ${coluna(over.id)}.`
        : `${codigo(active.id)} fora das colunas.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${codigo(active.id)} movida para ${coluna(over.id)}.`
        : `${codigo(active.id)} não foi movida.`,
    onDragCancel: ({ active }) => `Movimento de ${codigo(active.id)} cancelado.`,
  };

  const novaTarefa = () => ir({ tipo: 'nova-tarefa' });

  const acoesDoCartao = (t: Tarefa): AcaoMenu[] => {
    const alvo = { projetoId, tarefaId: t.id };
    if (sessoes.some((s) => s.sessao.tarefaId === t.id)) {
      return [
        {
          rotulo: 'Abrir conversa',
          icone: <MessageSquare strokeWidth={1.5} />,
          aoEscolher: () => void abrirAgente(alvo, t),
        },
      ];
    }
    return [
      {
        rotulo: 'Iniciar com agente',
        icone: <Play strokeWidth={1.5} />,
        aoEscolher: () =>
          void iniciarAgente(projetoId, t.id).catch((e: unknown) =>
            setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível iniciar o agente.'),
          ),
      },
    ];
  };
  const noEspacoAtual = (t: Tarefa) =>
    !projeto || noEspaco(contaDaTarefa(t, projeto, contas), espaco);
  const grupos = agruparPorStatus((tarefas ?? []).filter(noEspacoAtual));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-borda px-4 py-2">
        <h1 className="truncate text-sm font-semibold text-texto">
          Tarefas{projeto ? ` · ${projeto.nome}` : ''}
        </h1>
        <div className="flex-1" />
        <Botao tamanho="pequeno" variante="secundaria" onClick={() => setImportando(true)}>
          <Download strokeWidth={1.5} />
          Importar do GitHub
        </Botao>
        <ImportarIssues
          projetoId={projetoId}
          aberto={importando}
          mudarAberto={setImportando}
          aoImportar={() => void carregar()}
        />
        <Botao tamanho="pequeno" variante="primaria" onClick={novaTarefa}>
          <Plus strokeWidth={1.5} />
          Nova tarefa
        </Botao>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {!tarefas ? (
        <Carregando />
      ) : tarefas.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <ListTodo size={28} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-md text-texto-2">
            Nenhuma tarefa ainda. Descreva um pedido e o Bayeux monta o prompt com as notas e os
            arquivos certos.
          </p>
          <Botao variante="primaria" onClick={novaTarefa}>
            Nova tarefa
          </Botao>
        </div>
      ) : (
        <DndContext
          sensors={sensores}
          accessibility={{ announcements: anuncios }}
          onDragStart={({ active }) =>
            setArrastando(tarefas.find((t) => t.id === active.id) ?? null)
          }
          onDragCancel={() => setArrastando(null)}
          onDragEnd={aoSoltar}
        >
          <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto p-3">
            {STATUS_TAREFA.map((status) => (
              <Coluna key={status} status={status} total={grupos[status].length}>
                {grupos[status].map((t) => (
                  <Cartao
                    key={t.id}
                    tarefa={t}
                    equipe={equipes.find((o) => o.tarefaId === t.id)}
                    aoAbrir={() => ir({ tipo: 'tarefa', tarefaId: t.id })}
                    aoMover={(s) => void mover(t.id, s)}
                    acoes={acoesDoCartao(t)}
                  />
                ))}
              </Coluna>
            ))}
          </div>
          <DragOverlay>
            {arrastando && (
              <Cartao
                tarefa={arrastando}
                equipe={equipes.find((o) => o.tarefaId === arrastando.id)}
                fantasma
              />
            )}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}
