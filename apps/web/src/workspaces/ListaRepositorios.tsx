'use client';

import type { PapelRepositorio, RepositorioDoWorkspace, RepositorioGithub } from '@bayeux/core';
import { ChevronDown, ChevronUp, FolderOpen, GitBranch, RotateCw, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { EditorVerificacao } from '@/telas/EditorVerificacao';
import { moverRepositorio, ordenarPorPapel, type CloneEmAndamento, type PedidoClone } from './estado';

const PAPEIS: PapelRepositorio[] = ['infra', 'backend', 'frontend', 'outro'];
const campo = 'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto';
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Linha do clone: percentual ou fase enquanto roda; "pronto" no fim. O erro vem inteiro, selecionável. */
function AndamentoClone({ clone }: { clone: CloneEmAndamento }) {
  // Texto em --texto-2 (contraste validado); a cor do status fica só no ponto.
  const ponto = (cor: string) => <span aria-hidden="true" className={cn('mr-1.5 inline-block size-2 rounded-full', cor)} />;
  if (clone.estado === 'concluido')
    return (
      <span className="text-xs text-texto-2">
        {ponto('bg-status-pronto')}pronto
      </span>
    );
  if (clone.estado === 'erro')
    return (
      <span className="text-xs text-texto-2">
        {ponto('bg-status-falhou')}falhou
      </span>
    );
  return (
    <span role="status" className="text-xs text-texto-2">
      clonando…{clone.percentual != null ? ` ${Math.round(clone.percentual)}%` : clone.fase ? ` ${clone.fase}` : ''}
    </span>
  );
}

/**
 * Repositórios do workspace (v0.12): adicionar por link, pasta ou conta do GitHub, papel, ordem e o clone ao vivo.
 * `recarregar` busca de novo o detalhe do workspace (a lista vem de lá).
 */
export function ListaRepositorios({
  workspaceId,
  repositorios,
  recarregar,
}: {
  workspaceId: string;
  repositorios: RepositorioDoWorkspace[];
  recarregar: () => Promise<void>;
}) {
  const { cliente, ouvirEventos, ir, clones: todosClones, despacharClones } = useApp();
  const [link, setLink] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Repositório com a verificação aberta: os filhos do workspace não estão na lista de projetos, então a
  // verificação abre aqui, num diálogo, em vez de navegar para uma página de projeto.
  const [verificando, setVerificando] = useState<RepositorioDoWorkspace | null>(null);
  const clones = useMemo(() => todosClones[workspaceId] ?? {}, [todosClones, workspaceId]);
  const [github, setGithub] = useState<{ lista: RepositorioGithub[] | null; erro: string | null; filtro: string; semConexao?: boolean } | null>(
    null,
  );

  // O andamento vive no app (sobrevive a trocar de tela). Aqui, ao concluir, a lista é buscada de novo.
  useEffect(
    () =>
      ouvirEventos((e) => {
        if (e.tipo === 'workspace.clone' && e.workspaceId === workspaceId && e.estado === 'concluido') void recarregar();
      }),
    [ouvirEventos, workspaceId, recarregar],
  );

  const ordenados = useMemo(() => ordenarPorPapel(repositorios), [repositorios]);
  const ids = useMemo(() => new Set(repositorios.map((r) => r.id)), [repositorios]);
  // Clones que ainda não são repositório do workspace (rodando, com erro, ou concluídos até a lista chegar).
  const emClone = Object.entries(clones).filter(([id]) => !ids.has(id));

  // Concluído e já na lista: a linha do clone sai (sem piscar, pois a lista já a mostra).
  useEffect(() => {
    for (const [id, c] of Object.entries(clones)) {
      if (c.estado === 'concluido' && ids.has(id)) despacharClones({ tipo: 'descartar', workspaceId, repoId: id });
    }
  }, [clones, ids, despacharClones, workspaceId]);

  async function executar(acao: () => Promise<void>, padrao: string) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (e) {
      setErro(mensagem(e, padrao));
    } finally {
      setOcupado(false);
    }
  }

  /** `true` se o clone foi aceito pelo daemon. */
  async function clonar(pedido: PedidoClone, antigo?: string): Promise<boolean> {
    if (!cliente) return false;
    let aceito = false;
    await executar(async () => {
      const r = await cliente.adicionarRepositorio(workspaceId, pedido);
      if (!('repoId' in r)) return;
      if (antigo && antigo !== r.repoId) despacharClones({ tipo: 'descartar', workspaceId, repoId: antigo });
      despacharClones({ tipo: 'pedido', workspaceId, repoId: r.repoId, pedido });
      aceito = true;
    }, 'Não foi possível clonar o repositório.');
    return aceito;
  }

  async function adicionarLink() {
    const url = link.trim();
    if (!url) return;
    if (await clonar({ url })) setLink('');
  }

  async function adicionarPasta() {
    const pasta = await obterPonte()?.escolherPasta('Repositório que já está no disco');
    if (!pasta || !cliente) return;
    await executar(async () => {
      await cliente.adicionarRepositorio(workspaceId, { caminho: pasta });
      await recarregar();
    }, 'Não foi possível adicionar a pasta.');
  }

  async function abrirGithub() {
    if (github) return setGithub(null);
    setGithub({ lista: null, erro: null, filtro: '' });
    try {
      const lista = await cliente?.listarReposGithub();
      setGithub({ lista: lista ?? [], erro: null, filtro: '' });
    } catch (e) {
      // O daemon responde 400 "Conecte o GitHub nas Configurações." sem conexão; outros erros mostram a mensagem dele.
      const semConexao = e instanceof ErroDaemon && e.message.startsWith('Conecte o GitHub');
      setGithub({
        lista: null,
        filtro: '',
        erro: semConexao
          ? 'GitHub não conectado. Conecte sua conta em Configurações e volte aqui.'
          : mensagem(e, 'Não foi possível listar os repositórios do GitHub.'),
        semConexao,
      });
    }
  }

  async function mudarPapel(r: RepositorioDoWorkspace, papel: PapelRepositorio) {
    if (!cliente) return;
    await executar(async () => {
      await cliente.mudarRepositorio(workspaceId, r.id, { papel });
      await recarregar();
    }, 'Não foi possível mudar o papel.');
  }

  async function mover(r: RepositorioDoWorkspace, delta: -1 | 1) {
    if (!cliente) return;
    const mudancas = moverRepositorio(repositorios, r.id, delta);
    if (mudancas.length === 0) return;
    await executar(async () => {
      for (const m of mudancas) await cliente.mudarRepositorio(workspaceId, m.repoId, { ordem: m.ordem });
      await recarregar();
    }, 'Não foi possível mudar a ordem.');
  }

  async function remover(r: RepositorioDoWorkspace) {
    if (!cliente) return;
    await executar(async () => {
      await cliente.removerRepositorio(workspaceId, r.id);
      await recarregar();
    }, 'Não foi possível tirar o repositório.');
  }

  const filtrados =
    github?.lista?.filter((g) => g.repo.toLowerCase().includes(github.filtro.trim().toLowerCase())).slice(0, 50) ?? [];

  return (
    <section aria-labelledby="titulo-repositorios" className="flex flex-col gap-3">
      <h2 id="titulo-repositorios" className="text-base font-semibold text-texto">
        Repositórios
      </h2>

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void adicionarLink();
        }}
      >
        <Entrada
          aria-label="Link do GitHub"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Cole o link do GitHub…"
        />
        <Botao type="submit" variante="primaria" disabled={!cliente || ocupado || !link.trim()}>
          Adicionar
        </Botao>
      </form>

      <div className="flex flex-wrap gap-2">
        <Botao onClick={() => void adicionarPasta()} disabled={!cliente || ocupado}>
          <FolderOpen strokeWidth={1.5} /> Escolher pasta no disco
        </Botao>
        <Botao onClick={() => void abrirGithub()} disabled={!cliente} aria-expanded={github !== null}>
          <GitBranch strokeWidth={1.5} /> Escolher da minha conta do GitHub
        </Botao>
      </div>

      {github && (
        <div className="flex flex-col gap-2 rounded-lg border border-borda p-3">
          {github.erro ? (
            <>
              <Aviso>{github.erro}</Aviso>
              {github.semConexao && (
                <div>
                  <Botao tamanho="pequeno" onClick={() => ir({ tipo: 'configuracoes' })}>
                    Abrir Configurações
                  </Botao>
                </div>
              )}
            </>
          ) : !github.lista ? (
            <p className="text-[13px] text-texto-2">Carregando seus repositórios…</p>
          ) : (
            <>
              <Entrada
                aria-label="Filtrar repositórios do GitHub"
                value={github.filtro}
                onChange={(e) => setGithub({ ...github, filtro: e.target.value })}
                placeholder="Filtrar por nome…"
              />
              <ul aria-label="Repositórios da conta do GitHub" className="max-h-56 divide-y divide-borda overflow-auto">
                {filtrados.length === 0 && <li className="py-2 text-[13px] text-texto-2">Nenhum repositório encontrado.</li>}
                {filtrados.map((g) => (
                  <li key={g.repo} className="flex items-center gap-2 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-[13px] text-texto">
                      {g.repo}
                      {g.privado && <span className="ml-2 text-xs text-texto-2">privado</span>}
                    </span>
                    <Botao
                      tamanho="pequeno"
                      disabled={ocupado}
                      onClick={() => {
                        void clonar({ url: g.url, repo: g.repo });
                        setGithub(null);
                      }}
                    >
                      Clonar
                    </Botao>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {erro && <Aviso>{erro}</Aviso>}

      {ordenados.length === 0 && emClone.length === 0 ? (
        <p className="rounded-lg border border-dashed border-borda px-4 py-6 text-center text-texto-2">
          Nenhum repositório ainda. Cole um link, escolha uma pasta ou use sua conta do GitHub.
        </p>
      ) : (
        <ul aria-label="Repositórios do workspace" className="divide-y divide-borda overflow-hidden rounded-lg border border-borda">
          {ordenados.map((r) => {
            const clone = clones[r.id];
            const grupo = ordenados.filter((o) => o.papel === r.papel);
            const pos = grupo.findIndex((o) => o.id === r.id);
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <span className="flex flex-col">
                  <Botao
                    variante="fantasma"
                    tamanho="icone"
                    className="size-6"
                    aria-label={`Subir ${r.id} entre os de ${r.papel}`}
                    disabled={ocupado || pos === 0}
                    onClick={() => void mover(r, -1)}
                  >
                    <ChevronUp strokeWidth={1.5} />
                  </Botao>
                  <Botao
                    variante="fantasma"
                    tamanho="icone"
                    className="size-6"
                    aria-label={`Descer ${r.id} entre os de ${r.papel}`}
                    disabled={ocupado || pos === grupo.length - 1}
                    onClick={() => void mover(r, 1)}
                  >
                    <ChevronDown strokeWidth={1.5} />
                  </Botao>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-texto">{r.id}</span>
                  <span className="block truncate font-mono text-xs text-texto-2" title={r.caminho}>
                    {r.remoto ?? r.caminho}
                  </span>
                  {!r.disponivel && (
                    <span className="block text-xs text-texto-2">Pasta fora do ar (volume desligado?). Os dados ficam.</span>
                  )}
                </span>
                <select
                  aria-label={`Papel de ${r.id}`}
                  value={r.papel}
                  disabled={ocupado}
                  onChange={(e) => void mudarPapel(r, e.target.value as PapelRepositorio)}
                  className={campo}
                >
                  {PAPEIS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                {clone && <AndamentoClone clone={clone} />}
                <Botao
                  variante="fantasma"
                  tamanho="pequeno"
                  aria-label={`Comandos de verificação de ${r.id}`}
                  onClick={() => setVerificando(r)}
                  disabled={!r.disponivel}
                >
                  <Settings2 strokeWidth={1.5} /> Verificação
                </Botao>
                <Botao
                  variante="fantasma"
                  tamanho="icone"
                  aria-label={`Tirar ${r.id} do workspace`}
                  title="Tira do workspace; a pasta fica no disco"
                  disabled={ocupado}
                  onClick={() => void remover(r)}
                >
                  <Trash2 strokeWidth={1.5} />
                </Botao>
              </li>
            );
          })}
          {emClone.map(([id, c]) => (
            <li key={id} className={cn('flex flex-col gap-1.5 px-3 py-2.5')}>
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate font-medium text-texto">{id}</span>
                <AndamentoClone clone={c} />
                {c.estado === 'erro' && c.pedido && (
                  <Botao tamanho="pequeno" disabled={ocupado} onClick={() => void clonar(c.pedido!, id)}>
                    <RotateCw strokeWidth={1.5} /> Tentar de novo
                  </Botao>
                )}
                {c.estado === 'erro' && (
                  <Botao
                    variante="fantasma"
                    tamanho="pequeno"
                    onClick={() => despacharClones({ tipo: 'descartar', workspaceId, repoId: id })}
                  >
                    Descartar
                  </Botao>
                )}
              </div>
              {c.estado === 'erro' && c.mensagem && (
                <pre role="alert" className="text-xs whitespace-pre-wrap text-texto select-text">
                  {c.mensagem}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialogo open={!!verificando} onOpenChange={(aberto) => !aberto && setVerificando(null)}>
        {verificando && (
          <ConteudoDialogo
            titulo={`Verificação de ${verificando.id}`}
            descricao="Comandos que rodam no worktree deste repositório depois da execução de cada tarefa."
            className="max-h-[85vh] w-[min(600px,calc(100vw-2rem))] overflow-y-auto"
          >
            <EditorVerificacao projetoId={verificando.projetoId} />
          </ConteudoDialogo>
        )}
      </Dialogo>
    </section>
  );
}
