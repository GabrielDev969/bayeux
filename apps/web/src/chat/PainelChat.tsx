'use client';

import {
  ESTADOS_VIVOS,
  MODO_PADRAO,
  rotuloPadraoDaEtapa,
  type EstadoSessao,
  type Evento,
  type Mensagem,
  type ModoPermissao,
  type Orquestracao,
  type RespostaPergunta,
  type Tarefa,
} from '@bayeux/core';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  Pause,
  Play,
  Send,
  TriangleAlert,
  UserRound,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { EtiquetaStatus } from '@/tarefas/EtiquetaStatus';
import { CartaoPergunta } from './CartaoPergunta';
import { erroDeRespostaGithub } from './github';
import { AtividadeAgente } from './AtividadeAgente';
import { formatarDuracao } from './duracao';
import { SeletorModo } from './SeletorModo';
import { useConfirmarInicio } from '@/limites/useConfirmarInicio';
import { AnelConversa, ModeloDaConversa } from './UsoConversa';
import { SeletorConta } from '@/contas/SeletorConta';
import { contaDaTarefa, nomeDaConta } from '@/estado/contas';
import { FaixaEquipe } from './FaixaEquipe';
import { linhaDaEquipe, resumoDe } from '@/tarefas/equipe';
import {
  aplicarEvento,
  eventoDaTarefa,
  formatarCusto,
  juntarDetalhe,
  LIMITE_RECOLHER,
  type Conversa,
} from './conversa';
import { Carregando } from '@/componentes/Carregando';

const ROTULO_ESTADO: Record<EstadoSessao, string> = {
  rodando: 'Trabalhando',
  aguardando: 'Aguardando você',
  ociosa: 'Esperando mensagem',
  interrompida: 'Interrompido',
  erro: 'Parou com erro',
};

const mensagemDeErro = (e: unknown, padrao: string) =>
  e instanceof ErroDaemon ? e.message : padrao;

function TextoMarkdown({ texto }: { texto: string }) {
  return (
    <div className="nota-markdown text-[13px] break-words text-texto">
      <Markdown
        urlTransform={() => ''}
        components={{
          // Links do agente não navegam dentro do app.
          a: ({ children }) => <span className="underline">{children}</span>,
          // Imagens nunca carregam: uma URL escrita pelo agente (talvez induzida por conteúdo externo) vazaria dados.
          img: ({ alt }) => <span className="text-texto-2">[imagem{alt ? `: ${alt}` : ''}]</span>,
        }}
      >
        {texto}
      </Markdown>
    </div>
  );
}

function MensagemUsuario({ texto }: { texto: string }) {
  const longa = texto.length > LIMITE_RECOLHER;
  const [aberta, setAberta] = useState(!longa);
  return (
    <div className="ml-6 rounded-lg bg-azul-claro px-3 py-2 text-[13px] text-texto">
      <p className={cn('whitespace-pre-wrap break-words', !aberta && 'line-clamp-4')}>{texto}</p>
      {longa && (
        <button
          type="button"
          onClick={() => setAberta((v) => !v)}
          className="mt-1 flex items-center gap-1 text-[12px] text-texto-2 hover:text-texto"
        >
          {aberta ? (
            <ChevronUp size={12} strokeWidth={1.5} />
          ) : (
            <ChevronDown size={12} strokeWidth={1.5} />
          )}
          {aberta ? 'Recolher' : 'Mostrar tudo'}
        </button>
      )}
    </div>
  );
}

type ConteudoFerramenta = Extract<Mensagem['conteudo'], { papel: 'ferramenta' }>;

/**
 * Uma ferramenta usada pelo agente: rodando (girando), concluída (✓ e quanto tempo levou) ou com erro (✗).
 * Com saída, clicar abre o fim do que ela devolveu.
 */
function LinhaFerramenta({ m, c, vivo }: { m: Mensagem; c: ConteudoFerramenta; vivo: boolean }) {
  const [aberta, setAberta] = useState(false);
  const rodando = !!c.ferramentaId && !c.fim && vivo;
  const duracao = c.fim ? formatarDuracao(Date.parse(c.fim) - Date.parse(m.em)) : null;
  const icone = rodando ? (
    <Loader2
      size={12}
      strokeWidth={1.5}
      className="shrink-0 animate-spin text-primaria"
      aria-label="Rodando"
    />
  ) : c.erro ? (
    <X
      size={12}
      strokeWidth={1.5}
      className="shrink-0 text-status-falhou"
      aria-label="Terminou com erro"
    />
  ) : c.fim ? (
    <Check
      size={12}
      strokeWidth={1.5}
      className="shrink-0 text-status-pronto"
      aria-label="Concluída"
    />
  ) : (
    <Wrench size={12} strokeWidth={1.5} className="shrink-0" />
  );
  const linha = (
    <>
      {icone}
      <span className="shrink-0 font-medium">{c.nome}</span>
      <span className="min-w-0 truncate font-mono text-[11px]">{c.resumo}</span>
      {duracao && <span className="ml-auto shrink-0 pl-1 tabular-nums text-[11px]">{duracao}</span>}
    </>
  );
  if (!c.saida) {
    return (
      <p
        className="flex min-w-0 items-center gap-1.5 text-[12px] text-texto-2"
        title={`${c.nome}: ${c.resumo}`}
      >
        {linha}
      </p>
    );
  }
  return (
    <div className="text-[12px] text-texto-2">
      <button
        type="button"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
        title={`${c.nome}: ${c.resumo}`}
        className="flex w-full min-w-0 items-center gap-1.5 rounded text-left hover:text-texto"
      >
        {linha}
        {aberta ? (
          <ChevronUp size={12} strokeWidth={1.5} className="shrink-0" />
        ) : (
          <ChevronDown size={12} strokeWidth={1.5} className="shrink-0" />
        )}
      </button>
      {aberta && (
        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border border-borda bg-superficie p-2 font-mono text-[11px] text-texto">
          {c.saida}
        </pre>
      )}
    </div>
  );
}

function ItemMensagem({
  m,
  conversa,
  responder,
}: {
  m: Mensagem;
  conversa: Conversa;
  responder: (id: string, r: RespostaPergunta) => Promise<void>;
}) {
  const c = m.conteudo;
  switch (c.papel) {
    case 'usuario':
      return <MensagemUsuario texto={c.texto} />;
    case 'agente':
      return <TextoMarkdown texto={c.texto} />;
    case 'ferramenta':
      return (
        <LinhaFerramenta
          m={m}
          c={c}
          vivo={ESTADOS_VIVOS.includes(conversa.detalhe.sessao.estado)}
        />
      );
    case 'pergunta': {
      const p = conversa.detalhe.perguntas.find((x) => x.id === c.perguntaId);
      return p ? (
        <CartaoPergunta
          pergunta={p}
          projetoId={conversa.detalhe.sessao.projetoId}
          responder={(r) => responder(p.id, r)}
        />
      ) : null;
    }
    case 'sistema':
      return (
        <p
          className={cn(
            'flex items-start gap-1.5 text-[12px]',
            c.nivel === 'erro' ? 'text-texto' : 'text-texto-2',
          )}
        >
          {c.nivel === 'erro' ? (
            <TriangleAlert
              size={14}
              strokeWidth={1.5}
              className="mt-px shrink-0 text-status-falhou"
            />
          ) : (
            <Info size={14} strokeWidth={1.5} className="mt-px shrink-0" />
          )}
          <span className="break-words whitespace-pre-line">{c.texto}</span>
        </p>
      );
  }
}

/**
 * Chat do agente com a tarefa, no painel da direita: mensagens, perguntas e permissões, texto ao vivo,
 * campo de mensagem e interrupção. Sem conversa ainda, oferece iniciar o agente.
 */
export function PainelChat({ projetoId, tarefaId }: { projetoId: string; tarefaId: string }) {
  const { cliente, ouvirEventos, iniciarAgente, contas, projetos } = useApp();
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [semSessao, setSemSessao] = useState(false);
  /** Equipe da tarefa (v0.10); `null` no agente único. */
  const [orq, setOrq] = useState<Orquestracao | null>(null);
  /** Conversa de uma rodada anterior aberta (só leitura); `null` acompanha a da vez. */
  const [vendo, setVendo] = useState<string | null>(null);
  const vendoAtual = useRef<string | null>(null);
  vendoAtual.current = vendo;
  const [tarefa, setTarefa] = useState<Tarefa | null>(null);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [modoInicial, setModoInicial] = useState<ModoPermissao>(MODO_PADRAO);
  /** Conta da conversa nova; `null` usa a da tarefa (ou do projeto). */
  const [contaInicial, setContaInicial] = useState<string | null>(null);
  const { confirmar, dialogo } = useConfirmarInicio();
  const lista = useRef<HTMLDivElement>(null);
  const noFim = useRef(true);
  // Eventos que chegam antes da primeira leitura (ex.: logo depois de iniciar) não podem se perder.
  const pendentes = useRef<Evento[]>([]);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      const sessaoVista = vendoAtual.current;
      const [detalhe, t, o] = await Promise.all([
        sessaoVista
          ? cliente.sessaoPorId(projetoId, tarefaId, sessaoVista)
          : cliente.obterSessao(projetoId, tarefaId),
        cliente.obterTarefa(projetoId, tarefaId),
        cliente.obterOrquestracao(projetoId, tarefaId).catch(() => null),
      ]);
      setTarefa(t.tarefa);
      setOrq(o);
      if (!detalhe) {
        setSemSessao(true);
        setConversa(null);
        return;
      }
      setSemSessao(false);
      let c: Conversa = { detalhe, parcial: '' };
      for (const e of pendentes.current.splice(0)) c = aplicarEvento(c, tarefaId, e);
      setConversa(c);
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível abrir a conversa.'));
    }
  }, [cliente, projetoId, tarefaId]);

  useEffect(() => {
    void carregar();
  }, [carregar, vendo]);

  const conversaAtual = useRef<Conversa | null>(null);
  conversaAtual.current = conversa;

  useEffect(
    () =>
      ouvirEventos((e) => {
        if (e.tipo === 'tarefa.atualizada' && e.tarefa.id === tarefaId) setTarefa(e.tarefa);
        if (e.tipo === 'orquestracao.atualizada' && e.orquestracao.tarefaId === tarefaId)
          setOrq(e.orquestracao);
        // Com a equipe, o bastão passou: a aba acompanha o agente da vez (se não estiver vendo uma rodada antiga).
        if (
          e.tipo === 'orquestracao.atualizada' &&
          e.orquestracao.tarefaId === tarefaId &&
          e.orquestracao.sessaoId &&
          conversaAtual.current &&
          e.orquestracao.sessaoId !== conversaAtual.current.detalhe.sessao.id &&
          !vendoAtual.current
        ) {
          pendentes.current = [];
          void carregar();
          return;
        }
        // Passo de agente do processo de entrega: cada passo é uma conversa nova da mesma tarefa, e a aba acompanha a da vez.
        if (
          e.tipo === 'sessao.atualizada' &&
          e.sessao.tarefaId === tarefaId &&
          conversaAtual.current &&
          e.sessao.id !== conversaAtual.current.detalhe.sessao.id &&
          !vendoAtual.current &&
          ESTADOS_VIVOS.includes(e.sessao.estado)
        ) {
          pendentes.current = [];
          void carregar();
          return;
        }
        if (!eventoDaTarefa(e, tarefaId)) return;
        if (conversaAtual.current) {
          setConversa((c) => (c ? aplicarEvento(c, tarefaId, e) : c));
          return;
        }
        // Ainda sem conversa carregada: guarda o evento e, se a conversa nasceu agora (outra janela,
        // "Abrir em nova conversa"), lê da API.
        pendentes.current.push(e);
        if (e.tipo === 'sessao.atualizada') void carregar();
      }),
    [ouvirEventos, tarefaId, carregar],
  );

  // Rola para o fim quando chega conteúdo, se o usuário já estava no fim.
  useLayoutEffect(() => {
    const el = lista.current;
    if (el && noFim.current) el.scrollTop = el.scrollHeight;
  }, [conversa]);

  async function acao(fazer: () => Promise<unknown>, padrao: string): Promise<boolean> {
    setErro(null);
    setOcupado(true);
    try {
      await fazer();
      return true;
    } catch (e) {
      setErro(mensagemDeErro(e, padrao));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  const aplicarDetalhe = (
    detalhe: Awaited<ReturnType<NonNullable<typeof cliente>['enviarMensagem']>>,
  ) => setConversa((c) => juntarDetalhe(c, detalhe));

  async function enviar() {
    const t = texto.trim();
    if (!cliente || !t) return;
    noFim.current = true;
    const ok = await acao(
      async () => aplicarDetalhe(await cliente.enviarMensagem(projetoId, tarefaId, t)),
      'Não foi possível enviar a mensagem.',
    );
    if (ok) setTexto('');
  }

  const responder = async (perguntaId: string, r: RespostaPergunta) => {
    if (!cliente) return;
    const tipo = conversa?.detalhe.perguntas.find((x) => x.id === perguntaId)?.conteudo.tipo ?? '';
    let mudou = false;
    await acao(async () => {
      try {
        aplicarDetalhe(await cliente.responderPergunta(projetoId, tarefaId, perguntaId, r));
      } catch (e) {
        // Pergunta da porta do GitHub (409): a entrega mudou ou ela expirou; mostra de novo o que vale agora.
        const especifico = erroDeRespostaGithub(e, tipo);
        mudou = !!especifico;
        throw especifico ?? e;
      }
    }, 'Não foi possível responder.');
    if (mudou) await carregar();
  };

  const pausar = () =>
    cliente &&
    void acao(
      async () => aplicarDetalhe(await cliente.pausarSessao(projetoId, tarefaId)),
      'Não foi possível pausar a conversa.',
    );

  const interromper = () =>
    cliente &&
    void acao(
      async () => aplicarDetalhe(await cliente.interromperSessao(projetoId, tarefaId)),
      'Não foi possível interromper.',
    );

  const pararFundo = (fundoId: string) =>
    cliente &&
    void acao(
      async () => aplicarDetalhe(await cliente.pararFundo(projetoId, tarefaId, fundoId)),
      'Não foi possível parar o processo.',
    );

  const mudarModo = (modo: ModoPermissao) =>
    cliente &&
    void acao(
      async () => aplicarDetalhe(await cliente.mudarModo(projetoId, tarefaId, modo)),
      'Não foi possível trocar o modo.',
    );

  const iniciar = () =>
    void acao(async () => {
      if (!(await confirmar(projetoId, tarefaId))) return;
      await iniciarAgente(projetoId, tarefaId, modoInicial, contaInicial ?? undefined);
      await carregar();
    }, 'Não foi possível iniciar o agente.');

  const sessao = conversa?.detalhe.sessao;
  const projeto = projetos.find((p) => p.id === projetoId);
  const contaHerdada = tarefa && projeto ? contaDaTarefa(tarefa, projeto, contas) : null;
  const vivo = sessao ? ESTADOS_VIVOS.includes(sessao.estado) : false;
  /** Rodada anterior da equipe: só leitura. */
  const soLeitura = vendo !== null;

  const continuar = () =>
    cliente &&
    void acao(async () => {
      setVendo(null);
      setOrq(await cliente.continuarEquipe(projetoId, tarefaId));
    }, 'Não foi possível continuar a equipe.');

  const verificar = () =>
    cliente &&
    void acao(async () => {
      setVendo(null);
      setOrq(await cliente.liberarVerificacao(projetoId, tarefaId));
    }, 'Não foi possível rodar a verificação.');

  const assumir = () =>
    cliente &&
    void acao(async () => {
      setVendo(null);
      setOrq(await cliente.assumirTarefa(projetoId, tarefaId));
      await carregar();
    }, 'Não foi possível assumir a tarefa.');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {dialogo}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-borda px-3 py-2">
        <span className="font-mono text-[12px] text-texto-2">{tarefa?.codigo}</span>
        {tarefa && <EtiquetaStatus status={tarefa.status} />}
        {sessao?.agente && (
          <span
            className="text-[11px] text-texto-2"
            data-testid="agente-da-conversa"
            title={sessao.degrau > 0 ? `Escalada: +${sessao.degrau}` : undefined}
          >
            {sessao.agente}
            {sessao.etapa ? ` · ${rotuloPadraoDaEtapa(sessao.etapa)}` : ''}
            {sessao.degrau > 0 ? ` · ↑${sessao.degrau}` : ''}
          </span>
        )}
        {sessao && <ModeloDaConversa sessao={sessao} />}
        {sessao && contas && contas.contas.length > 1 && (
          <span
            className="flex min-w-0 items-center gap-1 text-[11px] text-texto-2"
            title="Conta desta conversa"
            data-testid="conta-da-conversa"
          >
            <UserRound size={12} strokeWidth={1.5} className="shrink-0" />
            <span className="truncate">{nomeDaConta(sessao.contaId, contas)}</span>
          </span>
        )}
        {sessao && (
          <span
            className="ml-auto flex items-center gap-1.5 text-[11px] text-texto-2"
            aria-live="polite"
          >
            {vivo && (
              <span
                className="size-1.5 animate-pulse rounded-full bg-primaria"
                aria-hidden="true"
              />
            )}
            {ROTULO_ESTADO[sessao.estado]}
            <span
              title={`${sessao.tokensEntrada} tokens de entrada, ${sessao.tokensSaida} de saída`}
            >
              · {formatarCusto(sessao.custoUsd)}
            </span>
          </span>
        )}
      </div>

      {orq && (
        <FaixaEquipe
          orquestracao={orq}
          vendo={vendo}
          aoVer={(id) => {
            setVendo(id);
            setConversa(null);
          }}
          aoContinuar={continuar}
          aoAssumir={assumir}
          aoVerificar={verificar}
          ocupado={ocupado}
        />
      )}

      {erro && (
        <div className="px-3 pt-2">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {semSessao && orq ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <Bot size={20} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-64 text-[13px] text-texto-2" aria-live="polite">
            {linhaDaEquipe(resumoDe(orq))}. A conversa do primeiro agente aparece aqui quando ele
            começar.
          </p>
        </div>
      ) : semSessao ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Bot size={20} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-60 text-[13px] text-texto-2">
            O agente do Claude Code faz esta tarefa com o prompt dela, muda o status sozinho e
            pergunta aqui quando precisar.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-1">
            {contaHerdada && contas && contas.contas.length > 1 && (
              <SeletorConta
                valor={contaInicial}
                herdada={{
                  contaId: contaHerdada,
                  origem: tarefa?.contaId ? 'A da tarefa' : 'A do projeto',
                }}
                aoEscolher={setContaInicial}
                desativado={ocupado}
                lado="top"
                rotulo="Conta da conversa"
              />
            )}
            <SeletorModo
              modo={modoInicial}
              aoEscolher={setModoInicial}
              desativado={ocupado}
              avisos={{ plano: 'Equipes com etapas que escrevem (como a padrão) não iniciam neste modo: só equipes de leitura.' }}
            />
            <Botao variante="primaria" tamanho="pequeno" disabled={ocupado} onClick={iniciar}>
              <Play strokeWidth={1.5} />
              {ocupado ? 'Iniciando…' : 'Iniciar com agente'}
            </Botao>
          </div>
        </div>
      ) : !conversa ? (
        <Carregando />
      ) : (
        <>
          <div
            ref={lista}
            role="log"
            aria-label="Conversa com o agente"
            onScroll={(e) => {
              const el = e.currentTarget;
              noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3"
          >
            {conversa.detalhe.mensagens.map((m) => (
              <ItemMensagem key={m.id} m={m} conversa={conversa} responder={responder} />
            ))}
            {conversa.parcial && (
              <div aria-hidden="true" className="opacity-80">
                <TextoMarkdown texto={conversa.parcial} />
              </div>
            )}
          </div>

          {soLeitura ? (
            <div className="flex items-center gap-2 border-t border-borda px-3 py-2 text-[12px] text-texto-2">
              <span className="min-w-0 flex-1 truncate">
                Conversa de {sessao?.agente ?? 'agente'}
                {sessao?.etapa ? ` · ${rotuloPadraoDaEtapa(sessao.etapa)}` : ''}
                {sessao && sessao.rodada > 1 ? ` · rodada ${sessao.rodada}` : ''} — só leitura
              </span>
              <Botao tamanho="pequeno" variante="secundaria" onClick={() => setVendo(null)}>
                Voltar para a da vez
              </Botao>
            </div>
          ) : (
            <>
              <AtividadeAgente
                atividade={conversa.detalhe.atividade}
                vivo={vivo}
                ocupado={ocupado}
                aoParar={interromper}
                aoPararFundo={pararFundo}
              />

              <form
                className="border-t border-borda p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void enviar();
                }}
              >
                <textarea
                  aria-label="Mensagem para o agente"
                  rows={2}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void enviar();
                    }
                  }}
                  placeholder={
                    vivo
                      ? 'O agente está trabalhando; a mensagem vai na próxima vez dele.'
                      : 'Mensagem para o agente…'
                  }
                  className="max-h-40 min-h-14 w-full resize-none rounded-lg border border-borda bg-superficie px-3 py-2 text-[13px] text-texto placeholder:text-texto-2 focus-visible:border-primaria"
                />
                <div className="mt-1.5 flex items-center gap-1">
                  {sessao && (
                    <SeletorModo modo={sessao.modo} aoEscolher={mudarModo} desativado={ocupado} />
                  )}
                  {sessao && <AnelConversa sessao={sessao} />}
                  <div className="flex-1" />
                  {sessao && sessao.estado !== 'erro' && (
                    <Botao
                      tamanho="icone"
                      variante="fantasma"
                      disabled={ocupado}
                      onClick={pausar}
                      aria-label="Pausar e compactar a conversa"
                      title="Pausar: para o agente, resume a conversa e salva o resumo na pasta da tarefa (gasta um pouco para resumir)"
                    >
                      <Pause strokeWidth={1.5} />
                    </Botao>
                  )}
                  <Botao
                    type="submit"
                    tamanho="pequeno"
                    variante="primaria"
                    disabled={ocupado || !texto.trim()}
                    aria-label="Enviar mensagem"
                  >
                    <Send strokeWidth={1.5} />
                    Enviar
                  </Botao>
                </div>
                <p className="mt-1 text-[11px] text-texto-2">
                  Enter envia · Shift+Enter quebra a linha
                </p>
              </form>
            </>
          )}
        </>
      )}
    </div>
  );
}
