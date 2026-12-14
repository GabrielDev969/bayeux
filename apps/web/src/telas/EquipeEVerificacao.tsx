'use client';

import {
  AGENTE_UNICO,
  ID_EQUIPE_PADRAO,
  type ComandoVerificacao,
  type EquipeDoProjeto,
  type VerificacaoDoProjeto,
} from '@bayeux/core';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { GerenciarEquipes } from '@/equipes/GerenciarEquipes';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { formatarData } from '@/lib/utils';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const linha = (c: ComandoVerificacao) => c.argv.join(' ');
const mesmo = (a: ComandoVerificacao, b: ComandoVerificacao) => linha(a) === linha(b);

/**
 * Cartão "Equipe e verificação" da tela do projeto (v0.10): a equipe padrão das tarefas e os comandos da
 * verificação determinística, que só rodam depois de confirmados aqui (sem shell, no worktree da tarefa).
 */
export function EquipeEVerificacao({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [equipes, setEquipes] = useState<EquipeDoProjeto | null>(null);
  const [verif, setVerif] = useState<VerificacaoDoProjeto | null>(null);
  const [comandos, setComandos] = useState<ComandoVerificacao[]>([]);
  const [gitleaks, setGitleaks] = useState(true);
  const [audit, setAudit] = useState(true);
  const [novoNome, setNovoNome] = useState('');
  const [novoComando, setNovoComando] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [salvo, setSalvo] = useState(false);

  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    Promise.all([cliente.equipeDoProjeto(projetoId), cliente.verificacaoDoProjeto(projetoId)])
      .then(([e, v]) => {
        if (!ativo) return;
        setEquipes(e);
        aplicar(v);
      })
      .catch((e: unknown) => ativo && setErro(mensagem(e, 'Não foi possível carregar a equipe.')));
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId]);

  function aplicar(v: VerificacaoDoProjeto) {
    setVerif(v);
    // Sem confirmação ainda, a lista começa com o que foi detectado (só sugestão até salvar).
    setComandos(v.confirmadaEm ? v.config.comandos : v.detectados);
    setGitleaks(v.config.gitleaks);
    setAudit(v.config.audit);
  }

  async function mudarPadrao(valor: string) {
    if (!cliente) return;
    setErro(null);
    try {
      setEquipes(
        await cliente.mudarEquipePadrao(projetoId, valor === ID_EQUIPE_PADRAO ? null : valor),
      );
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível trocar a equipe padrão.'));
    }
  }

  async function confirmar() {
    if (!cliente) return;
    setOcupado(true);
    setErro(null);
    try {
      aplicar(await cliente.confirmarVerificacao(projetoId, { comandos, gitleaks, audit }));
      setSalvo(true);
      setTimeout(() => setSalvo(false), 2000);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível salvar a verificação.'));
    } finally {
      setOcupado(false);
    }
  }

  function adicionar() {
    const argv = novoComando.trim().split(/\s+/).filter(Boolean);
    const nome = novoNome.trim() || argv.at(-1) || '';
    if (!argv.length || !nome) return;
    setComandos((l) => [...l, { nome, argv }]);
    setNovoNome('');
    setNovoComando('');
  }

  if (!equipes || !verif) {
    return (
      <section className="flex flex-col gap-2" aria-label="Equipe e verificação">
        <h2 className="text-[13px] font-medium text-texto">Equipe e verificação</h2>
        {erro ? <Aviso>{erro}</Aviso> : <p className="text-texto-2">Carregando…</p>}
      </section>
    );
  }

  const padrao = equipes.padrao ?? ID_EQUIPE_PADRAO;
  const sugeridos = verif.detectados.filter((d) => !comandos.some((c) => mesmo(c, d)));

  return (
    <section className="flex flex-col gap-3" aria-label="Equipe e verificação">
      <h2 className="text-[13px] font-medium text-texto">Equipe e verificação</h2>
      {erro && <Aviso>{erro}</Aviso>}

      <div className="flex flex-col gap-1">
        <label className="flex flex-wrap items-center gap-2 text-[13px] text-texto">
          Equipe padrão das tarefas
          <select
            aria-label="Equipe padrão das tarefas"
            value={padrao}
            onChange={(e) => void mudarPadrao(e.target.value)}
            className="h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto"
          >
            <option value={ID_EQUIPE_PADRAO}>Padrão do Bayeux</option>
            {equipes.equipes
              .filter((x) => x.equipe)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.equipe!.nome}
                </option>
              ))}
            <option value={AGENTE_UNICO}>Agente único</option>
          </select>
        </label>
        <p className="text-xs text-texto-2">
          {padrao === AGENTE_UNICO
            ? 'Um agente faz estudo, execução, revisão e testes numa conversa só.'
            : `Cada etapa é um agente numa conversa própria: ${(padrao === ID_EQUIPE_PADRAO
                ? equipes.embutida
                : (equipes.equipes.find((x) => x.id === padrao)?.equipe ?? equipes.embutida)
              ).etapas
                .map((e) => `${e.nome} (${e.agente})`)
                .join(' → ')}.`}
        </p>
        {equipes.equipes
          .filter((x) => !x.equipe)
          .map((x) => (
            <Aviso key={x.id}>
              .bayeux/equipes/{x.id}.yaml não pode rodar: {x.erros.join(' ')}
            </Aviso>
          ))}
      </div>

      <GerenciarEquipes projetoId={projetoId} equipes={equipes} aoMudarEquipes={setEquipes} />

      <div className="flex flex-col gap-1.5">
        <h3 className="text-[13px] text-texto">Verificação antes da revisão</h3>
        <p className="text-xs text-texto-2">
          Depois da execução, o Bayeux roda estes comandos no worktree da tarefa, sem shell. Se um
          falhar, a tarefa volta para a execução com a saída, sem gastar tokens.{' '}
          {verif.confirmadaEm
            ? `Confirmada em ${formatarData(verif.confirmadaEm)}.`
            : 'Ainda não confirmada: nada roda até você salvar.'}
        </p>
        {comandos.length === 0 ? (
          <p className="text-[13px] text-texto-2">Nenhum comando.</p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Comandos da verificação">
            {comandos.map((c, i) => (
              <li key={`${linha(c)}#${i}`} className="flex items-center gap-2 text-[13px]">
                <span className="w-24 shrink-0 truncate text-texto">{c.nome}</span>
                <code
                  className="min-w-0 flex-1 truncate font-mono text-xs text-texto-2"
                  title={linha(c)}
                >
                  {linha(c)}
                </code>
                <Botao
                  tamanho="icone"
                  variante="fantasma"
                  aria-label={`Remover ${c.nome}`}
                  onClick={() => setComandos((l) => l.filter((_, j) => j !== i))}
                >
                  <Trash2 strokeWidth={1.5} />
                </Botao>
              </li>
            ))}
          </ul>
        )}
        {sugeridos.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-texto-2">
            Detectados no package.json:
            {sugeridos.map((d) => (
              <button
                key={linha(d)}
                type="button"
                onClick={() => setComandos((l) => [...l, d])}
                className="rounded border border-borda px-1.5 py-0.5 font-mono text-texto hover:bg-superficie-2"
                title={linha(d)}
              >
                + {d.nome}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            adicionar();
          }}
        >
          <input
            aria-label="Nome do comando"
            placeholder="nome"
            value={novoNome}
            onChange={(e) => setNovoNome(e.target.value)}
            className="h-8 w-24 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto placeholder:text-texto-2"
          />
          <input
            aria-label="Comando"
            placeholder="pnpm run lint"
            value={novoComando}
            onChange={(e) => setNovoComando(e.target.value)}
            className="h-8 min-w-40 flex-1 rounded-md border border-borda bg-superficie px-2 font-mono text-xs text-texto placeholder:text-texto-2"
          />
          <Botao
            type="submit"
            tamanho="pequeno"
            variante="secundaria"
            disabled={!novoComando.trim()}
          >
            <Plus strokeWidth={1.5} />
            Adicionar
          </Botao>
        </form>

        <h3 className="mt-2 text-[13px] text-texto">Segurança</h3>
        <label className="flex items-center gap-2 text-[13px] text-texto">
          <input
            type="checkbox"
            checked={gitleaks}
            onChange={(e) => setGitleaks(e.target.checked)}
          />
          Procurar segredos com gitleaks
          <span className="text-xs text-texto-2">
            {verif.ferramentas.gitleaks ? '(instalado)' : '(não instalado: brew install gitleaks)'}
          </span>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-texto">
          <input type="checkbox" checked={audit} onChange={(e) => setAudit(e.target.checked)} />
          Auditar dependências
          <span className="text-xs text-texto-2">
            {verif.ferramentas.audit
              ? `(${verif.ferramentas.audit} audit, só informa)`
              : '(sem lockfile)'}
          </span>
        </label>

        <div className="flex items-center gap-2">
          <Botao
            variante="primaria"
            tamanho="pequeno"
            disabled={ocupado}
            onClick={() => void confirmar()}
          >
            {verif.confirmadaEm ? 'Salvar verificação' : 'Confirmar verificação'}
          </Botao>
          {salvo && (
            <span className="text-xs text-texto-2" aria-live="polite">
              Salvo.
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
