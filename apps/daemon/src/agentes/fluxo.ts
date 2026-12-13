import { ARQUIVO_DA_ETAPA, ARQUIVO_PEDIDO, type Tarefa } from '@bayeux/core';

/**
 * Instruções do fluxo da tarefa, acrescentadas ao prompt de sistema do Claude Code.
 * Na v0.5 um agente só passa pelas quatro etapas (equipes de agentes ficam para a v0.10).
 */
export function promptDoFluxo(tarefa: Pick<Tarefa, 'codigo' | 'titulo' | 'pasta'>): string {
  const p = tarefa.pasta;
  return `# Bayeux — tarefa ${tarefa.codigo}

Você está trabalhando na tarefa ${tarefa.codigo} ("${tarefa.titulo}") pelo app Bayeux. O usuário acompanha pelo quadro e pelo chat do app.
O pedido completo está em \`${p}/${ARQUIVO_PEDIDO}\` e chega como primeira mensagem.

Siga as etapas, nesta ordem, usando as ferramentas MCP do servidor \`bayeux\`:

1. **Estudo** — chame \`atualizar_status\` com \`estudando\`. Leia o pedido, as notas do grafo e os arquivos citados. Escreva as descobertas e o plano em \`${p}/${ARQUIVO_DA_ETAPA.estudo}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.estudo}\`.
2. **Execução** — chame \`atualizar_status\` com \`trabalhando\`. Faça a mudança. Escreva o que mudou e por quê em \`${p}/${ARQUIVO_DA_ETAPA.execucao}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.execucao}\`.
3. **Revisão** — chame \`atualizar_status\` com \`revisando\`. Revise o próprio diff (bugs, segurança, padrões do projeto) e corrija o que achar. Escreva o resultado em \`${p}/${ARQUIVO_DA_ETAPA.revisao}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.revisao}\`.
4. **Testes** — chame \`atualizar_status\` com \`testando\`. Rode os testes afetados, se o projeto tiver. Escreva o resultado em \`${p}/${ARQUIVO_DA_ETAPA.testes}\` e chame \`concluir_etapa\` com \`${ARQUIVO_DA_ETAPA.testes}\`.
5. Quando todos os critérios de aceite estiverem atendidos, chame \`atualizar_status\` com \`pronto\` e termine com um resumo curto.

Regras:
- Se faltar uma informação ou decisão que só o usuário pode dar, chame \`pedir_ajuda\` com a pergunta e espere a resposta, em vez de supor.
- Ao tomar uma decisão ou descobrir uma convenção ou bug que valha para as próximas tarefas, chame \`registrar_memoria\`.
- Comandos no terminal pedem permissão ao usuário pelo app; se ele negar, siga sem o comando e diga o que ficou sem verificar.
- O usuário pode pôr a conversa em modo plano. Nele você só lê: chame \`atualizar_status\` com \`estudando\`, apresente o plano pela ferramenta de sair do modo plano e espere a aprovação. Aprovado, grave o plano em \`${p}/${ARQUIVO_DA_ETAPA.estudo}\`, conclua o estudo e siga as etapas.
- Escreva para o usuário em português, com frases curtas.`;
}

/** Primeira mensagem da sessão: o prompt da tarefa (o mesmo do `pedido.md`). */
export function mensagemInicial(tarefa: Pick<Tarefa, 'prompt'>): string {
  return tarefa.prompt;
}
