import {
  type CampoBoard,
  type ConfigurarBoard,
  type CorrespondenciaCampos,
  type DestinosQuadro,
  type PapelColuna,
} from '@bayeux/core';

const normalizar = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const PAPEL_DO_NOME: Record<string, PapelColuna> = {
  triage: 'esperando',
  backlog: 'esperando',
  refinement: 'esperando',
  ready: 'esperando',
  todo: 'esperando',
  'to do': 'esperando',
  'in progress': 'trabalhando',
  doing: 'trabalhando',
  'in review': 'revisao',
  review: 'revisao',
  done: 'pronto',
  blocked: 'bloqueado',
};

/** Papel proposto para o nome da coluna (sem caixa nem acento); o que não se reconhece espera. */
export function papelDoNome(nome: string): PapelColuna {
  return PAPEL_DO_NOME[normalizar(nome)] ?? 'esperando';
}

const CAMPOS: { campo: keyof CorrespondenciaCampos; tipo: CampoBoard['tipo']; nomes: string[] }[] =
  [
    { campo: 'prioridade', tipo: 'single_select', nomes: ['priority', 'prioridade'] },
    { campo: 'tamanho', tipo: 'single_select', nomes: ['size', 'tamanho'] },
    { campo: 'pontos', tipo: 'number', nomes: ['story points', 'points', 'estimate', 'pontos'] },
    { campo: 'inicio', tipo: 'date', nomes: ['start date', 'inicio'] },
    { campo: 'entrega', tipo: 'date', nomes: ['target date', 'due date', 'entrega'] },
    { campo: 'tipoNoBoard', tipo: 'single_select', nomes: ['item type', 'type', 'tipo'] },
  ];

/**
 * Proposta de configuração de um board (função pura): papel de cada coluna pelo nome, destino de cada papel
 * (a primeira coluna dele; `esperando` fica `null`, o que cria a tarefa onde o usuário a puser), reserva e
 * correspondência dos campos. Com o quadro local, o nome que já existe lá leva o papel de lá.
 */
export function propor(
  colunas: { id: string; nome: string }[],
  campos: CampoBoard[],
  quadroLocal?: { colunas: { nome: string; papel: PapelColuna }[] },
): ConfigurarBoard {
  const doLocal = new Map((quadroLocal?.colunas ?? []).map((c) => [normalizar(c.nome), c.papel]));
  const papeis = colunas.map((c) => ({
    colunaId: c.id,
    papel: PAPEL_DO_NOME[normalizar(c.nome)] ?? doLocal.get(normalizar(c.nome)) ?? 'esperando',
  }));
  const primeira = (papel: PapelColuna) => papeis.find((p) => p.papel === papel)?.colunaId ?? null;
  const trabalhando = primeira('trabalhando');
  // Desenho §10: entregar para revisar cai na revisão (se há); perguntar, bloquear e falhar ficam em "trabalhando".
  const destinos: DestinosQuadro = {
    esperando: null,
    trabalhando,
    aguardando: trabalhando,
    revisao: trabalhando,
    pronto: primeira('revisao') ?? primeira('pronto'),
    bloqueado: trabalhando,
    falhou: trabalhando,
  };
  const reserva = trabalhando;
  const correspondencia: CorrespondenciaCampos = {};
  for (const { campo, tipo, nomes } of CAMPOS) {
    const achado = campos.find((c) => c.tipo === tipo && nomes.includes(normalizar(c.nome)));
    if (achado) correspondencia[campo] = achado.id;
  }
  return { papeis, destinos, reserva, correspondencia };
}
