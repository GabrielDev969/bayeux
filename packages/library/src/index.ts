export {
  ARQUIVO_ITEM,
  ARQUIVO_PERFIL,
  ARQUIVO_PRINCIPAL,
  PASTA_PERFIS,
  PASTA_VERSOES,
  gravarItem,
  gravarPerfil,
  hashDosArquivos,
  lerArquivosDaPasta,
  lerArquivosItem,
  lerItem,
  lerVersao,
  listarItens,
  listarPerfis,
  listarVersoes,
  pastaDoItem,
  pastaDoNivel,
  removerItem,
  type ItemLido,
  type PerfilLido,
} from './armazenamento.js';
export { arquivosDoProjeto, arquivosNoProjeto, caminhoNoProjeto, instaladosDoManifesto, principalNoProjeto, registrarNoManifesto } from './copia.js';
export { diffLinhas } from './diff.js';
export {
  chaveItem,
  compativel,
  frameworksEmComum,
  perfilCasa,
  resolverItens,
  sugestoesParaProjeto,
  type EntradaSugestoes,
  type ItemResolvido,
  type Sugestao,
} from './heranca.js';
export { detectarLinguagens, linguagensDaPasta } from './linguagens.js';
export { compararVersoes, lerReferencia, referencia, subirVersao } from './versao.js';
