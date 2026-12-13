'use client';

import { CriarConta, ROTULO_TIPO_CONTA, type Conta } from '@bayeux/core';
import { KeyRound, LogIn, RefreshCw, Star, Trash2, UserRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { descreverConta } from '@/estado/contas';
import { cn } from '@/lib/utils';
import { Terminal } from './Terminal';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Configurações → Contas: as contas de IA, o login de cada uma e a conta padrão. */
export function SecaoContas() {
  const { cliente, contas, mostrarAviso } = useApp();
  const [adicionando, setAdicionando] = useState(false);
  const [login, setLogin] = useState<Conta | null>(null);
  const [chave, setChave] = useState<Conta | null>(null);
  const [remover, setRemover] = useState<Conta | null>(null);
  const [verificando, setVerificando] = useState<string | null>(null);

  if (!cliente || !contas) return null;

  async function verificar(c: Conta) {
    setVerificando(c.id);
    try {
      await cliente!.verificarConta(c.id);
    } catch (e) {
      mostrarAviso(mensagem(e, 'Não foi possível verificar a conta.'));
    } finally {
      setVerificando(null);
    }
  }

  return (
    <section aria-labelledby="titulo-contas" className="py-4">
      <div className="flex items-center justify-between gap-6">
        <div>
          <h2 id="titulo-contas" className="font-medium text-texto">
            Contas
          </h2>
          <p className="mt-0.5 text-[13px] text-texto-2">
            Cada conta tem login e memória próprios. Escolha a conta de cada projeto e, se quiser, de cada tarefa.
          </p>
        </div>
        <Botao tamanho="pequeno" onClick={() => setAdicionando(true)}>
          Adicionar conta
        </Botao>
      </div>
      <ul className="mt-3 flex flex-col gap-2" aria-label="Contas conectadas">
        {contas.contas.map((c) => {
          const padrao = c.id === contas.padrao;
          return (
            <li key={c.id} className="flex items-center gap-3 rounded-lg border border-borda bg-superficie px-3 py-2.5">
              <UserRound size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-texto">{c.nome}</span>
                  {padrao && <span className="rounded bg-azul-claro px-1.5 py-px text-[11px] text-item-ativo-texto">Padrão</span>}
                </div>
                <div className="truncate text-xs text-texto-2">
                  {ROTULO_TIPO_CONTA[c.tipo]} · <span className={cn(c.estado === 'desconectada' && 'text-status-falhou')}>{descreverConta(c)}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {c.tipo === 'claude-assinatura' && c.estado !== 'conectada' && (
                  <Botao tamanho="pequeno" variante="primaria" onClick={() => setLogin(c)}>
                    <LogIn size={14} strokeWidth={1.5} /> Conectar
                  </Botao>
                )}
                {c.tipo === 'anthropic-api' && (
                  <Botao tamanho="pequeno" variante="fantasma" aria-label={`Trocar a chave de ${c.nome}`} title="Trocar a chave" onClick={() => setChave(c)}>
                    <KeyRound size={14} strokeWidth={1.5} />
                  </Botao>
                )}
                <Botao
                  tamanho="pequeno"
                  variante="fantasma"
                  aria-label={`Verificar ${c.nome}`}
                  title="Verificar o login"
                  disabled={verificando === c.id}
                  onClick={() => void verificar(c)}
                >
                  <RefreshCw size={14} strokeWidth={1.5} className={cn(verificando === c.id && 'animate-spin')} />
                </Botao>
                {!padrao && (
                  <Botao
                    tamanho="pequeno"
                    variante="fantasma"
                    aria-label={`Tornar ${c.nome} a conta padrão`}
                    title="Tornar padrão"
                    onClick={() => void cliente.atualizarConta(c.id, { padrao: true }).catch((e) => mostrarAviso(mensagem(e, 'Não foi possível salvar.')))}
                  >
                    <Star size={14} strokeWidth={1.5} />
                  </Botao>
                )}
                {c.tipo !== 'claude-padrao' && (
                  <Botao tamanho="pequeno" variante="fantasma" aria-label={`Remover ${c.nome}`} title="Desconectar e remover" onClick={() => setRemover(c)}>
                    <Trash2 size={14} strokeWidth={1.5} />
                  </Botao>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <DialogoNovaConta
        aberto={adicionando}
        aoMudarAberto={setAdicionando}
        aoCriar={(c) => {
          setAdicionando(false);
          if (c.tipo === 'claude-assinatura') setLogin(c);
        }}
      />
      <DialogoLogin conta={login} aoFechar={() => setLogin(null)} />
      <DialogoChave conta={chave} aoFechar={() => setChave(null)} />
      <DialogoRemover conta={remover} aoFechar={() => setRemover(null)} />
    </section>
  );
}

function DialogoNovaConta({
  aberto,
  aoMudarAberto,
  aoCriar,
}: {
  aberto: boolean;
  aoMudarAberto: (v: boolean) => void;
  aoCriar: (c: Conta) => void;
}) {
  const { cliente } = useApp();
  const [tipo, setTipo] = useState<'claude-assinatura' | 'anthropic-api'>('claude-assinatura');
  const [nome, setNome] = useState('');
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function mudarAberto(v: boolean) {
    if (!v) {
      setNome('');
      setChave('');
      setErro(null);
      setTipo('claude-assinatura');
    }
    aoMudarAberto(v);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente) return;
    const dados = CriarConta.safeParse(tipo === 'anthropic-api' ? { tipo, nome, chave } : { tipo, nome });
    if (!dados.success) {
      setErro(dados.error.issues[0]?.message ?? 'Dados inválidos.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const conta = await cliente.criarConta(dados.data);
      mudarAberto(false);
      aoCriar(conta);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível criar a conta.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo titulo="Adicionar conta" descricao="Uma conta nova tem login, histórico e memória separados das outras.">
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <Segmentado
            rotulo="Tipo de conta"
            valor={tipo}
            aoMudar={setTipo}
            opcoes={[
              { valor: 'claude-assinatura', rotulo: 'Assinatura do Claude' },
              { valor: 'anthropic-api', rotulo: 'Chave de API' },
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-conta">Nome</Rotulo>
            <Entrada id="nome-conta" autoFocus value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Pessoal, Trabalho…" />
          </div>
          {tipo === 'anthropic-api' ? (
            <div className="flex flex-col gap-1.5">
              <Rotulo htmlFor="chave-conta">Chave de API da Anthropic</Rotulo>
              <Entrada id="chave-conta" type="password" autoComplete="off" value={chave} onChange={(e) => setChave(e.target.value)} placeholder="sk-ant-…" />
              <p className="text-xs text-texto-2">Fica no cofre do sistema. O Bayeux só a passa às conversas desta conta.</p>
            </div>
          ) : (
            <p className="text-[13px] text-texto-2">
              Depois de criar, o login oficial do Claude Code abre num terminal aqui no app e termina no navegador. O Bayeux nunca vê a sua senha nem
              o token. Um perfil novo começa vazio: plugins, servidores MCP e memórias do seu Claude Code atual não vêm junto.
            </p>
          )}
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!nome.trim() || enviando || (tipo === 'anthropic-api' && !chave.trim())}>
              {enviando ? 'Criando…' : tipo === 'anthropic-api' ? 'Adicionar' : 'Criar e conectar'}
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}

function DialogoLogin({ conta, aoFechar }: { conta: Conta | null; aoFechar: () => void }) {
  const { cliente, contas } = useApp();
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [fim, setFim] = useState<number | null | undefined>(undefined);

  // Abre o terminal uma vez por conta mostrada.
  const contaId = conta?.id ?? null;
  useEffect(() => {
    if (!contaId || !cliente) return;
    let cancelado = false;
    setTerminalId(null);
    setErro(null);
    setFim(undefined);
    cliente
      .loginConta(contaId)
      .then((t) => !cancelado && setTerminalId(t.terminalId))
      .catch((e: unknown) => !cancelado && setErro(mensagem(e, 'Não foi possível abrir o terminal.')));
    return () => {
      cancelado = true;
    };
  }, [contaId, cliente]);

  const atual = conta ? contas?.contas.find((c) => c.id === conta.id) : undefined;

  function fechar() {
    setTerminalId(null);
    aoFechar();
  }

  return (
    <Dialogo open={!!conta} onOpenChange={(v) => !v && fechar()}>
      <ConteudoDialogo
        titulo={`Conectar ${conta?.nome ?? ''}`}
        descricao="Login oficial do Claude Code. Siga as instruções: o navegador abre para você entrar na conta."
        className="w-[min(720px,calc(100vw-2rem))]"
      >
        <div className="flex flex-col gap-3">
          {erro && <Aviso>{erro}</Aviso>}
          {cliente && terminalId && <Terminal url={cliente.url} token={cliente.token} terminalId={terminalId} aoTerminar={setFim} />}
          {fim !== undefined && (
            <p role="status" className="text-[13px] text-texto-2">
              {atual?.estado === 'conectada'
                ? `Conectada: ${descreverConta(atual)}.`
                : fim === 0
                  ? 'Login terminado. Conferindo a conta…'
                  : 'O login não terminou. Feche e tente de novo.'}
            </p>
          )}
          <div className="flex justify-end">
            <Botao variante={atual?.estado === 'conectada' ? 'primaria' : 'secundaria'} onClick={fechar}>
              {atual?.estado === 'conectada' ? 'Concluir' : 'Fechar'}
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}

function DialogoChave({ conta, aoFechar }: { conta: Conta | null; aoFechar: () => void }) {
  const { cliente } = useApp();
  const [chave, setChave] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente || !conta) return;
    try {
      await cliente.trocarChaveConta(conta.id, chave);
      setChave('');
      aoFechar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível trocar a chave.'));
    }
  }

  return (
    <Dialogo
      open={!!conta}
      onOpenChange={(v) => {
        if (!v) {
          setChave('');
          setErro(null);
          aoFechar();
        }
      }}
    >
      <ConteudoDialogo titulo={`Trocar a chave de ${conta?.nome ?? ''}`} descricao={conta?.finalChave ? `A chave atual termina em ${conta.finalChave}.` : undefined}>
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <Entrada aria-label="Nova chave de API" type="password" autoComplete="off" autoFocus value={chave} onChange={(e) => setChave(e.target.value)} placeholder="sk-ant-…" />
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!chave.trim()}>
              Salvar
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}

function DialogoRemover({ conta, aoFechar }: { conta: Conta | null; aoFechar: () => void }) {
  const { cliente } = useApp();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function remover() {
    if (!cliente || !conta) return;
    setEnviando(true);
    try {
      await cliente.removerConta(conta.id);
      aoFechar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível remover a conta.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      open={!!conta}
      onOpenChange={(v) => {
        if (!v) {
          setErro(null);
          aoFechar();
        }
      }}
    >
      <ConteudoDialogo
        titulo={`Remover ${conta?.nome ?? ''}?`}
        descricao="Sai do login, apaga o perfil desta conta (histórico e memória dela) e a chave do cofre. As conversas feitas nela ficam no app só para leitura."
      >
        <div className="flex flex-col gap-4">
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="primaria" disabled={enviando} onClick={() => void remover()}>
              {enviando ? 'Removendo…' : 'Remover conta'}
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
