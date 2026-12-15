'use client';

import type { ComandoMcpDocs, CriacaoDocs, Evento, ListaDocs, PacoteDocs } from '@bayeux/core';
import { BookMarked, Check, Copy, FolderInput, Loader2, Plus, Terminal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import type { PedidoNovoPacote } from '@/estado/navegacao';
import { cn } from '@/lib/utils';
import { useCopiar } from '@/tarefas/useCopiar';
import { SeloVerificado } from './Comuns';
import { DetalhePacote } from './DetalhePacote';
import { DialogoCriarPacote, DialogoImportarPacote } from './DialogosDocs';
import { emAndamento, ROTULO_ETAPA } from './modelos';
import { PrevisaoPacote } from './PrevisaoPacote';
import { Carregando } from '@/componentes/Carregando';

type Selecao = { pacote: string } | { criacao: string };

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * Aba Docs da biblioteca (v0.8): pacotes de documentação com versão fixada, compartilhados por todas as
 * contas, que os agentes consultam por `buscar_docs`. Criação a partir de link ou PDF, importação e o
 * comando do servidor `bayeux-docs` para o Claude Code fora do app.
 */
export function AbaDocs({ novoPacote }: { novoPacote?: PedidoNovoPacote }) {
  const { cliente, ouvirEventos } = useApp();
  const [lista, setLista] = useState<ListaDocs | null>(null);
  const [criacoes, setCriacoes] = useState<CriacaoDocs[]>([]);
  const [selecao, setSelecao] = useState<Selecao | null>(null);
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [criar, setCriar] = useState<boolean>(!!novoPacote);
  const [importar, setImportar] = useState(false);
  const [mcp, setMcp] = useState(false);
  /** Muda quando um pacote é salvo de novo, para o detalhe recarregar. */
  const [versaoLista, setVersaoLista] = useState(0);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      const [l, c] = await Promise.all([cliente.listarDocs(), cliente.listarCriacoes()]);
      setLista(l);
      setCriacoes(c);
      setErro(null);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler os pacotes de documentação.'));
    }
  }, [cliente]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    const parar = ouvirEventos((evento: Evento) => {
      if (evento.tipo === 'docs.atualizada') {
        void carregar();
        setVersaoLista((v) => v + 1);
      }
      if (evento.tipo === 'docs.criacao') {
        const c = evento.criacao;
        setCriacoes((lista) => {
          if (c.etapa === 'cancelado' || c.etapa === 'salvo') return lista.filter((x) => x.id !== c.id);
          return lista.some((x) => x.id === c.id) ? lista.map((x) => (x.id === c.id ? c : x)) : [c, ...lista];
        });
      }
    });
    window.addEventListener('focus', carregar);
    return () => {
      parar();
      window.removeEventListener('focus', carregar);
    };
  }, [ouvirEventos, carregar]);

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (lista?.pacotes ?? []).filter((p) => !termo || [p.ref, p.descricao, ...p.dependencias].some((t) => t.toLowerCase().includes(termo)));
  }, [lista, busca]);

  const criacaoAberta = selecao && 'criacao' in selecao ? criacoes.find((c) => c.id === selecao.criacao) : undefined;

  function aoSalvar(p: PacoteDocs) {
    setSelecao({ pacote: p.ref });
    setVersaoLista((v) => v + 1);
    void carregar();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <span className="text-[12px] text-texto-2">Compartilhada por todas as contas{lista ? ` · ${lista.raiz}` : ''}</span>
        <div className="flex-1" />
        <Botao variante="fantasma" tamanho="pequeno" onClick={() => setMcp(true)}>
          <Terminal strokeWidth={1.5} /> Usar fora do app
        </Botao>
        <Botao tamanho="pequeno" onClick={() => setImportar(true)}>
          <FolderInput strokeWidth={1.5} /> Importar pasta
        </Botao>
        <Botao variante="primaria" tamanho="pequeno" onClick={() => setCriar(true)}>
          <Plus strokeWidth={1.5} /> Criar pacote
        </Botao>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {!lista ? (
        <Carregando />
      ) : lista.pacotes.length === 0 && criacoes.length === 0 && !selecao ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <BookMarked size={28} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-md text-texto-2">
            Pacotes de documentação com a versão fixada. Os agentes consultam o pacote da versão que o projeto usa, em vez de chutar a API de memória.
          </p>
          <Botao variante="primaria" onClick={() => setCriar(true)}>
            <Plus strokeWidth={1.5} /> Criar o primeiro pacote
          </Botao>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Pacotes de documentação" className="flex w-64 shrink-0 flex-col gap-2 overflow-auto border-r border-borda px-2 py-3">
            <Entrada aria-label="Buscar pacotes" placeholder="Buscar" value={busca} onChange={(e) => setBusca(e.target.value)} className="h-8" />

            {criacoes.length > 0 && (
              <div>
                <h2 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">Em criação</h2>
                <ul>
                  {criacoes.map((c) => {
                    const ativo = !!selecao && 'criacao' in selecao && selecao.criacao === c.id;
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setSelecao({ criacao: c.id })}
                          aria-current={ativo ? 'true' : undefined}
                          className={cn('flex w-full flex-col rounded-lg px-2 py-1.5 text-left transicao transition-colors', ativo ? 'bg-azul-claro text-item-ativo' : 'text-texto hover:bg-superficie-2')}
                        >
                          <span className="flex items-center gap-2 text-[13px]">
                            <span className="min-w-0 flex-1 truncate">{c.pacote}</span>
                            {emAndamento(c) && <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-texto-2" aria-hidden />}
                          </span>
                          <span className="truncate text-[11px] text-texto-2">{ROTULO_ETAPA[c.etapa]}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div>
              <h2 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">Pacotes</h2>
              {visiveis.length === 0 ? (
                <p className="px-2 text-[13px] text-texto-2">{lista.pacotes.length === 0 ? 'Nenhum pacote salvo ainda.' : 'Nada encontrado.'}</p>
              ) : (
                <ul>
                  {visiveis.map((p) => {
                    const ativo = !!selecao && 'pacote' in selecao && selecao.pacote === p.ref;
                    return (
                      <li key={p.ref}>
                        <button
                          type="button"
                          onClick={() => setSelecao({ pacote: p.ref })}
                          aria-current={ativo ? 'true' : undefined}
                          className={cn('flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transicao transition-colors', ativo ? 'bg-azul-claro text-item-ativo' : 'text-texto hover:bg-superficie-2')}
                        >
                          <span className="flex items-center gap-2 text-[13px]">
                            <span className="min-w-0 flex-1 truncate">{p.id}</span>
                            <span className="font-mono text-[11px] text-texto-2">{p.versao}</span>
                          </span>
                          <span className="flex items-center gap-2">
                            <SeloVerificado verificado={p.verificado} />
                            <span className="truncate text-[11px] text-texto-2">{p.faixa_compativel}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </nav>

          <section className="flex min-w-0 flex-1 flex-col" aria-label="Pacote aberto">
            {selecao && 'pacote' in selecao ? (
              <DetalhePacote
                key={selecao.pacote}
                refPacote={selecao.pacote}
                versaoLista={versaoLista}
                aoRemover={() => {
                  setSelecao(null);
                  void carregar();
                }}
              />
            ) : criacaoAberta ? (
              <PrevisaoPacote key={criacaoAberta.id} criacao={criacaoAberta} aoSalvar={aoSalvar} aoDescartar={() => setSelecao(null)} />
            ) : (
              <p className="px-6 py-6 text-texto-2">Escolha um pacote na lista ou crie um novo.</p>
            )}
          </section>
        </div>
      )}

      {criar && (
        <DialogoCriarPacote
          aberto
          inicial={novoPacote}
          aoFechar={() => setCriar(false)}
          aoCriar={(c) => {
            setCriar(false);
            setCriacoes((lista) => [c, ...lista.filter((x) => x.id !== c.id)]);
            setSelecao({ criacao: c.id });
          }}
        />
      )}
      <DialogoImportarPacote aberto={importar} aoFechar={() => setImportar(false)} aoImportar={aoSalvar} />
      <DialogoMcp aberto={mcp} aoFechar={() => setMcp(false)} />
    </div>
  );
}

/** Comando para registrar o `bayeux-docs` no Claude Code do terminal (o Bayeux não escreve na config dele). */
function DialogoMcp({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const { cliente } = useApp();
  const [comando, setComando] = useState<ComandoMcpDocs | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const { copiado, copiar } = useCopiar();

  useEffect(() => {
    if (!aberto || !cliente || comando) return;
    cliente
      .comandoMcpDocs()
      .then(setComando)
      .catch((e: unknown) => setErro(mensagem(e, 'Não foi possível montar o comando.')));
  }, [aberto, cliente, comando]);

  return (
    <Dialogo open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <ConteudoDialogo
        titulo="Usar os pacotes fora do app"
        descricao="O servidor MCP bayeux-docs dá ao Claude Code do terminal (ou a outra ferramenta com MCP) as mesmas consultas: resolver_lib, buscar_docs e ler_resumo. Ele pede tudo ao Bayeux, que precisa estar aberto."
        className="w-[min(640px,calc(100vw-2rem))]"
      >
        <div className="flex flex-col gap-3 text-[13px]">
          {erro && <Aviso>{erro}</Aviso>}
          {comando ? (
            <>
              <p className="text-texto-2">Rode no terminal uma vez. O Bayeux não altera a configuração do Claude Code por conta própria.</p>
              <pre className="max-h-40 overflow-auto rounded-lg border border-borda bg-superficie-2 p-3 font-mono text-[12px] break-all whitespace-pre-wrap text-texto">{comando.comando}</pre>
              <div className="flex justify-end">
                <Botao variante="primaria" tamanho="pequeno" onClick={() => void copiar(comando.comando)}>
                  {copiado ? <Check strokeWidth={1.5} /> : <Copy strokeWidth={1.5} />} {copiado ? 'Copiado' : 'Copiar comando'}
                </Botao>
              </div>
              <details>
                <summary className="cursor-pointer text-texto-2">Outros clientes MCP (stdio)</summary>
                <pre className="mt-1 overflow-auto rounded-md bg-superficie-2 p-2 font-mono text-[12px] break-all whitespace-pre-wrap text-texto">
                  {JSON.stringify({ command: comando.executavel, args: comando.argumentos, env: comando.ambiente }, null, 2)}
                </pre>
              </details>
            </>
          ) : (
            !erro && <Carregando tamanho="bloco" />
          )}
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
