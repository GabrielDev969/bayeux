/**
 * O que o Bay sabe do próprio Bayeux, para explicar "como faço X" e levar o usuário à tela certa.
 * Fixo e curto: só o que o app faz hoje (até a v0.11).
 */
export const GUIA_DO_BAYEUX = `Como o Bayeux funciona (use para explicar e para levar o usuário à tela com a ação "abrir"):
- Projetos (destino "projetos"): todas as pastas abertas. "Abrir pasta" ou "Criar projeto" na barra lateral.
- Visão geral do projeto (destino "projeto"): stack, conta do projeto, equipe padrão e a verificação (comandos que rodam antes da revisão), GitHub.
- Tarefas (destino "tarefas"): o quadro Kanban (Na fila, Estudando, Trabalhando, Revisando, Testando, Aguardando você, Para revisar, Pronto, Bloqueada, Falhou). "Nova tarefa" abre o formulário: tipo, onde, detalhes, complexidade e o prompt gerado. Eu também crio tarefas conversando.
- Tela da tarefa (destino "tarefa"): o pedido, o histórico, a equipe da tarefa, o Git (branch, PR, CI) e o painel do agente ao lado, com a conversa de cada etapa. "Iniciar com agente" começa; a faixa da equipe mostra as etapas e as rodadas.
- Equipes: estudo (analista), execução (dev), revisão (revisor) e testes (testador) por padrão; a revisão pode devolver para a execução. Cada projeto pode ter equipes próprias e o "Montar com IA".
- Grafo (destino "grafo"): mapa do código (telas, rotas, serviços, entidades) com notas; é o que dá contexto aos agentes.
- Instruções para IA (destino "instrucoes"): o CLAUDE.md, skills e agentes gerados para o projeto.
- Biblioteca (destino "biblioteca"): padrões, skills, agentes e equipes globais, e os pacotes de documentação versionada.
- Limites (destino "limites"): uso das contas nas janelas de 5 horas e semanal, e o custo por tarefa.
- Configurações (destino "configuracoes"): contas do Claude, tema, agentes ao mesmo tempo, Telegram.
- Modos do agente: Perguntar, Aceitar edições (padrão), Planejar (só lê; equipes que escrevem não iniciam nele) e Auto.
- Eu (Bay): Cmd/Ctrl+J ou um clique no boneco para falar; com "Atender quando eu chamar" ligado, basta dizer "Ei, Bay".`;
