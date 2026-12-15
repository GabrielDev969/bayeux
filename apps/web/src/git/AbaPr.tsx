'use client';

import {
  ROTULO_DECISAO_PR,
  type ComentarioPr,
  type CorrigirPeloPr,
  type DecisaoPr,
  type PrDetalhe,
  type ProvaPr,
  type RevisaoPr,
} from '@bayeux/core';
import {
  Bot,
  Check,
  CircleAlert,
  ExternalLink,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  ImageIcon,
  MessageSquare,
  RefreshCw,
  Reply,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { cn, formatarData } from '@/lib/utils';
import { MarkdownDoPr } from './PreviaPublicacao';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

const COR_DECISAO: Record<DecisaoPr, string> = {
  aprovado: 'text-status-pronto',
  mudancas: 'text-status-falhou',
  pendente: 'text-texto-2',
};

const ROTULO_REVISAO: Record<RevisaoPr['estado'], string> = {
  aprovado: 'aprovou',
  mudancas: 'pediu mudanças',
  comentario: 'comentou',
  dispensado: 'revisão dispensada',
  pendente: 'revisão pendente',
};

/** Item da conversa do PR: revisão (com texto) ou comentário. */
type ItemConversa =
  | { tipo: 'revisao'; r: RevisaoPr; em: string }
  | { tipo: 'comentario'; c: ComentarioPr; em: string };
type Chave = `${'revisao' | 'conversa' | 'linha'}:${number}`;

function Titulo({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
      {children}
    </h3>
  );
}

/** Prints da entrega: arrastar do app para a descrição do PR no navegador (o GitHub sobe a imagem). */
function PrintsParaOPr({
  projetoId,
  tarefaId,
  provas,
  url,
}: {
  projetoId: string;
  tarefaId: string;
  provas: ProvaPr[];
  url: string;
}) {
  const { cliente } = useApp();
  const ponte = obterPonte();
  const [imagens, setImagens] = useState<Record<string, string>>({});
  const projetoTarefa = provas[0];

  useEffect(() => {
    if (!cliente || !projetoTarefa) return;
    let vivo = true;
    void (async () => {
      const urls: Record<string, string> = {};
      for (const p of provas) {
        try {
          const img = await cliente.provaDaEntrega(projetoId, tarefaId, p.perguntaId, p.arquivo);
          urls[p.arquivo] = `data:${img.tipo};base64,${img.base64}`;
        } catch {
          // sem miniatura
        }
      }
      if (vivo) setImagens(urls);
    })();
    return () => {
      vivo = false;
    };
  }, [cliente, provas, projetoTarefa, projetoId, tarefaId]);

  if (!provas.length) return null;
  return (
    <section
      className="rounded-lg border border-borda bg-superficie p-3"
      data-testid="prints-do-pr"
    >
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-texto">
        <ImageIcon size={14} strokeWidth={1.5} />
        Prints para a descrição do PR
      </p>
      <p className="mt-1 text-[12px] text-texto-2">
        A API do GitHub não sobe imagens. Abra o PR no navegador, clique em editar a descrição e
        arraste cada print daqui para o campo de texto: o GitHub sobe a imagem e escreve o link. Os
        prints não entram no commit.
      </p>
      <div className="mt-2 flex flex-wrap items-start gap-3">
        {provas.map((p) => (
          <figure key={p.arquivo} className="flex w-36 flex-col gap-1">
            <div
              draggable={!!ponte?.arrastarPrint}
              onDragStart={(e) => {
                if (!ponte?.arrastarPrint) return;
                e.preventDefault();
                ponte.arrastarPrint(p.caminho);
              }}
              title={
                ponte?.arrastarPrint ? 'Arraste para a descrição do PR no navegador' : p.arquivo
              }
              className={cn(
                'flex h-24 items-center justify-center overflow-hidden rounded border border-borda bg-fundo',
                ponte?.arrastarPrint && 'cursor-grab',
              )}
            >
              {imagens[p.arquivo] ? (
                <img
                  src={imagens[p.arquivo]}
                  alt={p.descricao || p.arquivo}
                  className="max-h-full max-w-full object-contain"
                  draggable={false}
                />
              ) : (
                <ImageIcon size={18} strokeWidth={1.5} className="text-texto-2" />
              )}
            </div>
            <figcaption
              className="truncate text-[11px] text-texto-2"
              title={p.descricao || p.arquivo}
            >
              {p.descricao || p.arquivo}
            </figcaption>
            {ponte?.mostrarPrint && (
              <button
                type="button"
                onClick={() => void ponte.mostrarPrint?.(p.caminho)}
                className="flex items-center gap-1 self-start text-[11px] text-texto-2 hover:text-texto"
              >
                <FolderOpen size={12} strokeWidth={1.5} /> Mostrar no Finder
              </button>
            )}
          </figure>
        ))}
      </div>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-texto underline-offset-2 hover:underline"
      >
        <ExternalLink size={12} strokeWidth={1.5} /> Abrir o PR no navegador
      </a>
    </section>
  );
}

function Responder({
  aoEnviar,
  ocupado,
}: {
  aoEnviar: (texto: string) => Promise<boolean>;
  ocupado: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="flex items-center gap-1 text-[12px] text-texto-2 hover:text-texto"
      >
        <Reply size={12} strokeWidth={1.5} /> Responder
      </button>
    );
  }
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (texto.trim())
          void aoEnviar(texto.trim()).then((ok) => ok && (setTexto(''), setAberto(false)));
      }}
    >
      <AreaTexto
        aria-label="Resposta"
        rows={3}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        className="text-[13px]"
        autoFocus
      />
      <div className="flex gap-2">
        <Botao
          type="submit"
          tamanho="pequeno"
          variante="primaria"
          disabled={ocupado || !texto.trim()}
        >
          Responder no GitHub
        </Botao>
        <Botao type="button" tamanho="pequeno" variante="fantasma" onClick={() => setAberto(false)}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

/**
 * A aba do PR (ajuste da v0.9): o PR como está no GitHub, com a decisão das revisões, os prints para
 * anexar, a descrição em markdown, os commits, os arquivos e a conversa. Comentários podem ser
 * respondidos pelo app ou mandados ao agente para corrigir.
 */
/** `repoId`: o PR de um repositório da tarefa de workspace (v0.12). */
export function AbaPr({ projetoId, tarefaId, repoId }: { projetoId: string; tarefaId: string; repoId?: string }) {
  const { cliente, ouvirEventos } = useApp();
  const [pr, setPr] = useState<PrDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [escolhidos, setEscolhidos] = useState<Set<Chave>>(new Set());
  const [instrucao, setInstrucao] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    setCarregando(true);
    try {
      setPr(await cliente.prDaTarefa(projetoId, tarefaId, repoId));
      setErro(null);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler o PR no GitHub.'));
    } finally {
      setCarregando(false);
    }
  }, [cliente, projetoId, tarefaId, repoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Revisões novas (polling) e um envio novo ao PR recarregam a aba.
  useEffect(
    () =>
      ouvirEventos((e) => {
        if ((e.tipo === 'tarefa.pr' || e.tipo === 'tarefa.git') && e.tarefaId === tarefaId)
          void carregar();
      }),
    [ouvirEventos, tarefaId, carregar],
  );

  async function acao(fazer: () => Promise<unknown>, padrao: string): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    try {
      await fazer();
      return true;
    } catch (e) {
      setErro(mensagem(e, padrao));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const responder = (tipo: 'conversa' | 'linha' | 'revisao', id: number) => (texto: string) =>
    acao(async () => {
      await cliente!.responderNoPr(projetoId, tarefaId, { tipo, id, texto, ...(repoId ? { repoId } : {}) });
      await carregar();
    }, 'Não foi possível responder no GitHub.');

  const alternar = (k: Chave) =>
    setEscolhidos((atual) => {
      const novo = new Set(atual);
      if (novo.has(k)) novo.delete(k);
      else novo.add(k);
      return novo;
    });

  const itemDaChave = (k: Chave) => {
    const [tipo, id] = k.split(':');
    const lista =
      tipo === 'revisao' ? pr?.revisoes : pr?.comentarios.filter((c) => c.tipo === tipo);
    return lista?.find((x) => x.id === Number(id));
  };

  const mandarParaOAgente = () =>
    void acao(async () => {
      // Vai o texto que está na tela: se mudou no GitHub, o daemon recusa e a aba recarrega.
      const itens = [...escolhidos].map((k) => {
        const [tipo, id] = k.split(':') as [CorrigirPeloPr['itens'][number]['tipo'], string];
        return { tipo, id: Number(id), corpo: itemDaChave(k)?.corpo ?? '' };
      });
      try {
        await cliente!.corrigirPeloPr(projetoId, tarefaId, {
          itens,
          ...(instrucao.trim() ? { instrucao: instrucao.trim() } : {}),
          responderAoEnviar: true,
          confirmarAchados: confirmado,
          ...(repoId ? { repoId } : {}),
        });
      } catch (e) {
        if (e instanceof ErroDaemon && e.statusCode === 409) void carregar();
        throw e;
      }
      setEscolhidos(new Set());
      setInstrucao('');
      setConfirmado(false);
      setAviso(
        'Enviado ao agente. Acompanhe no chat; ao aprovar a correção, ela vai para o mesmo PR e os comentários recebem "Corrigido em <commit>".',
      );
    }, 'Não foi possível mandar ao agente.');

  if (!pr) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {erro ? (
          <Aviso>{erro}</Aviso>
        ) : (
          <p className="text-[13px] text-texto-2">Lendo o PR no GitHub…</p>
        )}
        {erro && (
          <Botao tamanho="pequeno" className="self-start" onClick={() => void carregar()}>
            <RefreshCw size={14} strokeWidth={1.5} /> Tentar de novo
          </Botao>
        )}
      </div>
    );
  }

  const conversa: ItemConversa[] = [
    ...pr.revisoes
      .filter((r) => r.corpo.trim() || r.estado !== 'comentario')
      .map((r) => ({ tipo: 'revisao' as const, r, em: r.em ?? '' })),
    ...pr.comentarios
      .filter((c) => c.respostaA === null)
      .map((c) => ({ tipo: 'comentario' as const, c, em: c.em ?? '' })),
  ].sort((a, b) => a.em.localeCompare(b.em));
  const respostas = (id: number) => pr.comentarios.filter((c) => c.respostaA === id);
  const podeCorrigir = pr.estado === 'aberto';
  // Comentários escolhidos que pedem confirmação: autor de fora do repositório ou trechos suspeitos.
  const suspeitos = [...escolhidos]
    .map((k) => itemDaChave(k))
    .filter((x): x is NonNullable<typeof x> => !!x && (x.externo || x.achados.length > 0));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-4 pb-6" data-testid="aba-pr">
      {erro && (
        <div className="pb-2">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      {aviso && (
        <p
          role="status"
          className="mb-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto"
        >
          {aviso}
        </p>
      )}

      <header className="flex flex-col gap-1 pb-3">
        <div className="flex items-center gap-2">
          <GitPullRequest size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 truncate text-[14px] font-semibold text-texto underline-offset-2 hover:underline"
          >
            {pr.titulo} <span className="font-normal text-texto-2">#{pr.numero}</span>
          </a>
          <ExternalLink size={12} strokeWidth={1.5} className="shrink-0 text-texto-2" />
          <div className="flex-1" />
          <Botao
            tamanho="icone"
            variante="fantasma"
            aria-label="Atualizar o PR"
            title="Ler de novo no GitHub"
            disabled={carregando}
            onClick={() => void carregar()}
          >
            <RefreshCw strokeWidth={1.5} className={cn(carregando && 'animate-spin')} />
          </Botao>
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-texto-2">
          <span className="text-texto">
            {pr.estado === 'aberto'
              ? pr.rascunho
                ? 'Rascunho'
                : 'Aberto'
              : pr.estado === 'mergeado'
                ? 'Mergeado'
                : 'Fechado'}
          </span>
          <span>·</span>
          <span className={cn('font-medium', COR_DECISAO[pr.decisao])}>
            {ROTULO_DECISAO_PR[pr.decisao]}
          </span>
          <span>·</span>
          <span className="flex items-center gap-1">
            <GitBranch size={12} strokeWidth={1.5} />
            <code className="font-mono text-[11px] text-texto">{pr.head}</code> →{' '}
            <code className="font-mono text-[11px]">{pr.base}</code>
          </span>
          <span>· {pr.repo}</span>
          {pr.autor && <span>· aberto por @{pr.autor}</span>}
        </p>
      </header>

      <div className="flex flex-col gap-5">
        <PrintsParaOPr projetoId={projetoId} tarefaId={tarefaId} provas={pr.provas} url={pr.url} />

        <section>
          <Titulo>Descrição</Titulo>
          {pr.corpo.trim() ? (
            <MarkdownDoPr texto={pr.corpo} />
          ) : (
            <p className="text-[12px] text-texto-2">Sem descrição.</p>
          )}
        </section>

        <section>
          <Titulo>Commits · {pr.commits.length}</Titulo>
          <ul className="flex flex-col gap-1">
            {pr.commits.map((c) => (
              <li key={c.sha} className="flex min-w-0 items-center gap-2 text-[12px]">
                <GitCommitHorizontal
                  size={13}
                  strokeWidth={1.5}
                  className="shrink-0 text-texto-2"
                />
                <a
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 font-mono text-[11px] text-texto underline-offset-2 hover:underline"
                >
                  {c.sha.slice(0, 7)}
                </a>
                <span className="min-w-0 truncate text-texto" title={c.mensagem}>
                  {c.mensagem.split('\n')[0]}
                </span>
                <span className="ml-auto shrink-0 text-[11px] text-texto-2">
                  {c.autor ? `@${c.autor}` : ''}
                  {c.em ? ` · ${formatarData(c.em)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <Titulo>Arquivos · {pr.arquivos.length}</Titulo>
          <ul className="flex flex-col gap-0.5">
            {pr.arquivos.map((a) => (
              <li key={a.caminho} className="flex min-w-0 items-center gap-2 text-[12px]">
                <FileCode2 size={13} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                <span
                  className="min-w-0 truncate font-mono text-[11px] text-texto"
                  title={a.caminho}
                >
                  {a.caminho}
                </span>
                <span className="ml-auto shrink-0 font-mono text-[11px] text-texto-2">
                  +{a.adicoes} −{a.remocoes}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <Titulo>Revisões e comentários · {conversa.length}</Titulo>
          {conversa.length === 0 ? (
            <p className="text-[12px] text-texto-2">
              Ninguém revisou ainda. Quando alguém aprovar, pedir mudanças ou comentar, aparece aqui
              e chega notificação.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {conversa.map((item) => {
                const k: Chave =
                  item.tipo === 'revisao' ? `revisao:${item.r.id}` : `${item.c.tipo}:${item.c.id}`;
                const autor = item.tipo === 'revisao' ? item.r.autor : item.c.autor;
                const corpo = item.tipo === 'revisao' ? item.r.corpo : item.c.corpo;
                const url = item.tipo === 'revisao' ? item.r.url : item.c.url;
                const meu = item.tipo === 'comentario' && item.c.meu;
                return (
                  <li key={k} className="rounded-lg border border-borda bg-superficie p-2.5">
                    <div className="flex items-center gap-2 text-[12px]">
                      {podeCorrigir && !meu && (
                        <input
                          type="checkbox"
                          className="accent-primaria"
                          checked={escolhidos.has(k)}
                          onChange={() => alternar(k)}
                          aria-label={`Mandar o comentário de @${autor} para o agente`}
                        />
                      )}
                      {item.tipo === 'revisao' ? (
                        item.r.estado === 'aprovado' ? (
                          <Check size={14} strokeWidth={1.5} className="text-status-pronto" />
                        ) : item.r.estado === 'mudancas' ? (
                          <CircleAlert size={14} strokeWidth={1.5} className="text-status-falhou" />
                        ) : (
                          <MessageSquare size={14} strokeWidth={1.5} className="text-texto-2" />
                        )
                      ) : (
                        <MessageSquare size={14} strokeWidth={1.5} className="text-texto-2" />
                      )}
                      <span className="font-medium text-texto">@{autor}</span>
                      {(item.tipo === 'revisao' ? item.r.externo : item.c.externo) && (
                        <span
                          className="rounded border border-borda px-1 text-[11px] text-texto-2"
                          title="O autor não é dono, membro nem colaborador do repositório"
                        >
                          pessoa de fora
                        </span>
                      )}
                      {(item.tipo === 'revisao' ? item.r.achados : item.c.achados).length > 0 && (
                        <span
                          className="flex items-center gap-1 text-[11px] text-status-falhou"
                          title="Trechos que parecem instruções para a IA"
                        >
                          <CircleAlert size={12} strokeWidth={1.5} /> trecho suspeito
                        </span>
                      )}
                      <span className="text-texto-2">
                        {item.tipo === 'revisao'
                          ? ROTULO_REVISAO[item.r.estado]
                          : item.c.caminho
                            ? `em ${item.c.caminho}${item.c.linha ? `:${item.c.linha}` : ''}`
                            : 'comentou'}
                      </span>
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-auto shrink-0 text-[11px] text-texto-2 hover:text-texto"
                      >
                        {item.em ? formatarData(item.em) : 'ver'} ↗
                      </a>
                    </div>
                    {corpo.trim() && (
                      <div className="mt-1.5">
                        <MarkdownDoPr texto={corpo} />
                      </div>
                    )}
                    {item.tipo === 'comentario' &&
                      respostas(item.c.id).map((r) => (
                        <div key={r.id} className="mt-2 border-l-2 border-borda pl-2">
                          <p className="text-[11px] text-texto-2">
                            <span className="font-medium text-texto">@{r.autor}</span> ·{' '}
                            {r.em ? formatarData(r.em) : ''}
                          </p>
                          <MarkdownDoPr texto={r.corpo} />
                        </div>
                      ))}
                    <div className="mt-1.5">
                      <Responder
                        ocupado={ocupado}
                        aoEnviar={responder(
                          item.tipo === 'revisao' ? 'revisao' : item.c.tipo,
                          item.tipo === 'revisao' ? item.r.id : item.c.id,
                        )}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {podeCorrigir && escolhidos.size > 0 && (
          <section
            className="sticky bottom-0 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 p-3"
            data-testid="mandar-ao-agente"
          >
            <p className="flex items-center gap-1.5 text-[13px] text-texto">
              <Bot size={14} strokeWidth={1.5} />
              {escolhidos.size === 1
                ? '1 comentário escolhido'
                : `${escolhidos.size} comentários escolhidos`}
            </p>
            <AreaTexto
              aria-label="Instrução para o agente (opcional)"
              placeholder="Instrução extra para o agente (opcional)…"
              rows={2}
              value={instrucao}
              onChange={(e) => setInstrucao(e.target.value)}
              className="text-[13px]"
            />
            <p className="text-[11px] text-texto-2">
              O texto dos revisores vai citado como dado. O agente corrige no mesmo worktree e
              entrega para revisão; ao aprovar, vai um commit novo no mesmo PR e cada comentário
              recebe &quot;Corrigido em &lt;commit&gt;&quot;.
            </p>
            {suspeitos.length > 0 && (
              <label className="flex items-start gap-2 text-[12px] text-texto">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-primaria"
                  checked={confirmado}
                  onChange={(e) => setConfirmado(e.target.checked)}
                />
                <span>
                  Li os comentários marcados como <strong>pessoa de fora</strong> ou{' '}
                  <strong>trecho suspeito</strong> e quero mandar mesmo assim. O agente vai
                  recebê-los como dado, mas texto de terceiros pode tentar desviar o que ele faz.
                </span>
              </label>
            )}
            <Botao
              tamanho="pequeno"
              variante="primaria"
              className="self-start"
              disabled={ocupado || (suspeitos.length > 0 && !confirmado)}
              onClick={mandarParaOAgente}
            >
              <Bot size={14} strokeWidth={1.5} /> Mandar para o agente
            </Botao>
          </section>
        )}
      </div>
    </div>
  );
}
