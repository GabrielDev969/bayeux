'use client';

import type { Evento, ItemBiblioteca, ListaBiblioteca, TipoItem } from '@bayeux/core';
import { Library, Plus, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import type { PedidoNovoPacote } from '@/estado/navegacao';
import { cn } from '@/lib/utils';
import { AbaDocs } from './docs/AbaDocs';
import { DialogoPerfil } from './DialogoPerfil';
import { DialogoGerarItem } from './DialogoGerarItem';
import { ORDEM_TIPOS, ROTULO_PLURAL, rotuloLinguagens } from './modelos';
import { PainelItem, type SelecaoItem } from './PainelItem';
import { Carregando } from '@/componentes/Carregando';

type Filtro = 'todos' | TipoItem;

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const chave = (s: { tipo: TipoItem; id: string; perfil: string | null }) =>
  `${s.perfil ?? ''}/${s.tipo}/${s.id}`;

/**
 * Biblioteca global (v0.7): padrões, skills, agentes e equipes que vivem uma vez só e são copiados, com
 * versão, para os projetos que combinam com a stack. Com a biblioteca separada por conta, escolhe a conta.
 * A aba Docs (v0.8) guarda os pacotes de documentação versionada.
 */
export function TelaBiblioteca({
  abaInicial,
  novoPacote,
}: { abaInicial?: 'itens' | 'docs'; novoPacote?: PedidoNovoPacote } = {}) {
  const [aba, setAba] = useState<'itens' | 'docs'>(novoPacote ? 'docs' : (abaInicial ?? 'itens'));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-borda px-4 py-2">
        <h1 className="truncate text-sm font-semibold text-texto">Biblioteca</h1>
        <Segmentado
          rotulo="Seção da biblioteca"
          valor={aba}
          aoMudar={setAba}
          opcoes={[
            { valor: 'itens', rotulo: 'Itens' },
            { valor: 'docs', rotulo: 'Docs' },
          ]}
        />
      </div>
      {aba === 'docs' ? <AbaDocs novoPacote={novoPacote} /> : <ItensBiblioteca />}
    </div>
  );
}

function ItensBiblioteca() {
  const { cliente, contas, configuracoes, ouvirEventos } = useApp();
  const [contaId, setContaId] = useState<string | undefined>(undefined);
  const [lista, setLista] = useState<ListaBiblioteca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [selecao, setSelecao] = useState<SelecaoItem | null>(null);
  const [novoPerfil, setNovoPerfil] = useState(false);
  const [gerar, setGerar] = useState(false);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setLista(await cliente.listarBiblioteca(contaId));
      setErro(null);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler a biblioteca.'));
    }
  }, [cliente, contaId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    const parar = ouvirEventos((evento: Evento) => {
      if (evento.tipo === 'biblioteca.atualizada') void carregar();
    });
    window.addEventListener('focus', carregar);
    return () => {
      parar();
      window.removeEventListener('focus', carregar);
    };
  }, [ouvirEventos, carregar]);

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (lista?.itens ?? []).filter(
      (i) =>
        (filtro === 'todos' || i.tipo === filtro) &&
        (!termo ||
          [i.id, i.descricao, i.papel ?? '', ...i.tags, ...i.frameworks].some((t) =>
            t.toLowerCase().includes(termo),
          )),
    );
  }, [lista, busca, filtro]);

  const separada = configuracoes.bibliotecaPorConta;
  const listaContas = contas?.contas ?? [];
  const contaAtual = contaId ?? contas?.padrao;

  function trocarConta(id: string) {
    setContaId(id);
    setSelecao(null);
  }

  const grupos = ORDEM_TIPOS.map(
    (tipo) => [tipo, visiveis.filter((i) => i.tipo === tipo)] as const,
  ).filter(([, itens]) => itens.length > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        {lista && (
          <span className="text-[12px] text-texto-2">
            {lista.compartilhada
              ? 'Compartilhada por todas as contas'
              : `Da conta ${listaContas.find((c) => c.id === lista.contaId)?.nome ?? ''}`}
          </span>
        )}
        <div className="flex-1" />
        {separada && listaContas.length > 1 && (
          <select
            aria-label="Conta da biblioteca"
            value={contaAtual}
            onChange={(e) => trocarConta(e.target.value)}
            className="h-8 rounded-lg border border-borda bg-superficie px-2 text-[13px] text-texto"
          >
            {listaContas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        )}
        <Botao tamanho="pequeno" onClick={() => setGerar(true)} disabled={!lista}>
          <Sparkles strokeWidth={1.5} /> Criar com IA
        </Botao>
        <Botao
          variante="primaria"
          tamanho="pequeno"
          onClick={() => setSelecao({ novo: filtro === 'todos' ? 'agente' : filtro })}
          disabled={!lista}
        >
          <Plus strokeWidth={1.5} /> Novo item
        </Botao>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {!lista ? (
        <Carregando />
      ) : lista.itens.length === 0 && !selecao ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Library size={28} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-md text-texto-2">
            Guarde aqui agentes, skills, padrões e equipes que você usa em vários projetos. Cada
            projeto recebe uma cópia com versão, só do que combina com a stack dele.
          </p>
          <Botao variante="primaria" onClick={() => setSelecao({ novo: 'agente' })}>
            <Plus strokeWidth={1.5} /> Criar o primeiro item
          </Botao>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label="Itens da biblioteca"
            className="flex w-60 shrink-0 flex-col gap-2 overflow-auto border-r border-borda px-2 py-3"
          >
            <Entrada
              aria-label="Buscar na biblioteca"
              placeholder="Buscar"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="h-8"
            />
            <div role="group" aria-label="Tipo" className="flex flex-wrap gap-1">
              {(['todos', ...ORDEM_TIPOS] as Filtro[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filtro === f}
                  onClick={() => setFiltro(f)}
                  className={cn(
                    'h-6 rounded-md px-2 text-[12px] transicao transition-colors',
                    filtro === f
                      ? 'bg-azul-claro text-item-ativo-texto'
                      : 'text-texto-2 hover:bg-superficie-2 hover:text-texto',
                  )}
                >
                  {f === 'todos' ? 'Todos' : ROTULO_PLURAL[f]}
                </button>
              ))}
            </div>

            {grupos.length === 0 && (
              <p className="px-2 text-[13px] text-texto-2">Nada encontrado.</p>
            )}
            {grupos.map(([tipo, itens]) => (
              <div key={tipo}>
                <h2 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
                  {ROTULO_PLURAL[tipo]}
                </h2>
                <ul>
                  {itens.map((i) => (
                    <ItemLista
                      key={chave(i)}
                      item={i}
                      ativo={!!selecao && 'id' in selecao && chave(selecao) === chave(i)}
                      aoEscolher={() => setSelecao({ tipo: i.tipo, id: i.id, perfil: i.perfil })}
                    />
                  ))}
                </ul>
              </div>
            ))}

            <div className="mt-2">
              <div className="flex items-center justify-between px-2 pb-1">
                <h2 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">
                  Perfis de stack
                </h2>
                <Botao
                  variante="fantasma"
                  tamanho="icone"
                  className="size-6"
                  aria-label="Novo perfil de stack"
                  title="Novo perfil de stack"
                  onClick={() => setNovoPerfil(true)}
                >
                  <Plus strokeWidth={1.5} />
                </Botao>
              </div>
              {lista.perfis.length === 0 ? (
                <p className="px-2 text-[12px] text-texto-2">
                  Itens de um perfil sobrescrevem os globais nos projetos das linguagens dele.
                </p>
              ) : (
                <ul className="text-[13px]">
                  {lista.perfis.map((p) => (
                    <li key={p.nome} className="px-2 py-1 text-texto">
                      {p.nome}{' '}
                      <span className="text-texto-2">
                        · {rotuloLinguagens(p.linguagens)} · {p.itens}{' '}
                        {p.itens === 1 ? 'item' : 'itens'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </nav>

          <section className="flex min-w-0 flex-1 flex-col" aria-label="Item aberto">
            {selecao ? (
              <PainelItem
                key={
                  'novo' in selecao
                    ? `novo:${selecao.novo}:${selecao.gerado ? selecao.gerado.id + selecao.gerado.conteudo.length : ''}`
                    : chave(selecao)
                }
                selecao={selecao}
                contaId={lista.contaId}
                perfis={lista.perfis}
                outrasContas={
                  separada && !lista.compartilhada
                    ? listaContas.filter((c) => c.id !== lista.contaId)
                    : []
                }
                aoSalvar={(s) => {
                  setSelecao(s);
                  void carregar();
                }}
                aoRemover={() => {
                  setSelecao(null);
                  void carregar();
                }}
              />
            ) : (
              <p className="px-6 py-6 text-texto-2">Escolha um item na lista ou crie um novo.</p>
            )}
          </section>
        </div>
      )}

      {gerar && (
        <DialogoGerarItem
          aberto
          contaId={lista?.contaId}
          tipoInicial={filtro === 'agente' || filtro === 'padrao' ? filtro : 'skill'}
          aoFechar={() => setGerar(false)}
          aoGerar={(item) => {
            setGerar(false);
            setSelecao({ novo: item.tipo, gerado: item });
          }}
        />
      )}
      <DialogoPerfil
        aberto={novoPerfil}
        contaId={lista?.contaId}
        aoFechar={() => setNovoPerfil(false)}
        aoCriar={() => void carregar()}
      />
    </div>
  );
}

function ItemLista({
  item,
  ativo,
  aoEscolher,
}: {
  item: ItemBiblioteca;
  ativo: boolean;
  aoEscolher: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={aoEscolher}
        aria-current={ativo ? 'true' : undefined}
        className={cn(
          'flex w-full flex-col rounded-lg px-2 py-1.5 text-left transicao transition-colors',
          ativo ? 'bg-azul-claro text-item-ativo-texto' : 'text-texto hover:bg-superficie-2',
        )}
      >
        <span className="flex items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate">{item.id}</span>
          <span className="font-mono text-[11px] text-texto-2">{item.versao}</span>
        </span>
        <span className="truncate text-[11px] text-texto-2">
          {item.perfil ? `perfil ${item.perfil} · ` : ''}
          {rotuloLinguagens(item.linguagens)}
        </span>
      </button>
    </li>
  );
}
