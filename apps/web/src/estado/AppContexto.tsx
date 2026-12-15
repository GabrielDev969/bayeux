'use client';

import {
  CONFIGURACOES_PADRAO,
  type Configuracoes,
  type ConfiguracoesPatch,
  type EstadoSessao,
  type Evento,
  type ModoPermissao,
  type Projeto,
  type SessaoResumo,
  type Tarefa,
  type ListaContas,
  type LimitesConta,
} from '@bayeux/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ClienteDaemon, ErroDaemon } from '@/api/cliente';
import { conectarEventos, type StatusConexao } from '@/api/eventos';
import { CHAVE_ESPACO, contaDoProjeto, espacoValido, noEspaco } from './contas';
import { obterPonte } from '@/api/ponte';
import { CHAVE_ABAS, ESTADO_INICIAL, guardarAbas, lerAbasGuardadas, novaAba, reduzirAbas, type AcaoAbas, type EstadoAbas } from './abas';
import {
  NAVEGACAO_INICIAL,
  enderecoDoProjeto,
  projetoDoEndereco,
  reduzirNavegacao,
  type Navegacao,
  type Pagina,
} from './navegacao';
import { reduzirClones, type AcaoClones, type ClonesPorWorkspace } from '@/workspaces/estado';
import { aplicarTema, temaEfetivo, varianteDoIcone } from './tema';
import { tituloDaTarefa } from './tarefas';

export type StatusDaemon = 'sem-ponte' | 'iniciando' | StatusConexao | 'erro';

/** Sessões que abrem aba sozinhas ao abrir o projeto: o agente está ou estava no meio do trabalho. */
const ESTADOS_COM_ABA: readonly EstadoSessao[] = ['rodando', 'aguardando', 'interrompida'];

interface ValorApp {
  cliente: ClienteDaemon | null;
  statusDaemon: StatusDaemon;
  versaoDaemon: string | null;
  erroDaemon: string | null;
  configuracoes: Configuracoes;
  atualizarConfiguracoes: (patch: ConfiguracoesPatch) => Promise<void>;
  projetos: Projeto[];
  recarregarProjetos: () => Promise<void>;
  /** Projeto em foco nesta janela e página no centro. */
  navegacao: Navegacao;
  /** Projeto em foco (`null` sem foco ou enquanto a lista carrega). */
  projetoAtivo: Projeto | null;
  /** Vai para uma página da janela (sai da aba de agente, se houver uma ativa). */
  ir: (pagina: Pagina) => void;
  /** Põe um projeto em foco nesta janela. */
  focarProjeto: (projetoId: string, pagina?: Pagina) => void;
  /** Abre outra janela do app, com o projeto em foco se for informado. */
  novaJanela: (projetoId?: string) => void;
  /** Abas dos agentes. */
  abas: EstadoAbas;
  despacharAbas: (acao: AcaoAbas) => void;
  /** Clones de repositórios de workspace em andamento ou com erro, por workspace (v0.12). */
  clones: ClonesPorWorkspace;
  despacharClones: (acao: AcaoClones) => void;
  /** Conversas com o agente (todas as tarefas), para as abas e a barra de status. */
  sessoes: SessaoResumo[];
  /** Abre (e ativa) a aba do agente da tarefa, pondo o projeto em foco. */
  abrirAgente: (
    alvo: { projetoId: string; tarefaId: string },
    tarefa?: Pick<Tarefa, 'codigo' | 'status'>,
  ) => Promise<void>;
  /**
   * Inicia a tarefa (modo, conta e equipe escolhidos; sem eles, os padrões) e abre a aba dela. Com equipe,
   * a tarefa entra na fila do orquestrador e a aba mostra o agente da vez.
   */
  iniciarAgente: (
    projetoId: string,
    tarefaId: string,
    modo?: ModoPermissao,
    contaId?: string,
    equipe?: string,
  ) => Promise<void>;
  /** Contas conectadas e a padrão geral (`null` até carregar). */
  contas: ListaContas | null;
  /** Limites de uso de cada conta (último valor visto; `null` até carregar). */
  limites: LimitesConta[] | null;
  /** "Espaço" desta janela: só o que roda nessa conta (`null` = todas). */
  espaco: string | null;
  mudarEspaco: (contaId: string | null) => void;
  /** Projetos do espaço escolhido (todos, sem espaço). */
  projetosVisiveis: Projeto[];
  /** Conversas do espaço escolhido (todas, sem espaço). */
  sessoesVisiveis: SessaoResumo[];
  /** Assina os eventos ao vivo do daemon. Devolve a função que cancela. */
  ouvirEventos: (ouvinte: (evento: Evento) => void) => () => void;
  /** Aviso de erro mostrado no topo da área central. */
  aviso: string | null;
  mostrarAviso: (mensagem: string | null) => void;
}

const Contexto = createContext<ValorApp | null>(null);

export function useApp(): ValorApp {
  const valor = useContext(Contexto);
  if (!valor) throw new Error('useApp fora do AppProvider');
  return valor;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [cliente, setCliente] = useState<ClienteDaemon | null>(null);
  const [statusDaemon, setStatusDaemon] = useState<StatusDaemon>('iniciando');
  const [versaoDaemon, setVersaoDaemon] = useState<string | null>(null);
  const [erroDaemon, setErroDaemon] = useState<string | null>(null);
  const [configuracoes, setConfiguracoes] = useState<Configuracoes>(CONFIGURACOES_PADRAO);
  const [projetos, setProjetos] = useState<Projeto[]>([]);
  const [abas, despacharAbas] = useReducer(reduzirAbas, ESTADO_INICIAL);
  const [clones, despacharClones] = useReducer(reduzirClones, {});
  const [navegacao, navegar] = useReducer(reduzirNavegacao, NAVEGACAO_INICIAL);
  const enderecoLido = useRef(false);
  const [projetosCarregados, setProjetosCarregados] = useState(false);
  const [aviso, mostrarAviso] = useState<string | null>(null);
  const [sessoes, setSessoes] = useState<SessaoResumo[]>([]);
  const [contas, setContas] = useState<ListaContas | null>(null);
  const [limites, setLimites] = useState<LimitesConta[] | null>(null);
  const [espacoSalvo, setEspacoSalvo] = useState<string | null>(null);
  // Abas fixadas e divisão voltam ao reabrir (guardadas no navegador da janela).
  const abasLidas = useRef(false);
  useEffect(() => {
    if (!abasLidas.current) {
      abasLidas.current = true;
      const guardadas = lerAbasGuardadas(window.localStorage.getItem(CHAVE_ABAS));
      // A janela abre na página do projeto; a divisão volta quando uma das abas for ativada.
      if (guardadas.abas.length) despacharAbas({ tipo: 'restaurar', abas: guardadas.abas, divididas: guardadas.divididas });
      return;
    }
    window.localStorage.setItem(CHAVE_ABAS, JSON.stringify(guardarAbas(abas)));
  }, [abas]);
  useEffect(() => {
    setEspacoSalvo(window.localStorage.getItem(CHAVE_ESPACO));
  }, []);
  const espaco = espacoValido(espacoSalvo, contas);
  const mudarEspaco = useCallback((contaId: string | null) => {
    setEspacoSalvo(contaId);
    if (contaId) window.localStorage.setItem(CHAVE_ESPACO, contaId);
    else window.localStorage.removeItem(CHAVE_ESPACO);
  }, []);
  const ouvintes = useRef(new Set<(evento: Evento) => void>());

  const ouvirEventos = useCallback((ouvinte: (evento: Evento) => void) => {
    ouvintes.current.add(ouvinte);
    return () => {
      ouvintes.current.delete(ouvinte);
    };
  }, []);

  // Conexão com o daemon via ponte do Electron.
  useEffect(() => {
    const ponte = obterPonte();
    if (!ponte) {
      setStatusDaemon('sem-ponte');
      return;
    }
    let cancelado = false;
    ponte
      .conexao()
      .then(async ({ url, token }) => {
        const novo = new ClienteDaemon(url, token);
        const saude = await novo.saude();
        if (cancelado) return;
        setVersaoDaemon(saude.versao);
        setCliente(novo);
      })
      .catch((erro: unknown) => {
        if (cancelado) return;
        setStatusDaemon('erro');
        setErroDaemon(erro instanceof Error ? erro.message : 'Falha ao conectar ao daemon.');
      });
    return () => {
      cancelado = true;
    };
  }, []);

  const recarregarProjetos = useCallback(async () => {
    if (!cliente) return;
    setProjetos(await cliente.listarProjetos());
    setProjetosCarregados(true);
  }, [cliente]);

  const recarregarSessoes = useCallback(async () => {
    if (!cliente) return;
    setSessoes(await cliente.listarSessoes());
  }, [cliente]);

  // Eventos de sessão chegam em rajadas (texto ao vivo, custo): a lista é relida no máximo a cada 250 ms.
  const timerSessoes = useRef<ReturnType<typeof setTimeout> | null>(null);
  const agendarSessoes = useCallback(() => {
    if (timerSessoes.current) return;
    timerSessoes.current = setTimeout(() => {
      timerSessoes.current = null;
      recarregarSessoes().catch(() => undefined);
    }, 250);
  }, [recarregarSessoes]);

  // Dados iniciais e eventos ao vivo.
  useEffect(() => {
    if (!cliente) return;
    cliente.obterConfiguracoes().then(setConfiguracoes).catch(() => undefined);
    recarregarProjetos().catch(() => undefined);
    recarregarSessoes().catch(() => undefined);
    cliente.listarContas().then(setContas).catch(() => undefined);
    cliente
      .obterLimites()
      .then((r) => setLimites(r.contas))
      .catch(() => undefined);

    return conectarEventos(
      cliente.url,
      cliente.token,
      (evento) => {
        for (const ouvinte of ouvintes.current) ouvinte(evento);
        if (evento.tipo === 'workspace.clone') {
          despacharClones({ tipo: 'evento', evento });
          return;
        }
        if (evento.tipo === 'daemon.status') {
          setVersaoDaemon(evento.versao);
          return;
        }
        if (evento.tipo === 'contas.atualizadas') {
          setContas(evento.lista);
          // Conta nova ou removida muda a lista de limites.
          cliente
            .obterLimites()
            .then((r) => setLimites(r.contas))
            .catch(() => undefined);
          return;
        }
        if (evento.tipo === 'limites.atualizados') {
          const novo = evento.limites;
          setLimites((atual) => {
            const lista = atual ?? [];
            return lista.some((l) => l.contaId === novo.contaId)
              ? lista.map((l) => (l.contaId === novo.contaId ? novo : l))
              : [...lista, novo];
          });
          return;
        }
        // Aba do agente da tarefa: título e ponto de status acompanham a tarefa.
        if (evento.tipo === 'tarefa.criada' || evento.tipo === 'tarefa.atualizada') {
          const { tarefa } = evento;
          despacharAbas({ tipo: 'status', id: `agente:${tarefa.id}`, titulo: tituloDaTarefa(tarefa), status: tarefa.status });
          agendarSessoes();
          return;
        }
        if (
          evento.tipo === 'sessao.atualizada' ||
          evento.tipo === 'sessao.pergunta' ||
          evento.tipo === 'sessao.pergunta.atualizada'
        ) {
          agendarSessoes();
          return;
        }
        // Só eventos de projeto mudam a lista (os do grafo chegam várias vezes por segundo).
        if (!evento.tipo.startsWith('projeto.')) return;
        recarregarProjetos().catch(() => undefined);
        if (evento.tipo === 'projeto.removido') {
          despacharAbas({ tipo: 'fecharDoProjeto', projetoId: evento.id });
          navegar({ tipo: 'sair', projetoId: evento.id });
        }
      },
      setStatusDaemon,
    );
  }, [cliente, recarregarProjetos, recarregarSessoes, agendarSessoes]);

  // Tema e ícone do app: aplica ao mudar a configuração e acompanha o sistema quando for "sistema".
  useEffect(() => {
    const consulta = window.matchMedia('(prefers-color-scheme: dark)');
    const aplicar = () => {
      aplicarTema(configuracoes.tema);
      const variante = varianteDoIcone(configuracoes.iconeApp, temaEfetivo(configuracoes.tema, consulta.matches));
      obterPonte()?.definirIcone?.(variante).catch(() => undefined);
    };
    aplicar();
    consulta.addEventListener('change', aplicar);
    return () => consulta.removeEventListener('change', aplicar);
  }, [configuracoes.tema, configuracoes.iconeApp]);

  const atualizarConfiguracoes = useCallback(
    async (patch: ConfiguracoesPatch) => {
      setConfiguracoes((atual) => ({ ...atual, ...patch }));
      if (!cliente) return;
      try {
        setConfiguracoes(await cliente.atualizarConfiguracoes(patch));
      } catch (erro) {
        setConfiguracoes(await cliente.obterConfiguracoes());
        throw erro instanceof ErroDaemon ? erro : new ErroDaemon('Não foi possível salvar.', 0);
      }
    },
    [cliente],
  );

  const projetosVisiveis = useMemo(
    () => projetos.filter((p) => noEspaco(contaDoProjeto(p, contas), espaco)),
    [projetos, contas, espaco],
  );
  const sessoesVisiveis = useMemo(() => sessoes.filter((s) => noEspaco(s.sessao.contaId, espaco)), [sessoes, espaco]);

  const projetoAtivo = useMemo(() => projetos.find((p) => p.id === navegacao.projetoId) ?? null, [projetos, navegacao.projetoId]);

  // Projeto em foco que não está na lista (ex.: removido antes desta janela abrir): sai do foco.
  // Só confere quando a lista muda; um projeto recém-aberto entra no foco antes de chegar à lista.
  const focoAtual = useRef<string | null>(null);
  focoAtual.current = navegacao.projetoId;
  useEffect(() => {
    const id = focoAtual.current;
    if (projetosCarregados && id && !projetos.some((p) => p.id === id)) navegar({ tipo: 'sair', projetoId: id });
  }, [projetosCarregados, projetos]);

  // O endereço guarda o foco: cada janela nova pode abrir com um projeto (`#projeto=<id>`) e recarregar o mantém.
  // Lido depois de montar, porque a página é gerada estática (sem `window`).
  useEffect(() => {
    if (enderecoLido.current) {
      const endereco = enderecoDoProjeto(navegacao.projetoId);
      if (window.location.hash !== endereco) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${endereco}`);
      }
      return;
    }
    enderecoLido.current = true;
    const projetoId = projetoDoEndereco(window.location.hash);
    if (projetoId) navegar({ tipo: 'focar', projetoId, pagina: { tipo: 'projeto' } });
  }, [navegacao.projetoId]);
  useEffect(() => {
    document.title = projetoAtivo ? `${projetoAtivo.nome} — Bayeux` : 'Bayeux';
  }, [projetoAtivo]);

  // Abas dos agentes do projeto em foco que estão trabalhando, esperando ou foram interrompidos.
  // Cada sessão abre uma vez por projeto em foco: uma aba fechada pelo usuário não volta sozinha.
  const abasVistas = useRef(new Set<string>());
  useEffect(() => {
    const foco = navegacao.projetoId;
    if (!foco) return;
    for (const s of sessoes) {
      if (s.sessao.projetoId !== foco || !ESTADOS_COM_ABA.includes(s.sessao.estado)) continue;
      const chave = `${foco}:${s.sessao.id}`;
      if (abasVistas.current.has(chave)) continue;
      abasVistas.current.add(chave);
      despacharAbas({
        tipo: 'garantir',
        aba: novaAba(
          { tipo: 'agente', projetoId: foco, tarefaId: s.sessao.tarefaId },
          tituloDaTarefa(s),
          s.status,
        ),
      });
    }
  }, [sessoes, navegacao.projetoId]);

  const abrirAgente = useCallback(
    async (
      alvo: { projetoId: string; tarefaId: string },
      tarefa?: Pick<Tarefa, 'codigo' | 'status'>,
    ) => {
      const t =
        tarefa ??
        (cliente ? (await cliente.obterTarefa(alvo.projetoId, alvo.tarefaId)).tarefa : null);
      if (!t) return;
      if (focoAtual.current !== alvo.projetoId)
        navegar({ tipo: 'focar', projetoId: alvo.projetoId });
      despacharAbas({
        tipo: 'abrir',
        aba: novaAba({ tipo: 'agente', ...alvo }, tituloDaTarefa(t), t.status),
      });
    },
    [cliente],
  );

  const iniciarAgente = useCallback(
    async (projetoId: string, tarefaId: string, modo?: ModoPermissao, contaId?: string, equipe?: string) => {
      if (!cliente) return;
      await cliente.iniciarTarefa(projetoId, tarefaId, {
        ...(modo ? { modo } : {}),
        ...(contaId ? { contaId } : {}),
        ...(equipe ? { equipe } : {}),
      });
      await abrirAgente({ projetoId, tarefaId });
      recarregarSessoes().catch(() => undefined);
    },
    [cliente, abrirAgente, recarregarSessoes],
  );

  // Clique numa notificação do sistema: abre a aba do agente da tarefa.
  const abrirAgenteAtual = useRef(abrirAgente);
  abrirAgenteAtual.current = abrirAgente;
  useEffect(() => {
    const ponte = obterPonte();
    return ponte?.aoAbrirTarefa?.((alvo) => {
      abrirAgenteAtual.current(alvo).catch(() => mostrarAviso('Não foi possível abrir a tarefa.'));
    });
  }, []);

  const ir = useCallback((pagina: Pagina) => {
    despacharAbas({ tipo: 'desativar' });
    navegar({ tipo: 'ir', pagina });
  }, []);

  // Clique num alerta de limite: abre o painel de limites.
  useEffect(() => {
    const ponte = obterPonte();
    return ponte?.aoAbrirLimites?.(() => ir({ tipo: 'limites' }));
  }, [ir]);

  const focarProjeto = useCallback((projetoId: string, pagina?: Pagina) => {
    despacharAbas({ tipo: 'desativar' });
    navegar({ tipo: 'focar', projetoId, ...(pagina ? { pagina } : {}) });
  }, []);

  const novaJanela = useCallback(
    (projetoId?: string) => {
      obterPonte()
        ?.novaJanela(projetoId)
        .catch(() => mostrarAviso('Não foi possível abrir outra janela.'));
    },
    [],
  );

  const valor = useMemo<ValorApp>(
    () => ({
      cliente,
      statusDaemon,
      versaoDaemon,
      erroDaemon,
      configuracoes,
      atualizarConfiguracoes,
      projetos,
      recarregarProjetos,
      navegacao,
      projetoAtivo,
      ir,
      focarProjeto,
      novaJanela,
      abas,
      despacharAbas,
      clones,
      despacharClones,
      sessoes,
      abrirAgente,
      iniciarAgente,
      contas,
      limites,
      espaco,
      mudarEspaco,
      projetosVisiveis,
      sessoesVisiveis,
      ouvirEventos,
      aviso,
      mostrarAviso,
    }),
    [
      cliente,
      statusDaemon,
      versaoDaemon,
      erroDaemon,
      configuracoes,
      atualizarConfiguracoes,
      projetos,
      recarregarProjetos,
      navegacao,
      projetoAtivo,
      ir,
      focarProjeto,
      novaJanela,
      abas,
      clones,
      sessoes,
      abrirAgente,
      iniciarAgente,
      contas,
      limites,
      espaco,
      mudarEspaco,
      projetosVisiveis,
      sessoesVisiveis,
      ouvirEventos,
      aviso,
    ],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}
