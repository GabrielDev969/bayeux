'use client';

import type { DiffArquivo, ImagemProva, Pergunta } from '@bayeux/core';
import { Check, ChevronDown, ChevronRight, CircleAlert, FileDiff, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { useGitDaTarefa } from '@/git/useGitDaTarefa';
import { podeAprovar } from '@/git/estado';
import { AoAprovar, AoAprovarWorkspace, useLeituraDaPrevia } from '@/git/PreviaPublicacao';
import { cn } from '@/lib/utils';
import type { Responder } from './CartaoPergunta';
import { textoDaProva, urlBlobDaProva } from './provas';
import { Carregando } from '@/componentes/Carregando';

const ROTULO_SITUACAO = { modificado: 'M', novo: 'A', removido: 'D', renomeado: 'R' } as const;

function classeLinha(l: string): string {
  if (l.startsWith('+++') || l.startsWith('---')) return 'text-texto-2';
  if (l.startsWith('+')) return 'bg-status-pronto/15 text-texto';
  if (l.startsWith('-')) return 'bg-status-falhou/15 text-texto';
  if (l.startsWith('@@')) return 'text-texto-2';
  return 'text-texto';
}

function Diff({ diff }: { diff: DiffArquivo }) {
  if (!diff.diff) return <p className="px-2 py-1 text-[12px] text-texto-2">Sem diferença para mostrar.</p>;
  return (
    <div className="max-h-80 overflow-auto rounded border border-borda bg-fundo">
      <pre className="min-w-max font-mono text-[11px] leading-[1.5]">
        {diff.diff.split('\n').map((l, i) => (
          <div key={i} className={cn('px-2', classeLinha(l))}>
            {l || ' '}
          </div>
        ))}
      </pre>
      {diff.cortado && <p className="px-2 py-1 text-[11px] text-texto-2">Diff cortado: o arquivo mudou demais para mostrar inteiro.</p>}
    </div>
  );
}

/** Arquivos alterados: cada um abre o diff, buscado no daemon só quando pedido. */
function Arquivos({ pergunta, projetoId }: { pergunta: Pergunta; projetoId: string }) {
  const { cliente } = useApp();
  const [abertos, setAbertos] = useState<Record<string, DiffArquivo | 'carregando' | 'erro'>>({});
  const c = pergunta.conteudo;
  if (c.tipo !== 'entrega') return null;
  if (c.semGit) return <p className="text-[12px] text-texto-2">O projeto não usa git: sem lista de arquivos alterados.</p>;
  if (c.arquivos.length === 0) return <p className="text-[12px] text-texto-2">Nenhum arquivo do projeto alterado.</p>;
  const alternar = async (caminho: string) => {
    if (abertos[caminho]) {
      setAbertos(({ [caminho]: _, ...resto }) => resto);
      return;
    }
    if (!cliente) return;
    setAbertos((a) => ({ ...a, [caminho]: 'carregando' }));
    try {
      const diff = await cliente.diffDaEntrega(projetoId, pergunta.tarefaId, pergunta.id, caminho);
      setAbertos((a) => ({ ...a, [caminho]: diff }));
    } catch {
      setAbertos((a) => ({ ...a, [caminho]: 'erro' }));
    }
  };
  return (
    <ul className="flex flex-col gap-1">
      {c.arquivos.map((a) => {
        const estado = abertos[a.caminho];
        const Seta = estado ? ChevronDown : ChevronRight;
        return (
          <li key={a.caminho} className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => void alternar(a.caminho)}
              aria-expanded={Boolean(estado)}
              className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] text-texto hover:bg-superficie-2"
            >
              <Seta size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
              <span className="w-3 shrink-0 font-mono text-[11px] text-texto-2" title={a.situacao}>
                {ROTULO_SITUACAO[a.situacao]}
              </span>
              <span className="min-w-0 truncate font-mono">{a.caminho}</span>
            </button>
            {estado === 'carregando' && <Carregando tamanho="bloco" />}
            {estado === 'erro' && <p className="px-2 text-[12px] text-texto-2">Não foi possível abrir o diff.</p>}
            {estado && typeof estado === 'object' && <Diff diff={estado} />}
          </li>
        );
      })}
    </ul>
  );
}

const ROTULO_FALTANDO = { prints: 'prints (imagens)', video: 'vídeo', 'saida-testes': 'saída de testes' } as const;

/**
 * Vídeo da prova por `blob:` (revogado ao sair da tela). A URL nasce no efeito e vai para o estado: criada na
 * renderização e memoizada, o StrictMode (dev) a revogaria no cleanup simulado e o vídeo ficaria sem fonte.
 */
export function VideoProva({ prova, rotulo }: { prova: ImagemProva; rotulo: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const nova = urlBlobDaProva(prova.base64, prova.tipo);
    setUrl(nova);
    return () => URL.revokeObjectURL(nova);
  }, [prova]);
  return <video controls src={url ?? undefined} aria-label={rotulo} className="max-h-72 rounded border border-borda" />;
}

/** Provas da entrega pelo tipo: imagem (`<img>`), vídeo (`<video controls>`; `.gif` como imagem) e saída de testes (`<pre>`). */
function Provas({ pergunta, projetoId }: { pergunta: Pergunta; projetoId: string }) {
  const { cliente } = useApp();
  const [imagens, setImagens] = useState<Record<string, ImagemProva | 'erro'>>({});
  const c = pergunta.conteudo;
  if (c.tipo !== 'entrega' || c.provas.length === 0) return null;
  const carregar = async (arquivo: string) => {
    if (!cliente || imagens[arquivo]) return;
    try {
      const img = await cliente.provaDaEntrega(projetoId, pergunta.tarefaId, pergunta.id, arquivo);
      setImagens((a) => ({ ...a, [arquivo]: img }));
    } catch {
      setImagens((a) => ({ ...a, [arquivo]: 'erro' }));
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {c.provas.map((p) => {
        const img = imagens[p.arquivo];
        const fonte = img && typeof img === 'object' ? `data:${img.tipo};base64,${img.base64}` : '';
        const rotulo = p.tipo === 'video' ? 'Ver vídeo' : p.tipo === 'texto' ? 'Ver saída de testes' : 'Ver print';
        return (
          <figure key={p.arquivo} className="flex flex-col gap-1">
            {img && typeof img === 'object' ? (
              p.tipo === 'texto' ? (
                <pre className="max-h-72 overflow-auto rounded border border-borda bg-fundo p-2 font-mono text-[11px] whitespace-pre-wrap text-texto">{textoDaProva(img.base64)}</pre>
              ) : p.tipo === 'video' && img.tipo !== 'image/gif' ? (
                <VideoProva prova={img} rotulo={p.legenda || p.arquivo} />
              ) : (
                <a href={fonte} target="_blank" rel="noreferrer" title="Abrir em tamanho real">
                  <img src={fonte} alt={p.legenda || p.arquivo} className="max-h-72 rounded border border-borda object-contain" />
                </a>
              )
            ) : img === 'erro' ? (
              <p className="text-[12px] text-texto-2">Não foi possível abrir {p.arquivo}.</p>
            ) : (
              <Botao type="button" tamanho="pequeno" variante="fantasma" onClick={() => void carregar(p.arquivo)} className="self-start">
                {rotulo}: {p.arquivo}
              </Botao>
            )}
            {p.legenda && <figcaption className="text-[12px] text-texto-2">{p.legenda}</figcaption>}
          </figure>
        );
      })}
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">{titulo}</h4>
      {children}
    </div>
  );
}

/** Entrega do agente para revisão: o que foi feito, provas e a decisão do usuário (aprovar ou pedir ajustes). */
export function Entrega({ pergunta, projetoId, aberta, responder }: { pergunta: Pergunta; projetoId: string; aberta: boolean; responder: Responder }) {
  const [ajustes, setAjustes] = useState('');
  const { git, repositorios, carregado, erro: erroGit, tentarDeNovo: lerGitDeNovo } = useGitDaTarefa(projetoId, pergunta.tarefaId);
  // Tarefa de workspace (v0.12): um PR por repositório com mudanças.
  const reposComPr = repositorios.filter((r) => !!r.worktree && !!r.repo);
  const workspace = repositorios.length > 0;
  const comPr = workspace ? reposComPr.length > 0 : !!git?.worktree && !!git.repo;
  // A prévia do que vai para o GitHub precisa carregar antes de aprovar (sem ela, aprovar seria às cegas).
  const leitura = useLeituraDaPrevia(projetoId, pergunta.tarefaId, comPr && aberta, pergunta.id);
  // Antes de o git da tarefa carregar, não se sabe se há envio: espera também.
  const liberado = carregado && podeAprovar(comPr, leitura);
  const [pedindo, setPedindo] = useState(false);
  const c = pergunta.conteudo;
  if (c.tipo !== 'entrega') return null;
  const atendidos = c.criterios.filter((x) => x.atendido).length;
  return (
    <>
      <div className="text-[13px] text-texto [&_p]:my-1">
        <Markdown urlTransform={() => ''} components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => <span>[imagem: {alt}]</span> }}>
          {c.resumo}
        </Markdown>
      </div>
      {c.criterios.length > 0 && (
        <Secao titulo={`Critérios de aceite · ${atendidos} de ${c.criterios.length}`}>
          <ul className="flex flex-col gap-1">
            {c.criterios.map((x) => (
              <li key={x.criterio} className="flex items-start gap-1.5 text-[12px]">
                {x.atendido ? (
                  <Check size={14} strokeWidth={1.5} aria-label="Atendido" className="mt-px shrink-0 text-status-pronto" />
                ) : (
                  <CircleAlert size={14} strokeWidth={1.5} aria-label="Não atendido" className="mt-px shrink-0 text-status-falhou" />
                )}
                <span>
                  <span className="text-texto">{x.criterio}</span>
                  {x.como && <span className="block text-texto-2">{x.como}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Secao>
      )}
      {c.comandos.length > 0 && (
        <Secao titulo="Comandos">
          <ul className="flex flex-col gap-1">
            {c.comandos.map((x, i) => (
              <li key={i} className="flex flex-col gap-0.5 text-[12px]">
                <span className="flex items-start gap-1.5">
                  {x.ok ? (
                    <Check size={14} strokeWidth={1.5} aria-label="Passou" className="mt-px shrink-0 text-status-pronto" />
                  ) : (
                    <X size={14} strokeWidth={1.5} aria-label="Falhou" className="mt-px shrink-0 text-status-falhou" />
                  )}
                  <code className="font-mono break-all text-texto">{x.comando}</code>
                </span>
                {x.resultado && <pre className="ml-5 max-h-32 overflow-auto font-mono text-[11px] whitespace-pre-wrap text-texto-2">{x.resultado}</pre>}
              </li>
            ))}
          </ul>
        </Secao>
      )}
      <Secao titulo={c.semGit ? 'Arquivos' : `Arquivos alterados · ${c.arquivos.length}`}>
        <Arquivos pergunta={pergunta} projetoId={projetoId} />
      </Secao>
      {c.provas.length > 0 && (
        <Secao titulo="Provas">
          <Provas pergunta={pergunta} projetoId={projetoId} />
        </Secao>
      )}
      {c.faltando.length > 0 && (
        <p role="status" className="flex items-start gap-1.5 text-[12px] text-texto">
          <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
          <span>Prova pedida pelo passo e não entregue: {c.faltando.map((f) => ROTULO_FALTANDO[f]).join(', ')}.</span>
        </p>
      )}
      {aberta && erroGit && (
        <div role="alert" className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie-2 p-2 text-[12px] text-texto">
          <p className="flex items-start gap-1.5">
            <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
            {erroGit} Aprovar fica desligado até o git da tarefa carregar.
          </p>
          <Botao tamanho="pequeno" className="self-start" onClick={lerGitDeNovo}>
            <RefreshCw size={14} strokeWidth={1.5} /> Tentar de novo
          </Botao>
        </div>
      )}
      {aberta &&
        carregado &&
        (workspace ? (
          <AoAprovarWorkspace repositorios={repositorios} leitura={leitura} />
        ) : (
          <AoAprovar projetoId={projetoId} comWorktree={comPr} leitura={leitura} />
        ))}
      {aberta &&
        (pedindo ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (ajustes.trim()) void responder({ tipo: 'permissao', decisao: 'negar', motivo: ajustes.trim() });
            }}
          >
            <AreaTexto
              aria-label="O que ajustar"
              placeholder="O que precisa mudar…"
              rows={3}
              value={ajustes}
              onChange={(e) => setAjustes(e.target.value)}
              className="text-[13px]"
              autoFocus
            />
            <div className="flex gap-2">
              <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={!ajustes.trim()}>
                Devolver ao agente
              </Botao>
              <Botao type="button" tamanho="pequeno" variante="fantasma" onClick={() => setPedindo(false)}>
                Cancelar
              </Botao>
            </div>
          </form>
        ) : (
          <>
            <div className="flex gap-2">
              <Botao
                type="button"
                tamanho="pequeno"
                variante="primaria"
                disabled={!liberado}
                title={liberado ? undefined : 'Espere a prévia do que vai para o GitHub carregar.'}
                onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir', motivo: '' })}
              >
                <Check size={14} strokeWidth={1.5} />
                {!comPr
                  ? 'Aprovar'
                  : workspace
                    ? reposComPr.some((r) => r.pr)
                      ? 'Aprovar e enviar aos PRs'
                      : 'Aprovar e abrir os PRs'
                    : git?.pr
                      ? 'Aprovar e enviar ao PR'
                      : 'Aprovar e abrir PR'}
              </Botao>
              <Botao type="button" tamanho="pequeno" variante="secundaria" onClick={() => setPedindo(true)}>
                <FileDiff size={14} strokeWidth={1.5} />
                Pedir ajustes
              </Botao>
            </div>
            <p className="text-[11px] text-texto-2">
              {comPr && workspace
                ? `Aprovar faz o commit e o push em cada repositório com mudanças (${reposComPr.map((r) => r.repoId).join(', ')}) e abre ou atualiza um PR em cada; repositório sem mudanças fica sem commit e sem PR. A tarefa vai para Pronto. Pedir ajustes devolve ao agente, na mesma conversa.`
                : comPr
                ? `Aprovar faz o commit na branch ${git!.branch}, o push e ${git!.pr ? `atualiza o PR #${git!.pr.numero}` : 'abre o PR'}; a tarefa vai para Pronto. Pedir ajustes devolve ao agente, na mesma conversa.`
                : 'Aprovar põe a tarefa em Pronto. Pedir ajustes devolve ao agente, na mesma conversa.'}
            </p>
          </>
        ))}
      {pergunta.estado === 'expirada' && <p className="text-[12px] text-texto-2">Substituída por uma entrega mais nova.</p>}
    </>
  );
}
