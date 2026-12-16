'use client';

import {
  ACOES_BAYEUX,
  ACOES_USUARIO,
  CAMPOS_PASSO,
  QUEM_PASSO,
  TIPOS_PROVA,
  type AcaoPasso,
  type CampoPasso,
  type ContextoProcesso,
  type PassoProcesso,
  type Processo,
  type QuemPasso,
  type TipoProva,
} from '@bayeux/core';
import { useId } from 'react';
import { Entrada, AreaTexto } from '@/componentes/ui/campo';
import { ROTULO_ACAO, ROTULO_PROVA, ROTULO_QUEM } from './modelo';

const seletor = 'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto';

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[12px] text-texto-2">
      {rotulo}
      {children}
    </label>
  );
}

function alternar<T>(lista: T[], item: T): T[] {
  return lista.includes(item) ? lista.filter((x) => x !== item) : [...lista, item];
}

interface Props {
  processo: Processo;
  passo: PassoProcesso;
  contexto: ContextoProcesso;
  /** `id` novo só enquanto o passo ainda não rodou em nenhuma tarefa: a tela deixa mudar o id de qualquer passo, o daemon confere. */
  aoMudar: (mudanca: Partial<PassoProcesso>) => void;
}

/** Editor de um passo do processo: quem faz, a skill, a coluna, as provas, a trava. Quem valida é o processo inteiro (acima). */
export function EditorPasso({ processo, passo, contexto, aoMudar }: Props) {
  const base = useId();
  const acoes: readonly AcaoPasso[] = passo.quem === 'bayeux' ? ACOES_BAYEUX : passo.quem === 'usuario' ? ACOES_USUARIO : [];
  const trava = passo.trava === undefined ? 'herdar' : passo.trava ? 'ligada' : 'desligada';
  const texto = (v: string) => (v.trim() === '' ? undefined : v);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Linha rotulo="Nome do passo">
        <Entrada aria-label="Nome do passo" value={passo.nome} onChange={(e) => aoMudar({ nome: e.target.value })} className="h-8 text-[13px]" />
      </Linha>
      <Linha rotulo="Identificador">
        <Entrada aria-label="Identificador do passo" value={passo.id} onChange={(e) => aoMudar({ id: e.target.value })} className="h-8 font-mono text-[13px]" />
      </Linha>
      <Linha rotulo="Quem faz">
        <select
          aria-label="Quem faz o passo"
          value={passo.quem}
          onChange={(e) => {
            const quem = e.target.value as QuemPasso;
            // Ao trocar quem faz, saem os campos que só valem para o anterior.
            aoMudar({ quem, acao: undefined, equipe: undefined, agente: undefined, skill: undefined, rascunho: undefined });
          }}
          className={seletor}
        >
          {QUEM_PASSO.map((q) => (
            <option key={q} value={q}>
              {ROTULO_QUEM[q]}
            </option>
          ))}
        </select>
      </Linha>
      {acoes.length > 0 && (
        <Linha rotulo="Ação">
          <select
            aria-label="Ação do passo"
            value={passo.acao ?? ''}
            onChange={(e) => aoMudar({ acao: (e.target.value || undefined) as AcaoPasso | undefined, rascunho: e.target.value === 'publicar' ? passo.rascunho : undefined })}
            className={seletor}
          >
            <option value="">(escolha)</option>
            {acoes.map((a) => (
              <option key={a} value={a}>
                {ROTULO_ACAO[a]}
              </option>
            ))}
          </select>
        </Linha>
      )}
      {passo.quem === 'agente' && (
        <>
          <Linha rotulo="Skill">
            <Entrada aria-label="Skill do passo" list={`${base}-skills`} value={passo.skill ?? ''} onChange={(e) => aoMudar({ skill: texto(e.target.value) })} className="h-8 font-mono text-[13px]" />
            <datalist id={`${base}-skills`}>
              {contexto.skills.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Linha>
          <Linha rotulo="Agente (opcional)">
            <select aria-label="Agente do passo" value={passo.agente ?? ''} onChange={(e) => aoMudar({ agente: texto(e.target.value) })} className={seletor}>
              <option value="">Executor de skill</option>
              {contexto.agentes.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </Linha>
        </>
      )}
      {passo.quem === 'equipe' && (
        <Linha rotulo="Equipe (opcional)">
          <select aria-label="Equipe do passo" value={passo.equipe ?? ''} onChange={(e) => aoMudar({ equipe: texto(e.target.value) })} className={seletor}>
            <option value="">A padrão do projeto</option>
            {contexto.equipes.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </Linha>
      )}
      {(passo.quem === 'agente' || (passo.quem === 'usuario' && passo.acao === 'confirmar')) && (
        <div className="sm:col-span-2">
          <Linha rotulo={passo.quem === 'agente' ? 'Instrução extra para o agente' : 'Texto mostrado a você'}>
            <AreaTexto aria-label="Texto do passo" rows={2} value={passo.texto ?? ''} onChange={(e) => aoMudar({ texto: texto(e.target.value) })} className="text-[13px]" />
          </Linha>
        </div>
      )}
      <Linha rotulo="Coluna ao começar">
        <Entrada aria-label="Coluna ao começar" value={passo.coluna ?? ''} onChange={(e) => aoMudar({ coluna: texto(e.target.value) })} list={`${base}-colunas`} className="h-8 text-[13px]" />
      </Linha>
      <Linha rotulo="Coluna ao terminar">
        <Entrada aria-label="Coluna ao terminar" value={passo.colunaAoTerminar ?? ''} onChange={(e) => aoMudar({ colunaAoTerminar: texto(e.target.value) })} list={`${base}-colunas`} className="h-8 text-[13px]" />
      </Linha>
      <datalist id={`${base}-colunas`}>
        {(contexto.colunas ?? []).map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {(passo.quem === 'agente' || passo.quem === 'equipe') && (
        <fieldset className="flex flex-col gap-1 sm:col-span-2">
          <legend className="mb-1 text-[12px] text-texto-2">Provas que o passo traz</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {TIPOS_PROVA.filter((t) => t !== 'nenhuma').map((t: TipoProva) => (
              <label key={t} className="flex items-center gap-1.5 text-[13px] text-texto">
                <input type="checkbox" className="size-3.5 accent-primaria" checked={passo.provas.includes(t)} onChange={() => aoMudar({ provas: alternar(passo.provas, t) })} />
                {ROTULO_PROVA[t]}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset className="flex flex-col gap-1 sm:col-span-2">
        <legend className="mb-1 text-[12px] text-texto-2">Campos da issue que o passo pode mudar sem perguntar</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {CAMPOS_PASSO.map((c: CampoPasso) => (
            <label key={c} className="flex items-center gap-1.5 text-[13px] text-texto">
              <input type="checkbox" className="size-3.5 accent-primaria" checked={passo.campos.includes(c)} onChange={() => aoMudar({ campos: alternar(passo.campos, c) })} />
              {c}
            </label>
          ))}
        </div>
      </fieldset>

      <Linha rotulo="Trava de aprovação">
        <select
          aria-label="Trava de aprovação do passo"
          value={trava}
          onChange={(e) => aoMudar({ trava: e.target.value === 'herdar' ? undefined : e.target.value === 'ligada' })}
          className={seletor}
        >
          <option value="herdar">Como o processo ({processo.trava ? 'ligada' : 'desligada'})</option>
          <option value="ligada">Ligada neste passo</option>
          <option value="desligada">Desligada neste passo</option>
        </select>
      </Linha>
      {passo.acao === 'publicar' && (
        <label className="flex items-center gap-1.5 self-end pb-1.5 text-[13px] text-texto">
          <input type="checkbox" className="size-3.5 accent-primaria" checked={passo.rascunho ?? false} onChange={(e) => aoMudar({ rascunho: e.target.checked ? true : undefined })} />
          Abrir o PR em rascunho
        </label>
      )}
      <Linha rotulo="Gatilho">
        <select aria-label="Gatilho do passo" value={passo.gatilho ?? ''} onChange={(e) => aoMudar({ gatilho: e.target.value ? 'revisao-no-pr' : undefined })} className={seletor}>
          <option value="">Roda na sua vez</option>
          <option value="revisao-no-pr">Espera uma revisão no PR</option>
        </select>
      </Linha>
    </div>
  );
}
