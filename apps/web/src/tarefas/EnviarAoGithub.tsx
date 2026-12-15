'use client';

import type {
  EnviarAoGithub as Envio,
  IssueAEnviar,
  IssueLigada,
  PreviaEnvio,
  ResultadoEnvio,
  TarefaDetalhe,
} from '@bayeux/core';
import { ExternalLink, RotateCcw, Send } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Carregando } from '@/componentes/Carregando';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { useQuadros } from '@/quadros/useQuadros';
import { cn } from '@/lib/utils';
import { pontosDoTexto } from './campos';
import { colunasOrdenadas } from './quadro';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const seletor =
  'h-8 w-full rounded-md border border-borda bg-superficie px-1.5 text-[13px] text-texto';
const rotuloCampo = 'flex flex-col gap-1 text-[12px] font-medium text-texto';

const ROTULO_ETAPA_ENVIO = {
  issue: 'criar a issue',
  project: 'pôr no board',
  campos: 'preencher os campos',
  'sub-issue': 'ligar à raiz',
} as const;

function CaixaIssue({
  issue,
  previa,
  aoMudar,
  aoValidar,
}: {
  issue: IssueAEnviar;
  previa: PreviaEnvio;
  aoMudar: (m: Partial<IssueAEnviar>) => void;
  /** Avisa se os pontos digitados não são um número (o envio fica bloqueado até corrigir). */
  aoValidar: (valido: boolean) => void;
}) {
  const [erroPontos, setErroPontos] = useState<string | null>(null);
  const idErro = useId();
  const labels = [...new Set([...issue.labels, ...(previa.labelsDisponiveis[issue.repo] ?? [])])];
  const milestones = previa.milestonesDisponiveis[issue.repo] ?? [];
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border border-borda p-3">
      <legend className="px-1 font-mono text-[12px] text-texto-2">{issue.repo}</legend>
      <label className={rotuloCampo}>
        Título
        <Entrada
          value={issue.titulo}
          maxLength={256}
          onChange={(e) => aoMudar({ titulo: e.target.value })}
        />
      </label>
      <label className={rotuloCampo}>
        Corpo
        <AreaTexto
          rows={5}
          value={issue.corpo}
          onChange={(e) => aoMudar({ corpo: e.target.value })}
          className="font-mono text-[12px]"
        />
      </label>
      {labels.length > 0 && (
        <div role="group" aria-label={`Labels de ${issue.repo}`} className="flex flex-col gap-1">
          <span className="text-[12px] font-medium text-texto">Labels</span>
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
            {labels.map((l) => {
              const marcada = issue.labels.includes(l);
              return (
                <label
                  key={l}
                  className={cn(
                    'flex cursor-pointer items-center rounded border px-1.5 py-0.5 text-[11px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primaria',
                    marcada
                      ? 'border-primaria bg-azul-claro text-item-ativo'
                      : 'border-borda text-texto',
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={marcada}
                    onChange={(e) =>
                      aoMudar({
                        labels: e.target.checked
                          ? [...issue.labels, l]
                          : issue.labels.filter((x) => x !== l),
                      })
                    }
                  />
                  {l}
                </label>
              );
            })}
          </div>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <label className={rotuloCampo}>
          Pontos
          <Entrada
            type="number"
            min={0}
            step="any"
            className="h-8"
            value={issue.pontos ?? ''}
            aria-invalid={erroPontos ? true : undefined}
            aria-describedby={erroPontos ? idErro : undefined}
            onChange={(e) => {
              // Número que o navegador não entendeu chega como '': não vira "sem pontos", vira erro.
              const r = pontosDoTexto(e.target.value, e.target.validity.badInput);
              setErroPontos(r.ok ? null : r.erro);
              aoValidar(r.ok);
              if (r.ok) aoMudar({ pontos: r.valor });
            }}
          />
          {erroPontos && (
            <span id={idErro} role="alert" className="text-[11px] font-normal text-texto">
              {erroPontos}
            </span>
          )}
        </label>
        <label className={rotuloCampo}>
          Responsável
          <Entrada
            className="h-8"
            value={issue.responsaveis.join(', ')}
            onChange={(e) =>
              aoMudar({
                responsaveis: e.target.value
                  .split(',')
                  .map((r) => r.trim().replace(/^@/, ''))
                  .filter(Boolean),
              })
            }
          />
        </label>
        <label className={rotuloCampo}>
          Milestone
          <select
            className={seletor}
            value={issue.milestone ?? ''}
            onChange={(e) => aoMudar({ milestone: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Nenhuma</option>
            {milestones.map((m) => (
              <option key={m.numero} value={m.numero}>
                {m.titulo}
              </option>
            ))}
          </select>
        </label>
      </div>
    </fieldset>
  );
}

/**
 * "Enviar ao GitHub": uma issue por repositório da tarefa, no board e na coluna escolhidos; opcionalmente uma raiz com
 * as filhas. Nada sai sem o clique em "Enviar"; o que falhar fica em "Falta" com "Tentar de novo" (sem recriar).
 */
export function EnviarAoGithub({
  projetoId,
  tarefaId,
  quadroId,
  ligadas = [],
  aberto,
  mudarAberto,
  aoEnviar,
}: {
  projetoId: string;
  tarefaId: string;
  /** Board sugerido (o quadro aberto); sem ele, o primeiro. */
  quadroId?: string | null;
  /** Issues já ligadas (envio que parou no meio): não são recriadas; a raiz, se havia, volta marcada. */
  ligadas?: IssueLigada[];
  aberto: boolean;
  mudarAberto: (v: boolean) => void;
  aoEnviar?: (d: TarefaDetalhe) => void;
}) {
  const { cliente } = useApp();
  const { quadros } = useQuadros(projetoId);
  const [previa, setPrevia] = useState<PreviaEnvio | null>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [resultado, setResultado] = useState<ResultadoEnvio | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  /** Repositórios com pontos inválidos na caixa. */
  const [invalidos, setInvalidos] = useState<string[]>([]);

  // O board de partida é o de quando o diálogo abriu: depois do envio a tarefa muda (e o board sugerido também),
  // e recarregar ali apagaria o resultado ("Criadas", "Falta", "Tentar de novo").
  const inicial = useRef({ quadroId, ligadas });
  const ligadasRef = useRef(ligadas);
  if (!aberto) {
    inicial.current = { quadroId, ligadas };
    ligadasRef.current = ligadas;
  }
  const carregar = useCallback(
    async (quadro?: string | null) => {
      if (!cliente) return;
      setErro(null);
      setPrevia(null);
      try {
        const p = await cliente.previaEnvio(projetoId, tarefaId, quadro ?? undefined);
        setPrevia(p);
        setInvalidos([]);
        const raizLigada = ligadasRef.current.find((i) => i.papel === 'raiz');
        const primeira = p.issues[0];
        const raiz =
          p.raiz ??
          (raizLigada && primeira
            ? { repoId: raizLigada.repoId, titulo: primeira.titulo, corpo: primeira.corpo }
            : null);
        setEnvio({ quadroId: p.quadroId, colunaId: p.colunaId, issues: p.issues, raiz });
      } catch (e) {
        setErro(mensagem(e, 'Não foi possível preparar o envio.'));
      }
    },
    [cliente, projetoId, tarefaId],
  );

  useEffect(() => {
    if (!aberto) return;
    setResultado(null);
    ligadasRef.current = inicial.current.ligadas;
    void carregar(inicial.current.quadroId);
  }, [aberto, carregar]);

  async function enviar() {
    if (!cliente || !envio) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await cliente.enviarAoGithub(projetoId, tarefaId, envio);
      setResultado(r);
      aoEnviar?.(r.tarefa);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível enviar ao GitHub.'));
    } finally {
      setOcupado(false);
    }
  }

  const quadro = quadros?.find((q) => q.id === envio?.quadroId);
  const mudarIssue = (i: number, m: Partial<IssueAEnviar>) =>
    setEnvio((e) => e && { ...e, issues: e.issues.map((x, j) => (j === i ? { ...x, ...m } : x)) });
  const semTitulo =
    !!envio &&
    (envio.issues.some((i) => !i.titulo.trim()) ||
      (envio.raiz !== null && !envio.raiz.titulo.trim()));
  const concluido = !!resultado && resultado.faltam.length === 0;

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo
        titulo="Enviar ao GitHub"
        descricao="Uma issue por repositório da tarefa, no board e com os campos dela. Nada sai antes de você enviar."
        className="flex max-h-[90vh] w-[min(720px,calc(100vw-2rem))] flex-col"
      >
        <div className="-mx-5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5">
          {erro && <Aviso>{erro}</Aviso>}
          {!previa || !envio ? (
            !erro && <Carregando />
          ) : resultado ? (
            <section aria-label="Resultado do envio" className="flex flex-col gap-2 text-[13px]">
              {resultado.criadas.length > 0 && (
                <>
                  <h3 className="font-medium text-texto">Criadas</h3>
                  <ul className="flex flex-col gap-1">
                    {resultado.criadas.map((c) => (
                      <li key={`${c.repo}#${c.numero}`}>
                        <a
                          href={c.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-texto underline underline-offset-2 hover:text-texto-2"
                        >
                          {c.repo}#{c.numero}
                          <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {resultado.faltam.length > 0 ? (
                <>
                  <h3 className="font-medium text-texto">Falta</h3>
                  <ul className="flex flex-col gap-1">
                    {resultado.faltam.map((f) => (
                      <li key={`${f.repo}:${f.etapa}`} className="text-texto">
                        {f.repo}: {ROTULO_ETAPA_ENVIO[f.etapa]}
                        <span className="block text-[12px] text-texto-2">{f.erro}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[12px] text-texto-2">
                    O que foi criado já está ligado à tarefa; tentar de novo não recria.
                  </p>
                </>
              ) : (
                <p className="text-texto-2">
                  Tudo enviado. A tarefa agora aparece no quadro {quadro?.nome ?? 'do board'}.
                </p>
              )}
            </section>
          ) : (
            <>
              {ligadasRef.current.length > 0 && (
                <p className="text-[12px] text-texto-2">
                  Já ligadas: {ligadasRef.current.map((i) => `${i.repo}#${i.numero}`).join(', ')}. O
                  envio continua de onde parou, sem recriar essas issues.
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className={rotuloCampo}>
                  Board
                  <select
                    className={seletor}
                    value={envio.quadroId}
                    onChange={(e) => void carregar(e.target.value)}
                  >
                    {previa.quadros.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.nome}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={rotuloCampo}>
                  Coluna inicial
                  <select
                    className={seletor}
                    value={envio.colunaId}
                    onChange={(e) => setEnvio({ ...envio, colunaId: e.target.value })}
                  >
                    {(quadro ? colunasOrdenadas(quadro) : []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {envio.issues.map((issue, i) => (
                <CaixaIssue
                  key={issue.repoId}
                  issue={issue}
                  previa={previa}
                  aoMudar={(m) => mudarIssue(i, m)}
                  aoValidar={(ok) =>
                    setInvalidos((l) =>
                      ok ? l.filter((r) => r !== issue.repoId) : [...new Set([...l, issue.repoId])],
                    )
                  }
                />
              ))}
              <div className="flex flex-col gap-2 rounded-lg border border-borda p-3">
                <label className="flex items-center gap-2 text-[13px] text-texto">
                  <input
                    type="checkbox"
                    checked={envio.raiz !== null}
                    onChange={(e) => {
                      const primeira = envio.issues[0]!;
                      setEnvio({
                        ...envio,
                        raiz: e.target.checked
                          ? {
                              repoId: primeira.repoId,
                              titulo: primeira.titulo,
                              corpo: primeira.corpo,
                            }
                          : null,
                      });
                    }}
                  />
                  Criar uma issue raiz com as filhas
                </label>
                {envio.raiz && (
                  <>
                    <label className={rotuloCampo}>
                      Repositório da raiz
                      <select
                        className={seletor}
                        value={envio.raiz.repoId}
                        onChange={(e) =>
                          setEnvio({ ...envio, raiz: { ...envio.raiz!, repoId: e.target.value } })
                        }
                      >
                        {envio.issues.map((i) => (
                          <option key={i.repoId} value={i.repoId}>
                            {i.repo}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={rotuloCampo}>
                      Título da raiz
                      <Entrada
                        value={envio.raiz.titulo}
                        maxLength={256}
                        onChange={(e) =>
                          setEnvio({ ...envio, raiz: { ...envio.raiz!, titulo: e.target.value } })
                        }
                      />
                    </label>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          {concluido ? (
            <FecharDialogo asChild>
              <Botao tamanho="pequeno" variante="primaria">
                Fechar
              </Botao>
            </FecharDialogo>
          ) : (
            <>
              <FecharDialogo asChild>
                <Botao tamanho="pequeno" variante="fantasma">
                  Cancelar
                </Botao>
              </FecharDialogo>
              {resultado ? (
                <Botao
                  tamanho="pequeno"
                  variante="primaria"
                  carregando={ocupado}
                  onClick={() => void enviar()}
                >
                  <RotateCcw strokeWidth={1.5} />
                  {ocupado ? 'Tentando…' : 'Tentar de novo'}
                </Botao>
              ) : (
                <Botao
                  tamanho="pequeno"
                  variante="primaria"
                  disabled={!envio || semTitulo || invalidos.length > 0}
                  carregando={ocupado}
                  onClick={() => void enviar()}
                >
                  <Send strokeWidth={1.5} />
                  {ocupado ? 'Enviando…' : 'Enviar'}
                </Botao>
              )}
            </>
          )}
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
