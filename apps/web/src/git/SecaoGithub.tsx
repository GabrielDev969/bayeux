'use client';

import type { ConexaoGithub } from '@bayeux/core';
import { ExternalLink, GitPullRequest, KeyRound, LogOut } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Configurações → GitHub: login pelo navegador com o GitHub App ou token colado (o token fica no cofre do sistema). */
export function SecaoGithub() {
  const { cliente, ouvirEventos } = useApp();
  const [conexao, setConexao] = useState<ConexaoGithub | null>(null);
  const [clientId, setClientId] = useState('');
  const [token, setToken] = useState('');
  const [usandoToken, setUsandoToken] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!cliente) return;
    cliente
      .conexaoGithub()
      .then((c) => {
        setConexao(c);
        setClientId(c.clientId ?? '');
      })
      .catch((e: unknown) => setErro(mensagem(e, 'Não foi possível ler a conexão com o GitHub.')));
  }, [cliente]);

  useEffect(() => ouvirEventos((e) => e.tipo === 'github.conexao' && setConexao(e.conexao)), [ouvirEventos]);

  async function executar(acao: () => Promise<ConexaoGithub>, padrao: string) {
    setOcupado(true);
    setErro(null);
    try {
      setConexao(await acao());
      return true;
    } catch (e) {
      setErro(mensagem(e, padrao));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function conectar() {
    if (!cliente) return;
    if ((clientId.trim() || null) !== (conexao?.clientId ?? null)) {
      if (!(await executar(() => cliente.salvarClientIdGithub(clientId.trim() || null), 'Não foi possível salvar o Client ID.'))) return;
    }
    await executar(() => cliente.iniciarLoginGithub(), 'Não foi possível iniciar o login.');
  }

  async function enviarToken(e: FormEvent) {
    e.preventDefault();
    if (!cliente) return;
    if (await executar(() => cliente.conectarTokenGithub(token), 'O GitHub não aceitou o token.')) {
      setToken('');
      setUsandoToken(false);
    }
  }

  if (!cliente || !conexao) return null;
  const pendente = conexao.loginPendente;

  return (
    <section aria-labelledby="titulo-github" className="py-4">
      <h2 id="titulo-github" className="font-medium text-texto">
        GitHub
      </h2>
      <p className="mt-0.5 text-[13px] text-texto-2">
        Para abrir PRs, acompanhar o CI e trazer issues como tarefas. O token fica no cofre do sistema e nunca vai para a tela.
      </p>

      {erro && (
        <div className="mt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      {conexao.erro && !erro && (
        <div className="mt-3">
          <Aviso>{conexao.erro}</Aviso>
        </div>
      )}

      {conexao.conectado ? (
        <div className="mt-3 flex items-center gap-3 rounded-lg border border-borda bg-superficie px-3 py-2.5">
          <GitPullRequest size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-texto">@{conexao.login}</div>
            <div className="text-xs text-texto-2">{conexao.origem === 'app' ? 'Conectado pelo GitHub App' : 'Conectado por token'}</div>
          </div>
          <Botao tamanho="pequeno" variante="perigo" disabled={ocupado} onClick={() => void executar(() => cliente.desconectarGithub(), 'Não foi possível desconectar.')}>
            <LogOut size={14} strokeWidth={1.5} /> Desconectar
          </Botao>
        </div>
      ) : pendente ? (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-borda bg-superficie px-3 py-3">
          <p className="text-[13px] text-texto">Abra a página do GitHub e digite o código:</p>
          <div className="flex items-center gap-3">
            <code className="rounded-md bg-superficie-2 px-2 py-1 font-mono text-base tracking-widest text-texto" aria-label="Código de login">
              {pendente.codigo}
            </code>
            <Botao tamanho="pequeno" variante="primaria" comoFilho>
              <a href={pendente.url} target="_blank" rel="noreferrer">
                <ExternalLink size={14} strokeWidth={1.5} /> Abrir o GitHub
              </a>
            </Botao>
            <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => void executar(() => cliente.cancelarLoginGithub(), 'Não foi possível cancelar.')}>
              Cancelar
            </Botao>
          </div>
          <p className="text-xs text-texto-2">Esperando a confirmação no GitHub…</p>
        </div>
      ) : usandoToken ? (
        <form onSubmit={(e) => void enviarToken(e)} className="mt-3 flex flex-col gap-2">
          <Rotulo htmlFor="token-github">Token fine-grained</Rotulo>
          <Entrada id="token-github" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" />
          <p className="text-xs text-texto-2">
            Dê acesso só aos repositórios dos projetos, com Contents, Pull requests e Issues (leitura e escrita), Checks, Actions e Metadata (leitura).
          </p>
          <div className="flex justify-end gap-2">
            <Botao variante="fantasma" onClick={() => setUsandoToken(false)}>
              Cancelar
            </Botao>
            <Botao type="submit" variante="primaria" disabled={ocupado || token.trim().length < 10}>
              Conectar
            </Botao>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <Rotulo htmlFor="client-id-github">Client ID do GitHub App</Rotulo>
          <div className="flex gap-2">
            <Entrada id="client-id-github" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Iv23li…" className="font-mono" />
            <Botao variante="primaria" disabled={ocupado || !clientId.trim()} onClick={() => void conectar()}>
              <GitPullRequest size={14} strokeWidth={1.5} /> Conectar
            </Botao>
          </div>
          <details className="text-xs text-texto-2">
            <summary className="cursor-pointer">Como registrar o GitHub App</summary>
            <ol className="mt-1.5 ml-4 list-decimal space-y-0.5">
              <li>No GitHub: Settings → Developer settings → GitHub Apps → New GitHub App.</li>
              <li>Homepage URL: qualquer endereço (por exemplo, o do seu perfil no GitHub). Deixe a Callback URL vazia, desmarque “Expire user authorization tokens” e marque “Enable Device Flow”. Desligue o webhook (Active).</li>
              <li>
                Permissões de repositório: Contents, Pull requests e Issues (leitura e escrita); Checks, Actions e Metadata (leitura). Para GitHub
                Projects: Projects (leitura).
              </li>
              <li>Crie, instale o App nos seus repositórios e copie o Client ID para cá.</li>
            </ol>
          </details>
          <div>
            <Botao tamanho="pequeno" variante="fantasma" onClick={() => setUsandoToken(true)}>
              <KeyRound size={14} strokeWidth={1.5} /> Usar um token
            </Botao>
          </div>
        </div>
      )}
    </section>
  );
}
