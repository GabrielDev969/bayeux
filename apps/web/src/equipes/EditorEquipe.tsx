'use client';

import {
  COMPLEXIDADES,
  ETAPAS,
  MODELOS_EQUIPE,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_ETAPA,
  ROTULO_TIPO_TAREFA,
  TIPOS_ETAPA,
  TIPOS_TAREFA,
  TIPO_DA_ETAPA,
  ehEtapaEmbutida,
  rotuloPadraoDaEtapa,
  type CondicaoEtapa,
  type Equipe,
  type EtapaEquipe,
  type ModeloEquipe,
  type TipoEtapa,
} from '@bayeux/core';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Segmentado } from '@/componentes/ui/segmentado';
import { Editor } from '@/instrucoes/Editor';
import { cn } from '@/lib/utils';
import { destinosDeRetorno, lerEquipe, moverEtapa, novaEtapa, textoDaEquipe } from './modelo';

const AGENTE_DO_TIPO: Record<TipoEtapa, string> = {
  leitura: 'analista',
  escrita: 'dev',
  julgamento: 'revisor',
  teste: 'testador',
};

const campo =
  'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto placeholder:text-texto-2';

interface PropsEditorEquipe {
  texto: string;
  aoMudar: (texto: string) => void;
  /** Agentes que existem (projeto + embutidos); sem a lista, qualquer agente vale (Biblioteca). */
  agentes?: { id: string; papel: string }[];
}

/**
 * Editor da equipe (ajuste da v0.10): formulário com as etapas em ordem (arrastar ou setas) e a aba
 * YAML com o mesmo conteúdo. Valida na hora com as regras do daemon. O formulário regrava o YAML: os
 * comentários do arquivo se perdem ao editar por ele (a tela avisa).
 */
export function EditorEquipe({ texto, aoMudar, agentes }: PropsEditorEquipe) {
  const [aba, setAba] = useState<'formulario' | 'yaml'>('formulario');
  const [aberta, setAberta] = useState<number | null>(null);
  // O CodeMirror só lê o valor inicial: remonta quando o texto muda por fora da aba YAML.
  const emitido = useRef(texto);
  const [versao, setVersao] = useState(0);
  if (texto !== emitido.current) {
    emitido.current = texto;
    setVersao((v) => v + 1);
  }
  const ids = agentes?.map((a) => a.id);
  const leitura = useMemo(() => lerEquipe(texto, ids), [texto, ids?.join(',')]);
  const temComentarios = /(^|\s)#/m.test(texto);

  function mudar(nova: Equipe) {
    const t = textoDaEquipe(nova);
    emitido.current = t;
    aoMudar(t);
  }

  return (
    <div className="flex min-h-0 flex-col gap-2" data-testid="editor-equipe">
      <div className="flex flex-wrap items-center gap-2">
        <Segmentado
          rotulo="Modo de edição da equipe"
          valor={aba}
          aoMudar={(v) => {
            setAba(v);
            setVersao((x) => x + 1);
          }}
          opcoes={[
            { valor: 'formulario', rotulo: 'Formulário' },
            { valor: 'yaml', rotulo: 'YAML' },
          ]}
        />
        <label className="ml-auto flex items-center gap-1.5 text-xs text-texto-2">
          Começar de um modelo
          <select
            aria-label="Começar de um modelo"
            value=""
            onChange={(e) => {
              const m = MODELOS_EQUIPE[e.target.value as ModeloEquipe];
              if (!m) return;
              const nome = leitura.equipe?.nome ?? m.equipe.nome;
              mudar({ ...m.equipe, nome });
            }}
            className={campo}
          >
            <option value="">escolher…</option>
            {Object.entries(MODELOS_EQUIPE).map(([id, m]) => (
              <option key={id} value={id}>
                {m.rotulo}: {m.descricao}
              </option>
            ))}
          </select>
        </label>
      </div>

      {leitura.erros.length > 0 && (
        <Aviso>
          <span data-testid="erros-equipe">
            {leitura.erros.slice(0, 5).map((e) => (
              <span key={e} className="block">
                {e}
              </span>
            ))}
          </span>
        </Aviso>
      )}

      {aba === 'yaml' ? (
        <div className="min-h-[320px] flex-1 overflow-hidden rounded-md border border-borda">
          <Editor
            key={versao}
            valor={texto}
            linguagem="yaml"
            rotulo="YAML da equipe"
            aoMudar={(v) => {
              emitido.current = v;
              aoMudar(v);
            }}
          />
        </div>
      ) : !leitura.equipe ? (
        <p className="text-[13px] text-texto-2">Corrija o YAML para editar pelo formulário.</p>
      ) : (
        <Formulario
          equipe={leitura.equipe}
          mudar={mudar}
          agentes={agentes}
          aberta={aberta}
          setAberta={setAberta}
          temComentarios={temComentarios}
        />
      )}
    </div>
  );
}

function Formulario({
  equipe,
  mudar,
  agentes,
  aberta,
  setAberta,
  temComentarios,
}: {
  equipe: Equipe;
  mudar: (e: Equipe) => void;
  agentes?: { id: string; papel: string }[];
  aberta: number | null;
  setAberta: (i: number | null) => void;
  temComentarios: boolean;
}) {
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );
  const [novaId, setNovaId] = useState('');
  const [novoTipo, setNovoTipo] = useState<TipoEtapa>('julgamento');
  const presentes = new Set(equipe.etapas.map((e) => e.etapa));
  const embutidasLivres = ETAPAS.filter((e) => !presentes.has(e));

  function mudarEtapa(i: number, e: EtapaEquipe) {
    const etapas = equipe.etapas.slice();
    etapas[i] = e;
    mudar({ ...equipe, etapas });
  }

  function adicionar(id: string, tipo: TipoEtapa) {
    if (!id || presentes.has(id)) return;
    const tipoReal = ehEtapaEmbutida(id) ? TIPO_DA_ETAPA[id] : tipo;
    const e = novaEtapa(equipe, id, tipoReal, AGENTE_DO_TIPO[tipoReal]);
    mudar({ ...equipe, etapas: [...equipe.etapas, e] });
    setAberta(equipe.etapas.length);
    setNovaId('');
  }

  function aoSoltar(ev: DragEndEvent) {
    const de = Number(ev.active.id);
    const para = ev.over ? Number(ev.over.id) : de;
    if (de !== para) mudar(moverEtapa(equipe, de, para));
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
      {temComentarios && (
        <p className="text-xs text-texto-2">
          O YAML tem comentários: editar pelo formulário regrava o arquivo sem eles.
        </p>
      )}
      <label className="flex items-center gap-2 text-[13px] text-texto">
        Nome
        <span className="font-mono text-texto-2">{equipe.nome}</span>
      </label>

      <DndContext sensors={sensores} onDragEnd={aoSoltar}>
        <ol className="flex flex-col gap-1.5" aria-label="Etapas da equipe">
          {equipe.etapas.map((e, i) => (
            <LinhaEtapa
              key={e.etapa}
              i={i}
              etapa={e}
              equipe={equipe}
              agentes={agentes}
              aberta={aberta === i}
              alternar={() => setAberta(aberta === i ? null : i)}
              mudar={(x) => mudarEtapa(i, x)}
              mover={(para) => mudar(moverEtapa(equipe, i, para))}
              remover={() => mudar({ ...equipe, etapas: equipe.etapas.filter((_, j) => j !== i) })}
            />
          ))}
        </ol>
      </DndContext>

      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
        {embutidasLivres.map((id) => (
          <Botao
            key={id}
            tamanho="pequeno"
            variante="secundaria"
            onClick={() => adicionar(id, 'escrita')}
          >
            <Plus strokeWidth={1.5} />
            {rotuloPadraoDaEtapa(id)}
          </Botao>
        ))}
      </div>
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(ev) => {
          ev.preventDefault();
          adicionar(novaId.trim(), novoTipo);
        }}
      >
        <input
          aria-label="Id da etapa nova"
          placeholder="etapa própria (ex.: ux)"
          value={novaId}
          onChange={(ev) => setNovaId(ev.target.value.toLowerCase())}
          className={cn(campo, 'w-44 font-mono')}
        />
        <select
          aria-label="Tipo da etapa nova"
          value={novoTipo}
          onChange={(ev) => setNovoTipo(ev.target.value as TipoEtapa)}
          className={campo}
        >
          {TIPOS_ETAPA.map((t) => (
            <option key={t} value={t}>
              {ROTULO_TIPO_ETAPA[t]}
            </option>
          ))}
        </select>
        <Botao
          type="submit"
          tamanho="pequeno"
          disabled={!/^[a-z][a-z0-9-]{0,39}$/.test(novaId.trim()) || presentes.has(novaId.trim())}
        >
          <Plus strokeWidth={1.5} />
          Adicionar etapa
        </Botao>
      </form>

      <div className="grid grid-cols-1 gap-2 text-[13px] text-texto sm:grid-cols-3">
        <NumeroCampo
          rotulo="Tarefas ao mesmo tempo"
          valor={equipe.maxParalelo}
          min={1}
          max={20}
          aoMudar={(v) => mudar({ ...equipe, maxParalelo: v })}
        />
        <label className="flex flex-col gap-1">
          <span className="text-xs text-texto-2">
            Orçamento por tarefa (US$, vazio = sem limite)
          </span>
          <input
            type="number"
            aria-label="Orçamento por tarefa (US$)"
            defaultValue={equipe.orcamentoPorTarefaUsd ?? ''}
            min={0.1}
            step={0.5}
            onBlur={(e) => {
              const n = e.target.value.trim() === '' ? null : Number(e.target.value);
              if (n === null || (Number.isFinite(n) && n > 0))
                mudar({ ...equipe, orcamentoPorTarefaUsd: n });
            }}
            className={campo}
          />
        </label>
        <NumeroCampo
          rotulo="Retornos antes de chamar você"
          valor={equipe.maxRetornos}
          min={0}
          max={20}
          aoMudar={(v) => mudar({ ...equipe, maxRetornos: v })}
        />
      </div>
    </div>
  );
}

function NumeroCampo({
  rotulo,
  valor,
  min,
  max,
  passo = 1,
  aoMudar,
}: {
  rotulo: string;
  valor: number;
  min: number;
  max: number;
  passo?: number;
  aoMudar: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-texto-2">{rotulo}</span>
      <input
        type="number"
        aria-label={rotulo}
        value={valor}
        min={min}
        max={max}
        step={passo}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= min && n <= max) aoMudar(n);
        }}
        className={campo}
      />
    </label>
  );
}

function LinhaEtapa({
  i,
  etapa,
  equipe,
  agentes,
  aberta,
  alternar,
  mudar,
  mover,
  remover,
}: {
  i: number;
  etapa: EtapaEquipe;
  equipe: Equipe;
  agentes?: { id: string; papel: string }[];
  aberta: boolean;
  alternar: () => void;
  mudar: (e: EtapaEquipe) => void;
  mover: (para: number) => void;
  remover: () => void;
}) {
  const arrastar = useDraggable({ id: String(i) });
  const soltar = useDroppable({ id: String(i) });
  const embutida = ehEtapaEmbutida(etapa.etapa);
  const destinos = destinosDeRetorno(equipe, i);
  const listaAgentes = agentes ?? [];
  const agenteConhecido = !agentes || agentes.some((a) => a.id === etapa.agente);
  const estilo = arrastar.transform
    ? { transform: `translate3d(${arrastar.transform.x}px, ${arrastar.transform.y}px, 0)` }
    : undefined;

  return (
    <li
      ref={(n) => {
        arrastar.setNodeRef(n);
        soltar.setNodeRef(n);
      }}
      style={estilo}
      data-testid={`etapa-${etapa.etapa}`}
      className={cn(
        'rounded-md border border-borda bg-superficie',
        soltar.isOver && !arrastar.isDragging && 'border-primaria',
        arrastar.isDragging && 'relative z-10 opacity-80',
      )}
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5 text-[13px]">
        <button
          type="button"
          className="cursor-grab text-texto-2 hover:text-texto"
          aria-label={`Arrastar ${etapa.nome}`}
          {...arrastar.listeners}
          {...arrastar.attributes}
        >
          <GripVertical size={14} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          onClick={alternar}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          aria-expanded={aberta}
        >
          {aberta ? (
            <ChevronDown size={14} strokeWidth={1.5} />
          ) : (
            <ChevronRight size={14} strokeWidth={1.5} />
          )}
          <span className="text-texto-2">{i + 1}.</span>
          <span className="truncate text-texto">{etapa.nome}</span>
          <span className="truncate text-xs text-texto-2">
            {ROTULO_TIPO_ETAPA[etapa.tipo].split(' (')[0]} · {etapa.agente}
            {etapa.quando ? ' · com condição' : ''}
            {etapa.seReprovar ? ` · reprova → ${etapa.seReprovar}` : ''}
            {etapa.seFalhar ? ` · falha → ${etapa.seFalhar}` : ''}
          </span>
        </button>
        <Botao
          tamanho="icone"
          variante="fantasma"
          aria-label={`Subir ${etapa.nome}`}
          disabled={i === 0}
          onClick={() => mover(i - 1)}
        >
          <ArrowUp strokeWidth={1.5} />
        </Botao>
        <Botao
          tamanho="icone"
          variante="fantasma"
          aria-label={`Descer ${etapa.nome}`}
          disabled={i === equipe.etapas.length - 1}
          onClick={() => mover(i + 1)}
        >
          <ArrowDown strokeWidth={1.5} />
        </Botao>
        <Botao
          tamanho="icone"
          variante="fantasma"
          aria-label={`Remover ${etapa.nome}`}
          onClick={remover}
        >
          <Trash2 strokeWidth={1.5} />
        </Botao>
      </div>

      {aberta && (
        <div className="grid grid-cols-1 gap-2 border-t border-borda px-3 py-2 text-[13px] text-texto sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Nome na tela</span>
            <input
              aria-label="Nome da etapa"
              value={etapa.nome}
              onChange={(e) => mudar({ ...etapa, nome: e.target.value })}
              className={campo}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Agente</span>
            <select
              aria-label="Agente da etapa"
              value={etapa.agente}
              onChange={(e) => mudar({ ...etapa, agente: e.target.value })}
              className={campo}
            >
              {!agenteConhecido && (
                <option value={etapa.agente}>{etapa.agente} (não existe)</option>
              )}
              {agentes ? null : <option value={etapa.agente}>{etapa.agente}</option>}
              {listaAgentes.map((a) => (
                <option key={a.id} value={a.id} title={a.papel}>
                  {a.id}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">
              Tipo {embutida && '(fixo nas etapas embutidas)'}
            </span>
            <select
              aria-label="Tipo da etapa"
              value={etapa.tipo}
              disabled={embutida}
              onChange={(e) => {
                const tipo = e.target.value as TipoEtapa;
                const { seReprovar: _r, seFalhar: _f, ...resto } = etapa;
                mudar({ ...resto, tipo });
              }}
              className={campo}
            >
              {TIPOS_ETAPA.map((t) => (
                <option key={t} value={t}>
                  {ROTULO_TIPO_ETAPA[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Entregável</span>
            <input
              aria-label="Entregável da etapa"
              value={etapa.entregavel}
              disabled={embutida}
              onChange={(e) => mudar({ ...etapa, entregavel: e.target.value })}
              className={cn(campo, 'font-mono')}
            />
          </label>
          {(etapa.tipo === 'julgamento' || etapa.tipo === 'teste') && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-texto-2">
                {etapa.tipo === 'julgamento' ? 'Se reprovar, volta para' : 'Se falhar, volta para'}
              </span>
              <select
                aria-label="Volta para"
                value={(etapa.tipo === 'julgamento' ? etapa.seReprovar : etapa.seFalhar) ?? ''}
                onChange={(e) => {
                  const v = e.target.value || undefined;
                  const { seReprovar: _r, seFalhar: _f, ...resto } = etapa;
                  mudar({
                    ...resto,
                    ...(v
                      ? etapa.tipo === 'julgamento'
                        ? { seReprovar: v }
                        : { seFalhar: v }
                      : {}),
                  });
                }}
                className={campo}
              >
                <option value="">não volta (só relata)</option>
                {destinos.map((d) => (
                  <option key={d} value={d}>
                    {equipe.etapas.find((x) => x.etapa === d)?.nome ?? d}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Condicao etapa={etapa} mudar={mudar} />
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-xs text-texto-2">Instruções só desta etapa (opcional)</span>
            <textarea
              aria-label="Instruções da etapa"
              value={etapa.instrucoes ?? ''}
              rows={2}
              onChange={(e) => {
                const { instrucoes: _i, ...resto } = etapa;
                mudar(e.target.value ? { ...resto, instrucoes: e.target.value } : resto);
              }}
              className="rounded-md border border-borda bg-superficie px-2 py-1 text-[13px] text-texto"
            />
          </label>
        </div>
      )}
    </li>
  );
}

/** "Só roda quando": complexidade, tipo de tarefa e caminhos (todas precisam bater). */
function Condicao({ etapa, mudar }: { etapa: EtapaEquipe; mudar: (e: EtapaEquipe) => void }) {
  const q: CondicaoEtapa = etapa.quando ?? {};
  function trocar(novo: CondicaoEtapa) {
    const limpo = Object.fromEntries(
      Object.entries(novo).filter(([, v]) => Array.isArray(v) && v.length),
    ) as CondicaoEtapa;
    const { quando: _q, ...resto } = etapa;
    mudar(Object.keys(limpo).length ? { ...resto, quando: limpo } : resto);
  }
  function alternar<K extends 'complexidade' | 'tipos'>(
    chave: K,
    valor: NonNullable<CondicaoEtapa[K]>[number],
  ) {
    const atual = (q[chave] ?? []) as string[];
    const nova = atual.includes(valor) ? atual.filter((x) => x !== valor) : [...atual, valor];
    trocar({ ...q, [chave]: nova });
  }
  return (
    <fieldset className="flex flex-col gap-1 sm:col-span-2" aria-label="Só roda quando">
      <legend className="text-xs text-texto-2">Só roda quando (vazio = sempre)</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {COMPLEXIDADES.map((c) => (
          <label key={c} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={q.complexidade?.includes(c) ?? false}
              onChange={() => alternar('complexidade', c)}
            />
            {ROTULO_COMPLEXIDADE[c]}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {TIPOS_TAREFA.map((t) => (
          <label key={t} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={q.tipos?.includes(t) ?? false}
              onChange={() => alternar('tipos', t)}
            />
            {ROTULO_TIPO_TAREFA[t]}
          </label>
        ))}
      </div>
      <input
        aria-label="Caminhos da condição"
        placeholder="caminhos, separados por vírgula (ex.: apps/web/**)"
        defaultValue={(q.caminhos ?? []).join(', ')}
        onBlur={(e) =>
          trocar({
            ...q,
            caminhos: e.target.value
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          })
        }
        className={cn(campo, 'font-mono')}
      />
    </fieldset>
  );
}
