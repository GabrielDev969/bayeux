/**
 * Navegação da janela: um projeto em foco e uma página no centro.
 * Cada janela do app tem o seu projeto (o foco fica no endereço, `#projeto=<id>`).
 * As abas ficam para os agentes (especificação, "Abas").
 */

/** Criação de pacote de docs pedida a partir de um projeto (busca do agente sem pacote). */
export interface PedidoNovoPacote {
  id: string;
  versao: string;
  dependencias: string[];
  link: string | null;
  projetoId?: string;
}

export type Pagina =
  | { tipo: 'projetos' }
  | { tipo: 'configuracoes' }
  /** Painel de limites e consumo de todas as contas (v0.6). */
  | { tipo: 'limites' }
  /**
   * Biblioteca global de padrões, skills, agentes e equipes (v0.7) e dos pacotes de documentação (v0.8).
   * `novoPacote` abre a criação de pacote já preenchida (pedido vindo de um projeto).
   */
  | { tipo: 'biblioteca'; aba?: 'itens' | 'docs'; novoPacote?: PedidoNovoPacote }
  /** Visão geral do projeto em foco. */
  | { tipo: 'projeto'; secao?: 'board' | 'processo' }
  /** Repositórios de um workspace e o clone ao vivo (v0.12). */
  | { tipo: 'workspace'; secao?: 'board' | 'processo' }
  /** `noId`: nó a selecionar ao abrir (paleta de comandos). */
  | { tipo: 'grafo'; noId?: string }
  | { tipo: 'instrucoes' }
  /** Importar skills, agentes e regras de uma pasta (v0.12). */
  | { tipo: 'importacao' }
  /** `importar`: abre já com o "Importar do GitHub" aberto (pedido ao Bay). */
  | { tipo: 'tarefas'; importar?: boolean }
  | { tipo: 'nova-tarefa' }
  /** `aba`: abre já na conversa ou no histórico do pedido (pedido ao Bay). */
  | { tipo: 'tarefa'; tarefaId: string; enviar?: boolean; aba?: 'conversa' | 'historico' };

export type TipoPagina = Pagina['tipo'];

/** Páginas que só existem dentro de um projeto. */
export const PAGINAS_DE_PROJETO: ReadonlySet<TipoPagina> = new Set(['projeto', 'workspace', 'grafo', 'instrucoes', 'importacao', 'tarefas', 'nova-tarefa', 'tarefa']);

export const exigeProjeto = (pagina: Pagina): boolean => PAGINAS_DE_PROJETO.has(pagina.tipo);

export interface Navegacao {
  projetoId: string | null;
  pagina: Pagina;
}

export type AcaoNavegacao =
  /** Vai para uma página, mantendo o projeto em foco. */
  | { tipo: 'ir'; pagina: Pagina }
  /** Põe um projeto em foco; sem página, mantém a atual quando ela faz sentido no outro projeto. */
  | { tipo: 'focar'; projetoId: string; pagina?: Pagina }
  /** Tira o projeto do foco (ex.: removido da lista) e volta para a lista de projetos. */
  | { tipo: 'sair'; projetoId: string };

export const NAVEGACAO_INICIAL: Navegacao = { projetoId: null, pagina: { tipo: 'projetos' } };

/** Página equivalente ao trocar de projeto: uma tarefa ou um nó não existem no outro. */
function paginaAoTrocar(pagina: Pagina): Pagina {
  switch (pagina.tipo) {
    case 'tarefa':
      return { tipo: 'tarefas' };
    case 'grafo':
      return { tipo: 'grafo' };
    // A análise da importação é do projeto de antes.
    case 'importacao':
      return { tipo: 'instrucoes' };
    case 'tarefas':
    case 'instrucoes':
    case 'nova-tarefa':
    case 'projeto':
      return pagina;
    default:
      return { tipo: 'projeto' };
  }
}

export function reduzirNavegacao(estado: Navegacao, acao: AcaoNavegacao): Navegacao {
  switch (acao.tipo) {
    case 'ir':
      return { ...estado, pagina: acao.pagina };
    case 'focar': {
      if (acao.pagina) return { projetoId: acao.projetoId, pagina: acao.pagina };
      if (acao.projetoId === estado.projetoId) return estado;
      return { projetoId: acao.projetoId, pagina: paginaAoTrocar(estado.pagina) };
    }
    case 'sair':
      return estado.projetoId === acao.projetoId ? NAVEGACAO_INICIAL : estado;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê o projeto em foco do endereço da janela (`#projeto=<id>`). */
export function projetoDoEndereco(hash: string): string | null {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('projeto');
  return id && UUID.test(id) ? id : null;
}

export function enderecoDoProjeto(projetoId: string | null): string {
  return projetoId ? `#projeto=${projetoId}` : '';
}
