'use client';

import {
  ESTADO_INDEXACAO_INICIAL,
  ROTULO_DO_TIPO,
  TIPOS_NO,
  type Aresta,
  type EstadoIndexacao,
  type Evento,
  type NoDetalhe,
  type NoResumo,
  type TipoNo,
} from '@bayeux/core';
import { Maximize2, Minus, Plus, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { ResumosIA } from './ResumosIA';
import { cn } from '@/lib/utils';
import { NotaGrafo } from './NotaGrafo';
import { VisaoGrafo, type ControleGrafo } from './VisaoGrafo';

/** "há 3 min", "há 2 h", "agora há pouco". */
export function tempoDesde(iso: string, agora = Date.now()): string {
  const segundos = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 1000));
  if (segundos < 60) return 'agora há pouco';
  const minutos = Math.round(segundos / 60);
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.round(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  const dias = Math.round(horas / 24);
  return `há ${dias} ${dias === 1 ? 'dia' : 'dias'}`;
}

function temaAtual(): string {
  return document.documentElement.dataset.tema ?? 'claro';
}

/** Aba "Grafo do projeto": mapa navegável, busca, filtros por tipo e a nota do nó selecionado. */
export function TelaGrafo({ projetoId, noInicial }: { projetoId: string; noInicial?: string }) {
  const { cliente, projetos, ouvirEventos } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  const [nos, setNos] = useState<NoResumo[]>([]);
  const [arestas, setArestas] = useState<Aresta[]>([]);
  const [estado, setEstado] = useState<EstadoIndexacao | null>(null);
  const [progresso, setProgresso] = useState<{ processados: number; total: number } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tipos, setTipos] = useState<ReadonlySet<TipoNo>>(() => new Set(TIPOS_NO));
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<NoDetalhe | null>(null);
  const [carregandoNo, setCarregandoNo] = useState(false);
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<NoResumo[] | null>(null);
  const [indiceResultado, setIndiceResultado] = useState(0);
  const [tema, setTema] = useState('claro');
  const [, forcarRelogio] = useState(0);
  const controle = useRef<ControleGrafo>(null);
  const idLista = useId();
  const pedidoNo = useRef(0);

  const nomes = useMemo(() => new Map(nos.map((n) => [n.id, n])), [nos]);
  const contagem = useMemo(() => {
    const c = new Map<TipoNo, number>();
    for (const n of nos) c.set(n.tipo, (c.get(n.tipo) ?? 0) + 1);
    return c;
  }, [nos]);

  // Tema: o Sigma precisa reler as cores quando ele muda.
  useEffect(() => {
    setTema(temaAtual());
    const observador = new MutationObserver(() => setTema(temaAtual()));
    observador.observe(document.documentElement, { attributes: true, attributeFilter: ['data-tema'] });
    return () => observador.disconnect();
  }, []);

  // "indexado há X" envelhece sozinho.
  useEffect(() => {
    const timer = setInterval(() => forcarRelogio((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      const grafo = await cliente.obterGrafo(projetoId);
      setNos(grafo.nos);
      setArestas(grafo.arestas);
      setEstado(grafo.estado);
      setErro(null);
      return grafo.estado;
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível carregar o grafo.');
      return undefined;
    }
  }, [cliente, projetoId]);

  const indexar = useCallback(
    async (completo: boolean) => {
      if (!cliente) return;
      try {
        setEstado(await cliente.indexarGrafo(projetoId, completo));
        setProgresso(null);
        setErro(null);
      } catch (e) {
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível indexar.');
      }
    },
    [cliente, projetoId],
  );

  // Carga inicial; um projeto nunca indexado começa a indexar sozinho. Um workspace não tem grafo próprio
  // (cada repositório tem o seu) e nunca é indexado.
  useEffect(() => {
    let ativo = true;
    const tipo = cliente ? cliente.obterProjeto(projetoId).then((d) => d.tipo, () => null) : Promise.resolve(null);
    void Promise.all([carregar(), tipo]).then(([e, t]) => {
      if (!ativo) return;
      if (t === 'workspace') setErro('O grafo do workspace é o de cada repositório.');
      else if (e?.status === 'nunca') void indexar(false);
    });
    return () => {
      ativo = false;
    };
  }, [carregar, indexar, cliente, projetoId]);

  const carregarNo = useCallback(
    async (id: string) => {
      if (!cliente) return;
      const pedido = ++pedidoNo.current;
      setCarregandoNo(true);
      try {
        const d = await cliente.obterNo(projetoId, id);
        if (pedido === pedidoNo.current) setDetalhe(d);
      } catch {
        if (pedido === pedidoNo.current) setDetalhe(null);
      } finally {
        if (pedido === pedidoNo.current) setCarregandoNo(false);
      }
    },
    [cliente, projetoId],
  );

  useEffect(() => {
    if (selecionado) void carregarNo(selecionado);
    else setDetalhe(null);
  }, [selecionado, carregarNo]);

  // Eventos ao vivo do grafo deste projeto.
  const selecionadoRef = useRef(selecionado);
  selecionadoRef.current = selecionado;
  const haDesatualizados = useRef(false);
  haDesatualizados.current = nos.some((n) => n.desatualizado);
  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (!evento.tipo.startsWith('grafo.') || !('projetoId' in evento) || evento.projetoId !== projetoId) return;
        switch (evento.tipo) {
          case 'grafo.indexacao.iniciada':
            setEstado((e) => ({ ...(e ?? ESTADO_INDEXACAO_INICIAL), status: 'indexando' }));
            setProgresso(null);
            break;
          case 'grafo.indexacao.progresso':
            setProgresso({ processados: evento.processados, total: evento.total });
            break;
          case 'grafo.indexacao.concluida':
            setProgresso(null);
            setEstado(evento.estado);
            // Recarrega quando algo mudou ou quando há nós marcados que a reindexação confirmou iguais.
            if (evento.estado.totalNos !== nos.length || haDesatualizados.current || Object.values(evento.alterados).some((l) => l.length > 0)) {
              void carregar();
              const sel = selecionadoRef.current;
              if (sel && evento.alterados.removidos.includes(sel)) setSelecionado(null);
              else if (sel) void carregarNo(sel);
            }
            break;
          case 'grafo.indexacao.falhou':
            setProgresso(null);
            setEstado((e) => ({ ...(e ?? ESTADO_INDEXACAO_INICIAL), status: 'falhou', erro: evento.mensagem }));
            break;
          case 'grafo.nos.desatualizados': {
            const ids = new Set(evento.ids);
            setNos((atual) => atual.map((n) => (ids.has(n.id) ? { ...n, desatualizado: true } : n)));
            const sel = selecionadoRef.current;
            if (sel && ids.has(sel)) setDetalhe((d) => (d ? { ...d, no: { ...d.no, desatualizado: true } } : d));
            break;
          }
          case 'grafo.nos.atualizados':
            // Já tratado em `grafo.indexacao.concluida`, que chega antes com os mesmos `alterados`.
            break;
          case 'grafo.resumos.atualizados': {
            // Um resumo novo pode ter entrado na nota aberta.
            const sel = selecionadoRef.current;
            if (sel) void carregarNo(sel);
            break;
          }
        }
      }),
    [ouvirEventos, projetoId, carregar, carregarNo, nos.length],
  );

  // Busca no daemon (sem acento e sem diferenciar maiúsculas), com uma pequena espera.
  useEffect(() => {
    const q = termo.trim();
    if (!cliente || q.length === 0) {
      setResultados(null);
      return;
    }
    let ativo = true;
    const timer = setTimeout(() => {
      cliente
        .buscarNos(projetoId, q)
        .then((r) => {
          if (!ativo) return;
          setResultados(r);
          setIndiceResultado(0);
        })
        .catch(() => ativo && setResultados([]));
    }, 150);
    return () => {
      ativo = false;
      clearTimeout(timer);
    };
  }, [termo, cliente, projetoId]);

  const selecionar = useCallback((id: string | null, focar = false) => {
    setSelecionado(id);
    if (id && focar) {
      // O nó pode estar escondido pelo filtro: mostra o tipo dele.
      setTipos((atual) => {
        const tipo = nomes.get(id)?.tipo;
        return tipo && !atual.has(tipo) ? new Set([...atual, tipo]) : atual;
      });
      requestAnimationFrame(() => controle.current?.focar(id));
    }
  }, [nomes]);

  // Nó pedido de fora (paleta de comandos): seleciona quando o grafo já tiver o nó.
  const noAplicado = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!noInicial || noAplicado.current === noInicial || !nomes.has(noInicial)) return;
    noAplicado.current = noInicial;
    selecionar(noInicial, true);
  }, [noInicial, nomes, selecionar]);

  const escolherResultado = (no: NoResumo) => {
    selecionar(no.id, true);
    setTermo('');
    setResultados(null);
  };

  const alternarTipo = (tipo: TipoNo) =>
    setTipos((atual) => {
      const novo = new Set(atual);
      if (novo.has(tipo)) novo.delete(tipo);
      else novo.add(tipo);
      return novo;
    });

  const indexando = estado?.status === 'indexando';
  const percentual = progresso && progresso.total > 0 ? Math.round((progresso.processados / progresso.total) * 100) : null;
  const tiposPresentes = TIPOS_NO.filter((t) => (contagem.get(t) ?? 0) > 0);
  const resumo = estado?.concluidoEm ? `${nos.length} nós · indexado ${tempoDesde(estado.concluidoEm)}` : `${nos.length} nós`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <h1 className="mr-2 truncate text-sm font-semibold text-texto">Grafo{projeto ? ` · ${projeto.nome}` : ''}</h1>

        <div className="relative w-64">
          <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-texto-2" />
          <Entrada
            role="combobox"
            aria-label="Buscar nó"
            aria-expanded={resultados !== null}
            aria-controls={idLista}
            aria-activedescendant={resultados?.[indiceResultado] ? `${idLista}-${indiceResultado}` : undefined}
            aria-autocomplete="list"
            placeholder="Buscar nó…"
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            onKeyDown={(e) => {
              if (!resultados || resultados.length === 0) {
                if (e.key === 'Escape') setTermo('');
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndiceResultado((i) => Math.min(resultados.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndiceResultado((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const r = resultados[indiceResultado];
                if (r) escolherResultado(r);
              } else if (e.key === 'Escape') {
                setTermo('');
              }
            }}
            className="h-8 pl-8 text-[13px]"
          />
          {resultados !== null && (
            <ul
              id={idLista}
              role="listbox"
              aria-label="Resultados da busca"
              className="absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-auto rounded-lg border border-borda bg-superficie p-1 shadow-lg"
            >
              {resultados.length === 0 ? (
                <li className="px-2 py-1.5 text-[13px] text-texto-2">Nenhum nó encontrado.</li>
              ) : (
                resultados.map((r, i) => (
                  <li
                    key={r.id}
                    id={`${idLista}-${i}`}
                    role="option"
                    aria-selected={i === indiceResultado}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => escolherResultado(r)}
                    onMouseEnter={() => setIndiceResultado(i)}
                    className={cn(
                      'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]',
                      i === indiceResultado ? 'bg-azul-claro text-texto' : 'text-texto',
                    )}
                  >
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: `var(--no-${r.tipo})` }} />
                    <span className="truncate">{r.nome}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-texto-2">{ROTULO_DO_TIPO[r.tipo]}</span>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>

        <div className="flex-1" />
        <ResumosIA projetoId={projetoId} />
        <span className="text-[12px] text-texto-2" aria-live="polite">
          {indexando ? (percentual !== null ? `Indexando… ${percentual}%` : 'Indexando…') : resumo}
        </span>
        <Botao tamanho="pequeno" onClick={() => void indexar(false)} disabled={indexando || !cliente}>
          <RefreshCw strokeWidth={1.5} className={cn(indexando && 'animate-spin')} />
          Reindexar
        </Botao>
      </div>

      {indexando && (
        <div
          role="progressbar"
          aria-label="Progresso da indexação"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percentual ?? undefined}
          className="h-0.5 w-full bg-superficie-2"
        >
          <div className="h-full bg-primaria transition-[width]" style={{ width: `${percentual ?? 5}%` }} />
        </div>
      )}

      {tiposPresentes.length > 0 && (
        <div role="group" aria-label="Filtrar por tipo" className="flex flex-wrap gap-1.5 border-b border-borda px-4 py-2">
          {tiposPresentes.map((t) => {
            const ativo = tipos.has(t);
            return (
              <button
                key={t}
                type="button"
                aria-pressed={ativo}
                onClick={() => alternarTipo(t)}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transicao transition-colors',
                  ativo ? 'border-borda bg-superficie text-texto' : 'border-transparent bg-transparent text-texto-2 line-through',
                )}
              >
                <span aria-hidden="true" className="size-2 rounded-full" style={{ background: `var(--no-${t})`, opacity: ativo ? 1 : 0.4 }} />
                {ROTULO_DO_TIPO[t]}
                <span className="text-texto-2">{contagem.get(t)}</span>
              </button>
            );
          })}
        </div>
      )}

      {(erro || estado?.status === 'falhou') && (
        <div className="px-4 pt-3">
          <Aviso>{erro ?? `A indexação falhou: ${estado?.erro ?? 'erro desconhecido'}.`}</Aviso>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-superficie">
          {nos.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-texto-2">
              {indexando || estado === null
                ? 'Montando o grafo do projeto…'
                : 'Nenhum nó encontrado. O indexador reconhece projetos TypeScript e JavaScript.'}
            </div>
          ) : (
            <>
              <VisaoGrafo
                ref={controle}
                nos={nos}
                arestas={arestas}
                tiposVisiveis={tipos}
                selecionado={selecionado}
                aoSelecionar={(id) => selecionar(id)}
                tema={tema}
              />
              <div className="absolute right-3 bottom-3 flex flex-col gap-1 rounded-lg border border-borda bg-superficie p-1 shadow-sm">
                <Botao variante="fantasma" tamanho="icone" aria-label="Aproximar" onClick={() => controle.current?.aproximar()}>
                  <Plus strokeWidth={1.5} />
                </Botao>
                <Botao variante="fantasma" tamanho="icone" aria-label="Afastar" onClick={() => controle.current?.afastar()}>
                  <Minus strokeWidth={1.5} />
                </Botao>
                <Botao variante="fantasma" tamanho="icone" aria-label="Enquadrar o grafo" onClick={() => controle.current?.enquadrar()}>
                  <Maximize2 strokeWidth={1.5} />
                </Botao>
              </div>
            </>
          )}
        </div>

        {selecionado && (
          <aside aria-label="Nota do nó" className="w-96 shrink-0 overflow-y-auto border-l border-borda bg-fundo">
            <NotaGrafo
              detalhe={detalhe}
              carregando={carregandoNo}
              nomes={nomes}
              aoSelecionar={(id) => selecionar(id, true)}
              aoFechar={() => setSelecionado(null)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
