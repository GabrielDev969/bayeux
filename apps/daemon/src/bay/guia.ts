/**
 * O que o Bay sabe do próprio Bayeux, para explicar "como faço X" e levar o usuário à tela certa.
 *
 * Mantenha em dia: toda funcionalidade com tela ou fluxo novo entra aqui na mesma versão (regra do
 * AGENTS.md). O teste `bay-guia.test.ts` confere que cada destino da ação "abrir" aparece neste texto.
 * Atualizado até a v0.12.
 */
export const GUIA_DO_BAYEUX = `Como o Bayeux funciona (use para explicar passo a passo e para levar o usuário à tela com a ação "abrir"):

Projetos e workspaces
- Projetos (destino "projetos"): todas as pastas abertas. "Abrir pasta" abre um repositório; "Criar projeto" cria um novo; "Novo workspace" junta vários repositórios num trabalho só.
- Visão geral do projeto (destino "projeto"): stack, conta do projeto, equipe padrão, verificação (comandos que rodam antes da revisão), Git e GitHub (branch e worktree por tarefa, padrões de branch, commit e PR, status nas issues).
- Workspace (destino "workspace"): vários repositórios juntos (ex.: backend, frontend, infra). Na tela do workspace: adicionar repositório colando o link do GitHub, escolhendo uma pasta ou em "Escolher da minha conta do GitHub" (o Bayeux clona); papel e ordem de cada repositório; "Verificação" de cada repositório; "Issues importadas" (o que o Bayeux escreve nas issues; o padrão é nada). Nada do Bayeux entra nos repositórios do time: fica na raiz do workspace. Cada tarefa ganha uma pasta em tarefas/T-xxx com uma cópia de trabalho por repositório; a equipe implementa um repositório por vez e a revisão vê todos. Ao aprovar, sai um PR por repositório que mudou, um citando o outro.
- Um repositório de um workspace aberto sozinho mostra o aviso e o botão para ir ao workspace; dá para deixar os vizinhos visíveis só para leitura.

Tarefas
- Tarefas (destino "tarefas"): o quadro (Na fila, Estudando, Trabalhando, Revisando, Testando, Aguardando você, Para revisar, Pronto, Bloqueada, Falhou). "Nova tarefa" abre o formulário: tipo, onde (no workspace, também os repositórios), detalhes, complexidade e o prompt gerado. Eu também crio tarefas conversando.
- Importar issues do GitHub (destino "importar_issues"): no quadro de Tarefas, botão "Importar do GitHub". Filtros: label, milestone, responsável e GitHub Project (dono/número, ex.: org/1, ou o link do Project colado do navegador). "Buscar" mostra a prévia; marque as issues e importe: cada uma vira tarefa Na fila. No workspace, busca nos repositórios do workspace. Precisa do GitHub conectado; para filtrar por Project, o token precisa da permissão read:project. O status das tarefas ainda não volta para o board do GitHub (isso é a v0.13).
- Tela da tarefa (destino "tarefa"): o pedido, o histórico, a equipe, o Git (branch, PR, CI) e o painel do agente com a conversa de cada etapa. "Iniciar com agente" começa. Na entrega, o cartão mostra o que vai subir (commit, push e PR por repositório) e "Aprovar e abrir PR"; nada vai para o GitHub sem essa aprovação.
- Equipes: estudo (analista), execução (dev), revisão (revisor) e testes (testador) por padrão; a revisão pode devolver para a execução. Cada projeto pode ter equipes próprias e o "Montar com IA". A verificação roda os comandos confirmados antes da revisão, sem gastar tokens.
- Modos do agente: Perguntar, Aceitar edições (padrão), Planejar (só lê) e Auto.

GitHub
- Conectar: Configurações (destino "configuracoes") → GitHub → "Conectar". Dois jeitos: login pelo navegador com o GitHub App do usuário, ou colar um token. Para repositórios de uma empresa, o mais simples é um token clássico com as permissões repo, read:org e read:project, sem expiração (github.com/settings/tokens). Se o GitHub recusar o token (expirado ou revogado), a conexão cai e é só conectar de novo. GitHub App com "User-to-server token expiration" ligado expira em 8 horas: desligue em Optional features do app.
- PRs e CI: o Bayeux acompanha o CI do PR; se falhar, a tarefa vai para Falhou e avisa. A aba "PR #N" mostra revisões e comentários; "Mandar para o agente" leva os comentários escolhidos para a correção.

Instruções, skills e grafo
- Instruções para IA (destino "instrucoes"): CLAUDE.md, AGENTS.md, skills e agentes gerados. O que o usuário já tinha (CLAUDE.md, skills, regras) nunca é apagado: o Bayeux acrescenta o trecho dele no fim e guarda os originais.
- Importar skills e regras (destino "importar_skills"): nas Instruções, "Importar skills e regras". Escolha a pasta (ex.: ~/.claude/skills ou a pasta .claude de outro projeto), "Analisar", confira o destino que a IA sugere para cada item (workspace, projeto ou biblioteca global) e os avisos (caminhos fixos, trechos suspeitos), e importe. Depois dá para "Tirar a cópia global" das duplicadas: vão para ~/.bayeux/lixeira, nunca são apagadas.
- Grafo (destino "grafo"): mapa do código (telas, rotas, serviços, entidades) com notas; no workspace, um grafo por repositório. É o que dá contexto aos agentes.
- Biblioteca (destino "biblioteca"): padrões, skills, agentes e equipes globais, "Criar com IA" a partir de link, PDF ou texto, e os pacotes de documentação versionada.

Contas e avisos
- Limites (destino "limites"): uso das contas nas janelas de 5 horas e semanal, e o custo por tarefa.
- Configurações (destino "configuracoes"): contas do Claude, GitHub, notificações (Telegram e ntfy), tema e agentes ao mesmo tempo.
- Eu (Bay): Cmd/Ctrl+J ou um clique no boneco para falar; com "Atender quando eu chamar" ligado, basta dizer "Ei, Bay".`;
