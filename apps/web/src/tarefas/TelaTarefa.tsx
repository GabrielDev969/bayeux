'use client';

import {
  ROTULO_COMPLEXIDADE,
  rotuloPadraoDaEtapa,
  ROTULO_DO_TIPO,
  ROTULO_TIPO_TAREFA,
  type Evento,
  type StatusTarefa,
  type TarefaDetalhe,
} from '@bayeux/core';
import { Check, ChevronDown, ChevronLeft, Copy, Save } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { ROTULO_STATUS } from '@/componentes/PontoStatus';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { tituloDaTarefa } from '@/estado/tarefas';
import { Editor } from '@/instrucoes/Editor';
import { formatarData } from '@/lib/utils';
import { EtiquetaStatus } from './EtiquetaStatus';
import { MenuStatus } from './MenuStatus';
import { BotaoAgente } from './BotaoAgente';
import { SeletorEconomia } from './SeletorEconomia';
import { SeletorConta } from '@/contas/SeletorConta';
import { contaDoProjeto } from '@/estado/contas';
import { useCopiar } from './useCopiar';
import { OrigemTarefa, PainelGitTarefa } from '@/git/PainelGitTarefa';
import { AbaPr } from '@/git/AbaPr';
import { useGitDaTarefa } from '@/git/useGitDaTarefa';
import { SecaoEquipe } from './SecaoEquipe';
import { Carregando } from '@/componentes/Carregando';

const ROTULO_ORIGEM = {
  usuario: 'por você',
  agente: 'pelo agente',
  sistema: 'pelo Bayeux',
} as const;

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Página de uma tarefa: status, lugares, prompt editável, entregáveis e histórico. */
/** Prompt | PR #N: a aba do PR aparece quando a tarefa já abriu um (ajuste da v0.9); no workspace, uma por PR (v0.12). */
interface AbaDePr {
  /** `''` na tarefa de um repositório só. */
  repoId: string;
  numero: number;
}

type AbaTarefa = 'prompt' | { repoId: string };

function AbasDaTarefa({ aba, aoMudar, prs }: { aba: AbaTarefa; aoMudar: (a: AbaTarefa) => void; prs: AbaDePr[] }) {
  const classe = (ativa: boolean) =>
    `rounded-md px-2.5 py-1 text-[13px] ${ativa ? 'bg-item-ativo font-medium text-texto' : 'text-texto-2 hover:bg-superficie-2 hover:text-texto'}`;
  return (
    <div
      role="tablist"
      aria-label="Conteúdo da tarefa"
      className="flex items-center gap-1 px-4 pt-2"
    >
      <button
        type="button"
        role="tab"
        aria-selected={aba === 'prompt'}
        className={classe(aba === 'prompt')}
        onClick={() => aoMudar('prompt')}
      >
        Prompt
      </button>
      {prs.map((pr) => {
        const ativa = aba !== 'prompt' && aba.repoId === pr.repoId;
        return (
          <button
            key={pr.repoId}
            type="button"
            role="tab"
            aria-selected={ativa}
            className={classe(ativa)}
            onClick={() => aoMudar({ repoId: pr.repoId })}
          >
            PR #{pr.numero}
            {pr.repoId ? ` · ${pr.repoId}` : ''}
          </button>
        );
      })}
    </div>
  );
}

export function TelaTarefa({ projetoId, tarefaId }: { projetoId: string; tarefaId: string }) {
  const { cliente, ouvirEventos, despacharAbas, ir, contas, projetos, sessoes } = useApp();
  const [detalhe, setDetalhe] = useState<TarefaDetalhe | null>(null);
  const [rascunho, setRascunho] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aba, setAba] = useState<AbaTarefa>('prompt');
  const { git, repositorios } = useGitDaTarefa(projetoId, tarefaId);
  const prs: AbaDePr[] = git?.pr
    ? [{ repoId: '', numero: git.pr.numero }]
    : repositorios.flatMap((r) => (r.pr ? [{ repoId: r.repoId, numero: r.pr.numero }] : []));
  const prAberto = aba === 'prompt' ? undefined : prs.find((p) => p.repoId === aba.repoId);
  const { copiado, copiar } = useCopiar();

  const promptAtual = useRef<string | null>(null);

  const aplicar = useCallback(
    (d: TarefaDetalhe) => {
      // Recria o editor só quando o prompt salvo mudou (não perde o cursor à toa).
      if (promptAtual.current !== d.tarefa.prompt) {
        promptAtual.current = d.tarefa.prompt;
        setVersao((v) => v + 1);
      }
      setDetalhe(d);
      despacharAbas({
        tipo: 'status',
        id: `agente:${d.tarefa.id}`,
        titulo: tituloDaTarefa(d.tarefa),
        status: d.tarefa.status,
      });
    },
    [despacharAbas],
  );

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      aplicar(await cliente.obterTarefa(projetoId, tarefaId));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível abrir a tarefa.'));
    }
  }, [cliente, projetoId, tarefaId, aplicar]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (evento.tipo === 'tarefa.atualizada' && evento.tarefa.id === tarefaId) void carregar();
      }),
    [ouvirEventos, tarefaId, carregar],
  );

  async function executar(
    acao: () => Promise<TarefaDetalhe>,
    erroPadrao: string,
  ): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    try {
      aplicar(await acao());
      return true;
    } catch (e) {
      setErro(mensagem(e, erroPadrao));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const mudarStatus = (status: StatusTarefa) =>
    cliente &&
    void executar(
      () => cliente.mudarStatusTarefa(projetoId, tarefaId, status),
      'Não foi possível mudar o status.',
    );

  async function salvarPrompt() {
    if (!cliente || rascunho === null) return;
    const ok = await executar(
      () => cliente.editarPromptTarefa(projetoId, tarefaId, rascunho),
      'Não foi possível salvar o prompt.',
    );
    if (ok) setRascunho(null);
  }

  if (!detalhe) {
    return (
      <div className="px-6 py-6">
        {erro ? <Aviso>{erro}</Aviso> : <Carregando />}
      </div>
    );
  }

  const { tarefa, etapas, historico } = detalhe;
  const prompt = rascunho ?? tarefa.prompt;
  const projetoDaTarefa = projetos.find((p) => p.id === projetoId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <Botao
          tamanho="pequeno"
          variante="fantasma"
          onClick={() => ir({ tipo: 'tarefas' })}
          aria-label="Voltar para as tarefas"
        >
          <ChevronLeft strokeWidth={1.5} />
          Tarefas
        </Botao>
        <span className="font-mono text-[12px] text-texto-2">{tarefa.codigo}</span>
        <h1 className="min-w-0 truncate text-sm font-semibold text-texto">{tarefa.titulo}</h1>
        <div className="flex-1" />
        {contas &&
          contas.contas.length > 1 &&
          projetoDaTarefa &&
          !sessoes.some((s) => s.sessao.tarefaId === tarefa.id) && (
            <SeletorConta
              valor={tarefa.contaId}
              herdada={{ contaId: contaDoProjeto(projetoDaTarefa, contas), origem: 'A do projeto' }}
              rotulo="Conta da tarefa"
              aoEscolher={(contaId) =>
                void cliente
                  ?.mudarContaTarefa(projetoId, tarefa.id, contaId)
                  .then(setDetalhe)
                  .catch((e: unknown) =>
                    setErro(
                      e instanceof ErroDaemon ? e.message : 'Não foi possível trocar a conta.',
                    ),
                  )
              }
            />
          )}
        <BotaoAgente projetoId={projetoId} tarefa={tarefa} aoErro={setErro} />
        <MenuStatus atual={tarefa.status} aoEscolher={mudarStatus}>
          <button
            type="button"
            aria-label={`Status: ${ROTULO_STATUS[tarefa.status]}. Mudar status`}
            disabled={ocupado}
            className="flex items-center gap-1 rounded-md hover:opacity-90 disabled:opacity-50"
          >
            <EtiquetaStatus status={tarefa.status} />
            <ChevronDown size={14} strokeWidth={1.5} className="text-texto-2" />
          </button>
        </MenuStatus>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {prAberto ? (
          <section aria-label={`PR #${prAberto.numero}${prAberto.repoId ? ` de ${prAberto.repoId}` : ''}`} className="flex min-w-0 flex-1 flex-col">
            <AbasDaTarefa aba={aba} aoMudar={setAba} prs={prs} />
            <AbaPr key={prAberto.repoId} projetoId={projetoId} tarefaId={tarefa.id} repoId={prAberto.repoId || undefined} />
          </section>
        ) : (
          <section aria-label="Prompt" className="flex min-w-0 flex-1 flex-col">
            {prs.length > 0 && <AbasDaTarefa aba="prompt" aoMudar={setAba} prs={prs} />}
            <div className="flex items-center gap-2 px-4 py-2">
              <span className="text-[13px] font-medium text-texto">Prompt</span>
              <span className="truncate font-mono text-[11px] text-texto-2">
                {tarefa.pasta}/pedido.md
              </span>
              <div className="flex-1" />
              <Botao tamanho="pequeno" onClick={() => void copiar(prompt)}>
                {copiado ? <Check strokeWidth={1.5} /> : <Copy strokeWidth={1.5} />}
                {copiado ? 'Copiado' : 'Copiar'}
              </Botao>
              <Botao
                tamanho="pequeno"
                variante="primaria"
                disabled={ocupado || rascunho === null}
                onClick={() => void salvarPrompt()}
              >
                <Save strokeWidth={1.5} />
                Salvar
              </Botao>
            </div>
            <div className="mx-4 mb-4 min-h-0 flex-1 overflow-hidden rounded-lg border border-borda">
              <Editor
                key={`${tarefa.id}:${versao}`}
                valor={prompt}
                linguagem="markdown"
                rotulo="Prompt da tarefa"
                aoMudar={(v) => setRascunho(v === tarefa.prompt ? null : v)}
                aoSalvar={() => void salvarPrompt()}
              />
            </div>
          </section>
        )}

        <aside
          aria-label="Detalhes da tarefa"
          className="w-72 shrink-0 overflow-auto border-l border-borda px-4 py-3 text-[13px]"
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-texto-2">Tipo</dt>
            <dd className="text-texto">{ROTULO_TIPO_TAREFA[tarefa.tipo]}</dd>
            <dt className="text-texto-2">Complexidade</dt>
            <dd className="text-texto">
              {ROTULO_COMPLEXIDADE[tarefa.complexidade]}
              {tarefa.complexidade !== tarefa.complexidadeSugerida && (
                <span className="text-texto-2">
                  {' '}
                  (sugerida: {ROTULO_COMPLEXIDADE[tarefa.complexidadeSugerida]})
                </span>
              )}
            </dd>
            <dt className="text-texto-2">Criada</dt>
            <dd className="text-texto">{formatarData(tarefa.criadaEm)}</dd>
          </dl>

          <OrigemTarefa
            projetoId={projetoId}
            tarefa={tarefa}
            aoAtualizar={aplicar}
            aoErro={setErro}
          />
          <PainelGitTarefa projetoId={projetoId} tarefaId={tarefa.id} aoErro={setErro} />

          <SecaoEquipe
            projetoId={projetoId}
            tarefa={tarefa}
            aoAtualizar={aplicar}
            aoErro={setErro}
          />

          <h2 className="mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
            Modelo e esforço
          </h2>
          <SeletorEconomia
            projetoId={projetoId}
            complexidade={tarefa.complexidade}
            valor={{ modelo: tarefa.modelo, esforco: tarefa.esforco, mcps: tarefa.mcps }}
            desativado={ocupado}
            aviso={
              sessoes.some((s) => s.sessao.tarefaId === tarefa.id)
                ? 'Mudanças valem para a próxima conversa; a atual continua como começou.'
                : undefined
            }
            aoMudar={(v) =>
              void executar(
                () => cliente!.mudarEconomia(projetoId, tarefa.id, v),
                'Não foi possível salvar o modelo.',
              )
            }
          />

          <h2 className="mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
            Onde
          </h2>
          {tarefa.locais.length === 0 ? (
            <p className="text-texto-2">Nenhum lugar escolhido.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {tarefa.locais.map((l) => (
                <li
                  key={`${l.noId}#${l.componente ?? ''}`}
                  className="truncate text-texto"
                  title={l.noId}
                >
                  {l.componente ? `${l.nome} › ${l.componente}` : l.nome}
                  <span className="text-texto-2">
                    {' '}
                    · {l.componente ? 'Componente' : ROTULO_DO_TIPO[l.tipo]}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <h2 className="mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
            Entregáveis
          </h2>
          <ul className="flex flex-col gap-1">
            {etapas.map((e) => (
              <li key={e.etapa} className="flex items-center gap-2">
                <span className="text-texto">{e.nome || rotuloPadraoDaEtapa(e.etapa)}</span>
                <span className="truncate font-mono text-[11px] text-texto-2" title={e.arquivo}>
                  {e.arquivo.split('/').at(-1)}
                </span>
                <span
                  className="ml-auto text-[11px] text-texto-2"
                  title={e.status === 'pulada' ? (e.motivo ?? undefined) : undefined}
                  data-testid={`status-etapa-${e.etapa}`}
                >
                  {e.status === 'pendente' ? 'pendente' : e.status === 'pulada' ? 'pulada' : 'concluída'}
                </span>
              </li>
            ))}
          </ul>

          <h2 className="mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
            Histórico
          </h2>
          <ol className="flex flex-col gap-1.5">
            {[...historico].reverse().map((h) => (
              <li key={`${h.em}:${h.para}`} className="flex flex-col">
                <EtiquetaStatus status={h.para} className="self-start" />
                <span className="text-[11px] text-texto-2">
                  {h.de ? `de ${ROTULO_STATUS[h.de]} · ` : 'criada · '}
                  {h.origem && h.origem !== 'usuario' ? `${ROTULO_ORIGEM[h.origem]} · ` : ''}
                  {formatarData(h.em)}
                </span>
                {h.motivo && <span className="text-[11px] text-texto-2">{h.motivo}</span>}
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
