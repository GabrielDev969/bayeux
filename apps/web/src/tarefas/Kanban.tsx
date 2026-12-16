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
  PAPEL_DO_STATUS,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  tarefaDeAcompanhamento,
  type Coluna as ColunaQuadro,
  type Evento,
  type QuadroBoard,
  type ResumoOrquestracao,
  type Tarefa,
} from '@bayeux/core';
import {
  CalendarDays,
  Download,
  GripVertical,
  ListTodo,
  MessageSquare,
  MoreHorizontal,
  Play,
  Plus,
  Send,
  Settings2,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { AvisoIssuesNovas } from '@/quadros/AvisoIssuesNovas';
import { ROTULO_STATUS } from '@/componentes/PontoStatus';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { contaDaTarefa, noEspaco } from '@/estado/contas';
import { cn } from '@/lib/utils';
import { ImportarIssues } from '@/git/ImportarIssues';
import { FUNDO_STATUS } from './EtiquetaStatus';
import { MenuColuna, PontoColuna, type AcaoMenu } from './MenuStatus';
import {
  agruparPorColuna,
  colunasDiferentes,
  colunasOrdenadas,
  envioPendente,
  estadoDiverge,
  guardarQuadro,
  juntarTarefa,
  lerQuadroGuardado,
  linhaNoQuadro,
  moverParaColuna,
  quadroInicial,
  soLeitura,
  tarefasDoQuadro,
} from './quadro';
import { diaMes, labelsDoCartao } from './campos';
import { linhaDaRaiz, linhaDasFilhas } from './subissues';
import { SeletorQuadro } from './SeletorQuadro';
import { EnviarAoGithub } from './EnviarAoGithub';
import { useQuadros } from '@/quadros/useQuadros';
import { juntarResumo, linhaDaEquipe, resumoDe } from './equipe';
import { Carregando } from '@/componentes/Carregando';

/** Selo pequeno com o fundo do status a 15% e o texto em `--texto`. */
function Selo({
  status,
  children,
  titulo,
}: {
  status: Tarefa['status'];
  children: React.ReactNode;
  titulo?: string;
}) {
  return (
    <span className={cn('rounded px-1 text-texto', FUNDO_STATUS[status])} title={titulo}>
      {children}
    </span>
  );
}

/**
 * Altura fixa do cartão: título (2 linhas), metadados e campos+labels. O app não tem opção de densidade; quando tiver,
 * esta constante vira um mapa por densidade.
 */
export const ALTURA_CARTAO = 'h-24';

/** Todos os detalhes do cartão, para o `title` (o que não cabe nas três linhas). */
export function detalhesDoCartao(
  tarefa: Tarefa,
  quadro: Pick<QuadroBoard, 'id' | 'colunas'>,
  equipe?: ResumoOrquestracao,
): string {
  const { campos } = tarefa;
  const subissues = tarefaDeAcompanhamento(tarefa)
    ? linhaDasFilhas(tarefa.filhas)
    : linhaDaRaiz(tarefa.raiz);
  return [
    `${tarefa.codigo} ${tarefa.titulo}`,
    [
      ROTULO_TIPO_TAREFA[tarefa.tipo],
      tarefaDeAcompanhamento(tarefa) ? null : ROTULO_COMPLEXIDADE[tarefa.complexidade],
      subissues,
    ]
      .filter(Boolean)
      .join(' · '),
    tarefa.repositorios.length > 0 ? `Repositórios: ${tarefa.repositorios.join(' · ')}` : null,
    colunasDiferentes(linhaNoQuadro(tarefa, quadro.id), quadro),
    [
      campos.prioridade ? `Prioridade: ${campos.prioridade}` : null,
      campos.tamanho ? `Tamanho: ${campos.tamanho}` : null,
      campos.pontos !== null ? `${campos.pontos} pts` : null,
      campos.entrega ? `Entrega: ${diaMes(campos.entrega)}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    campos.labels.length > 0 ? `Labels: ${campos.labels.join(', ')}` : null,
    tarefa.urgente ? 'Urgente' : null,
    equipe ? `Equipe: ${linhaDaEquipe(equipe)}` : null,
    equipe && equipe.retornos > 0 ? `${equipe.retornos} retorno(s) para a execução` : null,
    equipe && equipe.degrau > 0 ? `Escalada: ${equipe.degrau} degrau(s) acima do agente` : null,
    tarefa.avisoBoard ? `Aviso do board: ${tarefa.avisoBoard}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function Cartao({
  tarefa,
  quadro,
  coluna,
  equipe,
  aoAbrir,
  aoMover,
  acoes,
  fantasma = false,
  travado = false,
}: {
  tarefa: Tarefa;
  quadro: QuadroBoard;
  coluna: ColunaQuadro | undefined;
  equipe?: ResumoOrquestracao | undefined;
  aoAbrir?: () => void;
  aoMover?: (colunaId: string) => void;
  acoes?: AcaoMenu[];
  fantasma?: boolean;
  /** Board em que o Bayeux não escreve: sem arrastar. */
  travado?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: tarefa.id,
    disabled: fantasma || travado,
  });
  const { campos } = tarefa;
  const labels = labelsDoCartao(campos.labels);
  const diverge = coluna ? estadoDiverge(tarefa, coluna) : false;
  const etapa = !diverge && PAPEL_DO_STATUS[tarefa.status] === 'trabalhando';
  const subissues = tarefaDeAcompanhamento(tarefa)
    ? linhaDasFilhas(tarefa.filhas)
    : linhaDaRaiz(tarefa.raiz);
  // A raiz não roda agente: troca a complexidade pelas sub-issues.
  const linhaTipo = [
    ROTULO_TIPO_TAREFA[tarefa.tipo],
    tarefaDeAcompanhamento(tarefa) ? null : ROTULO_COMPLEXIDADE[tarefa.complexidade],
    subissues,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <article
      ref={fantasma ? undefined : setNodeRef}
      style={fantasma ? undefined : { transform: CSS.Translate.toString(transform) }}
      aria-label={`${tarefa.codigo} ${tarefa.titulo}`}
      title={detalhesDoCartao(tarefa, quadro, equipe)}
      className={cn(
        'group flex items-start gap-1 overflow-hidden rounded-lg border border-borda bg-superficie p-2 text-[13px] text-texto',
        ALTURA_CARTAO,
        isDragging && 'opacity-40',
        fantasma && 'shadow-lg',
      )}
    >
      {!travado && (
        <button
          type="button"
          aria-label={`Arrastar ${tarefa.codigo}`}
          className="mt-0.5 cursor-grab rounded p-0.5 text-texto-2 hover:bg-superficie-2 hover:text-texto active:cursor-grabbing"
          {...listeners}
          {...attributes}
        >
          <GripVertical size={14} strokeWidth={1.5} />
        </button>
      )}
      <button
        type="button"
        onClick={aoAbrir}
        aria-label={`${tarefa.codigo} ${tarefa.titulo}`}
        className="flex h-full min-w-0 flex-1 flex-col gap-1 text-left"
      >
        <span
          data-testid="cartao-titulo"
          className="line-clamp-2 min-h-9 shrink-0 font-medium leading-[18px]"
        >
          {tarefa.titulo}
        </span>
        <span
          data-testid="cartao-meta"
          className="flex h-4 shrink-0 items-center gap-1 overflow-hidden text-[11px] text-texto-2"
        >
          <span className="shrink-0 font-mono">{tarefa.codigo}</span>
          {tarefa.avisoBoard && (
            <span
              role="img"
              aria-label={`Aviso do board: ${tarefa.avisoBoard}`}
              className="shrink-0 text-texto"
            >
              <TriangleAlert size={12} strokeWidth={1.5} aria-hidden />
            </span>
          )}
          <span className="min-w-0 truncate">
            {[linhaTipo, tarefa.repositorios.join(' · ')].filter(Boolean).join(' · ')}
          </span>
          {(diverge || etapa) && (
            <span className="ml-auto shrink-0 text-[10px]" data-testid="selo-estado">
              <Selo status={tarefa.status}>
                {diverge ? `Agente: ${ROTULO_STATUS[tarefa.status]}` : ROTULO_STATUS[tarefa.status]}
              </Selo>
            </span>
          )}
        </span>
        {/* Sempre presente, mesmo vazia: o cartão não colapsa. */}
        <span
          data-testid="cartao-campos"
          className="flex h-4 shrink-0 items-center gap-x-2 overflow-hidden text-[11px] text-texto-2"
        >
          {campos.prioridade && <span title="Prioridade">{campos.prioridade}</span>}
          {campos.tamanho && <span title="Tamanho">{campos.tamanho}</span>}
          {campos.pontos !== null && <span title="Pontos">{campos.pontos} pts</span>}
          {campos.entrega && (
            <span
              className="flex items-center gap-0.5"
              title={`Entrega: ${diaMes(campos.entrega)}`}
            >
              <CalendarDays size={11} strokeWidth={1.5} aria-hidden />
              {diaMes(campos.entrega)}
            </span>
          )}
          {tarefa.urgente && (
            <span className="rounded border border-borda px-1 text-[10px] leading-none text-texto">urgente</span>
          )}
          {labels.visiveis.map((l) => (
            <span
              key={l}
              data-testid="cartao-label"
              className="max-w-16 truncate rounded border border-borda px-1 text-[10px] leading-none text-texto"
            >
              {l}
            </span>
          ))}
          {labels.mais > 0 && (
            <span className="text-[10px] text-texto-2" title={campos.labels.slice(2).join(', ')}>
              +{labels.mais}
            </span>
          )}
        </span>
      </button>
      {aoMover && (
        <MenuColuna quadro={quadro} atual={coluna?.id ?? null} aoEscolher={aoMover} acoes={acoes}>
          <button
            type="button"
            aria-label={`Mover ${tarefa.codigo}`}
            className="rounded p-0.5 text-texto-2 opacity-0 group-hover:opacity-100 hover:bg-superficie-2 hover:text-texto focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal size={14} strokeWidth={1.5} />
          </button>
        </MenuColuna>
      )}
    </article>
  );
}

function Coluna({
  coluna,
  children,
  total,
}: {
  coluna: ColunaQuadro;
  children: React.ReactNode;
  total: number;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: coluna.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={coluna.nome}
      className={cn(
        'flex w-60 shrink-0 flex-col rounded-lg border border-borda bg-superficie-2 transicao transition-colors',
        isOver && FUNDO_STATUS[coluna.cor],
      )}
    >
      <h2 className="flex items-center gap-2 px-3 py-2 text-[12px] font-medium text-texto">
        <PontoColuna cor={coluna.cor} />
        <span className="truncate">{coluna.nome}</span>
        <span className="ml-auto text-texto-2">{total}</span>
      </h2>
      <div className="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-1.5">
        {children}
      </div>
    </section>
  );
}

const INTERVALO_SINCRONIZAR_MS = 15_000;

/**
 * Página "Tarefas": o quadro escolhido ("Só no Bayeux" ou um board do GitHub) com as colunas do projeto; a tarefa
 * muda de coluna à mão (arrastar ou "Mover para…"), e com board ela muda lá também.
 */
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
  const { quadros } = useQuadros(projetoId);
  const [quadroId, setQuadroId] = useState<string | null>(() => lerQuadroGuardado(projetoId));
  const [tarefas, setTarefas] = useState<Tarefa[] | null>(null);
  const [equipes, setEquipes] = useState<ResumoOrquestracao[]>([]);
  const [arrastando, setArrastando] = useState<Tarefa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [importando, setImportando] = useState(importar);
  const [enviando, setEnviando] = useState<string | null>(null);
  useEffect(() => {
    if (importar) setImportando(true);
  }, [importar]);
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const quadro = quadros ? quadroInicial(quadros, quadroId) : null;
  const leitura = quadro ? soLeitura(quadro) : null;
  const temBoard = !!quadros?.some((q) => q.tipo === 'github');
  const boardLink =
    (quadro?.tipo === 'github' ? quadro : quadros?.find((q) => q.tipo === 'github'))?.project ??
    null;

  const escolherQuadro = (id: string) => {
    setQuadroId(id);
    guardarQuadro(projetoId, id);
  };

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
        // Mudança vinda do board: traz a tarefa como ficou (coluna e campos).
        if (evento.tipo === 'tarefa.board' && evento.projetoId === projetoId && cliente) {
          void cliente
            .obterTarefa(projetoId, evento.tarefaId)
            .then(({ tarefa }) =>
              setTarefas((lista) => (lista ? juntarTarefa(lista, tarefa) : lista)),
            )
            .catch(() => undefined);
        }
        if (evento.tipo === 'orquestracao.atualizada' && evento.projetoId === projetoId) {
          setEquipes((lista) => juntarResumo(lista, resumoDe(evento.orquestracao)));
        }
      }),
    [ouvirEventos, projetoId, cliente],
  );

  // Ao voltar para a janela, lê o board agora (além do polling de 60 s do daemon), no máximo a cada 15 s.
  const ultimaSincronizacao = useRef(0);
  useEffect(() => {
    if (!cliente || !temBoard) return;
    const aoFocar = () => {
      const agora = Date.now();
      if (agora - ultimaSincronizacao.current < INTERVALO_SINCRONIZAR_MS) return;
      ultimaSincronizacao.current = agora;
      void cliente.sincronizarBoard(projetoId).catch(() => undefined);
    };
    window.addEventListener('focus', aoFocar);
    return () => window.removeEventListener('focus', aoFocar);
  }, [cliente, projetoId, temBoard]);

  async function mover(id: string, colunaId: string) {
    if (!cliente || !tarefas || !quadro) return;
    const antes = tarefas.find((t) => t.id === id);
    const depois = moverParaColuna(tarefas, id, quadro.id, colunaId);
    if (depois === tarefas) return;
    setTarefas(depois);
    setErro(null);
    try {
      const { tarefa } = await cliente.moverTarefaDeColuna(projetoId, id, quadro.id, colunaId);
      setTarefas((lista) => (lista ? juntarTarefa(lista, tarefa) : lista));
    } catch (e) {
      // Desfaz só a tarefa movida: as outras podem ter mudado por eventos no meio.
      if (antes) setTarefas((lista) => (lista ? juntarTarefa(lista, antes) : lista));
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mover a tarefa.');
    }
  }

  const aoSoltar = ({ active, over }: DragEndEvent) => {
    setArrastando(null);
    if (over) void mover(String(active.id), String(over.id));
  };

  const codigo = (id: unknown) => tarefas?.find((t) => t.id === id)?.codigo ?? 'tarefa';
  const nomeColuna = (id: unknown) => quadro?.colunas.find((c) => c.id === id)?.nome ?? '';
  const anuncios: Announcements = {
    onDragStart: ({ active }) => `Movendo ${codigo(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${codigo(active.id)} sobre ${nomeColuna(over.id)}.`
        : `${codigo(active.id)} fora das colunas.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${codigo(active.id)} movida para ${nomeColuna(over.id)}.`
        : `${codigo(active.id)} não foi movida.`,
    onDragCancel: ({ active }) => `Movimento de ${codigo(active.id)} cancelado.`,
  };

  const novaTarefa = () => ir({ tipo: 'nova-tarefa' });
  const irParaBoard = () =>
    ir({ tipo: projeto?.tipo === 'workspace' ? 'workspace' : 'projeto', secao: 'board' });

  const acoesDoCartao = (t: Tarefa): AcaoMenu[] => {
    const alvo = { projetoId, tarefaId: t.id };
    const acoes: AcaoMenu[] = sessoes.some((s) => s.sessao.tarefaId === t.id)
      ? [
          {
            rotulo: 'Abrir conversa',
            icone: <MessageSquare strokeWidth={1.5} />,
            aoEscolher: () => void abrirAgente(alvo, t),
          },
        ]
      : tarefaDeAcompanhamento(t)
        ? []
        : [
          {
            rotulo: 'Iniciar com agente',
            icone: <Play strokeWidth={1.5} />,
            aoEscolher: () =>
              void iniciarAgente(projetoId, t.id).catch((e: unknown) =>
                setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível iniciar o agente.'),
              ),
          },
        ];
    const pendente = quadros ? envioPendente(t, quadros) : null;
    if (pendente) {
      acoes.push({
        rotulo: pendente === 'enviar' ? 'Enviar ao GitHub' : 'Concluir envio ao GitHub',
        icone: <Send strokeWidth={1.5} />,
        aoEscolher: () => setEnviando(t.id),
      });
    }
    return acoes;
  };
  const noEspacoAtual = (t: Tarefa) =>
    !projeto || noEspaco(contaDaTarefa(t, projeto, contas), espaco);
  const visiveis =
    quadro && quadros
      ? tarefasDoQuadro((tarefas ?? []).filter(noEspacoAtual), quadro, quadros)
      : [];
  const grupos = quadro ? agruparPorColuna(visiveis, quadro) : {};
  const colunaDe = (t: Tarefa) =>
    quadro?.colunas.find(
      (c) => c.id === Object.entries(grupos).find(([, ts]) => ts.includes(t))?.[0],
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-borda px-4 py-2">
        <h1 className="truncate text-sm font-semibold text-texto">
          Tarefas{projeto ? ` · ${projeto.nome}` : ''}
        </h1>
        {quadros && (
          <SeletorQuadro quadros={quadros} valor={quadro?.id ?? null} aoEscolher={escolherQuadro} />
        )}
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
          board={temBoard}
          boardLink={boardLink}
        />
        <Botao tamanho="pequeno" variante="primaria" onClick={novaTarefa}>
          <Plus strokeWidth={1.5} />
          Nova tarefa
        </Botao>
      </div>

      {leitura === 'sem-configurar' && (
        <div className="px-4 pt-3">
          <Aviso>
            <span className="flex flex-wrap items-center gap-2">
              <span className="flex-1">
                Board sem configurar: dá para ver e importar, mas nada é escrito no GitHub e os
                cartões não se movem por aqui até você confirmar os papéis das colunas.
              </span>
              <Botao tamanho="pequeno" onClick={irParaBoard}>
                <Settings2 strokeWidth={1.5} />
                Configurar o board
              </Botao>
            </span>
          </Aviso>
        </div>
      )}

      {leitura && leitura !== 'sem-configurar' && (
        <div className="px-4 pt-3">
          <Aviso>{leitura}</Aviso>
        </div>
      )}

      {quadro?.tipo === 'github' && (
        <div className="px-4 pt-3 empty:hidden">
          <AvisoIssuesNovas projetoId={projetoId} quadro={quadro} aoImportar={() => void carregar()} />
        </div>
      )}

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {!tarefas || !quadros ? (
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
      ) : !quadro ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-texto-2">
          Não foi possível carregar as colunas do projeto.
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
            {colunasOrdenadas(quadro).map((coluna) => (
              <Coluna key={coluna.id} coluna={coluna} total={grupos[coluna.id]?.length ?? 0}>
                {(grupos[coluna.id] ?? []).map((t) => (
                  <Cartao
                    key={t.id}
                    tarefa={t}
                    quadro={quadro}
                    coluna={coluna}
                    equipe={equipes.find((o) => o.tarefaId === t.id)}
                    aoAbrir={() => ir({ tipo: 'tarefa', tarefaId: t.id })}
                    aoMover={(c) => void mover(t.id, c)}
                    acoes={acoesDoCartao(t)}
                    travado={!!leitura}
                  />
                ))}
              </Coluna>
            ))}
          </div>
          <DragOverlay>
            {arrastando && (
              <Cartao
                tarefa={arrastando}
                quadro={quadro}
                coluna={colunaDe(arrastando)}
                equipe={equipes.find((o) => o.tarefaId === arrastando.id)}
                fantasma
              />
            )}
          </DragOverlay>
        </DndContext>
      )}

      {enviando && (
        <EnviarAoGithub
          projetoId={projetoId}
          tarefaId={enviando}
          quadroId={
            tarefas?.find((t) => t.id === enviando)?.issues.find((i) => i.quadroId)?.quadroId ??
            (quadro?.tipo === 'github' ? quadro.id : null)
          }
          ligadas={tarefas?.find((t) => t.id === enviando)?.issues ?? []}
          aberto
          mudarAberto={(v) => !v && setEnviando(null)}
          aoEnviar={(d) => setTarefas((lista) => (lista ? juntarTarefa(lista, d.tarefa) : lista))}
        />
      )}
    </div>
  );
}
