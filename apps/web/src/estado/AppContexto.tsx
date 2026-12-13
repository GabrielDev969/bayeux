'use client';

import { CONFIGURACOES_PADRAO, type Configuracoes, type ConfiguracoesPatch, type Evento, type Projeto } from '@bayeux/core';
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
import { obterPonte } from '@/api/ponte';
import { ESTADO_INICIAL, reduzirAbas, type AcaoAbas, type EstadoAbas } from './abas';
import {
  NAVEGACAO_INICIAL,
  enderecoDoProjeto,
  projetoDoEndereco,
  reduzirNavegacao,
  type Navegacao,
  type Pagina,
} from './navegacao';
import { aplicarTema } from './tema';
import { tituloDaTarefa } from './tarefas';

export type StatusDaemon = 'sem-ponte' | 'iniciando' | StatusConexao | 'erro';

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
  /** Abas dos agentes (nenhuma na v0.4). */
  abas: EstadoAbas;
  despacharAbas: (acao: AcaoAbas) => void;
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
  const [navegacao, navegar] = useReducer(reduzirNavegacao, NAVEGACAO_INICIAL);
  const enderecoLido = useRef(false);
  const [projetosCarregados, setProjetosCarregados] = useState(false);
  const [aviso, mostrarAviso] = useState<string | null>(null);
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

  // Dados iniciais e eventos ao vivo.
  useEffect(() => {
    if (!cliente) return;
    cliente.obterConfiguracoes().then(setConfiguracoes).catch(() => undefined);
    recarregarProjetos().catch(() => undefined);

    return conectarEventos(
      cliente.url,
      cliente.token,
      (evento) => {
        for (const ouvinte of ouvintes.current) ouvinte(evento);
        if (evento.tipo === 'daemon.status') {
          setVersaoDaemon(evento.versao);
          return;
        }
        // Aba do agente da tarefa: título e ponto de status acompanham a tarefa.
        if (evento.tipo === 'tarefa.criada' || evento.tipo === 'tarefa.atualizada') {
          const { tarefa } = evento;
          despacharAbas({ tipo: 'status', id: `agente:${tarefa.id}`, titulo: tituloDaTarefa(tarefa), status: tarefa.status });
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
  }, [cliente, recarregarProjetos]);

  // Tema: aplica ao mudar a configuração e acompanha o sistema quando for "sistema".
  useEffect(() => {
    aplicarTema(configuracoes.tema);
    const consulta = window.matchMedia('(prefers-color-scheme: dark)');
    const aoMudar = () => aplicarTema(configuracoes.tema);
    consulta.addEventListener('change', aoMudar);
    return () => consulta.removeEventListener('change', aoMudar);
  }, [configuracoes.tema]);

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

  const ir = useCallback((pagina: Pagina) => {
    despacharAbas({ tipo: 'desativar' });
    navegar({ tipo: 'ir', pagina });
  }, []);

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
      ouvirEventos,
      aviso,
    ],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}
