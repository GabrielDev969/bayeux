export { indexar, dataLocal } from './indexador.js';
export type { CacheIndexacao, EstadoNo, NoComData, OpcoesIndexacao, ResultadoIndexacao } from './indexador.js';
export {
  caminhoDaNota,
  gravarNotas,
  gravarVisaoGeral,
  lerNota,
  lerNotaDoProjeto,
  renderizarNota,
  GERADO_POR,
  NOTA_VISAO_GERAL,
  type ResumoNota,
} from './notas.js';
export { ehCandidato, varrer, PASTAS_IGNORADAS } from './varredura.js';
export { montarGrafo } from './grafo.js';
export { VERSAO_ANALISE } from './tipos.js';
export { slug } from './caminhos.js';
export type { EntradaCache, FatosArquivo } from './tipos.js';
