'use client';

import { ROTULO_ESFORCO, type AgenteNeutro, type AgentesDoProjeto } from '@bayeux/core';
import { useRef, useState } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Segmentado } from '@/componentes/ui/segmentado';
import { Editor } from '@/instrucoes/Editor';
import { cn } from '@/lib/utils';
import { lerAgente, textoDoAgente } from './modelo';

const campo =
  'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto placeholder:text-texto-2';

const NIVEIS = [
  ['pequeno', 'Pequeno (Haiku)'],
  ['medio', 'Médio (Sonnet)'],
  ['grande', 'Grande (Opus)'],
] as const;
const ESFORCOS = ['baixo', 'medio', 'alto', 'muito-alto', 'maximo'] as const;
const FERRAMENTAS = [
  ['leitura', 'Ler arquivos'],
  ['escrita', 'Editar arquivos'],
  ['terminal', 'Rodar comandos'],
  ['web', 'Buscar na web'],
] as const;
const MODELOS = ['', 'haiku', 'sonnet', 'opus', 'fable'] as const;

type Catalogo = Pick<AgentesDoProjeto, 'skills' | 'docs' | 'conjuntosMcp'>;

/**
 * Editor do agente (ajuste da v0.10): formulário com o cabeçalho neutro (papel, modelo, esforço,
 * ferramentas, voltas, skills, docs, MCP e o que recebe) e as instruções; a aba "Texto" mostra o arquivo.
 */
export function EditorAgente({
  texto,
  aoMudar,
  catalogo,
}: {
  texto: string;
  aoMudar: (texto: string) => void;
  catalogo?: Catalogo;
}) {
  const [aba, setAba] = useState<'formulario' | 'texto'>('formulario');
  const emitido = useRef(texto);
  const [versao, setVersao] = useState(0);
  if (texto !== emitido.current) {
    emitido.current = texto;
    setVersao((v) => v + 1);
  }
  const lido = lerAgente(texto);

  function mudar(c: AgenteNeutro, corpo: string) {
    const t = textoDoAgente(c, corpo);
    emitido.current = t;
    aoMudar(t);
  }

  return (
    <div className="flex min-h-0 flex-col gap-2" data-testid="editor-agente">
      <Segmentado
        rotulo="Modo de edição do agente"
        valor={aba}
        aoMudar={(v) => {
          setAba(v);
          setVersao((x) => x + 1);
        }}
        opcoes={[
          { valor: 'formulario', rotulo: 'Formulário' },
          { valor: 'texto', rotulo: 'Texto' },
        ]}
      />
      {lido.erros.length > 0 && (
        <Aviso>
          <span data-testid="erros-agente">{lido.erros.slice(0, 4).join(' ')}</span>
        </Aviso>
      )}
      {aba === 'texto' ? (
        <div className="min-h-[320px] flex-1 overflow-hidden rounded-md border border-borda">
          <Editor
            key={versao}
            valor={texto}
            linguagem="markdown"
            rotulo="Arquivo do agente"
            aoMudar={(v) => {
              emitido.current = v;
              aoMudar(v);
            }}
          />
        </div>
      ) : !lido.cabecalho ? (
        <p className="text-[13px] text-texto-2">Corrija o texto para editar pelo formulário.</p>
      ) : (
        <Formulario c={lido.cabecalho} corpo={lido.corpo} mudar={mudar} catalogo={catalogo} />
      )}
    </div>
  );
}

function Formulario({
  c,
  corpo,
  mudar,
  catalogo,
}: {
  c: AgenteNeutro;
  corpo: string;
  mudar: (c: AgenteNeutro, corpo: string) => void;
  catalogo?: Catalogo;
}) {
  const set = (parcial: Partial<AgenteNeutro>) => mudar({ ...c, ...parcial }, corpo);
  const alternar = (lista: string[] | undefined, v: string) =>
    lista?.includes(v) ? lista.filter((x) => x !== v) : [...(lista ?? []), v];
  const recebe = c.recebe ?? {};

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1 text-[13px] text-texto">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-texto-2">O que o agente faz (uma frase)</span>
        <input
          aria-label="Papel do agente"
          value={c.papel}
          onChange={(e) => set({ papel: e.target.value })}
          className={campo}
        />
      </label>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={c.seguir_complexidade ?? false}
          onChange={(e) => set({ seguir_complexidade: e.target.checked || undefined })}
        />
        Modelo e esforço seguem a complexidade da tarefa
      </label>

      {!c.seguir_complexidade && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Tamanho do modelo</span>
            <select
              aria-label="Tamanho do modelo"
              value={c.nivel_modelo}
              onChange={(e) =>
                set({ nivel_modelo: e.target.value as AgenteNeutro['nivel_modelo'] })
              }
              className={campo}
            >
              {NIVEIS.map(([v, r]) => (
                <option key={v} value={v}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Modelo exato (opcional)</span>
            <select
              aria-label="Modelo exato"
              value={c.modelo ?? ''}
              onChange={(e) =>
                set({ modelo: (e.target.value || undefined) as AgenteNeutro['modelo'] })
              }
              className={campo}
            >
              {MODELOS.map((m) => (
                <option key={m} value={m}>
                  {m || 'pelo tamanho'}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-texto-2">Esforço</span>
            <select
              aria-label="Esforço"
              value={c.esforco}
              onChange={(e) => set({ esforco: e.target.value as AgenteNeutro['esforco'] })}
              className={campo}
            >
              {ESFORCOS.map((v) => (
                <option key={v} value={v}>
                  {ROTULO_ESFORCO[v]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <fieldset className="flex flex-col gap-1">
        <legend className="text-xs text-texto-2">Ferramentas (a etapa pode restringir mais)</legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {FERRAMENTAS.map(([v, r]) => (
            <label key={v} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={c.ferramentas.includes(v)}
                onChange={() => {
                  const f = alternar(c.ferramentas, v) as AgenteNeutro['ferramentas'];
                  if (f.length) set({ ferramentas: f });
                }}
              />
              {r}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-texto-2">Limite de voltas (vazio = o da etapa)</span>
        <input
          type="number"
          aria-label="Limite de voltas"
          min={1}
          max={500}
          value={c.max_voltas ?? ''}
          onChange={(e) => {
            const n = e.target.value === '' ? undefined : Number(e.target.value);
            if (n === undefined || (Number.isInteger(n) && n >= 1 && n <= 500))
              set({ max_voltas: n });
          }}
          className={cn(campo, 'w-32')}
        />
      </label>

      <Escolhas
        rotulo="Skills do projeto"
        vazio="O projeto não tem skills."
        opcoes={(catalogo?.skills ?? []).map((s) => ({ id: s.id, dica: s.descricao }))}
        marcadas={c.skills ?? []}
        aoAlternar={(id) => set({ skills: alternar(c.skills, id) })}
      />
      <Escolhas
        rotulo="Pacotes de documentação"
        vazio="O projeto não tem pacotes de docs."
        opcoes={(catalogo?.docs ?? []).map((d) => ({ id: d, dica: d }))}
        marcadas={c.docs ?? []}
        aoAlternar={(id) => set({ docs: alternar(c.docs, id) })}
      />
      <Escolhas
        rotulo="Conjuntos de servidores MCP"
        vazio="Nenhum conjunto salvo."
        opcoes={(catalogo?.conjuntosMcp ?? []).map((m) => ({ id: m.id, dica: m.nome }))}
        marcadas={c.mcp ?? []}
        aoAlternar={(id) => set({ mcp: alternar(c.mcp, id) })}
      />

      <fieldset className="flex flex-col gap-1">
        <legend className="text-xs text-texto-2">
          Recebe ao começar (vazio = o padrão da etapa)
        </legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={recebe.diff ?? false}
              onChange={(e) => set({ recebe: { ...recebe, diff: e.target.checked || undefined } })}
            />
            Diff da tarefa
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={recebe.verificacao ?? false}
              onChange={(e) =>
                set({ recebe: { ...recebe, verificacao: e.target.checked || undefined } })
              }
            />
            Relatório da verificação
          </label>
          <label className="flex items-center gap-1">
            Entregáveis
            <select
              aria-label="Entregáveis que recebe"
              value={typeof recebe.entregaveis === 'string' ? recebe.entregaveis : ''}
              onChange={(e) =>
                set({
                  recebe: {
                    ...recebe,
                    entregaveis: (e.target.value || undefined) as
                      'anteriores' | 'todos' | undefined,
                  },
                })
              }
              className={campo}
            >
              <option value="">padrão</option>
              <option value="anteriores">os anteriores</option>
              <option value="todos">todos</option>
            </select>
          </label>
        </div>
      </fieldset>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-texto-2">Instruções</span>
        <textarea
          aria-label="Instruções do agente"
          value={corpo}
          rows={8}
          onChange={(e) => mudar(c, e.target.value)}
          className="rounded-md border border-borda bg-superficie px-2 py-1 text-[13px] text-texto"
        />
      </label>
    </div>
  );
}

function Escolhas({
  rotulo,
  vazio,
  opcoes,
  marcadas,
  aoAlternar,
}: {
  rotulo: string;
  vazio: string;
  opcoes: { id: string; dica: string }[];
  marcadas: string[];
  aoAlternar: (id: string) => void;
}) {
  const todas = [
    ...opcoes,
    ...marcadas
      .filter((m) => !opcoes.some((o) => o.id === m))
      .map((id) => ({ id, dica: 'não está no projeto' })),
  ];
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-xs text-texto-2">{rotulo}</legend>
      {todas.length === 0 ? (
        <span className="text-xs text-texto-2">{vazio}</span>
      ) : (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {todas.map((o) => (
            <label key={o.id} className="flex items-center gap-1" title={o.dica}>
              <input
                type="checkbox"
                checked={marcadas.includes(o.id)}
                onChange={() => aoAlternar(o.id)}
              />
              <span className="font-mono text-xs">{o.id}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
