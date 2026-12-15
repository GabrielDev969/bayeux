'use client';

import type { Aresta, NoResumo, TipoNo } from '@bayeux/core';
import type Graph from 'graphology';
import type Sigma from 'sigma';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { lerCores, type CoresGrafo } from './cores';
import { iteracoesPara, posicaoInicial, tamanhoDoNo } from './layout';

export interface ControleGrafo {
  aproximar: () => void;
  afastar: () => void;
  enquadrar: () => void;
  /** Centraliza a câmera no nó. */
  focar: (id: string) => void;
}

interface AtributosNo {
  x: number;
  y: number;
  size: number;
  label: string;
  color: string;
  tipo: TipoNo;
  desatualizado: boolean;
  borderColor: string;
  borderSize: number;
  /** Repositório do nó na visão "Todos" do workspace (índice da cor da borda); `null` fora dela. */
  grupo: number | null;
}

interface Props {
  nos: NoResumo[];
  arestas: Aresta[];
  tiposVisiveis: ReadonlySet<TipoNo>;
  selecionado: string | null;
  aoSelecionar: (id: string | null) => void;
  /** Muda quando o tema muda, para reler as cores. */
  tema: string;
  /** Só na visão "Todos" do workspace: id do nó → índice do repositório (cor da borda e ponto de partida do layout). */
  grupos?: ReadonlyMap<string, number>;
  ref?: Ref<ControleGrafo>;
}

type Modulos = {
  Graph: typeof import('graphology').default;
  Sigma: typeof import('sigma').default;
  estilosPadrao: typeof import('sigma').DEFAULT_STYLES;
  fa2: typeof import('graphology-layout-forceatlas2').default;
  layerBorder: typeof import('@sigma/node-border').layerBorder;
  sdfCircle: typeof import('sigma/rendering').sdfCircle;
};

/** Carrega as bibliotecas só no navegador (o Sigma usa WebGL e não roda no build estático). */
async function carregarModulos(): Promise<Modulos> {
  const [graphology, sigma, renderizacao, fa2, borda] = await Promise.all([
    import('graphology'),
    import('sigma'),
    import('sigma/rendering'),
    import('graphology-layout-forceatlas2'),
    import('@sigma/node-border'),
  ]);
  return {
    Graph: graphology.default,
    Sigma: sigma.default,
    estilosPadrao: sigma.DEFAULT_STYLES,
    fa2: fa2.default,
    layerBorder: borda.layerBorder,
    sdfCircle: renderizacao.sdfCircle,
  };
}

const transparente = 'rgba(0,0,0,0)';

/** Acesso aos estados próprios de nós e arestas (o Sigma fica tipado com os genéricos padrão). */
interface EstadosSigma {
  getNodeState(id: string): { isHighlighted: boolean; esmaecido?: boolean };
  setNodeState(id: string, estado: { isHighlighted?: boolean; esmaecido?: boolean; isHidden?: boolean }): unknown;
  getEdgeState(id: string): { isHighlighted: boolean; esmaecida?: boolean };
  setEdgeState(id: string, estado: { isHighlighted?: boolean; esmaecida?: boolean; isHidden?: boolean }): unknown;
}

/**
 * Anel do nó: cromado quando selecionado, âmbar quando desatualizado.
 * Sem destaque, a borda é da própria cor do nó (ou a do repositório, na visão "Todos" do workspace):
 * com 0 ou 1 px o `layerBorder` (4.0) não desenha o nó.
 */
function borda(
  cores: CoresGrafo,
  tipo: TipoNo,
  selecionado: boolean,
  desatualizado: boolean,
  grupo: number | null = null,
): { borderColor: string; borderSize: number } {
  if (selecionado) return { borderColor: cores.selecionado, borderSize: 4 };
  if (desatualizado) return { borderColor: cores.desatualizado, borderSize: 3 };
  if (grupo !== null && cores.grupos.length > 0) return { borderColor: cores.grupos[grupo % cores.grupos.length]!, borderSize: 3 };
  return { borderColor: cores.tipos[tipo], borderSize: 2 };
}

/** Na visão "Todos", cada repositório parte de um ponto do círculo, para o layout começar com eles separados. */
function deslocamento(grupo: number | null, total: number): { x: number; y: number } {
  if (grupo === null || total < 2) return { x: 0, y: 0 };
  const angulo = (grupo / total) * Math.PI * 2;
  return { x: Math.cos(angulo) * 300, y: Math.sin(angulo) * 300 };
}

/**
 * Grafo navegável com Sigma.js (WebGL). O layout ForceAtlas2 roda em lotes por quadro,
 * então a tela não trava e o grafo vai se acomodando.
 */
export function VisaoGrafo({ nos, arestas, tiposVisiveis, selecionado, aoSelecionar, tema, grupos, ref }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [modulos, setModulos] = useState<Modulos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const grafoRef = useRef<Graph<AtributosNo> | null>(null);
  const coresRef = useRef<CoresGrafo | null>(null);
  const layoutRef = useRef<{ cancelar: () => void } | null>(null);
  const selecionadoRef = useRef<string | null>(selecionado);
  const aoSelecionarRef = useRef(aoSelecionar);
  const primeiraCarga = useRef(true);
  aoSelecionarRef.current = aoSelecionar;

  useEffect(() => {
    let ativo = true;
    carregarModulos()
      .then((m) => ativo && setModulos(m))
      .catch(() => ativo && setErro('Não foi possível carregar a visualização do grafo.'));
    return () => {
      ativo = false;
    };
  }, []);

  /**
   * Destaca o nó (selecionado ou sob o mouse) e os vizinhos; o resto esmaece.
   * Usa estados próprios (`esmaecido`) em vez de `graphState.hasHighlighted`: o Sigma só reavalia
   * o estilo de um item quando o estado dele muda. Só grava o estado quando o valor muda.
   */
  const destacar = (foco: string | null) => {
    const sigma = sigmaRef.current as EstadosSigma | null;
    const grafo = grafoRef.current;
    if (!sigma || !grafo) return;
    const vizinhos = foco && grafo.hasNode(foco) ? new Set([foco, ...grafo.neighbors(foco)]) : null;
    grafo.forEachNode((id) => {
      const destacado = vizinhos?.has(id) ?? false;
      const esmaecido = vizinhos !== null && !destacado;
      const atual = sigma.getNodeState(id);
      if (atual.isHighlighted !== destacado || atual.esmaecido !== esmaecido) sigma.setNodeState(id, { isHighlighted: destacado, esmaecido });
    });
    grafo.forEachEdge((aresta, _a, origem, destino) => {
      const destacada = vizinhos !== null && (origem === foco || destino === foco);
      const esmaecida = vizinhos !== null && !destacada;
      const atual = sigma.getEdgeState(aresta);
      if (atual.isHighlighted !== destacada || atual.esmaecida !== esmaecida) sigma.setEdgeState(aresta, { isHighlighted: destacada, esmaecida });
    });
  };

  const rodarLayout = (inicial: boolean) => {
    const grafo = grafoRef.current;
    if (!grafo || !modulos || grafo.order === 0) return;
    layoutRef.current?.cancelar();
    const { total, porQuadro } = iteracoesPara(grafo.order, inicial);
    const configuracao = { ...modulos.fa2.inferSettings(grafo), barnesHutOptimize: grafo.order > 500 };
    let feitas = 0;
    let quadro = 0;
    const passo = () => {
      modulos.fa2.assign(grafo, { iterations: porQuadro, settings: configuracao });
      feitas += porQuadro;
      if (feitas < total) quadro = requestAnimationFrame(passo);
      else layoutRef.current = null;
    };
    quadro = requestAnimationFrame(passo);
    layoutRef.current = { cancelar: () => cancelAnimationFrame(quadro) };
  };

  // Cria o Sigma (de novo quando o tema muda, para as cores dos rótulos e do fundo).
  useEffect(() => {
    if (!modulos || !container.current) return;
    const cores = lerCores();
    coresRef.current = cores;
    const grafo: Graph<AtributosNo> = grafoRef.current ?? new modulos.Graph<AtributosNo>({ type: 'directed', multi: false });
    grafoRef.current = grafo;
    grafo.forEachNode((id, a) =>
      grafo.mergeNodeAttributes(id, { color: cores.tipos[a.tipo], ...borda(cores, a.tipo, id === selecionadoRef.current, a.desatualizado, a.grupo) }),
    );
    grafo.forEachEdge((aresta) => grafo.setEdgeAttribute(aresta, 'color', cores.aresta));

    let sigma: Sigma;
    try {
      // O Sigma fica tipado com os atributos genéricos: os estilos abaixo leem só `color`.
      const instancia = new modulos.Sigma(grafo as unknown as Graph, container.current, {
        primitives: {
          nodes: {
            // Declarar `layers` troca as primitivas padrão inteiras: a forma também precisa vir aqui.
            shapes: [modulos.sdfCircle()],
            // A camada lê os dados de exibição (saída dos estilos), não os atributos crus do nó.
            variables: {
              borderColor: { type: 'color', default: cores.tipos.modulo },
              borderSize: { type: 'number', default: 2 },
            },
            layers: [
              modulos.layerBorder({
                borders: [
                  { size: { attribute: 'borderSize', default: 2 }, color: { attribute: 'borderColor', default: cores.tipos.modulo }, mode: 'pixels' },
                  { size: 0, color: { attribute: 'color', default: cores.tipos.modulo }, fill: true },
                ],
              }),
            ],
          },
        },
        // Os estilos de nós e arestas substituem os padrões inteiros: por isso o `...estilosPadrao`.
        styles: {
          nodes: {
            ...modulos.estilosPadrao.nodes,
            borderColor: { attribute: 'borderColor', defaultValue: cores.tipos.modulo },
            borderSize: { attribute: 'borderSize', defaultValue: 2 },
            opacity: { whenState: 'esmaecido', then: 0.25, else: 1 },
            labelColor: cores.texto,
            labelVisibility: { whenState: ['isHovered', 'isHighlighted'], then: 'visible', else: 'auto' },
            backdropColor: cores.fundo,
            backdropShadowColor: 'rgba(0, 0, 0, 0.25)',
          },
          edges: {
            ...modulos.estilosPadrao.edges,
            color: { whenState: 'esmaecida', then: transparente, else: { attribute: 'color', defaultValue: cores.aresta } },
            size: { whenState: 'isHighlighted', then: 2, else: 1 },
          },
        },
        customNodeState: { esmaecido: false },
        customEdgeState: { esmaecida: false },
        settings: {
          labelRenderedSizeThreshold: 7,
          zIndex: true,
          minCameraRatio: 0.05,
          maxCameraRatio: 10,
          stagePadding: 40,
        } as Partial<import('sigma/settings').Settings>,
      });
      sigma = instancia as unknown as Sigma;
    } catch {
      setErro('Não foi possível iniciar o WebGL para desenhar o grafo.');
      return;
    }
    sigmaRef.current = sigma;

    sigma.on('clickNode', ({ node }) => aoSelecionarRef.current(node));
    sigma.on('clickStage', () => aoSelecionarRef.current(null));
    sigma.on('enterNode', ({ node }) => {
      destacar(node);
      if (container.current) container.current.style.cursor = 'pointer';
    });
    sigma.on('leaveNode', () => {
      destacar(selecionadoRef.current);
      if (container.current) container.current.style.cursor = '';
    });
    destacar(selecionadoRef.current);

    return () => {
      layoutRef.current?.cancelar();
      sigma.kill();
      sigmaRef.current = null;
    };
    // recria só com os módulos ou o tema
  }, [modulos, tema]);

  // Sincroniza nós e arestas mantendo a posição dos que já existem.
  useEffect(() => {
    const grafo = grafoRef.current;
    const cores = coresRef.current;
    if (!modulos || !grafo || !cores) return;
    const ids = new Set(nos.map((n) => n.id));
    grafo.forEachNode((id) => {
      if (!ids.has(id)) grafo.dropNode(id);
    });
    let novos = 0;
    const grau = new Map<string, number>();
    for (const a of arestas) {
      grau.set(a.origem, (grau.get(a.origem) ?? 0) + 1);
      grau.set(a.destino, (grau.get(a.destino) ?? 0) + 1);
    }
    const totalGrupos = grupos ? new Set(grupos.values()).size : 0;
    for (const no of nos) {
      const grupo = grupos?.get(no.id) ?? null;
      const atributos = {
        label: no.nome,
        tipo: no.tipo,
        color: cores.tipos[no.tipo],
        size: tamanhoDoNo(grau.get(no.id) ?? 0),
        desatualizado: no.desatualizado,
        grupo,
        ...borda(cores, no.tipo, no.id === selecionadoRef.current, no.desatualizado, grupo),
      };
      if (grafo.hasNode(no.id)) grafo.mergeNodeAttributes(no.id, atributos);
      else {
        const inicio = posicaoInicial(no.id, no.tipo);
        const desvio = deslocamento(grupo, totalGrupos);
        grafo.addNode(no.id, { ...atributos, x: inicio.x + desvio.x, y: inicio.y + desvio.y });
        novos++;
      }
    }
    grafo.clearEdges();
    for (const a of arestas) {
      if (grafo.hasNode(a.origem) && grafo.hasNode(a.destino) && !grafo.hasEdge(a.origem, a.destino)) {
        grafo.addEdge(a.origem, a.destino, { color: cores.aresta, tipo: a.tipo });
      }
    }
    destacar(selecionadoRef.current);
    if (primeiraCarga.current || novos > 0) {
      rodarLayout(primeiraCarga.current);
      if (nos.length > 0) primeiraCarga.current = false;
    }
    // destacar e rodarLayout leem refs
  }, [modulos, nos, arestas, tema, grupos]);

  // Filtro por tipo.
  useEffect(() => {
    const sigma = sigmaRef.current;
    const grafo = grafoRef.current;
    if (!sigma || !grafo) return;
    grafo.forEachNode((id, a) => sigma.setNodeState(id, { isHidden: !tiposVisiveis.has(a.tipo) }));
    grafo.forEachEdge((aresta, _a, origem, destino) =>
      sigma.setEdgeState(aresta, {
        isHidden: !tiposVisiveis.has(grafo.getNodeAttribute(origem, 'tipo')) || !tiposVisiveis.has(grafo.getNodeAttribute(destino, 'tipo')),
      }),
    );
  }, [tiposVisiveis, nos, arestas, modulos, tema]);

  // Seleção: anel cromado e destaque dos vizinhos.
  useEffect(() => {
    const anterior = selecionadoRef.current;
    selecionadoRef.current = selecionado;
    const grafo = grafoRef.current;
    const cores = coresRef.current;
    if (!grafo || !cores) return;
    for (const id of [anterior, selecionado]) {
      if (id && grafo.hasNode(id)) {
        grafo.mergeNodeAttributes(
          id,
          borda(cores, grafo.getNodeAttribute(id, 'tipo'), id === selecionado, grafo.getNodeAttribute(id, 'desatualizado'), grafo.getNodeAttribute(id, 'grupo')),
        );
      }
    }
    destacar(selecionado);
    // destacar lê refs
  }, [selecionado]);

  useImperativeHandle(
    ref,
    () => ({
      aproximar: () => void sigmaRef.current?.getCamera().zoomIn({ duration: 200 }),
      afastar: () => void sigmaRef.current?.getCamera().zoomOut({ duration: 200 }),
      enquadrar: () => void sigmaRef.current?.getCamera().reset({ duration: 300 }),
      focar: (id: string) => {
        const sigma = sigmaRef.current;
        const dados = sigma?.getNodeDisplayData(id);
        if (!sigma || !dados) return;
        void sigma.getCamera().animate({ x: dados.x, y: dados.y, ratio: Math.min(sigma.getCamera().ratio, 0.5) }, { duration: 400 });
      },
    }),
    [],
  );

  if (erro) return <p className="p-6 text-[13px] text-texto-2">{erro}</p>;
  return (
    <div
      ref={container}
      role="img"
      aria-label={`Grafo com ${nos.length} nós e ${arestas.length} ligações. Use a busca para navegar pelo teclado.`}
      data-testid="visao-grafo"
      className="h-full w-full"
    />
  );
}
