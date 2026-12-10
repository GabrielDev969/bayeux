'use client';

import { CONFIGURACOES_PADRAO, type Configuracoes, type ConfiguracoesPatch, type Projeto } from '@bayeux/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import { ClienteDaemon, ErroDaemon } from '@/api/cliente';
import { conectarEventos, type StatusConexao } from '@/api/eventos';
import { obterPonte } from '@/api/ponte';
import { ESTADO_INICIAL, novaAba, reduzirAbas, type AcaoAbas, type DestinoAba, type EstadoAbas } from './abas';
import { aplicarTema } from './tema';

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
  abas: EstadoAbas;
  despacharAbas: (acao: AcaoAbas) => void;
  abrirDestino: (destino: DestinoAba, titulo: string) => void;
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
  const [aviso, mostrarAviso] = useState<string | null>(null);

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
        if (evento.tipo === 'daemon.status') {
          setVersaoDaemon(evento.versao);
          return;
        }
        recarregarProjetos().catch(() => undefined);
        if (evento.tipo === 'projeto.removido') despacharAbas({ tipo: 'fechar', id: `projeto:${evento.id}` });
        if (evento.tipo === 'projeto.atualizado') {
          despacharAbas({ tipo: 'renomear', id: `projeto:${evento.projeto.id}`, titulo: evento.projeto.nome });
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

  const abrirDestino = useCallback((destino: DestinoAba, titulo: string) => {
    despacharAbas({ tipo: 'abrir', aba: novaAba(destino, titulo) });
  }, []);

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
      abas,
      despacharAbas,
      abrirDestino,
      aviso,
      mostrarAviso,
    }),
    [cliente, statusDaemon, versaoDaemon, erroDaemon, configuracoes, atualizarConfiguracoes, projetos, recarregarProjetos, abas, abrirDestino, aviso],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}
