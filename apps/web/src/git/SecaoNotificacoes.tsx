'use client';

import { ROTULO_PRIORIDADE, type CanalNotificacao, type ConfigNotificacoes, type Prioridade, type SalvarNotificacoes } from '@bayeux/core';
import { Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

const OPCOES_PRIORIDADE: { valor: Prioridade; rotulo: string }[] = [
  { valor: 'alta', rotulo: `Só ${ROTULO_PRIORIDADE.alta.toLowerCase()}` },
  { valor: 'normal', rotulo: 'Alta e normal' },
  { valor: 'baixa', rotulo: 'Todas' },
];

/** Configurações → Notificações: Telegram e ntfy, com prioridade mínima por canal; e o resumo de falha do CI. */
export function SecaoNotificacoes() {
  const { cliente } = useApp();
  const [config, setConfig] = useState<ConfigNotificacoes | null>(null);
  const [chatId, setChatId] = useState('');
  const [tokenTelegram, setTokenTelegram] = useState('');
  const [servidor, setServidor] = useState('');
  const [topico, setTopico] = useState('');
  const [tokenNtfy, setTokenNtfy] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  function aplicar(c: ConfigNotificacoes) {
    setConfig(c);
    setChatId(c.telegram.chatId ?? '');
    setServidor(c.ntfy.servidor);
    setTopico(c.ntfy.topico ?? '');
  }

  useEffect(() => {
    cliente
      ?.notificacoes()
      .then(aplicar)
      .catch((e: unknown) => setErro(mensagem(e, 'Não foi possível ler as notificações.')));
  }, [cliente]);

  async function salvar(mudanca: SalvarNotificacoes): Promise<boolean> {
    if (!cliente) return false;
    setOcupado(true);
    setErro(null);
    setResultado(null);
    try {
      aplicar(await cliente.salvarNotificacoes(mudanca));
      return true;
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível salvar.'));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function testar(canal: CanalNotificacao) {
    if (!cliente) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await cliente.testarNotificacao(canal);
      (r.ok ? setResultado : setErro)(r.mensagem);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível enviar o teste.'));
    } finally {
      setOcupado(false);
    }
  }

  if (!cliente || !config) return null;
  const { telegram, ntfy } = config;

  return (
    <section aria-labelledby="titulo-notificacoes" className="py-4">
      <h2 id="titulo-notificacoes" className="font-medium text-texto">
        Notificações
      </h2>
      <p className="mt-0.5 text-[13px] text-texto-2">
        Alta: o agente precisa de você, CI falhou ou limite perto. Normal: PR aberto ou tarefa pronta. Baixa: CI passou. A mensagem leva só o código e o
        título da tarefa.
      </p>
      {erro && (
        <div className="mt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      {resultado && (
        <p role="status" className="mt-3 text-[13px] text-texto">
          {resultado}
        </p>
      )}

      <fieldset className="mt-4 flex flex-col gap-2 rounded-lg border border-borda bg-superficie px-3 py-3">
        <legend className="px-1 text-[13px] font-medium text-texto">Telegram</legend>
        <label className="flex items-center gap-2 text-[13px] text-texto">
          <input type="checkbox" className="accent-primaria" checked={telegram.ativo} disabled={ocupado} onChange={(e) => void salvar({ telegram: { ativo: e.target.checked } })} />
          Enviar pelo Telegram
        </label>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="telegram-chat">Chat</Rotulo>
            <Entrada id="telegram-chat" value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="123456789 ou @canal" />
          </div>
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="telegram-token">Token do bot</Rotulo>
            <Entrada
              id="telegram-token"
              type="password"
              autoComplete="off"
              value={tokenTelegram}
              onChange={(e) => setTokenTelegram(e.target.value)}
              placeholder={telegram.temToken ? 'Guardado no cofre' : '123456:ABC…'}
            />
          </div>
        </div>
        <Segmentado<Prioridade>
          rotulo="Prioridade mínima do Telegram"
          valor={telegram.prioridadeMinima}
          aoMudar={(prioridadeMinima) => void salvar({ telegram: { prioridadeMinima } })}
          opcoes={OPCOES_PRIORIDADE}
        />
        <div className="flex justify-end gap-2">
          <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado || !telegram.temToken || !telegram.chatId} onClick={() => void testar('telegram')}>
            <Send size={14} strokeWidth={1.5} /> Enviar teste
          </Botao>
          <Botao
            tamanho="pequeno"
            variante="primaria"
            disabled={ocupado}
            onClick={() =>
              void salvar({ telegram: { chatId: chatId.trim() || null, ...(tokenTelegram.trim() ? { token: tokenTelegram.trim() } : {}) } }).then(
                (ok) => ok && setTokenTelegram(''),
              )
            }
          >
            Salvar
          </Botao>
        </div>
      </fieldset>

      <fieldset className="mt-3 flex flex-col gap-2 rounded-lg border border-borda bg-superficie px-3 py-3">
        <legend className="px-1 text-[13px] font-medium text-texto">ntfy</legend>
        <label className="flex items-center gap-2 text-[13px] text-texto">
          <input type="checkbox" className="accent-primaria" checked={ntfy.ativo} disabled={ocupado} onChange={(e) => void salvar({ ntfy: { ativo: e.target.checked } })} />
          Enviar pelo ntfy
        </label>
        <div className="grid grid-cols-3 gap-2">
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="ntfy-servidor">Servidor</Rotulo>
            <Entrada id="ntfy-servidor" value={servidor} onChange={(e) => setServidor(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="ntfy-topico">Tópico</Rotulo>
            <Entrada id="ntfy-topico" value={topico} onChange={(e) => setTopico(e.target.value)} placeholder="bayeux-a1b2c3" />
          </div>
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="ntfy-token">Token (opcional)</Rotulo>
            <Entrada
              id="ntfy-token"
              type="password"
              autoComplete="off"
              value={tokenNtfy}
              onChange={(e) => setTokenNtfy(e.target.value)}
              placeholder={ntfy.temToken ? 'Guardado no cofre' : 'tk_…'}
            />
          </div>
        </div>
        <p className="text-xs text-texto-2">No ntfy.sh público, qualquer um que souber o tópico lê as mensagens: use um nome difícil de adivinhar.</p>
        <Segmentado<Prioridade>
          rotulo="Prioridade mínima do ntfy"
          valor={ntfy.prioridadeMinima}
          aoMudar={(prioridadeMinima) => void salvar({ ntfy: { prioridadeMinima } })}
          opcoes={OPCOES_PRIORIDADE}
        />
        <div className="flex justify-end gap-2">
          {ntfy.temToken && (
            <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => void salvar({ ntfy: { token: null } })}>
              Apagar token
            </Botao>
          )}
          <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado || !ntfy.topico} onClick={() => void testar('ntfy')}>
            <Send size={14} strokeWidth={1.5} /> Enviar teste
          </Botao>
          <Botao
            tamanho="pequeno"
            variante="primaria"
            disabled={ocupado}
            onClick={() =>
              void salvar({ ntfy: { servidor: servidor.trim(), topico: topico.trim() || null, ...(tokenNtfy.trim() ? { token: tokenNtfy.trim() } : {}) } }).then(
                (ok) => ok && setTokenNtfy(''),
              )
            }
          >
            Salvar
          </Botao>
        </div>
      </fieldset>

      <label className="mt-4 flex items-start gap-2 text-[13px] text-texto">
        <input
          type="checkbox"
          className="mt-0.5 accent-primaria"
          checked={config.ci.resumirFalha}
          disabled={ocupado}
          onChange={(e) => void salvar({ ci: { resumirFalha: e.target.checked } })}
        />
        <span>
          Resumir a falha do CI
          <span className="block text-xs text-texto-2">
            Quando o CI falha, um modelo barato (haiku) lê o fim do log, escreve a causa e a correção proposta em ci.md. Gasta um pouco da conta do projeto.
          </span>
        </span>
      </label>
    </section>
  );
}
