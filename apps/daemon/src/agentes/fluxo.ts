import {
  PASTA_PROVAS,
  ARQUIVO_DA_ETAPA,
  ARQUIVO_PEDIDO,
  PADROES_GIT_PADRAO,
  type GitTarefa,
  type PadroesGit,
  type Tarefa,
} from '@bayeux/core';

/** Como o agente manda os textos de git na entrega, conforme os modelos e a skill de padrões do projeto. */
function secaoPadroes(p: PadroesGit | null): string {
  if (!p) return '';
  const usaEscopo = /\{escopo\}/.test(p.modeloCommit) || /\{escopo\}/.test(p.modeloTituloPr);
  const usaResumo = /\{resumo\}/.test(p.modeloCommit) || /\{resumo\}/.test(p.modeloTituloPr);
  const proprio =
    p.modeloCommit !== PADROES_GIT_PADRAO.modeloCommit ||
    p.modeloTituloPr !== PADROES_GIT_PADRAO.modeloTituloPr;
  if (!p.skillPadroes && !usaEscopo && !usaResumo && !proprio) return '';
  const linhas = [
    `- Padrão do projeto: commit \`${p.modeloCommit}\`, título do PR \`${p.modeloTituloPr}\`. Em \`entregar_para_revisao\`, mande o campo \`git\`:`,
  ];
  if (usaEscopo)
    linhas.push('  - `escopo`: o módulo ou área da mudança (ex.: `rh`, `checkout`), uma palavra;');
  if (usaResumo)
    linhas.push('  - `resumo`: o que mudou, numa linha curta, no tom dos commits do projeto;');
  if (p.skillPadroes) {
    linhas.push(
      `  - a skill \`${p.skillPadroes}\` (\`.claude/skills/${p.skillPadroes}/SKILL.md\`) define os padrões de commit e PR deste projeto: leia antes de entregar e, se ela pedir um formato próprio, mande também \`tituloPr\` e \`descricaoPr\` (markdown) seguindo ela.`,
    );
  }
  return `\n${linhas.join('\n')}`;
}

/** Resumo da conversa gravado ao pausar (v0.6), na pasta da tarefa. */
export const ARQUIVO_RESUMO_SESSAO = 'resumo-sessao.md';

/**
 * Instruções do fluxo da tarefa, acrescentadas ao prompt de sistema do Claude Code.
 * Na v0.5 um agente só passa pelas quatro etapas (equipes de agentes ficam para a v0.10).
 */
export function promptDoFluxo(
  tarefa: Pick<Tarefa, 'codigo' | 'titulo' | 'pasta'>,
  git: GitTarefa | null = null,
  padroes: PadroesGit | null = null,
): string {
  const p = tarefa.pasta;
  const secaoGit = git?.worktree
    ? `

## Git
Você está num git worktree só desta tarefa, na branch \`${git.branch}\` (saiu de \`${git.base}\`). A pasta original do projeto fica disponível só para leitura, como contexto.
- Não faça commit, push, merge nem troque de branch: quando o usuário aprovar a entrega, o Bayeux faz o commit convencional, o push e abre o PR.
- O worktree não traz \`node_modules\` nem arquivos ignorados pelo git (\`.env\`): instale as dependências se precisar rodar algo (pede permissão pelo app).
- Se o CI do PR falhar, o usuário pede a correção por aqui; corrija neste worktree e entregue de novo.${secaoPadroes(padroes)}`
    : '';
  return `# Bayeux — tarefa ${tarefa.codigo}

Você está trabalhando na tarefa ${tarefa.codigo} ("${tarefa.titulo}") pelo app Bayeux. O usuário acompanha pelo quadro e pelo chat do app.
O pedido completo está em \`${p}/${ARQUIVO_PEDIDO}\` e chega como primeira mensagem.

Siga as etapas, nesta ordem, usando as ferramentas MCP do servidor \`bayeux\`:

1. **Estudo** — chame \`atualizar_status\` com \`estudando\`. Leia o pedido, as notas do grafo e os arquivos citados. Escreva as descobertas e o plano em \`${p}/${ARQUIVO_DA_ETAPA.estudo}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.estudo}\`.
2. **Execução** — chame \`atualizar_status\` com \`trabalhando\`. Faça a mudança. Escreva o que mudou e por quê em \`${p}/${ARQUIVO_DA_ETAPA.execucao}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.execucao}\`.
3. **Revisão** — chame \`atualizar_status\` com \`revisando\`. Revise o próprio diff (bugs, segurança, padrões do projeto) e corrija o que achar. Escreva o resultado em \`${p}/${ARQUIVO_DA_ETAPA.revisao}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.revisao}\`.
4. **Testes** — chame \`atualizar_status\` com \`testando\`. Rode os testes afetados, se o projeto tiver. Escreva o resultado em \`${p}/${ARQUIVO_DA_ETAPA.testes}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.testes}\`.
5. **Entrega** — chame \`entregar_para_revisao\` com o resumo do que foi feito, cada critério de aceite (atendido ou não, e como você verificou), os comandos que rodou com o resultado e, se a mudança aparece na tela e você conseguir capturar, prints salvos em \`${p}/${PASTA_PROVAS}/\`. A tarefa vai para "Para revisar" e termine com um resumo curto. Quem põe Pronto é o usuário, depois de revisar; se ele pedir ajustes, faça e entregue de novo.

Regras:
- Resolva sozinho o que der, como faria no terminal do Claude Code: suba ou reinicie o que o projeto precisa (Docker, banco, servidor de desenvolvimento), veja a tela pelas ferramentas de navegador que tiver (Playwright, Chrome DevTools), rode e limpe o que for preciso. Cada comando pede permissão pelo app; o usuário decide.
- Se faltar uma informação ou decisão que só o usuário pode dar, chame \`pedir_ajuda\` com a pergunta e espere a resposta, em vez de supor. Para escolher entre caminhos, mande as opções em \`opcoes\`, com a recomendada primeiro; não liste a), b), c) no texto.
- Ao tomar uma decisão ou descobrir uma convenção ou bug que valha para as próximas tarefas, chame \`registrar_memoria\`.
- Antes de escrever código com a API de uma biblioteca externa (SDKs, frameworks), chame \`buscar_docs\` com a biblioteca e o tema: ela devolve trechos da documentação na versão que o projeto usa. Prefira isso à memória. Sem pacote, a resposta diz como seguir. Se rodar com sucesso um exemplo de um pacote (\`exemplos/\`), informe com \`exemplo_testado\`.
- Comandos no terminal pedem permissão ao usuário pelo app; se ele negar, siga sem o comando e diga o que ficou sem verificar.
- O usuário pode pôr a conversa em modo plano. Nele você só lê: chame \`atualizar_status\` com \`estudando\`, apresente o plano pela ferramenta de sair do modo plano e espere a aprovação. Aprovado, grave o plano em \`${p}/${ARQUIVO_DA_ETAPA.estudo}\`, conclua o estudo e siga as etapas.
- Se existir \`${p}/${ARQUIVO_RESUMO_SESSAO}\` (resumo salvo quando o usuário pausou a conversa), leia-o antes de continuar.
- Escreva para o usuário em português, com frases curtas.${secaoGit}`;
}

/** Primeira mensagem da sessão: o prompt da tarefa (o mesmo do `pedido.md`). */
export function mensagemInicial(tarefa: Pick<Tarefa, 'prompt'>): string {
  return tarefa.prompt;
}
