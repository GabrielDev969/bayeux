'use client';

import { CAMPOS_TAREFA_BAY, SUGESTOES_BAY, type AcaoBay, type ConversaBay, type DestinoBay, type EstadoFala, type EstadoVoz, type RascunhoTarefaBay } from '@bayeux/core';
import { Bell, Check, Ear, EarOff, ExternalLink, Loader2, Mic, MicOff, Plus, Send, Trash2, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { falaLigada, falar, ligarFala, ouvirNivelDaFala, pararDeFalar, usarVozDoBay } from './fala';
import { abrirAjustesMicrofone, ERRO_MICROFONE } from './microfone';
import { esperaRespostaDoUsuario } from './regras';
import { atenderLigado, ligarAtender, tocarAtendi, useMicrofone } from './useMicrofone';

const CHAVE_CONVERSA = 'bayeux.bay.conversa';
const CHAVE_NOME_PULADO = 'bayeux.bay.nome-pulado';
const CHAVE_FALA_PULADA = 'bayeux.bay.fala-pulada';
/** Depois de uma pergunta (ou de um aviso), quanto tempo o Bay espera a resposta. */
const ESPERA_RESPOSTA_MS = 8000;
/** Escutas automáticas seguidas sem o usuário clicar, digitar ou chamar (avisos incluídos). */
const MAX_ESCUTAS_SEGUIDAS = 6;
/** Depois de falar, um respiro antes de voltar a ouvir (o fim do áudio não entra como fala). */
const RESPIRO_MS = 300;
/** Abre o Bay de outros lugares (paleta de comandos): `detail` = `abrir` ou `ouvir`. */
export const EVENTO_BAY = 'bayeux:bay';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

type EstadoBay = 'parado' | 'ouvindo' | 'pensando' | 'falando';

/**
 * Bay, o assistente geral (v0.11): o rosto dele no pé da barra lateral, sempre à vista e sem cobrir nada. Um
 * clique abre a conversa ao lado da barra; com "Atender quando eu chamar", basta dizer "Bay". As ações chegam
 * como cartões e só rodam em "Confirmar".
 */
export function Bay({ recolhida }: { recolhida: boolean }) {
  const { cliente, ouvirEventos, abrirAgente, ir, focarProjeto, configuracoes, atualizarConfiguracoes, projetos } = useApp();
  const [aberto, setAberto] = useState(false);
  const [conversa, setConversa] = useState<ConversaBay | null>(null);
  const [voz, setVoz] = useState<EstadoVoz | null>(null);
  /** A voz do Bay (faber, D-020): baixada à parte; sem ela, fala a voz do sistema. */
  const [fala, setFala] = useState<EstadoFala | null>(null);
  const [nivelFala, setNivelFala] = useState(0);
  const [falaPulada, setFalaPulada] = useState(true);
  const [pensando, setPensando] = useState(false);
  const [falando, setFalando] = useState(false);
  const [comFala, setComFala] = useState(true);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [atender, setAtender] = useState(false);
  const [ouvido, setOuvido] = useState<{ texto: string; chamou: boolean } | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  /** Escutas automáticas seguidas; zera quando o usuário clica, digita ou chama pelo nome. */
  const escutasSeguidas = useRef(0);
  /** Cada fala tem um número; interromper (clique, digitação) muda o número e o fim dela não abre outra escuta. */
  const geracaoFala = useRef(0);
  /** Avisos que chegaram com o painel fechado (o selo no círculo). */
  const [novos, setNovos] = useState(0);
  const [nomePulado, setNomePulado] = useState(true);
  /** O que o tratamento do aviso precisa ler sem refazer a inscrição nos eventos. */
  const agora = useRef({ aberto: false, ocupado: false, anunciar: (_t: string) => {} });
  const enviarRef = useRef<(t: string, porVoz?: boolean) => Promise<void>>(async () => {});

  useEffect(() => {
    setComFala(falaLigada());
    setAtender(atenderLigado());
    setNomePulado(localStorage.getItem(CHAVE_NOME_PULADO) === 'sim');
    setFalaPulada(localStorage.getItem(CHAVE_FALA_PULADA) === 'sim');
  }, []);

  useEffect(() => {
    if (aberto) setNovos(0);
  }, [aberto]);

  // Faber baixada e escolhida: o Bay fala com ela; senão, com a voz do sistema.
  const comFaber = fala?.modelo === 'pronto' && configuracoes.bayVoz === 'faber';
  useEffect(() => {
    usarVozDoBay(comFaber && cliente ? (t, sinal) => cliente.falarComVozDoBay(t, sinal) : null);
    ouvirNivelDaFala(setNivelFala);
    return () => {
      usarVozDoBay(null);
      ouvirNivelDaFala(null);
    };
  }, [comFaber, cliente]);

  const vozPronta = voz?.modelo === 'pronto';
  const mic = useMicrofone({
    url: cliente?.url ?? null,
    token: cliente?.token ?? null,
    atender,
    disponivel: vozPronta,
    aoChamar: () => {
      escutasSeguidas.current = 0;
      calar();
      tocarAtendi();
    },
    aoTranscrito: (t) => void enviarRef.current(t, true),
    aoOuvido: (t, chamou) => setOuvido({ texto: t, chamou }),
    aoNada: (origem) => {
      if (origem === 'clique') setErro('Não ouvi nada. Clique no microfone e fale de novo.');
    },
    aoErro: (m) => {
      setErro(m);
      setAberto(true);
    },
  });

  /** Para de falar sem que o fim da fala abra outra escuta. */
  function calar() {
    geracaoFala.current++;
    pararDeFalar();
  }

  /** Fala e, no fim, volta a ouvir (o microfone fica em pausa enquanto ele fala: não se ouve). */
  const dizer = useCallback(
    (t: string, depois: (() => void) | null) => {
      mic.pausar();
      // O número muda antes de `falar` parar a fala anterior: o fim dela não abre escuta.
      const minha = ++geracaoFala.current;
      falar(
        t,
        () => setFalando(true),
        () => {
          setFalando(false);
          setTimeout(() => {
            mic.retomar();
            if (geracaoFala.current === minha) depois?.();
          }, RESPIRO_MS);
        },
      );
    },
    [mic],
  );

  /** Escuta a resposta por alguns segundos; no máximo MAX_ESCUTAS_SEGUIDAS sem o usuário clicar, digitar ou chamar. */
  const ouvirResposta = useCallback(
    (perguntaId: string | null) => {
      if (escutasSeguidas.current >= MAX_ESCUTAS_SEGUIDAS) return;
      escutasSeguidas.current++;
      void mic.ouvir('resposta', perguntaId, ESPERA_RESPOSTA_MS);
    },
    [mic],
  );

  /** Ação `abrir`: leva à tela pedida (roda sem confirmação, só navega). */
  const navegar = useCallback(
    (a: AcaoBay) => {
      const destino = a.dados['destino'] as DestinoBay | undefined;
      if (!destino) return;
      if (destino === 'tarefa' && a.projetoId && a.tarefaId) return focarProjeto(a.projetoId, { tipo: 'tarefa', tarefaId: a.tarefaId });
      if (destino === 'enviar_tarefa' && a.projetoId && a.tarefaId)
        return focarProjeto(a.projetoId, { tipo: 'tarefa', tarefaId: a.tarefaId, enviar: true });
      if (a.projetoId) {
        const ehWorkspace = projetos.find((p) => p.id === a.projetoId)?.tipo === 'workspace';
        if (destino === 'projeto' || destino === 'workspace')
          return focarProjeto(a.projetoId, { tipo: ehWorkspace ? 'workspace' : 'projeto' });
        if (destino === 'board') return focarProjeto(a.projetoId, { tipo: ehWorkspace ? 'workspace' : 'projeto', secao: 'board' });
        if (destino === 'importar_issues') return focarProjeto(a.projetoId, { tipo: 'tarefas', importar: true });
        if (destino === 'importar_skills') return focarProjeto(a.projetoId, { tipo: 'importacao' });
        if (destino === 'tarefas' || destino === 'grafo' || destino === 'instrucoes') return focarProjeto(a.projetoId, { tipo: destino });
      }
      if (destino === 'projetos' || destino === 'biblioteca' || destino === 'limites' || destino === 'configuracoes') ir({ tipo: destino });
    },
    [focarProjeto, ir, projetos],
  );

  // Estado da voz (e o modelo já começa a carregar no daemon) e a última conversa.
  useEffect(() => {
    if (!cliente) return;
    cliente.estadoVoz().then(setVoz, () => undefined);
    cliente.estadoFala().then(setFala, () => undefined);
    const id = localStorage.getItem(CHAVE_CONVERSA);
    if (id) cliente.conversaBay(id).then(setConversa, () => localStorage.removeItem(CHAVE_CONVERSA));
  }, [cliente]);

  useEffect(
    () =>
      ouvirEventos((e) => {
        if (e.tipo === 'bay.voz') setVoz(e.voz);
        if (e.tipo === 'bay.fala') setFala(e.fala);
        if (e.tipo === 'bay.acao')
          setConversa((c) => (c && c.id === e.conversaId ? { ...c, acoes: c.acoes.map((a) => (a.n === e.acao.n ? e.acao : a)) } : c));
        if (e.tipo === 'bay.aviso') {
          // O aviso entra na conversa mais recente: se a tela mostra outra, passa para ela.
          setConversa((c) => {
            if (c && c.id === e.conversaId) return { ...c, mensagens: [...c.mensagens, e.mensagem] };
            localStorage.setItem(CHAVE_CONVERSA, e.conversaId);
            cliente?.conversaBay(e.conversaId).then(setConversa, () => undefined);
            return c;
          });
          if (!agora.current.aberto) setNovos((n) => n + 1);
          if (e.falar && falaLigada() && !agora.current.ocupado) agora.current.anunciar(e.mensagem.texto);
        }
      }),
    [ouvirEventos, cliente],
  );

  useEffect(() => {
    if (aberto) fim.current?.scrollIntoView?.({ block: 'end' });
  }, [aberto, conversa?.mensagens.length, pensando]);

  const enviar = useCallback(
    async (t: string, porVoz = false) => {
      const msg = t.trim();
      if (!cliente || !msg || pensando) return;
      if (!porVoz) escutasSeguidas.current = 0;
      setErro(null);
      // Por voz, o que o usuário está digitando fica na caixa.
      if (!porVoz) setTexto('');
      setPensando(true);
      calar();
      try {
        let c = conversa;
        if (!c) {
          c = await cliente.novaConversaBay();
          localStorage.setItem(CHAVE_CONVERSA, c.id);
        }
        setConversa({ ...c, mensagens: [...c.mensagens, { papel: 'usuario', texto: msg, acoes: [], pergunta: [], porVoz, aviso: null, em: new Date().toISOString() }] });
        const r = await cliente.falarComBay(c.id, msg, porVoz);
        setConversa(r);
        const ultima = r.mensagens.at(-1);
        const daUltima = (ultima?.acoes ?? []).map((n) => r.acoes[n]).filter((a): a is AcaoBay => !!a);
        for (const a of daUltima) if (a.tipo === 'abrir' && a.estado === 'feita') navegar(a);
        if (daUltima.some((a) => a.tipo !== 'abrir') || r.rascunho) setAberto(true);
        if (ultima?.papel === 'bay' && porVoz) {
          // Conversa contínua: o Bay perguntou algo, há um rascunho sendo montado ou um cartão esperando:
          // volta a ouvir sozinho, sem precisar clicar.
          const espera = esperaRespostaDoUsuario(ultima.texto, !!r.rascunho, (ultima.pergunta ?? []).length > 0);
          const depois = espera ? () => ouvirResposta(ultima.em) : null;
          if (falaLigada()) dizer(ultima.texto, depois);
          else depois?.();
        }
      } catch (e) {
        setErro(mensagem(e, 'Não consegui falar com o Bay.'));
        if (!porVoz) setTexto(msg);
        setAberto(true);
      } finally {
        setPensando(false);
      }
    },
    [cliente, conversa, pensando, navegar, dizer, ouvirResposta],
  );
  enviarRef.current = enviar;

  /** Fala o aviso e escuta uns segundos pela resposta. Com várias janelas abertas, só uma fala (a da trava). */
  const anunciar = useCallback(
    (t: string) => {
      const vai = () => new Promise<void>((ok) => dizer(t, () => (ouvirResposta(null), ok())));
      const travas = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (!travas) return void vai();
      void travas.request('bayeux-bay-fala', { ifAvailable: true }, async (trava) => {
        if (trava) await vai();
      });
    },
    [dizer, ouvirResposta],
  );
  const gravando = mic.estado === 'gravando';
  agora.current = { aberto, ocupado: pensando || falando || gravando || mic.estado === 'transcrevendo', anunciar };

  /** Microfone do painel (e Cmd/Ctrl+J): fala com o Bay; ouvindo, encerra e envia. */
  const aoFalar = useCallback(() => {
    escutasSeguidas.current = 0;
    calar();
    if (gravando) return mic.encerrar();
    if (mic.estado === 'transcrevendo' || pensando) return;
    if (vozPronta) return void mic.ouvir('clique');
    setAberto(true);
  }, [gravando, mic, pensando, vozPronta]);

  // Cmd/Ctrl+J: falar com o Bay. Esc: para de ouvir sem enviar.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        aoFalar();
      } else if (e.key === 'Escape' && gravando) {
        mic.cancelar();
      }
    };
    const aoPedir = (e: Event) => {
      if ((e as CustomEvent<string>).detail === 'ouvir') aoFalar();
      else setAberto(true);
    };
    window.addEventListener('keydown', aoTeclar);
    window.addEventListener(EVENTO_BAY, aoPedir);
    return () => {
      window.removeEventListener('keydown', aoTeclar);
      window.removeEventListener(EVENTO_BAY, aoPedir);
    };
  }, [aoFalar, gravando, mic]);

  async function decidir(a: AcaoBay, decisao: 'confirmar' | 'cancelar' | 'desfazer') {
    if (!cliente || !conversa) return;
    setErro(null);
    setOcupado(a.n);
    try {
      setConversa(await cliente.decidirAcaoBay(conversa.id, a.n, decisao));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível concluir a ação.'));
    } finally {
      setOcupado(null);
    }
  }

  async function descartarRascunho() {
    if (!cliente || !conversa) return;
    try {
      setConversa(await cliente.descartarRascunhoBay(conversa.id));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível descartar o rascunho.'));
    }
  }

  function novaConversa() {
    localStorage.removeItem(CHAVE_CONVERSA);
    setConversa(null);
    setErro(null);
    calar();
  }

  const ultimaQueCita = new Map<number, number>();
  conversa?.mensagens.forEach((m, i) => m.acoes.forEach((n) => ultimaQueCita.set(n, i)));

  const estado: EstadoBay = gravando ? 'ouvindo' : pensando || mic.estado === 'transcrevendo' ? 'pensando' : falando ? 'falando' : 'parado';
  const atento = atender && vozPronta && (mic.estado === 'atento' || mic.estado === 'conferindo');
  const rotuloEstado =
    estado === 'ouvindo' ? 'Ouvindo…' : estado === 'pensando' ? 'Pensando…' : estado === 'falando' ? 'Falando…' : null;
  const nivel = estado === 'falando' ? nivelFala : estado === 'ouvindo' ? mic.nivel : 0;

  return (
    <>
      {aberto && (
        <section
          className={cn(
            'fixed bottom-9 z-40 flex h-[min(560px,calc(100vh-6rem))] w-[min(400px,calc(100vw-5rem))] flex-col overflow-hidden rounded-lg border border-borda bg-superficie shadow-lg',
            // Ao lado da barra lateral, alinhada com o Bay (barra aberta: 15 rem; recolhida: 3 rem).
            recolhida ? 'left-14' : 'left-[15.5rem]',
          )}
          aria-label="Conversa com o Bay"
          data-testid="painel-bay"
        >
          <header className="flex items-center gap-2 border-b border-borda px-3 py-2">
            <RostoBay estado={estado} nivel={nivel} tamanho={32} />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-medium text-texto">Bay</h2>
              <p className="truncate text-[11px] text-texto-2" aria-live="polite">
                {rotuloEstado ?? (conversa && conversa.custoUsd > 0 ? `Esta conversa: US$ ${conversa.custoUsd.toFixed(3)}` : 'Seu assistente dos projetos')}
              </p>
            </div>
            <Botao
              tamanho="icone"
              variante="fantasma"
              aria-label="Atender quando eu chamar"
              aria-pressed={atender}
              title={
                !vozPronta
                  ? 'Baixe o modelo de voz para atender quando você chama'
                  : atender
                    ? 'Atendendo: diga "Bay" (o microfone fica aberto; só trechos com voz são transcritos, aqui no computador)'
                    : 'Atender quando eu chamar ("Bay")'
              }
              disabled={!vozPronta}
              onClick={() => {
                ligarAtender(!atender);
                setAtender(!atender);
              }}
            >
              {atender ? <Ear strokeWidth={1.5} /> : <EarOff strokeWidth={1.5} />}
            </Botao>
            <Botao
              tamanho="icone"
              variante="fantasma"
              aria-label={comFala ? 'Desligar a resposta falada' : 'Ligar a resposta falada'}
              title={comFala ? 'O Bay responde falando quando você fala' : 'Resposta falada desligada'}
              onClick={() => {
                ligarFala(!comFala);
                setComFala(!comFala);
              }}
            >
              {comFala ? <Volume2 strokeWidth={1.5} /> : <VolumeX strokeWidth={1.5} />}
            </Botao>
            <Botao tamanho="icone" variante="fantasma" aria-label="Nova conversa" title="Nova conversa" onClick={novaConversa}>
              <Plus strokeWidth={1.5} />
            </Botao>
            <Botao tamanho="icone" variante="fantasma" aria-label="Fechar a conversa com o Bay" onClick={() => setAberto(false)}>
              <X strokeWidth={1.5} />
            </Botao>
          </header>
          {atender && vozPronta && (
            <p className="truncate border-b border-borda px-3 py-1 text-[11px] text-texto-2" data-testid="bay-ouvido" aria-live="polite">
              {ouvido ? `Ouvi: “${ouvido.texto}”${ouvido.chamou ? ' · chamou o Bay' : ' · não era comigo'}` : 'Atendendo: diga “Bay”'}
            </p>
          )}

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto bg-superficie-2 p-3" aria-live="polite">
            {fala && fala.modelo !== 'pronto' && configuracoes.bayVoz === 'faber' && !falaPulada && (
              <CartaoFala
                fala={fala}
                baixar={() => {
                  setErro(null);
                  cliente
                    ?.baixarFala()
                    .then(() => cliente.estadoFala())
                    .then(setFala, (e: unknown) => setErro(mensagem(e, 'Não foi possível baixar a voz do Bay.')));
                }}
                pular={() => {
                  localStorage.setItem(CHAVE_FALA_PULADA, 'sim');
                  setFalaPulada(true);
                }}
              />
            )}
            {voz && voz.modelo !== 'pronto' && (
              <CartaoVoz
                voz={voz}
                baixar={() => {
                  setErro(null);
                  // O progresso e o "pronto" chegam pelo evento bay.voz (podem chegar antes desta resposta): relê o estado no fim.
                  cliente
                    ?.baixarModeloVoz()
                    .then(() => cliente.estadoVoz())
                    .then(setVoz, (e: unknown) => setErro(mensagem(e, 'Não foi possível baixar o modelo de voz.')));
                }}
              />
            )}
            {!configuracoes.bayNome && !nomePulado && (
              <PedirNome
                salvar={(nome) => void atualizarConfiguracoes({ bayNome: nome }).catch((e: unknown) => setErro(mensagem(e, 'Não foi possível salvar o nome.')))}
                pular={() => {
                  localStorage.setItem(CHAVE_NOME_PULADO, 'sim');
                  setNomePulado(true);
                }}
              />
            )}
            {!conversa?.mensagens.length && (
              <div className="flex flex-col gap-1.5 text-[13px] text-texto-2">
                <p>Oi! Eu olho todos os seus projetos. Pergunte o que quiser; antes de mudar ou gastar algo, eu peço sua confirmação.</p>
                {SUGESTOES_BAY.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void enviar(s)}
                    className="rounded-md border border-borda bg-superficie px-2 py-1 text-left text-texto hover:bg-superficie-2"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {conversa?.mensagens.map((m, i) => (
              <div
                key={`${m.em}#${i}`}
                className={cn(
                  'flex max-w-[92%] flex-col gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px]',
                  m.papel === 'usuario' ? 'self-end bg-primaria text-texto-primaria' : 'self-start bg-superficie text-texto',
                  m.papel === 'erro' && 'text-status-falhou',
                )}
                data-papel={m.papel}
                data-aviso={m.aviso?.categoria}
              >
                <p className="whitespace-pre-wrap">
                  {m.porVoz && <Mic size={12} strokeWidth={1.5} className="mr-1 inline align-[-1px]" aria-label="Por voz" />}
                  {m.aviso && <Bell size={12} strokeWidth={1.5} className="mr-1 inline align-[-1px] text-primaria" aria-label="Aviso" />}
                  {m.texto}
                </p>
                {m.aviso?.projetoId && m.aviso.tarefaId && (
                  <Botao
                    tamanho="pequeno"
                    variante="secundaria"
                    className="self-start"
                    onClick={() => void abrirAgente({ projetoId: m.aviso!.projetoId!, tarefaId: m.aviso!.tarefaId! })}
                  >
                    <ExternalLink size={14} strokeWidth={1.5} /> Abrir a tarefa
                  </Botao>
                )}
                {m.acoes.map((n) => {
                  const a = conversa.acoes[n];
                  // O cartão aparece uma vez, na última mensagem que fala dele; o do rascunho pendente fica no rascunho.
                  if (ultimaQueCita.get(n) !== i || (conversa.rascunho?.acao === n && a?.estado === 'pendente')) return null;
                  return a ? (
                    <CartaoAcao
                      key={n}
                      a={a}
                      ocupado={ocupado === n}
                      decidir={(d) => void decidir(a, d)}
                      abrir={a.projetoId && a.tarefaId ? () => void abrirAgente({ projetoId: a.projetoId!, tarefaId: a.tarefaId! }) : null}
                    />
                  ) : null;
                })}
              </div>
            ))}
            {conversa?.rascunho && (
              <CartaoRascunho
                r={conversa.rascunho}
                acao={conversa.rascunho.acao !== null ? (conversa.acoes[conversa.rascunho.acao] ?? null) : null}
                ocupado={ocupado !== null}
                criar={(a) => void decidir(a, 'confirmar')}
                descartar={() => void descartarRascunho()}
              />
            )}
            {pensando && (
              <p className="flex items-center gap-1.5 text-[13px] text-texto-2">
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden />
                Pensando…
              </p>
            )}
            <div ref={fim} />
          </div>

          {erro && (
            <div className="px-3 pt-2">
              <Aviso>
                {erro.startsWith(ERRO_MICROFONE) ? erro.slice(ERRO_MICROFONE.length).trim().replace(/^./, (c) => c.toUpperCase()) : erro}
                {erro.startsWith(ERRO_MICROFONE) && (
                  <Botao tamanho="pequeno" variante="secundaria" className="mt-1.5" onClick={abrirAjustesMicrofone}>
                    Abrir Ajustes do microfone
                  </Botao>
                )}
              </Aviso>
            </div>
          )}
          <form
            className="flex items-end gap-1.5 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar(texto);
            }}
          >
            <textarea
              aria-label="Mensagem para o Bay"
              placeholder="Ex.: o que está esperando por mim?"
              value={texto}
              rows={2}
              onChange={(e) => {
                setTexto(e.target.value);
                // Digitando: para de ouvir sem mandar nada (e de falar).
                if (gravando) mic.cancelar();
                if (falando) calar();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void enviar(texto);
                }
              }}
              className="min-w-0 flex-1 resize-none rounded-md border border-borda bg-superficie px-2 py-1 text-[13px] text-texto placeholder:text-texto-2"
            />
            <Botao
              tamanho="icone"
              variante="secundaria"
              aria-label={gravando ? 'Parar de ouvir e enviar' : 'Falar com o Bay'}
              title={vozPronta ? 'Falar (Cmd/Ctrl+J)' : 'Baixe o modelo de voz para falar'}
              disabled={!vozPronta || pensando || mic.estado === 'transcrevendo'}
              onClick={aoFalar}
            >
              {gravando ? <MicOff strokeWidth={1.5} /> : <Mic strokeWidth={1.5} />}
            </Botao>
            <Botao type="submit" variante="primaria" tamanho="icone" aria-label="Enviar para o Bay" disabled={!texto.trim() || pensando}>
              <Send strokeWidth={1.5} />
            </Botao>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-keyshortcuts="Meta+J Control+J"
        aria-label={`Bay: ${aberto ? 'fechar' : 'abrir'} a conversa${vozPronta ? ' (Cmd/Ctrl+J para falar)' : ''}${atento ? '; atento: diga Bay' : ''}${novos ? `. ${novos === 1 ? '1 aviso novo' : `${novos} avisos novos`}` : ''}`}
        title={recolhida ? (rotuloEstado ?? (atento ? 'Bay · atento: diga “Bay”' : 'Bay')) : undefined}
        className={cn(
          'mb-1 flex w-full items-center gap-2.5 rounded-lg py-1.5 text-left transicao transition-colors focus-visible:outline-2 focus-visible:outline-primaria',
          recolhida ? 'justify-center px-0' : 'px-1.5',
          aberto ? 'bg-azul-claro' : 'hover:bg-superficie',
        )}
        data-testid="botao-bay"
        data-estado={estado}
      >
        <span className="relative shrink-0">
          <RostoBay estado={estado} nivel={nivel} tamanho={recolhida ? 30 : 34} atento={atento} />
          {novos > 0 && !aberto && (
            <span
              className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primaria px-1 text-[10px] leading-none font-semibold text-texto-primaria"
              data-testid="bay-avisos"
              aria-hidden
            >
              {novos}
            </span>
          )}
        </span>
        {!recolhida && (
          <span className="flex min-w-0 flex-col">
            <span className="text-[13px] font-medium text-texto">Bay</span>
            <span className="truncate text-[11px] text-texto-2" aria-live="polite" data-testid="bay-estado">
              {rotuloEstado ?? (atento ? 'Atento: diga “Bay”' : 'Seu assistente')}
            </span>
          </span>
        )}
      </button>
    </>
  );
}

/**
 * O rosto do Bay num círculo, com um anel que mostra o estado: ouvindo (pulsa com a voz), pensando (gira),
 * falando (pulsa com a fala) e atento ao nome (um ponto).
 */
function RostoBay({ estado, nivel, tamanho, atento = false }: { estado: EstadoBay; nivel: number; tamanho: number; atento?: boolean }) {
  const ativo = estado !== 'parado';
  return (
    <span className="relative inline-flex shrink-0" style={{ width: tamanho, height: tamanho }}>
      {(estado === 'ouvindo' || estado === 'falando') && (
        <span
          className="absolute inset-0 rounded-full bg-primaria/30 transition-transform duration-75 motion-reduce:hidden"
          style={{ transform: `scale(${1.15 + Math.min(1, nivel) * 0.45})` }}
          aria-hidden
        />
      )}
      {estado === 'pensando' && (
        <span className="absolute -inset-0.5 animate-spin rounded-full border-2 border-primaria border-t-transparent motion-reduce:animate-none" aria-hidden />
      )}
      <img
        src="/bay/bay-rosto.png"
        alt=""
        width={tamanho}
        height={tamanho}
        draggable={false}
        className={cn('relative rounded-full border bg-superficie object-cover', ativo ? 'border-primaria' : 'border-borda')}
        style={{ width: tamanho, height: tamanho }}
      />
      {atento && !ativo && (
        <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-superficie-2 bg-primaria" data-testid="bay-atento" aria-hidden />
      )}
    </span>
  );
}

/** Na primeira conversa: como o Bay chama o usuário nos avisos (fica nas configurações; nada é deduzido da conta). */
function PedirNome({ salvar, pular }: { salvar: (nome: string) => void; pular: () => void }) {
  const [nome, setNome] = useState('');
  return (
    <form
      className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie p-2 text-[13px]"
      data-testid="pedir-nome-bay"
      onSubmit={(e) => {
        e.preventDefault();
        if (nome.trim()) salvar(nome.trim());
      }}
    >
      <label htmlFor="nome-bay" className="font-medium text-texto">
        Como quer que eu te chame?
      </label>
      <p className="text-texto-2">Uso o nome quando aviso que um agente terminou ou está esperando você.</p>
      <div className="flex gap-1.5">
        <input
          id="nome-bay"
          value={nome}
          maxLength={40}
          onChange={(e) => setNome(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-borda bg-fundo px-2 text-texto focus-visible:outline-2 focus-visible:outline-primaria"
        />
        <Botao tamanho="pequeno" variante="primaria" type="submit" disabled={!nome.trim()}>
          Salvar
        </Botao>
        <Botao tamanho="pequeno" variante="fantasma" type="button" onClick={pular}>
          Agora não
        </Botao>
      </div>
    </form>
  );
}

/** Convite para baixar a voz do Bay (faber), com o tamanho e as licenças do que vem no download. */
export function CartaoFala({ fala, baixar, pular }: { fala: EstadoFala; baixar: () => void; pular?: () => void }) {
  const pct = Math.round((fala.progresso ?? 0) * 100);
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie p-2 text-[13px]" data-testid="cartao-fala">
      <p className="font-medium text-texto">A voz do Bay</p>
      {fala.modelo === 'baixando' ? (
        <>
          <p className="text-texto-2">Baixando a voz… {pct}%</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-superficie-2" role="progressbar" aria-label="Baixando a voz do Bay" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primaria transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        </>
      ) : (
        <>
          <p className="text-texto-2">
            Uma voz própria para o Bay, gerada na sua máquina ({fala.nome}). Download de ~{fala.tamanhoMb} MB; depois funciona sem internet.
          </p>
          <ul className="text-[12px] text-texto-2">
            {fala.licencas.map((l) => (
              <li key={l.nome}>
                {l.nome}: {l.licenca}
              </li>
            ))}
          </ul>
          {fala.erro && <p className="text-status-falhou">{fala.erro}</p>}
          <div className="flex gap-1.5">
            <Botao tamanho="pequeno" variante="primaria" onClick={baixar}>
              Baixar a voz do Bay
            </Botao>
            {pular && (
              <Botao tamanho="pequeno" variante="fantasma" onClick={pular}>
                Agora não
              </Botao>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CartaoVoz({ voz, baixar }: { voz: EstadoVoz; baixar: () => void }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie p-2 text-[13px]" data-testid="cartao-voz">
      <p className="font-medium text-texto">Falar com o Bay</p>
      {voz.modelo === 'baixando' ? (
        <>
          <p className="text-texto-2">Baixando o modelo de voz… {Math.round((voz.progresso ?? 0) * 100)}%</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-superficie-2" role="progressbar" aria-valuenow={Math.round((voz.progresso ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primaria transition-[width]" style={{ width: `${Math.round((voz.progresso ?? 0) * 100)}%` }} />
          </div>
        </>
      ) : (
        <>
          <p className="text-texto-2">
            Para ouvir você, o Bay transcreve a fala aqui no computador: o áudio não sai da máquina. Antes, é preciso baixar o modelo de voz ({voz.nome}, ~{voz.tamanhoMb} MB), uma vez só.
          </p>
          {voz.erro && <p className="text-status-falhou">{voz.erro}</p>}
          <Botao tamanho="pequeno" variante="primaria" className="self-start" onClick={baixar}>
            Baixar o modelo de voz
          </Botao>
        </>
      )}
    </div>
  );
}

/** Corpo de cada issue do envio ao GitHub (vem em `dados.envio`), para ler tudo antes de confirmar. */
function corposDoEnvio(a: AcaoBay): { chave: string; rotulo: string; corpo: string }[] {
  if (a.tipo !== 'enviar_tarefa_github') return [];
  const envio = a.dados['envio'] as { issues?: { repo: string; corpo: string }[]; raiz?: { corpo: string } | null } | undefined;
  return [
    ...(envio?.issues ?? []).map((i) => ({ chave: i.repo, rotulo: i.repo, corpo: i.corpo })),
    ...(envio?.raiz ? [{ chave: 'raiz', rotulo: 'issue raiz', corpo: envio.raiz.corpo }] : []),
  ];
}

export function CartaoAcao({
  a,
  ocupado,
  decidir,
  abrir,
}: {
  a: AcaoBay;
  ocupado: boolean;
  decidir: (d: 'confirmar' | 'cancelar' | 'desfazer') => void;
  abrir: (() => void) | null;
}) {
  const arquivo = a.tipo === 'propor_equipe' || a.tipo === 'propor_agente';
  const rotuloEstado = {
    pendente: '',
    feita: a.confirmadaPor === 'voz' ? 'Confirmada por voz' : a.confirmadaPor === 'texto' ? 'Confirmada por texto' : 'Feita',
    cancelada: 'Cancelada',
    falhou: 'Falhou',
    desfeita: 'Desfeita',
  }[a.estado];
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie-2 p-2 text-texto" data-testid={`acao-bay-${a.tipo}`} data-estado={a.estado}>
      <div className="flex items-start gap-1.5">
        <p className="flex-1 text-[13px] font-medium">{a.titulo}</p>
        {rotuloEstado && (
          <span className={cn('text-[11px]', a.estado === 'falhou' ? 'text-status-falhou' : 'text-texto-2')}>{rotuloEstado}</span>
        )}
      </div>
      {arquivo ? (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-texto-2">Ver o arquivo</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-superficie p-1.5 font-mono text-[11px] whitespace-pre-wrap">{a.detalhes[0]}</pre>
        </details>
      ) : (
        a.detalhes.map((d, i) => (
          <p key={i} className="text-[12px] whitespace-pre-wrap text-texto-2">
            {d}
          </p>
        ))
      )}
      {corposDoEnvio(a).map((c) => (
        <details key={c.chave} className="text-[12px]">
          <summary className="cursor-pointer text-texto-2">Ver corpo completo ({c.rotulo})</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-superficie p-1.5 font-mono text-[11px] whitespace-pre-wrap">{c.corpo}</pre>
        </details>
      ))}
      {a.aviso && <p className="text-[12px] text-texto">Atenção: {a.aviso}</p>}
      {a.erros.map((e) => (
        <p key={e} className="text-[12px] text-status-falhou">
          {e}
        </p>
      ))}
      {a.resultado && <p className="text-[12px]">{a.resultado}</p>}
      <div className="flex flex-wrap gap-1">
        {a.estado === 'pendente' && (
          <>
            <Botao tamanho="pequeno" variante="primaria" disabled={ocupado || a.erros.length > 0} onClick={() => decidir('confirmar')}>
              {ocupado ? <Loader2 className="animate-spin" strokeWidth={1.5} /> : <Check strokeWidth={1.5} />}
              Confirmar
            </Botao>
            <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => decidir('cancelar')}>
              Cancelar
            </Botao>
          </>
        )}
        {a.estado === 'feita' && arquivo && (
          <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => decidir('desfazer')}>
            <Undo2 strokeWidth={1.5} />
            Desfazer
          </Botao>
        )}
        {a.estado === 'feita' && abrir && (
          <Botao tamanho="pequeno" variante="fantasma" onClick={abrir}>
            <ExternalLink strokeWidth={1.5} />
            Abrir a tarefa
          </Botao>
        )}
      </div>
    </div>
  );
}

/** A tarefa que o Bay está montando: o que já foi dito, o que falta (em cinza), Criar e Descartar. */
function CartaoRascunho({
  r,
  acao,
  ocupado,
  criar,
  descartar,
}: {
  r: RascunhoTarefaBay;
  acao: AcaoBay | null;
  ocupado: boolean;
  criar: (a: AcaoBay) => void;
  descartar: () => void;
}) {
  const linhas: [string, string | null][] = [
    ['Projeto', r.nomeProjeto],
    ['Tipo', r.tipoTarefa],
    ['Título', r.titulo],
    ...(r.tipoTarefa ? CAMPOS_TAREFA_BAY[r.tipoTarefa].filter((c) => c.obrigatorio || r.campos[c.campo]).map((c): [string, string | null] => [c.rotulo, r.campos[c.campo] ?? null]) : []),
    ['Onde', r.onde ? `${r.onde}${r.locais.length ? ` → ${r.locais.map((l) => l.nome).join(', ')}` : ''}` : null],
    ['Complexidade', r.complexidade ?? (r.previa ? `${r.previa.complexidade} (sugerida)` : null)],
  ];
  const pronta = acao?.estado === 'pendente';
  return (
    <section className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie p-2 text-[13px] text-texto" aria-label="Rascunho da tarefa" data-testid="rascunho-bay">
      <p className="font-medium">{r.previa ? `Rascunho da ${r.previa.codigo}` : 'Rascunho da tarefa'}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[12px]">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="contents">
            <dt className="text-texto-2">{rotulo}</dt>
            <dd className={cn('whitespace-pre-wrap', !valor && 'text-texto-2 italic')}>{valor ?? (rotulo === 'Onde' || rotulo === 'Complexidade' ? 'opcional' : 'falta')}</dd>
          </div>
        ))}
      </dl>
      {r.faltando.length > 0 && <p className="text-[12px] text-texto-2">Falta: {r.faltando.join(', ')}.</p>}
      <div className="flex flex-wrap gap-1">
        {pronta && acao && (
          <Botao tamanho="pequeno" variante="primaria" disabled={ocupado} onClick={() => criar(acao)}>
            <Check strokeWidth={1.5} />
            Criar
          </Botao>
        )}
        <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={descartar}>
          <Trash2 strokeWidth={1.5} />
          Descartar
        </Botao>
      </div>
    </section>
  );
}
