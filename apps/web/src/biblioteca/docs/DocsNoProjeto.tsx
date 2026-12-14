'use client';

import type { DocsDoProjeto, Evento, PacoteDocs } from '@bayeux/core';
import { BookMarked, CircleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { SeloVerificado } from './Comuns';
import { idDoPacote, ROTULO_ENCAIXE, versaoDoPacote } from './modelos';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * Docs do projeto (v0.8): pacotes referenciados no bayeux.json (com aviso quando a versão do projeto sai da
 * faixa), sugestões pelas dependências e pedidos "Criar pacote" vindos das buscas do agente sem pacote.
 */
export function DocsNoProjeto({ projetoId }: { projetoId: string }) {
  const { cliente, ouvirEventos, ir } = useApp();
  const [estado, setEstado] = useState<DocsDoProjeto | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [feito, setFeito] = useState<string | null>(null);
  /** Pacotes da biblioteca, para adicionar à mão um que não veio como sugestão. */
  const [instalados, setInstalados] = useState<PacoteDocs[]>([]);
  const [escolhido, setEscolhido] = useState('');

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setEstado(await cliente.docsDoProjeto(projetoId));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler os docs do projeto.'));
    }
  }, [cliente, projetoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Recarrega com os eventos e ao voltar para a janela: instalar uma dependência (pnpm add) muda o
  // package.json antes do node_modules, e a versão lida no primeiro aviso pode ser a antiga.
  useEffect(() => {
    const parar = ouvirEventos((evento: Evento) => {
      if (evento.tipo === 'docs.atualizada' || (evento.tipo === 'projeto.docs' && evento.projetoId === projetoId)) void carregar();
    });
    window.addEventListener('focus', carregar);
    return () => {
      parar();
      window.removeEventListener('focus', carregar);
    };
  }, [ouvirEventos, projetoId, carregar]);

  async function abrir() {
    setAberto(true);
    setErro(null);
    setFeito(null);
    void carregar();
    if (!cliente) return;
    try {
      setInstalados((await cliente.listarDocs()).pacotes);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler os pacotes da biblioteca.'));
    }
  }

  async function acao(fazer: () => Promise<DocsDoProjeto>, sucesso: string) {
    setOcupado(true);
    setErro(null);
    setFeito(null);
    try {
      setEstado(await fazer());
      setFeito(sucesso);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível concluir.'));
    } finally {
      setOcupado(false);
    }
  }

  function criarPacote(lib: string, versao: string | null, link: string | null) {
    setAberto(false);
    ir({ tipo: 'biblioteca', aba: 'docs', novoPacote: { id: idDoPacote(lib), versao: versaoDoPacote(versao), dependencias: [lib], link, projetoId } });
  }

  if (!estado || !cliente) return null;
  const noProjeto = new Set(estado.referenciados.map((r) => r.ref));
  const disponiveis = instalados.filter((p) => !noProjeto.has(p.ref));
  const fora = estado.referenciados.filter((r) => r.foraDaFaixa || !r.instalado).length;
  const resumo = [
    estado.referenciados.length > 0 && `${estado.referenciados.length} ${estado.referenciados.length === 1 ? 'pacote' : 'pacotes'}`,
    estado.sugestoes.length > 0 && `${estado.sugestoes.length} ${estado.sugestoes.length === 1 ? 'sugestão' : 'sugestões'}`,
    estado.pedidos.length > 0 && `${estado.pedidos.length} ${estado.pedidos.length === 1 ? 'pedido do agente' : 'pedidos do agente'}`,
  ].filter(Boolean);

  return (
    <>
      <div role="status" aria-label="Docs do projeto" className="mx-4 mt-2 flex items-center gap-3 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
        <BookMarked size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
        <span className="min-w-0 flex-1">Docs do projeto: {resumo.length > 0 ? resumo.join(' · ') : 'nenhum pacote de documentação'}</span>
        {fora > 0 && <CircleAlert size={16} strokeWidth={1.5} className="text-status-aguardando" aria-label="Há pacote fora da versão do projeto" />}
        <Botao tamanho="pequeno" onClick={() => void abrir()}>
          Ver docs
        </Botao>
      </div>

      <Dialogo open={aberto} onOpenChange={setAberto}>
        <ConteudoDialogo
          titulo="Docs do projeto"
          descricao="Pacotes de documentação que os agentes consultam com buscar_docs, na versão que o projeto usa. Ficam registrados no bayeux.json e citados no AGENTS.md."
          className="w-[min(640px,calc(100vw-2rem))]"
        >
          <div className="flex max-h-[65vh] flex-col gap-4 overflow-auto text-[13px]">
            {erro && <Aviso>{erro}</Aviso>}
            <p role="status" aria-live="polite" className={cn('text-texto-2', !feito && 'sr-only')}>
              {feito ?? ''}
            </p>

            <section aria-label="Pacotes do projeto">
              <h3 className="mb-1 font-medium text-texto">No projeto</h3>
              {estado.referenciados.length === 0 ? (
                <p className="text-texto-2">Nenhum pacote ainda.</p>
              ) : (
                <ul className="divide-y divide-borda rounded-lg border border-borda">
                  {estado.referenciados.map((r) => (
                    <li key={r.ref} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className={cn('flex items-center gap-2', r.instalado ? 'text-texto' : 'text-texto-2')}>
                          {r.ref} {r.instalado && <SeloVerificado verificado={r.verificado} />}
                        </div>
                        <div className="text-[12px] text-texto-2">
                          {!r.instalado
                            ? 'O pacote não está na biblioteca desta máquina.'
                            : r.foraDaFaixa
                              ? `${r.dependencia} ${r.versaoProjeto} no projeto; o pacote cobre ${r.faixa}.`
                              : r.dependencia
                                ? `${r.dependencia} ${r.versaoProjeto ?? ''} · cobre ${r.faixa}`
                                : `cobre ${r.faixa}`}
                        </div>
                      </div>
                      {(r.foraDaFaixa || !r.instalado) && r.dependencia && (
                        <Botao tamanho="pequeno" onClick={() => criarPacote(r.dependencia!, r.versaoProjeto, estado.dependencias.find((d) => d.nome === r.dependencia)?.homepage ?? null)}>
                          Criar pacote {versaoDoPacote(r.versaoProjeto) || ''}
                        </Botao>
                      )}
                      <Botao
                        variante="fantasma"
                        tamanho="pequeno"
                        aria-label={`Tirar ${r.ref} do projeto`}
                        disabled={ocupado}
                        onClick={() => void acao(() => cliente.removerDocsDoProjeto(projetoId, r.ref), `${r.ref} saiu do projeto.`)}
                      >
                        Tirar
                      </Botao>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {estado.sugestoes.length > 0 && (
              <section aria-label="Sugestões de docs">
                <h3 className="mb-1 font-medium text-texto">Sugestões pelas dependências</h3>
                <ul className="divide-y divide-borda rounded-lg border border-borda">
                  {estado.sugestoes.map((s) => (
                    <li key={s.ref} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-texto">
                          {s.ref} <SeloVerificado verificado={s.verificado} />
                        </div>
                        <div className="text-[12px] text-texto-2">
                          {s.dependencia} {s.versaoProjeto ?? ''} · {ROTULO_ENCAIXE[s.encaixe]}
                        </div>
                      </div>
                      <Botao
                        variante="primaria"
                        tamanho="pequeno"
                        aria-label={`Adicionar ${s.ref}`}
                        disabled={ocupado}
                        onClick={() => void acao(() => cliente.adicionarDocsAoProjeto(projetoId, s.ref), `${s.ref} adicionado ao projeto.`)}
                      >
                        Adicionar
                      </Botao>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {estado.pedidos.length > 0 && (
              <section aria-label="Pedidos do agente">
                <h3 className="mb-1 font-medium text-texto">O agente procurou e não achou</h3>
                <p className="mb-1 text-texto-2">Criar o pacote gasta tokens da conta deste projeto; nada roda sem você confirmar.</p>
                <ul className="divide-y divide-borda rounded-lg border border-borda">
                  {estado.pedidos.map((p) => (
                    <li key={p.lib} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-texto">
                          {p.lib}
                          {p.versao ? `@${p.versao}` : ''}
                        </div>
                        <div className="truncate text-[12px] text-texto-2">{p.link ?? 'sem link conhecido'}</div>
                      </div>
                      <Botao variante="primaria" tamanho="pequeno" onClick={() => criarPacote(p.lib, p.versao, p.link)}>
                        Criar pacote de {p.lib}
                        {versaoDoPacote(p.versao) ? `@${versaoDoPacote(p.versao)}` : ''}
                      </Botao>
                      <Botao
                        variante="fantasma"
                        tamanho="pequeno"
                        aria-label={`Descartar pedido de ${p.lib}`}
                        disabled={ocupado}
                        onClick={() => void acao(() => cliente.descartarPedidoDocs(projetoId, p.lib), `Pedido de ${p.lib} descartado.`)}
                      >
                        Descartar
                      </Botao>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-label="Adicionar pacote da biblioteca">
              <h3 className="mb-1 font-medium text-texto">Adicionar da biblioteca</h3>
              {disponiveis.length === 0 ? (
                <p className="text-texto-2">{instalados.length === 0 ? 'A biblioteca ainda não tem pacotes.' : 'Todos os pacotes da biblioteca já estão no projeto.'}</p>
              ) : (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Pacote para adicionar"
                    value={escolhido}
                    onChange={(e) => setEscolhido(e.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-borda bg-superficie px-2 text-[13px] text-texto"
                  >
                    <option value="">Escolha um pacote…</option>
                    {disponiveis.map((p) => (
                      <option key={p.ref} value={p.ref}>
                        {p.ref} · cobre {p.faixa_compativel}
                        {p.verificado ? ' · verificado' : ''}
                      </option>
                    ))}
                  </select>
                  <Botao
                    tamanho="pequeno"
                    disabled={!escolhido || ocupado}
                    onClick={() => {
                      const ref = escolhido;
                      setEscolhido('');
                      void acao(() => cliente.adicionarDocsAoProjeto(projetoId, ref), `${ref} adicionado ao projeto.`);
                    }}
                  >
                    Adicionar
                  </Botao>
                </div>
              )}
            </section>

            <p className="text-texto-2">
              <button type="button" className="text-primaria underline" onClick={() => (setAberto(false), ir({ tipo: 'biblioteca', aba: 'docs' }))}>
                Abrir os pacotes da biblioteca
              </button>
            </p>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </>
  );
}
