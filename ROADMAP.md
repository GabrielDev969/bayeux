# Roadmap do Bayeux

Fonte: seção [Roadmap por versões](docs/ESPECIFICACAO.md#roadmap-por-versões) da [especificação](docs/ESPECIFICACAO.md). Quando este arquivo e a especificação divergirem, a especificação vale e este arquivo é corrigido.

## Versão atual

**v0.15.1 — Bay na tela** · status: a planejar

## Regras do roadmap

- Uma versão por vez. A próxima só começa quando todos os itens de "Pronto quando" da atual passarem e o usuário validar usando o app.
- Ideias novas que surgirem no caminho vão para [Ideias para depois](#ideias-para-depois) e não são implementadas antes da 1.0, a menos que o usuário peça.
- Cada versão vira uma tag no git (`v0.1.0`, `v0.2.0`...) e uma entrada no `CHANGELOG.md`.
- Cada versão inclui os testes que comprovam o "Pronto quando" ([Decisões de engenharia → Testes](docs/ESPECIFICACAO.md#decisões-de-engenharia)).
- Cada versão começa com o plano proposto em plan mode e aprovado pelo usuário.
- Ao fechar uma versão: marcar as tarefas concluídas aqui, atualizar o `CHANGELOG.md`, descrever como testar no app e esperar a confirmação do usuário antes de mudar a "Versão atual".

## Visão geral das versões

| Versão | Nome | Status |
| --- | --- | --- |
| [v0.1](#v01--fundação) | Fundação | concluída |
| [v0.2](#v02--grafo-do-projeto) | Grafo do projeto | concluída |
| [v0.3](#v03--instruções-para-ia) | Instruções para IA | concluída |
| [v0.4](#v04--gerador-de-prompt-e-tarefas) | Gerador de prompt e tarefas | concluída |
| [v0.5](#v05--agente-dentro-do-app) | Agente dentro do app | concluída |
| [v0.5.1](#v051--contas-e-refinamentos) | Contas e refinamentos | concluída |
| [v0.6](#v06--limites-e-custos) | Limites e custos | concluída |
| [v0.7](#v07--biblioteca-global) | Biblioteca global | concluída |
| [v0.8](#v08--documentação-versionada-local) | Documentação versionada (local) | concluída |
| [v0.9](#v09--git-e-github) | Git e GitHub | concluída |
| [v0.10](#v010--equipes-de-agentes) | Equipes de agentes | concluída |
| [v0.11](#v011--bay-o-assistente-geral) | Bay, o assistente geral | concluída |
| [v0.12](#v012--workspaces) | Workspaces | concluída |
| [v0.13](#v013--tarefas-e-board) | Tarefas e board | concluída |
| [v0.14](#v014--processo-de-entrega-por-projeto) | Processo de entrega por projeto | concluída |
| [v0.15](#v015--bay-que-faz-tudo) | Bay que faz tudo | concluída |
| [v0.15.1](#v0151--bay-na-tela) | Bay na tela | a planejar |
| [v0.16](#v016--ligações-entre-repositórios-e-ci-ampliado) | Ligações entre repositórios e CI ampliado | a planejar |
| [v1.0](#v10--versão-estável-no-desktop) | Versão estável no desktop | — |
| [Depois da 1.0](#depois-da-10) | v1.1 a v2.x | — |

---

## v0.1 — Fundação

**Objetivo:** o esqueleto do app rodando no desktop.

### Contexto

É a base de tudo. Cria o monorepo, o daemon (único componente que mexe em arquivos) e o app Electron que só conversa com ele pela API. Todas as versões seguintes acrescentam módulos ao daemon, telas ao app web e tabelas ao SQLite seguindo os padrões definidos aqui (REST + WebSocket, token local, schemas zod compartilhados, tokens de cor). Não depende de nenhuma versão anterior.

### Seções da especificação

- [Arquitetura](docs/ESPECIFICACAO.md#arquitetura) (parte desktop: daemon, Electron, web dentro do desktop, SQLite, monorepo)
- [Design da interface](docs/ESPECIFICACAO.md#design-da-interface) (layout base, tokens de cor, temas, ícones, barra lateral)
- [Estrutura gerada dentro de cada projeto](docs/ESPECIFICACAO.md#estrutura-gerada-dentro-de-cada-projeto) (somente `.bayeux/` e `bayeux.json`)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (stack, modelo de dados: entidade Projeto, contrato da API, testes, versões)
- [API da v0.1](docs/ESPECIFICACAO.md#api-da-v01)

### Tarefas

**Monorepo e ferramentas**

- [x] Monorepo com pnpm workspaces + Turborepo, Node.js 24 fixado (`.nvmrc` e `engines`)
- [x] `tsconfig` base compartilhado, ESLint, Prettier, `.editorconfig`, `.gitignore`
- [x] Pacotes da v0.1: `apps/daemon`, `apps/desktop`, `apps/web`, `packages/core` (os demais pacotes da arquitetura só são criados na versão em que forem usados)
- [x] Scripts na raiz: `dev`, `build`, `lint`, `typecheck`, `test`, `test:e2e`, `package:mac`
- [ ] GitHub Actions rodando lint, typecheck, testes unitários e de integração só no macOS a cada push (Windows e Linux entram na v1.0) — workflow pronto em `.github/workflows/ci.yml`; falta o primeiro push para rodar no GitHub

**`packages/core`**

- [x] Schemas zod e tipos: `Projeto`, `ManifestoBayeux` (`bayeux.json`), `Configuracoes`, eventos do WebSocket, corpos e respostas dos endpoints
- [x] Detecção básica de stack a partir do `package.json` (dependências principais e versões) para preencher `stack` no manifesto

**`apps/daemon` (NestJS)**

- [x] Escuta só em `127.0.0.1`, numa porta livre escolhida na inicialização
- [x] Gera um token aleatório e grava porta + token em `~/.bayeux/daemon.json` com permissão só para o usuário
- [x] Guard exigindo `Authorization: Bearer <token>` em todas as rotas e no WebSocket
- [x] SQLite com Drizzle ORM + better-sqlite3 em `~/.bayeux/`, com migrações
- [x] Tabela `projetos` (id, caminho, nome, stack detectada, última abertura) e tabela de configurações
- [x] `GET /saude` — versão e status
- [x] `GET /projetos` — projetos recentes, ordenados pela última abertura
- [x] `POST /projetos/abrir` (`{ caminho }`) — valida a pasta, cria `.bayeux/` e `bayeux.json` se não existirem, registra nos recentes
- [x] `POST /projetos/criar` (`{ caminho, nome }`) — cria a pasta já com a estrutura inicial
- [x] `GET /projetos/:id` — dados do projeto e do manifesto
- [x] `DELETE /projetos/:id` — remove dos recentes sem apagar a pasta
- [x] `GET /configuracoes` e `PATCH /configuracoes` — tema, idioma e preferências (posição das abas, barra lateral recolhida)
- [x] WebSocket `/eventos`: `projeto.aberto`, `projeto.atualizado`, `projeto.removido`, `daemon.status` (iniciando, pronto, erro)
- [x] Documentação OpenAPI/Swagger gerada pelo NestJS
- [x] Diretório base configurável por variável de ambiente (para testes não tocarem o `~/.bayeux` real)

**`apps/desktop` (Electron)**

- [x] Processo principal inicia o daemon como processo separado (`utilityProcess`, D-003), espera ele ficar pronto e encerra junto com o app
- [x] `contextIsolation` ligado, `nodeIntegration` desligado, preload mínimo (seletor nativo de pasta e dados de conexão com o daemon)
- [x] Carrega o app web (servidor de desenvolvimento no `dev`, build estático empacotado no app)
- [x] Empacotamento com electron-builder gerando `.dmg` para macOS (sem assinatura), suficiente para instalar no Mac do usuário

**`apps/web` (Next.js)**

- [x] Exportação estática do Next.js (`output: 'export'`), sem rotas de API, server actions ou renderização no servidor; toda a lógica e os dados vêm do daemon
- [x] Tailwind + shadcn/ui com os tokens de cor da especificação como variáveis CSS (componentes no padrão shadcn escritos sobre Radix, sem o CLI)
- [x] Tema claro e escuro (segue o sistema por padrão, com troca manual salva)
- [x] Tipografia: sem serifa na interface, monoespaçada para código; ícones Lucide de 16 a 18 px com traço de 1,5 px
- [x] Layout base: barra lateral com os atalhos principais no topo (recolhida, vira a barra fina de ícones), área central com abas, painel da direita (vazio, reservado ao chat da v0.5), barra de status
- [x] Barra lateral recolhível (Cmd/Ctrl+B), estado salvo, itens na ordem da especificação (os que ainda não existem ficam ocultos)
- [x] Abas: abrir, fechar e trocar; posição no topo ou na vertical nas configurações; ponto de status (componente pronto; nenhuma aba da v0.1 tem status ainda)
- [x] Telas: projetos recentes, abrir pasta, criar projeto, visão do projeto (dados do manifesto), remover dos recentes, configurações
- [x] Telas vazias com frase curta e botão da próxima ação
- [x] Cliente da API tipado pelos schemas de `packages/core`, com reconexão do WebSocket e indicação do status do daemon
- [x] Animações de 150 a 200 ms respeitando a preferência por menos movimento
- [x] Validação de contraste: todos os pares texto/fundo dos dois temas com pelo menos 4,5:1

**Testes e entrega**

- [x] Unitários (Vitest): schemas, leitura/gravação do manifesto, detecção de stack, contraste dos tokens
- [x] Integração (supertest): todos os endpoints, recusa sem token, `.bayeux/` criado ao abrir, pasta intacta ao remover
- [x] Ponta a ponta (Playwright + Electron): abrir pasta → projeto na lista → fechar e reabrir o app → projeto continua na lista
- [x] `CHANGELOG.md` com a entrada da v0.1.0
- [x] Tag `v0.1.0`

### Fora de escopo

- Grafo, IA e operações de Git (iniciar repositório, commits, branches)
- Paleta de comandos (Cmd/Ctrl+K)
- Abas fixadas, arrastáveis, divididas lado a lado e reabrir aba fechada
- Instaladores para Windows e Linux, assinatura da Apple e atualização automática (v1.0 e depois)
- Entrevista guiada para criar projeto do zero
- App web remoto, celular e PWA (v2.0)

### Pronto quando

> consigo instalar o app no meu Mac, abrir uma pasta, ver o projeto na lista, fechar e reabrir o app e ele lembrar dos projetos.

- [x] O `.dmg` gerado instala e abre no Mac (verificação manual do usuário)
- [x] Abrir uma pasta existente cria `.bayeux/bayeux.json` e o projeto aparece na lista (integração + e2e)
- [x] Fechar e reabrir o app mantém os projetos na lista (e2e, também rodado contra o `Bayeux.app` empacotado)

---

## v0.2 — Grafo do projeto

**Objetivo:** ver o mapa do projeto.

### Contexto

O grafo é o mapa que todas as versões seguintes usam: o seletor "Onde" da v0.4, os resumos com IA da v0.5.1, as travas por área da v0.10. Nesta versão ele é gerado só por análise estática (custo zero) e aparece na área central criada na v0.1, como uma aba.

### Seções da especificação

- [Grafo do projeto](docs/ESPECIFICACAO.md#grafo-do-projeto) (pipeline de indexação, formato da nota, tipos de nó e aresta, visualização)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (entidades No e Aresta)
- [Decisões em aberto](docs/ESPECIFICACAO.md#decisões-em-aberto) (biblioteca de visualização do grafo)

### Tarefas

**`packages/indexer`**

- [x] Varredura de arquivos respeitando `.gitignore` e `.claudeignore`
- [x] tree-sitter para TypeScript/JavaScript (TS, TSX, JS, JSX): imports, exports, funções, classes, decorators, componentes
- [x] Heurísticas de NestJS: `@Module` → módulo, `@Controller` + métodos HTTP → rota de API, providers → serviços
- [x] Heurísticas de Next.js: App Router e Pages Router → telas; rotas de API do Next → rota de API
- [x] Entidades: `@Entity` do TypeORM e `schema.prisma` do Prisma → entidade
- [x] Serviço externo (SDKs importados, como `stripe`), job/worker e configuração, quando detectáveis
- [x] Arestas: importa, chama, renderiza, persiste em, depende de
- [x] Notas Markdown em `.bayeux/grafo/<tipo>/` com frontmatter (`tipo`, `id`, `arquivos` com linhas, `atualizado`, `hash`) e `[[links]]`, só com a estrutura (sem IA)
- [x] Hash por arquivo; reindexação regenera só os nós de arquivos alterados
- [x] Projetos de exemplo pequenos (NestJS e Next.js) como base dos testes

**Daemon**

- [x] Tabelas `nos` e `arestas` no SQLite
- [x] Endpoints: indexar projeto, obter o grafo (com filtro por tipo), obter um nó com nota e arquivos, buscar por nome
- [x] Observador de arquivos: mudança marca os nós afetados como desatualizados e dispara reindexação incremental em segundo plano
- [x] Eventos no WebSocket: indexação iniciada, progresso, concluída, nós atualizados

**Interface**

- [x] Comparar react-force-graph, Sigma.js e Cytoscape com mais de 1.000 nós e registrar a escolha e o motivo em `docs/DECISOES.md` (Sigma.js, D-005)
- [x] Aba "Grafo do projeto": navegação, zoom, filtros por tipo, busca por nome, destaque de nós desatualizados
- [x] Clicar no nó abre a nota renderizada e a lista de arquivos com linhas
- [x] Botão para reindexar e indicador de progresso

**Testes e entrega**

- [x] Unitários: extração e heurísticas contra os projetos de exemplo; formato das notas compatível com Obsidian
- [x] Teste de incremental: alterar um arquivo regenera só os nós dele
- [x] Teste de desempenho com projeto sintético de 2.011 arquivos (cerca de 1 s; roda no CI)
- [x] Teste de desempenho com o projeto real do usuário (`BAYEUX_PROJETO_REAL`; meta: menos de 1 minuto): PersonalOrganizer (Next.js 16 + NestJS 11 + Prisma), 405 arquivos em 0,8 s
- [x] `CHANGELOG.md`
- [x] Tag `v0.2.0` (validado pelo usuário no app em 2026-12-10)

### Fora de escopo

- Resumos com IA e nós de feature/visão geral escritos por modelo (v0.5.1)
- Hook `PostToolUse` do Claude Code marcando nós desatualizados (v0.3, junto com o `.claude/settings.json`)
- Outras linguagens além de TypeScript/JavaScript
- Grafo "planejado" do modo projeto do zero
- Ligações entre repositórios (v0.16)

### Pronto quando

> um projeto NestJS/Next.js meu de verdade gera um grafo navegável em menos de 1 minuto, e mudar um arquivo atualiza só os nós dele.

- [x] Projeto real NestJS/Next.js gera o grafo navegável em menos de 1 minuto (verificação manual + teste de desempenho)
- [x] Alterar um arquivo atualiza só os nós ligados a ele (teste automatizado)

---

## v0.3 — Instruções para IA

**Objetivo:** o projeto fica pronto para o Claude Code, mesmo usando o Claude Code no terminal.

### Contexto

Com o grafo da v0.2, o Bayeux já sabe o suficiente para escrever as instruções do projeto. Esta versão gera a fonte única (`AGENTS.md` e `.bayeux/`) e os adaptadores para o Claude Code. O valor aparece antes mesmo do chat dentro do app (v0.5): quem usa o Claude Code no terminal já se beneficia.

### Seções da especificação

- [Estrutura gerada dentro de cada projeto](docs/ESPECIFICACAO.md#estrutura-gerada-dentro-de-cada-projeto)
- [Instruções únicas para qualquer IA](docs/ESPECIFICACAO.md#instruções-únicas-para-qualquer-ia)
- [Economia de tokens e qualidade](docs/ESPECIFICACAO.md#economia-de-tokens-e-qualidade) (somente: CLAUDE.md curto, `.claudeignore`, `permissions.deny`, agente Explore com haiku)

### Tarefas

**Geração (daemon)**

- [x] `AGENTS.md` com comandos, convenções, proibições e onde está o mapa
- [x] `CLAUDE.md` com `@AGENTS.md` e o aviso "gerado pelo Bayeux, edite .bayeux/" (menos de 200 linhas)
- [x] `.bayeux/projeto.md` (o que é, objetivo, público, stack), com formulário para o usuário preencher o que o código não diz
- [x] `.claudeignore` (build, `node_modules`, logs, binários)
- [x] `.bayeux/memoria/` com `decisoes.md`, `convencoes.md`, `bugs-conhecidos.md` e `glossario.md`, entradas com data
- [x] Formato neutro de agentes em `.bayeux/agentes/*.md` (`papel`, `nivel_modelo`, `esforco`, `ferramentas`) e skills em `.bayeux/skills/*/SKILL.md`
- [x] Adaptador Claude Code: gera `.claude/agents/` (traduz `nivel_modelo` → `model`, `esforco` → `effort`) e copia as skills para `.claude/skills/`
- [x] Agentes e skills iniciais, incluindo um agente Explore do projeto com `model: haiku`
- [x] `.claude/settings.json` com `permissions.deny` (por exemplo `Read(node_modules/**)`, `Read(.env*)`) e hook `PostToolUse` que avisa o daemon para marcar nós do grafo como desatualizados
- [x] Extras por ferramenta lidos de `.bayeux/adaptadores/<ferramenta>/`
- [x] Hash dos arquivos gerados para detectar edição manual e oferecer trazer a mudança de volta para a fonte
- [x] Endpoints para gerar, listar, ler, salvar e comparar esses arquivos

**Interface**

- [x] Tela para gerar e regenerar as instruções do projeto
- [x] Editor (CodeMirror) para `AGENTS.md`, `projeto.md`, memória, agentes e skills
- [x] Aviso de arquivo gerado editado à mão, com diff e ação "trazer para a fonte"

**Testes e entrega**

- [x] Unitários: templates, tradução do formato neutro para o formato do Claude Code, detecção de edição manual
- [x] Validação dos cabeçalhos gerados contra o formato de subagentes do Claude Code
- [x] Roteiro de verificação manual com `/context` e `/agents` no terminal
- [x] `CHANGELOG.md` e tag `v0.3.0`

### Fora de escopo

- Adaptadores para GPT e OpenRouter (v1.2)
- Opção "não gerar arquivos" com entrega em tempo de execução pelo Agent SDK (v0.5.1)
- Regras com escopo em `.claude/rules/` e filtro de saída de comandos (v0.6)
- Itens vindos da biblioteca global (v0.7)
- `AGENTS.md` de workspace com vários repositórios (v0.12)

### Pronto quando

> abro o Claude Code no terminal dentro do projeto, ele carrega as instruções e os agentes gerados (confirmado com `/context` e `/agents`) sem eu configurar nada.

- [x] `/context` mostra `CLAUDE.md` e `AGENTS.md` carregados (verificação manual)
- [x] `/agents` lista os agentes gerados (verificação manual + validação automática do formato)

---

## v0.4 — Gerador de prompt e tarefas

**Objetivo:** organizar pedidos antes de mandar para a IA.

### Contexto

Junta o grafo (v0.2) e as instruções (v0.3) num prompt com endereço: o pedido já cita as notas e os arquivos certos. A tarefa e sua pasta de entregáveis criadas aqui são as mesmas que os agentes vão executar a partir da v0.5; por enquanto o status muda à mão e o prompt é copiado para o terminal.

### Seções da especificação

- [Gerador de prompt e tarefas](docs/ESPECIFICACAO.md#gerador-de-prompt-e-tarefas)
- [Design da interface](docs/ESPECIFICACAO.md#design-da-interface) (quadro Kanban, cores de status, paleta de comandos)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (entidades Tarefa e Etapa)

### Tarefas

**Daemon**

- [x] Tabelas `tarefas` e `etapas`; IDs sequenciais por projeto (`T-001`)
- [x] Status: Na fila, Estudando, Trabalhando, Revisando, Testando, Pronto, Aguardando você, Bloqueado, Falhou
- [x] Geração do prompt no formato da especificação (contexto com notas do grafo, arquivos prováveis, docs da stack, detalhes por tipo, critérios de aceite, regras)
- [x] Sugestão de complexidade (simples, média, complexa) por heurística, editável
- [x] Pasta `.bayeux/tarefas/T-xxx-slug/` com `pedido.md` e os demais entregáveis vazios; histórico em `.bayeux/prompts/`
- [x] Endpoints de tarefas (criar, listar, obter, mudar status, editar prompt) e eventos no WebSocket

**Interface**

- [x] Formulário em etapas: tipo → onde → detalhes por tipo → complexidade → saída
- [x] Seletor "Onde" alimentado pelo grafo (tela → componente → rota), com seleção múltipla
- [x] Prompt gerado editável, com botões "Copiar" e "Criar tarefa"
- [x] Quadro Kanban com as cores de status e mudança manual (arrastar com dnd-kit)
- [x] Tarefa abre no centro com o status (as abas ficam para os agentes, a partir da v0.5; decisão do usuário, 2026-12-13)
- [x] Paleta de comandos (Cmd/Ctrl+K): abrir projeto, criar tarefa, gerar prompt, trocar de aba, buscar no grafo
- [x] Projeto em foco por janela: seletor na barra lateral, páginas e "Nova tarefa" do projeto em foco, pergunta o projeto quando não há foco (pedido do usuário na validação, 2026-12-13)
- [x] Uma janela por projeto: "Abrir em nova janela" e Cmd/Ctrl+Shift+N

**Testes e entrega**

- [x] Unitários: geração do prompt por tipo, sugestão de complexidade, pasta de entregáveis
- [x] Integração: endpoints de tarefas e transições de status
- [x] Roteiro de verificação manual com o Claude Code no terminal (`docs/roteiros/v0.4.md`)
- [x] `CHANGELOG.md` e tag `v0.4.0`

### Fora de escopo

- Botão "Abrir em nova conversa" e status mudado por agentes (v0.5)
- Roteamento de modelo e esforço pela complexidade (v0.6)
- Importar issues do GitHub (v0.9)
- Kanban no celular (v2.0)

### Pronto quando

> crio uma tarefa de bug pelo formulário, colo o prompt no Claude Code do terminal e ele encontra os arquivos certos sem explorar o projeto inteiro.

- [x] Tarefa de bug criada pelo formulário gera a pasta e o prompt (teste automatizado)
- [x] O prompt cita notas e arquivos reais do grafo (teste automatizado)
- [x] No Claude Code do terminal, o agente vai direto aos arquivos certos (verificação manual em 2026-12-13, depois da tag: tarefa T-001 do PersonalOrganizer; o agente começou pelo `page.tsx` citado, leu só os componentes da tela e o layout, e escreveu o plano em `estudo.md` antes de mexer no código)

---

## v0.5 — Agente dentro do app

**Objetivo:** conversar com o agente e acompanhar a tarefa sem sair do Bayeux.

### Contexto

Até aqui o Bayeux preparava o trabalho para o terminal. Agora ele executa: a tarefa da v0.4 é entregue a um agente do Claude Code via Agent SDK, que muda o status sozinho pelas ferramentas MCP do daemon. É a primeira versão com IA e, para manter o escopo pequeno, usa uma conta só: o login padrão do Claude Code já feito na máquina. Contas conectadas, abas avançadas e os resumos do grafo ficam para a v0.5.1.

### Seções da especificação

- [Provedores de IA e roadmap](docs/ESPECIFICACAO.md#provedores-de-ia-e-roadmap) (interface `AIProvider`, `ClaudeCodeProvider`, autenticação)
- [Agentes, equipes e orquestração](docs/ESPECIFICACAO.md#agentes-equipes-e-orquestração) (somente as ferramentas MCP `atualizar_status`, `concluir_etapa`, `pedir_ajuda`, `registrar_memoria`)
- [Design da interface](docs/ESPECIFICACAO.md#design-da-interface) (painel de chat, abas simples)
- [Decisões em aberto](docs/ESPECIFICACAO.md#decisões-em-aberto) (limites no Agent SDK)

### Tarefas

**Verificação técnica no início**

- [x] Rodar uma sessão de teste e confirmar se o Agent SDK expõe os limites de uso (5 horas e semanal); registrar o resultado para a v0.6

**Provedores (`packages/providers`)**

- [x] Interface `AIProvider` da especificação
- [x] `ClaudeCodeProvider` com `@anthropic-ai/claude-agent-sdk`: iniciar e retomar sessão, enviar com streaming de eventos, responder pergunta, custo
- [x] Usa o login padrão do Claude Code já feito na máquina (sem `CLAUDE_CONFIG_DIR`, sem tabela de contas); o Bayeux nunca lê, copia nem envia a credencial
- [x] `canUseTool` transformado em pergunta pendente (status Aguardando você)
- [x] `FakeProvider` para testar os fluxos sem gastar tokens

**Servidor MCP (`packages/mcp-server`)**

- [x] `atualizar_status`, `concluir_etapa(arquivo)`, `pedir_ajuda(pergunta)`, `registrar_memoria(assunto, texto)`
- [x] Ligado automaticamente nas sessões iniciadas pelo app

**Sessões e chat**

- [x] Tabelas `sessoes` e `mensagens` (ID da sessão do Claude Code, perguntas pendentes)
- [x] Iniciar tarefa pelo app: uma sessão nova por tarefa, com o prompt da v0.4
- [x] Chat no painel da direita, em abas simples (abrir, fechar, trocar), com streaming pelo WebSocket
- [x] Perguntas e permissões do agente na interface, com resposta pelo app
- [x] Notificações do sistema operacional para perguntas e tarefa pronta
- [x] Retomar a conversa depois de fechar e reabrir o app
- [x] Botão "Abrir em nova conversa" no gerador de prompt

**Testes e entrega**

- [x] Integração com `FakeProvider`: tarefa sai de Na fila e chega em Para revisar pelas ferramentas MCP, e em Pronto quando o usuário aprova; pergunta pendente aparece e é respondida
- [x] Teste de retomada: sessão persiste após reiniciar o daemon
- [x] Ponta a ponta: iniciar tarefa, responder pergunta, reabrir o app e ver a conversa
- [x] `CHANGELOG.md`
- [x] Tag `v0.5.0` (fechada pelo usuário em 2026-12-13; a validação com o Claude Code real fica para o uso no dia a dia)

### Fora de escopo

- Contas conectadas, perfis isolados, chave de API e seletor de conta (v0.5.1)
- Abas fixadas, arrastáveis, divididas lado a lado e reabrir aba fechada (v0.5.1)
- Opção "não gerar arquivos" (v0.5.1)
- Resumos do grafo com IA (v0.5.1)
- Anéis de uso, painel de limites e roteamento automático de modelo (v0.6)
- Equipes de agentes e passagem de bastão entre agentes diferentes (v0.10)
- Ferramentas MCP `ver_quadro`, `enviar_mensagem` (v0.10) e `buscar_docs` (v0.8)
- Contas do Codex, OpenAI e OpenRouter (v1.2)
- Notificações no celular (v0.9 por Telegram/ntfy; web push na v2.0)

### Pronto quando

> com o login do Claude Code já feito na máquina, inicio uma tarefa pelo app, o agente muda o status sozinho até "Para revisar" e eu aprovo a entrega (Pronto), uma pergunta dele aparece como notificação e eu respondo pelo app; fecho e reabro o app e a conversa continua.

- [x] Tarefa iniciada pelo app, usando o login padrão do Claude Code, chega em "Para revisar" com o status mudado pelo agente e em "Pronto" quando aprovo a entrega (integração e e2e com `FakeProvider`; o usuário testou o fluxo com o Claude Code real durante a versão e dispensou o roteiro manual completo em `docs/roteiros/v0.5.md`, que segue válido para o uso)
- [x] Pergunta do agente vira notificação do sistema e é respondida pelo app (integração e e2e; com o Claude Code real durante a versão)
- [x] Após fechar e reabrir o app, a conversa continua (e2e)

---

## v0.5.1 — Contas e refinamentos

**Objetivo:** usar mais de uma conta com memórias separadas e completar o que ficou de fora da v0.5.

### Contexto

A v0.5 provou o fluxo do agente com uma conta só. Esta versão acrescenta as contas conectadas com perfis isolados, para que projetos pessoais e de trabalho usem contas e memórias diferentes, e completa os refinamentos que dependem do agente já funcionando: abas avançadas, opção "não gerar arquivos" e os resumos do grafo com IA que ficaram de fora da v0.2.

### Seções da especificação

- [Contas conectadas](docs/ESPECIFICACAO.md#contas-conectadas)
- [Grafo do projeto](docs/ESPECIFICACAO.md#grafo-do-projeto) (passo 4: resumo com IA)
- [Instruções únicas para qualquer IA](docs/ESPECIFICACAO.md#instruções-únicas-para-qualquer-ia) (opção "não gerar arquivos")
- [Design da interface](docs/ESPECIFICACAO.md#design-da-interface) (abas avançadas)
- [Decisões em aberto](docs/ESPECIFICACAO.md#decisões-em-aberto) (Keychain com vários perfis)

### Tarefas

**Verificação técnica no início**

- [x] Testar duas contas do Claude Code logadas ao mesmo tempo no macOS (Keychain com `CLAUDE_CONFIG_DIR` diferentes)

**Contas**

- [x] Tabela `contas`; perfis em `~/.bayeux/contas/<id>/claude` com `CLAUDE_CONFIG_DIR`
- [x] Adicionar conta abrindo o login oficial do Claude Code num terminal embutido; o Bayeux nunca lê, copia nem envia o token
- [x] Confirmar que o perfil funciona, mostrar nome/plano/status; desconectar com o logout oficial e apagar a pasta do perfil
- [x] Chave de API da Anthropic guardada no cofre do sistema operacional
- [x] Conta padrão geral e por projeto; seletor de conta no chat e no formulário de tarefa
- [x] Cada sessão do Agent SDK roda com as variáveis do seu perfil, permitindo contas diferentes em paralelo
- [x] Conversas, tarefas e registros marcados com a conta; filtro por conta na barra lateral
- [x] Sessões criadas na v0.5 associadas ao login padrão como uma conta
- [x] Hooks e scripts gerados leem `CLAUDE_CONFIG_DIR` em vez de `~/.claude`

**Refinamentos**

- [x] Abas fixadas, arrastáveis, divididas lado a lado e reabrir aba fechada
- [x] Modo foco: esconde barra lateral, área central e detalhes e mostra só as conversas (a ativa ou as divididas em colunas), com volta rápida à visão completa (vindo de "Ideias para depois", decisão do usuário em 2026-12-13)
- [x] Opção "não gerar arquivos": agentes e skills entregues só em tempo de execução

**Grafo com IA**

- [x] Notas dos nós resumidas por agente com `model: haiku`, a partir do código já recortado
- [x] Notas de feature e visão geral escritas por modelo maior

**Testes e entrega**

- [x] Integração com `FakeProvider`: duas contas, cada sessão recebe o `CLAUDE_CONFIG_DIR` do seu perfil e cada conversa fica marcada com a sua conta
- [x] Unitários: resolução da conta (tarefa → projeto → padrão geral)
- [x] Integração com `FakeProvider`: resumos gravados nas notas do grafo
- [x] `CHANGELOG.md`
- [x] Tag `v0.5.1`

### Fora de escopo

- Contas do Codex, OpenAI e OpenRouter (v1.2)
- Limites por conta no painel (v0.6)
- Biblioteca global por conta (v0.7)
- Trocar de conta automaticamente (proibido pela especificação, em qualquer versão)

### Pronto quando

> conecto duas contas, escolho uma para o projeto e outra para uma tarefa, as duas rodam e cada conversa fica marcada com a sua conta; o grafo mostra resumos escritos por IA.

- [x] Duas contas conectadas pelo login oficial (verificação manual, validada pelo usuário em 2026-12-13)
- [x] Conta do projeto e conta escolhida para uma tarefa rodam, cada uma com o seu perfil (integração com `FakeProvider` + manual)
- [x] Cada conversa fica marcada com a sua conta (integração)
- [x] O grafo mostra resumos escritos por IA (integração com `FakeProvider` + manual)

---

## v0.6 — Limites e custos

**Objetivo:** saber quanto já usei e economizar.

### Contexto

Com agentes rodando desde a v0.5 e várias contas desde a v0.5.1, o gasto passa a importar. Esta versão mede (tokens, custo, limites da assinatura) e usa a complexidade definida no formulário da v0.4 para escolher modelo e esforço automaticamente. Os números registrados aqui alimentam as decisões do orquestrador na v0.10.

### Seções da especificação

- [Limites de uso das contas](docs/ESPECIFICACAO.md#limites-de-uso-das-contas)
- [Economia de tokens e qualidade](docs/ESPECIFICACAO.md#economia-de-tokens-e-qualidade)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (entidade RegistroUso)

### Tarefas

**Coleta**

- [x] Fonte dos limites: `rate_limit_event` do Agent SDK nas conversas e no "Atualizar agora" (chamada mínima com Haiku); sem status line (D-011)
- [x] Chave de API: cabeçalhos de rate limit (`count_tokens`) e custo calculado por token. A leitura dos cabeçalhos ainda não foi testada com uma chave real (D-011)
- [x] Tabela `registros_uso`: tokens, modelo, esforço, custo e resultado por etapa
- [x] Estimativa local marcada como "estimado" quando o provedor não informar

**Interface**

- [x] Anel de uso ao lado do campo de mensagem (janela mais perto de acabar) e anel interno de contexto
- [x] Detalhes ao passar o mouse: 5 horas, semanal, limite do modelo, renovação, custo da sessão
- [x] Cores: azul até 69%, âmbar de 70% a 89%, vermelho a partir de 90%
- [x] Anel por conta no rodapé da barra lateral, abrindo o painel de limites
- [x] Painel: porcentagem, "renova em", barra de ritmo, projeção, consumo por projeto/modelo/tipo de tarefa/etapa, histórico de 7 e 30 dias. O consumo "por agente" fica para a v0.10 (equipes): na v0.6 cada tarefa tem um agente só
- [x] Notificação ao passar de 80% e de 95% de qualquer janela
- [x] Aviso antes de iniciar tarefa grande quando o limite restante provavelmente não basta

**Economia**

- [x] Roteamento de modelo e esforço pela complexidade (tabela da especificação), com sobrescrita pelo usuário
- [x] Modelo e esforço fixados no início da sessão
- [x] Regras com escopo em `.claude/rules/` com `paths:`
- [x] Ligar por tarefa só os servidores MCP necessários
- [x] Hook `PostToolUse` que filtra saída de comandos (erros e últimas linhas)
- [x] Compactar e salvar resumo em `.bayeux/tarefas/<id>/` antes de pausar

**Testes e entrega**

- [x] Unitários: cálculo de ritmo, projeção, cores dos anéis, tabela de roteamento
- [x] Integração: registro de uso por etapa com `FakeProvider`; tarefa simples recebe modelo menor
- [x] `CHANGELOG.md` e tag `v0.6.0`

### Fora de escopo

- Limites do ChatGPT/Codex e do OpenRouter (v1.2)
- Pausar, reagendar e trocar de modelo automaticamente perto do limite (orquestrador, v0.10)
- Escalada automática após falhas (v0.10)
- Trocar de conta automaticamente (proibido pela especificação, em qualquer versão)

### Pronto quando

> vejo a porcentagem da janela de 5 horas e da semanal no app, e uma tarefa simples roda com modelo menor automaticamente.

- [x] Porcentagens da janela de 5 horas e da semanal aparecem no app (e2e `limites.spec.ts` + manual com duas contas reais, conferidas com o uso do Claude, validado pelo usuário em 2026-12-13)
- [x] Tarefa marcada como simples roda com o modelo menor da tabela (integração + e2e + manual)

---

## v0.7 — Biblioteca global

**Objetivo:** reaproveitar padrões, skills, agentes e equipes entre projetos.

### Contexto

As skills e agentes gerados na v0.3 são por projeto. Esta versão cria o lugar onde eles vivem uma vez só e são copiados, com versão, para cada projeto compatível. As equipes guardadas aqui são as que o orquestrador da v0.10 vai executar.

### Seções da especificação

- [Biblioteca global](docs/ESPECIFICACAO.md#biblioteca-global)
- [Contas conectadas](docs/ESPECIFICACAO.md#contas-conectadas) (biblioteca por conta e cópia para cada perfil)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (entidade ItemBiblioteca)

### Tarefas

- [x] `packages/library` e estrutura `~/.bayeux/biblioteca/` (padrões, skills, agentes, equipes; `docs/` entra na v0.8). Separada por conta, cada uma fica em `~/.bayeux/contas/<pasta>/biblioteca/` (D-012)
- [x] Metadados `bayeux.item.json` validados por schema; tabela `itens_biblioteca` com versão e tags (índice refeito a cada leitura da pasta)
- [x] Detecção de stack: `package.json` → JS/TS, `pom.xml` → Java, `requirements.txt` → Python (raiz e subpastas de 1º nível)
- [x] Sugestão filtrada pela stack do projeto (linguagens filtram; frameworks só ordenam)
- [x] Adicionar item: cópia com versão para a fonte do projeto (`.bayeux/`), adaptador para `.claude/`, registro em `bayeux.json`. Padrão vira regra em `.bayeux/regras/`; equipe vai para `.bayeux/equipes/` e para `biblioteca.equipes`
- [x] Herança Global → Perfil de stack → Projeto, com o nível mais específico vencendo (perfis em `perfis/<nome>/`)
- [x] Aviso de nova versão global, com diff e aplicação opcional (avisa quando a cópia do projeto foi editada)
- [x] Biblioteca separada por conta (padrão) ou compartilhada, conforme configuração; itens marcados "no perfil" copiados para o perfil do Claude Code de cada conta (o login padrão fica de fora: o Bayeux não escreve no `~/.claude`)
- [x] Telas: Biblioteca (listar, criar, publicar nova versão, histórico, remover, copiar para outra conta, perfis de stack) e sugestões no projeto (faixa "Da biblioteca" nas Instruções para IA)
- [x] Testes: filtro por stack, herança, cópia versionada, aviso de atualização
- [x] `CHANGELOG.md` e tag `v0.7.0`

### Fora de escopo

- Sync da biblioteca com repositório git pessoal ou VPS (v2.0)
- Publicar no registry público (v2.x)
- Pacotes de documentação (v0.8)

### Pronto quando

> crio o agente "revisor-js" uma vez, ele aparece como sugestão em um projeto JS e não aparece em um projeto Java.

- [x] "revisor-js" criado na biblioteca aparece como sugestão num projeto JS (teste automatizado + manual, validado pelo usuário em 2026-12-13)
- [x] "revisor-js" não aparece num projeto Java (teste automatizado)

---

## v0.8 — Documentação versionada (local)

**Objetivo:** a IA consulta a documentação certa da versão que uso.

### Contexto

Fecha a principal fonte de alucinação que sobra depois do grafo: APIs de bibliotecas em versões erradas. Os pacotes ficam na biblioteca da v0.7, são referenciados no `bayeux.json` e consultados pelos agentes da v0.5 por um servidor MCP local.

### Seções da especificação

- [Biblioteca de documentação versionada](docs/ESPECIFICACAO.md#biblioteca-de-documentação-versionada) (sem a parte de comunidade)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (entidade PacoteDocs)
- [Decisões em aberto](docs/ESPECIFICACAO.md#decisões-em-aberto) (FTS5 ou embeddings)

### Tarefas

- [x] Formato do pacote (`bayeux.doc.json`, `resumo.md`, `mudancas.md`, `armadilhas.md`, `topicos/`, `exemplos/`) validado por schema (`packages/docs`; o manifesto ganha `dependencias`, `licenca` e `verificacao`)
- [x] Tabela `pacotes_docs`; instalação em `~/.bayeux/biblioteca/docs/` (compartilhada por todas as contas, D-013) e referência em `bayeux.json` (`biblioteca.docs`, citada no `AGENTS.md`)
- [x] Índice de busca com SQLite FTS5/BM25 (trechos cortados por título; embeddings ficam de fora)
- [x] Servidor MCP `bayeux-docs`: `resolver_lib`, `buscar_docs` (só trechos relevantes), `ler_resumo` (stdio que repassa para o daemon; o app mostra o comando `claude mcp add`)
- [x] Ferramenta `buscar_docs` também no servidor MCP do daemon (com `resolver_lib`, `ler_resumo` e `exemplo_testado`)
- [x] Ordem de busca: versão exata → versão compatível com aviso → sem pacote, pedido "Criar pacote de X@versão" no projeto (o pesquisador gera `verificado: false` quando o usuário confirma) → Context7 (se configurado) ou conhecimento do modelo marcado como "não verificado"
- [x] Criar pacote a partir de link (percorre páginas, prioriza `llms.txt`) ou PDF, com agente pesquisador de modelo médio (sem ferramentas: o daemon coleta e o modelo escreve, D-013)
- [x] Prévia do pacote: ler, editar, remover, pedir ajustes em linguagem natural
- [x] `verificado: true` quando o usuário marca como revisado ou um exemplo passa no projeto (`exemplo_testado`, com a prova e a tarefa)
- [x] Segurança: checksum, autor visível e filtro contra prompt injection antes de instalar
- [x] Registro das fontes e licença de cada pacote
- [x] Aviso quando a versão no `package.json` sai da faixa do pacote instalado
- [x] Testes: busca por trecho, ordem de busca, validação do formato, filtro de injeção
- [x] `CHANGELOG.md` e tag `v0.8.0`

### Fora de escopo

- Servidor da comunidade, registry público, publicação e moderação (v2.x)
- Criar pacote a partir de repositório GitHub ou pasta de Markdown (a especificação lista as fontes, mas a v0.8 pede só link e PDF)
- Embeddings (só se a busca com FTS5 ficar ruim)

### Pronto quando

> crio o pacote do Stripe a partir do link, e numa tarefa o agente consulta o pacote em vez de chutar a API.

- [x] Pacote do Stripe criado a partir do link, com prévia e salvo (teste automatizado com link local + manual com `https://docs.stripe.com`, validado pelo usuário em 2026-12-13)
- [x] Numa tarefa, o agente chama `buscar_docs` no pacote (registro da sessão + teste com `FakeProvider`: `apps/daemon/test/docs.test.ts`; visto pelo usuário numa tarefa real do PersonalOrganizer)

---

## v0.9 — Git e GitHub

**Objetivo:** cada tarefa vira branch, commit e PR.

### Contexto

Até aqui o agente altera a pasta do projeto diretamente. Esta versão isola cada tarefa numa branch e num worktree e termina em PR, o que também prepara o paralelismo da v0.10. As tarefas passam a poder vir das issues do GitHub, e as notificações chegam ao celular por Telegram ou ntfy.

### Seções da especificação

- [GitHub, CI e notificações](docs/ESPECIFICACAO.md#github-ci-e-notificações)
- [Workspaces com vários repositórios e tarefas do repositório](docs/ESPECIFICACAO.md#workspaces-com-vários-repositórios-e-tarefas-do-repositório) (somente "Importar tarefas do repositório")

### Tarefas

**Git e GitHub**

- [x] Camada `GitProvider` com implementação GitHub
- [x] Conexão por GitHub App (preferido) ou OAuth; credencial no cofre do sistema operacional (GitHub App pelo navegador, com token fine-grained como alternativa: D-014)
- [x] Branch `bayeux/T-xxx-slug` e git worktree por tarefa
- [x] Commits convencionais, push e PR com resumo de `execucao.md` e `revisao.md`

**CI**

- [x] Camada `CIProvider` com GitHub Actions; leitura dos checks do PR por polling
- [x] CI falhou: tarefa vai para Falhou e notificação é enviada
- [x] Opcional: agente barato lê o log, resume a causa e propõe correção

**Notificações**

- [x] Canais Telegram e ntfy, além das notificações do sistema
- [x] Prioridades da tabela da especificação

**Issues como tarefas**

- [x] Camada `TaskSourceProvider` com GitHub Issues e GitHub Projects
- [x] Importação filtrada por label, milestone ou responsável, com prévia; sugestão de local no grafo e complexidade
- [x] Mão dupla: label `bayeux:<status>` ou comentário na issue; PR com `Closes #123`
- [x] Texto da issue passa pelo filtro contra prompt injection; issues de pessoas de fora não disparam agentes sem aprovação

**Testes e entrega**

- [x] Integração com repositório git local de teste (branch, worktree, commit) e GitHub simulado (PR, checks, issues)
- [x] Ajuste pedido no teste (2026-12-14): ver o que o agente está fazendo (ferramenta rodando com tempo, segundo plano com "Parar", resultado de cada ferramenta), prévia do commit e do PR na revisão, CI na conversa e rolagem no modo foco
- [x] Ajuste pedido no teste (2026-12-14): o PR no app (aba do PR com commits, arquivos, descrição, revisões e comentários; responder; mandar para o agente com "Corrigido em"; prints para arrastar à descrição) e commit só com o código
- [x] Ajustes pedidos no teste (2026-12-14): padrões de branch, commit e PR por projeto e ligar o repositório pela tela; conjuntos de servidores MCP; criar skill, agente ou padrão com IA a partir de link, PDF ou texto
- [x] Verificação manual: GitHub App conectado e notificação do Telegram testados no app; o usuário fechou a versão em 2026-12-14 e segue testando o fluxo de PR e CI no uso (correções entram como ajustes)
- [x] `CHANGELOG.md` e tag `v0.9.0`

### Fora de escopo

- GitLab, Bitbucket, GitLab CI, Jira, Linear, Trello (depois da 1.0); Jenkins entra na v0.16, pelos status no GitHub
- Webhooks de CI pelo túnel (v2.0; até lá, polling)
- Branches e PRs em vários repositórios ao mesmo tempo (v0.12)
- Web push (v2.0)

### Pronto quando

> uma tarefa termina com PR aberto no GitHub e, se o CI falhar, a tarefa vai para "Falhou" com notificação.

- [x] Tarefa termina com PR aberto no GitHub (integração simulada; a verificação manual segue no uso, decisão do usuário em 2026-12-14)
- [x] CI falhando leva a tarefa para "Falhou" e dispara notificação (integração simulada; notificação do Telegram testada no app)

---

## v0.10 — Equipes de agentes

**Objetivo:** vários agentes trabalhando em sequência e em paralelo.

### Contexto

É a soma das versões anteriores: equipes vindas da biblioteca (v0.7), entregáveis da pasta da tarefa (v0.4), ferramentas MCP (v0.5), limites e roteamento (v0.6), docs (v0.8) e worktrees (v0.9). O orquestrador passa o bastão entre etapas e roda tarefas em paralelo sem conflito.

### Seções da especificação

- [Agentes, equipes e orquestração](docs/ESPECIFICACAO.md#agentes-equipes-e-orquestração)
- [Economia de tokens e qualidade](docs/ESPECIFICACAO.md#economia-de-tokens-e-qualidade) (escalada automática, qualidade e segurança)
- [Limites de uso das contas](docs/ESPECIFICACAO.md#limites-de-uso-das-contas) (o que o orquestrador faz perto do limite)

### Tarefas

- [x] Definição de equipe em YAML validada por schema (`etapas`, `se_reprovar`, `se_falhar`, `max_paralelo`, `orcamento_por_tarefa_usd`, `max_retornos`)
- [x] Orquestrador com quadro compartilhado: cada etapa grava seu entregável, chama `concluir_etapa` e o próximo agente acorda com esse arquivo
- [x] Retornos: revisão reprovada ou teste com falha voltam para execução com o motivo anexado; depois de `max_retornos`, Aguardando você
- [x] Ferramentas MCP `ver_quadro` e `enviar_mensagem(agente, texto)`
- [x] Travas por área do grafo: tarefas que mexem no mesmo módulo não rodam ao mesmo tempo (status Bloqueado)
- [x] Limites de agentes simultâneos e de orçamento por tarefa (estouro → Falhou)
- [x] Escalada automática: duas falhas na mesma etapa sobem um degrau (esforço, depois modelo)
- [x] Verificação determinística antes da revisão por IA (lint, typecheck, testes): rodada pelo daemon com os comandos confirmados no projeto, não por hook (decisão do usuário, D-015)
- [x] Revisor de segurança com `gitleaks` e `npm audit`
- [x] Permissões mínimas: estudo e revisão só com `Read, Grep, Glob`; execução em worktree isolado
- [x] Perto do limite: pausar tarefas não urgentes, reagendar após a renovação, passar etapas rotineiras para modelo menor
- [x] Interface: quadro mostrando etapa e agente de cada tarefa; uma aba por agente trabalhando
- [x] Testes com `FakeProvider`: fluxo completo, retorno por revisão reprovada, duas tarefas em paralelo com travas
- [x] Ajuste pedido no teste (2026-12-14): gastar menos sem perder qualidade (retorno continua a conversa do dev, diff pronto para o revisor, modelo do tamanho da etapa, limite de voltas, prompt que aproveita o cache, testador pulado quando os testes já passaram na verificação)
- [x] Ajuste pedido no teste (2026-12-14): equipes e agentes configuráveis (D-016)
  - [x] Etapas próprias com tipo (leitura, escrita, julgamento, teste): o tipo define a coluna do Kanban, as ferramentas, se julga e o limite de voltas
  - [x] Agente completo: modelo exato, limite de voltas, skills, pacotes de docs, conjuntos MCP e o que recebe ao começar
  - [x] Agentes embutidos à vista, com "Personalizar" e "Voltar ao padrão"; agente amplo `dev-completo`
  - [x] Editor visual de equipe (arrastar, validação na hora, aba YAML, modelos Padrão, Enxuta, Com segurança e Vazia) no projeto e na Biblioteca
  - [x] Etapas com condição (`quando`: complexidade, tipo da tarefa, caminhos); a que não roda fica "pulada", com o motivo
  - [x] "Montar com IA": chat ao lado dos editores que pergunta, propõe e mostra as diferenças; grava só em "Aplicar", com "Desfazer"
- [x] Verificação manual: o usuário validou no app e fechou a versão em 2026-12-14
- [x] `CHANGELOG.md` e tag `v0.10.0`

### Fora de escopo

- Tarefas que atravessam vários repositórios (v0.12)
- Agentes de outros provedores na equipe (v1.2)
- Vários agentes ao mesmo tempo numa etapa (ex.: dois revisores em paralelo) e colunas do Kanban configuráveis (ideias para depois)
- Ações do assistente fora dos editores (v0.11, Bay)

### Pronto quando

> uma tarefa passa sozinha por estudo, execução, revisão e testes, volta para execução quando a revisão reprova, e duas tarefas rodam em paralelo sem conflito.

- [x] Tarefa passa sozinha por estudo, execução, revisão e testes (integração com `FakeProvider` e validação do usuário no app)
- [x] Revisão reprovada devolve a tarefa para execução (integração)
- [x] Duas tarefas rodam em paralelo sem conflito (integração com worktrees e travas)

---

## v0.11 — Bay, o assistente geral

**Objetivo:** um assistente pessoal que comanda o Bayeux por conversa e por voz ("Olá, Bay, o que temos para hoje?").

**Status:** concluída em 2026-12-14, validada pelo usuário no app (plano aprovado em 2026-12-14; ampliado no mesmo dia com o Bay como secretário: chamar pelo nome, criar tarefa conversando e confirmar falando; e com os avisos falados).

### Contexto

O Bay olha todos os projetos: tarefas pendentes, o que as equipes fizeram, o que espera o usuário, limites das contas. Ele responde e age: cria e começa tarefas, continua equipes, pausa e interrompe agentes, monta equipes e agentes, sempre com um cartão de confirmação antes de tudo o que gasta ou muda algo. Usa o motor do "Montar com IA" da v0.10 (`apps/daemon/src/assistente/`), com um resumo dos projetos montado pelo daemon em vez de ferramentas (D-019). Fica num botão flutuante com o boneco 3D do Bay: um clique e ele escuta; também abre como chat. A voz no desktop entrou nesta versão a pedido do usuário (2026-12-14), com transcrição local (D-017); a voz pelo celular continua na v2.0. Ainda em 2026-12-14, o usuário ampliou a versão: o Bay vira um secretário de projeto que atende quando chamado ("Ei, Bay"), monta a tarefa conversando (pergunta o que falta, ajusta e lê o resumo) e aceita um "sim" falado ou escrito logo depois da pergunta, conferido pelo daemon (D-019).

### Seções da especificação

- [Roadmap por versões → v0.11](docs/ESPECIFICACAO.md#v011--bay-o-assistente-geral)
- [Agentes, equipes e orquestração](docs/ESPECIFICACAO.md#agentes-equipes-e-orquestração) (o que o Bay inicia e acompanha)
- [Limites de uso das contas](docs/ESPECIFICACAO.md#limites-de-uso-das-contas) (o Bay avisa antes de gastar)

### Tarefas

- [x] Correções de segurança da v0.10 (D-018): verificação com ambiente mínimo e pausa quando o agente mexe em manifestos ou lockfiles ("Rodar verificação mesmo assim"); modo Planejar recusado para equipes com escrita em vez de virar "aceitar edições" sozinho
- [x] Motor de conversa extraído do "Montar com IA" e reaproveitado pelo Bay
- [x] Resumo de todos os projetos montado pelo daemon (pendências, equipes, últimas 24 h, limites), com os ids reais
- [x] Ações com cartão de confirmação: criar tarefa, iniciar tarefa, continuar equipe, responder o agente que espera, pausar, interromper, propor equipe e agente
- [x] Conversas do Bay guardadas no banco, evento `bay.acao` e roteiro `bay` do `FakeProvider`
- [x] Voz: transcrição local em português, modelo baixado só com confirmação; respostas faladas pela voz do sistema
- [x] O Bay no pé da barra lateral, com o rosto dele e o estado ao lado (não cobre nada): um clique abre a conversa ao lado da barra; o anel mostra ouvindo, pensando e falando; selo com os avisos novos (revisão de 2026-12-14; o boneco 3D flutuante saiu)
- [x] Testes: unitários, integração com `FakeProvider` e e2e do fluxo "perguntar → confirmar → a tarefa anda"
- [x] Secretário: tarefa montada conversando (rascunho com o que falta, prévia do gerador, "arruma o título"), uma pergunta por vez
- [x] Confirmação por texto com trava: um "sim" claro logo depois da pergunta, conferido pelo daemon; a IA sozinha nunca confirma. Por voz, desligada desde a revisão de 2026-12-14 (um fantasma do Whisper criou uma tarefa); volta depois de o usuário validar a escuta nova
- [x] "Atender quando eu chamar" ("Bay" / "Ei, Bay"), refeito na revisão de 2026-12-14 (D-021): microfone por WebSocket para o daemon, Silero VAD separa a voz (teclado e silêncio nunca chegam ao Whisper), o nome conferido no começo de cada trecho de fala, o pedido gravado até 1,5 s de silêncio e transcrito inteiro; conversa contínua quando o Bay pergunta; uma janela escuta por vez e ele não ouve a própria voz
- [x] O Bay conhece o sistema: guia das telas, detalhe das tarefas citadas (pedido, histórico, falas do agente) e a ação `abrir`, que só navega
- [x] Avisos falados: o Bay chama pelo nome quando um agente termina, espera você, falha ou mexe no PR (texto montado pelo daemon, sem IA); interruptor, categorias e horário de silêncio nas Configurações; sem resposta, o aviso fica marcado no boneco
- [x] Voz própria do Bay: "faber", da Piper, sintetizada no daemon (D-020); o modelo (CC0) e o espeak-ng (GPL-3) são baixados à parte, com confirmação e hashes fixos; a voz do sistema fica como reserva
- [x] Responder ao agente pelo Bay (`responder_pergunta`): ele lê a pergunta e as opções, e a resposta passa pela trava do "sim"; aprovar a entrega fica no app
- [x] Verificação manual: o usuário validou no app e fechou a versão em 2026-12-14
- [x] `CHANGELOG.md` e tag `v0.11.0`

### Fora de escopo

- Palavra de ativação com modelo dedicado e treinado (a da v0.11 usa o Silero e o Whisper, D-021; o detector pessoal fica em "Ideias para depois")
- Voz pelo celular e acesso remoto (v2.0)
- O Bay agindo sozinho em horários marcados (rotinas)
- Memória de preferências entre conversas

### Pronto quando

> pergunto ao Bay, por voz ou texto, "o que temos para hoje?" e ele responde com as pendências reais dos meus projetos, citando tarefas que existem; peço "começa a tarefa X do projeto Y", ele mostra o cartão, só inicia depois que eu confirmo, e a tarefa anda com a equipe. Digo "Ei, Bay, cria uma tarefa no PersonalOrganizer": ele me pergunta o tipo, o título, o que é e como deve ficar, uma coisa por vez, e lê o resumo; digo "muda o título para X", ele ajusta; digo "pode criar", e a tarefa aparece na fila. Um agente termina ou pergunta algo, e o Bay me chama pelo nome ("Gabriel, o agente da T-003 está esperando você"); pergunto o que ele quer saber, o Bay lê a pergunta e as opções, eu escolho, digo "sim", e o agente continua; se eu não estiver, o aviso fica marcado no boneco. Nada que gasta ou muda roda sem o meu sim, falado ou clicado.

- [x] O Bay responde com as pendências reais, com ids que existem (integração com `FakeProvider`)
- [x] Ação só roda depois de confirmada; cancelada ou repetida, nada roda de novo (integração)
- [x] Perguntar, confirmar e ver a tarefa andar no quadro (e2e no Electron)
- [x] Tarefa criada conversando, ajustada e criada com "pode criar"; "sim" fora da hora e a IA marcando confirmação sozinha não rodam nada (integração e e2e)
- [x] Aviso pelo nome, pergunta lida com as opções, resposta ao agente com "sim" até a entrega; entrega não é aprovada pelo Bay (integração e e2e)
- [x] Escuta (D-021): silêncio e teclado não chegam ao Whisper; "Bay" sozinho e com o pedido junto; respiração não corta; frase longa sem o nome é ignorada; pausa enquanto o Bay fala; WebSocket com token e uma tela por vez (unitários e integração); nas 12 gravações do usuário, as 9 com o nome chamam e as 3 sem nome não (teste com `BAYEUX_ESCUTA_REAL`)
- [x] Voz do Bay: download conferido por hash, `POST /bay/fala` devolve WAV, licenças no cartão e amostra nas Configurações (unitários, integração e e2e); síntese real da faber em ~0,2 s (teste com `BAYEUX_FALA_REAL`)
- [ ] Pergunta por voz em português e resposta falada com a voz do Bay (verificação do usuário)
- [ ] "Ei, Bay" atende com a janela atrás de outro app (verificação do usuário)
- [ ] Aviso falado com o app atrás de outro, respondido por voz; horário de silêncio respeitado (verificação do usuário)

---

## v0.12 — Workspaces

**Objetivo:** trabalhar num projeto de vários repositórios (frontend, backend, infra) como um só: uma pasta por workspace, uma pasta por tarefa e nenhum arquivo do Bayeux dentro dos repositórios do time.

**Status:** concluída em 2026-12-15 e validada pelo usuário no app com o workspace do PainelWave (desenho em `docs/superpowers/specs/2026-12-14-workspaces-design.md`; plano em `docs/superpowers/plans/2026-12-15-v0.12-workspaces.md`). Antecipa os workspaces que a especificação tinha na v1.2, a pedido do usuário, para validar a v1.0 usando o PainelWave.

### Contexto

O projeto real do usuário, o PainelWave, tem três repositórios de um time, e as tarefas quase sempre tocam backend e frontend juntos. Abrir cada um como projeto separado dividiria toda tarefa em duas. Esta versão traz o workspace inteiro: criar a pasta a partir dos links do GitHub (o daemon clona) ou com repositórios que já estão no disco, e guardar tudo do Bayeux na raiz do workspace (layout A, D-022), com os repositórios intocados. Cada tarefa ganha uma pasta com o pedido, o plano, as provas e um worktree por repositório tocado, todos na mesma branch, e a entrega abre um PR por repositório, vinculados entre si. O usuário também pode importar as skills e regras que já tem (`~/.claude/skills`, o `CLAUDE.md` da pasta antiga), com a IA sugerindo o destino de cada item. A regra nova, para todo projeto, é que o Bayeux nunca apaga nem reescreve o que não criou (D-023). Projetos de um repositório só continuam como antes.

### Seções da especificação

- [Roadmap por versões → v0.12](docs/ESPECIFICACAO.md#v012--workspaces)
- [Workspaces com vários repositórios e tarefas do repositório](docs/ESPECIFICACAO.md#workspaces-com-vários-repositórios-e-tarefas-do-repositório) (layout, preservação do que já existia, importação, tarefas que atravessam repositórios)
- [Estrutura gerada dentro de cada projeto](docs/ESPECIFICACAO.md#estrutura-gerada-dentro-de-cada-projeto) (a regra de preservação muda a geração da v0.3)
- [GitHub, CI e notificações](docs/ESPECIFICACAO.md#github-ci-e-notificações) (PRs vinculados e CI por repositório)

### Tarefas

- [x] Documentação da versão: ROADMAP, especificação e decisões D-022 e D-023
- [x] Preservação dos arquivos de fora na geração de instruções: `CLAUDE.md` com trecho entre marcadores, itens existentes intocados e "Deixar o Bayeux cuidar deste arquivo" com prévia do diff
- [x] Pasta de dados do projeto num lugar só (`dadosDoProjeto`), para o daemon achar `.bayeux/` ou a raiz do workspace
- [x] Workspace no banco e no core: criar e abrir um workspace com repositórios locais (`bayeux-workspace.json`, id, papel e stack de cada um)
- [x] Clonar repositório pelo link do GitHub (SSH do usuário ou token só para https), com progresso ao vivo pelo `/eventos`
- [x] Instruções do workspace na raiz (`AGENTS.md`, `CLAUDE.md`, `.claude/`) e sessões que as recebem
- [x] Tarefa com vários repositórios: pasta da tarefa, mesma branch e worktrees dentro dela
- [x] Equipe numa tarefa com vários repositórios: implementação por repositório na ordem infra → backend → frontend, revisão e testes vendo todos
- [x] Entrega com vários PRs vinculados, CI por repositório e limpeza dos worktrees
- [x] "Onde" com os nós de todos os repositórios e issues importadas de todo o workspace
- [x] Importar skills e regras de uma pasta: análise pela IA, confirmação item a item, correção de caminhos e remoção da cópia global (para a lixeira do Bayeux)
- [x] Telas do workspace: criar, repositórios e clone ao vivo
- [x] Telas da tarefa de workspace, da importação e do repositório aberto sozinho
- [x] Ponta a ponta do "Pronto quando" da v0.12
- [x] Verificação manual do usuário no app, `CHANGELOG.md` e tag `v0.12.0`

### Fora de escopo

- Status do board e campos da tarefa nos dois sentidos (v0.13); processo de entrega por projeto e aprovação configurável (v0.14)
- Ligações entre repositórios no grafo, Jenkins e Projects da organização (v0.16)
- Migrar automaticamente a pasta antiga do PainelWave (as pastas de tarefa soltas): o usuário cria uma pasta nova
- GitLab, Jira, Linear e Trello como fonte de tarefas
- Instalar skills a partir de um repositório do GitHub (a importação é de pastas locais)
- Web, celular e acesso remoto (v2.0)

### Pronto quando

> crio o workspace do PainelWave numa pasta nova a partir dos três links, importo minhas skills e as regras do `CLAUDE.md` antigo, rodo uma tarefa que mexe no backend e no frontend e recebo dois PRs vinculados, sem nenhum arquivo do Bayeux nos PRs nem no `git status` dos repositórios; e o `CLAUDE.md` de um projeto que eu já tinha continua intacto depois de "Gerar instruções".

- [x] Workspace criado a partir de links (repositórios `bare` locais como remotos) e de pastas locais (integração)
- [x] Importação de skills e regras com confirmação item a item, sem rodar nada (integração com `FakeProvider`)
- [x] Tarefa em dois repositórios termina com dois PRs vinculados, sem arquivo do Bayeux nos commits nem no `git status` (integração e e2e)
- [x] `CLAUDE.md`, regras, agentes e skills que já existiam continuam intactos depois de "Gerar instruções" (integração)
- [x] Fluxo completo no Electron: criar, importar, tarefa e PRs (e2e)
- [x] Criar o workspace do PainelWave com os links reais e rodar uma tarefa de verdade (verificação do usuário)

---

## v0.13 — Tarefas e board

**Objetivo:** a tarefa do Bayeux e a issue do board serem a mesma coisa em dois lugares: status do jeito de cada projeto, os campos do board na tarefa e ida e volta com o GitHub, nos dois sentidos.

**Status:** concluída em 2026-12-15 e validada pelo usuário no app com o board Wave Painel do PainelWave (desenho em `docs/superpowers/specs/2026-12-15-tarefas-e-board-design.md`; plano em `docs/superpowers/plans/2026-12-15-v0.13-tarefas-e-board.md`). Primeira das três versões em que a antiga v0.13 foi dividida (decisão do usuário em 2026-12-15). Absorve a ideia "Status e fluxo configuráveis por projeto".

Pedidos do usuário (2026-12-15) que entram aqui:

- **Status por projeto:** o padrão do Bayeux (Na fila … Falhou) é o ponto de partida; cada projeto cria, renomeia, reordena e tira status. Cada status tem um nome livre e um papel que o Bayeux entende (esperando começar, agente trabalhando, esperando você, em revisão, pronto, bloqueado), e é pelo papel que a orquestração sabe o que fazer. Com board, os status podem ser as colunas dele (no PainelWave: Triage, Backlog, Refinement, Ready, In progress, In review, Done, Blocked), com a correspondência proposta pelo Bay e confirmada pelo usuário, salva e válida nos dois sentidos.
- **Campos na tarefa:** labels, data de início, data de entrega, prioridade, tamanho e pontos, editáveis no formulário e no Kanban, também nas tarefas criadas no Bayeux; o repositório (backend, frontend, infra) aparece no cartão. Na importação, os campos do GitHub Project vêm junto (no board Wave Painel: Status, Priority, Item Type, Size, Story points, Start date, Target date, Parent issue, Reviewers); Item Type sugere o tipo e Size a complexidade.
- **Enviar ao GitHub:** uma tarefa criada no Bayeux vira issue no repositório dela (ou em cada um, se for de vários), entra no GitHub Project escolhido e leva os campos; daí em diante fica ligada como uma importada. Importar e enviar são o mesmo mapeamento ao contrário: o que sai volta igual, sem duplicar.
- **Dois sentidos:** mudar status ou campo no Bayeux (pelo usuário ou pelo agente) muda no board, e mudar no board muda no Bayeux.
- **Busca pelo link do board:** ao colar o link do GitHub Project, o Bayeux lê o board e troca os campos de texto por listas com os valores reais (colunas do Status com a contagem, responsáveis, labels, milestones, Priority, Item Type, Size); o link de uma visão salva (`/views/N`) ou com `filterQuery` já preenche os filtros.

### Contexto

O usuário vai usar o Bayeux no dia a dia no PainelWave, cujo trabalho vive no board Wave Painel (GitHub Project da organização, com milhares de itens). Hoje a tarefa do Bayeux e a issue do board são coisas separadas: a importação traz só título, texto, labels, milestone e responsáveis, toda issue vira "Na fila" e nada volta para o board. O board também mede o usuário: issue sem data de entrega, sem pontos ou parada conta contra, então os campos precisam chegar e voltar certos. Esta versão faz a tarefa e a issue serem a mesma coisa em dois lugares: colunas por projeto com papel (por cima do estado interno, que a orquestração continua usando), campos na tarefa, importação e envio com o mapeamento dos campos, ida e volta por polling e filtros lidos do board. Uma mudança vinda do board só move coluna e campos: nunca inicia agente, aprova entrega nem faz push (D-024 e D-025).

### Seções da especificação

- [Roadmap por versões → v0.13](docs/ESPECIFICACAO.md#v013--tarefas-e-board)
- [GitHub, CI e notificações](docs/ESPECIFICACAO.md#github-ci-e-notificações) (importar issues, PRs e a ligação com o board)
- [Gerador de prompt e tarefas](docs/ESPECIFICACAO.md#gerador-de-prompt-e-tarefas) (a tarefa, seus status e o Kanban)

### Tarefas

- [x] Documentação da versão: ROADMAP e decisões D-024 e D-025
- [x] Core: papéis, colunas, quadros e campos da tarefa
- [x] Banco, quadro local, colunas e a regra do papel na orquestração
- [x] Cliente GitHub e GitHub falso para Projects v2
- [x] Ligar o board: proposta de configuração, "Ler de novo" e permissões que faltam
- [x] Importar com o board: coluna, campos e sem duplicar
- [x] Enviar ao GitHub: issue por repositório, entrada no Project e campos, retomável
- [x] Dois sentidos por polling e `Closes` por issue
- [x] Ferramenta `mover_coluna` do agente
- [x] Bay: guia e destinos da ação "abrir"
- [x] Telas: seção Board e editor de colunas
- [x] Telas: Kanban, cartão, formulário, detalhe e envio
- [x] Tela: importar com o board
- [x] Ponta a ponta do "Pronto quando" da v0.13 e `CHANGELOG.md`
- [x] Verificação manual do usuário no app e tag `v0.13.0`

### Fora de escopo

- Processo de entrega em passos, aprovação configurável e provas da entrega (v0.14)
- O Bay executando estas ações (v0.15): nesta versão ele só conhece as telas novas
- Jira, Linear, GitLab e boards que não sejam GitHub Projects (v2)
- Webhooks: o daemon roda local, sem endereço público; a sincronização é por polling
- Editar no Bayeux campos do board que ele não conhece: aparecem só para leitura
- Uma mudança vinda do board iniciar agente, aprovar entrega ou fazer push; o Bayeux escrever em issue que não está ligada a uma tarefa dele

### Pronto quando

> colo o link do board do PainelWave, escolho "Ready" e meu nome nas listas, importo, e as tarefas chegam com status, prioridade, tamanho, pontos e datas do board; mudo uma de status no Bayeux e ela muda de coluna no board, e o contrário; crio uma tarefa no Bayeux com labels e datas, envio, e ela aparece no board como issue do repositório certo, com os campos; importar de novo não duplica nada.

- [x] Colunas locais com papel; a orquestração move pela regra do papel e do destino (integração)
- [x] Ligar board com proposta; sem configurar não escreve; permissão que falta dita (integração)
- [x] Importar com coluna, prioridade, tamanho, pontos e datas; importar de novo não duplica (integração)
- [x] Enviar tarefa de um e de dois repositórios ao Project com os campos; falha no meio retomável (integração)
- [x] Coluna e campos nos dois sentidos, sem eco, conflito pela mais recente, mudança de fora sem iniciar nada (integração)
- [x] Fluxo completo no Electron (e2e)
- [x] Com o board real do PainelWave (verificação do usuário)

---

## v0.14 — Processo de entrega por projeto

**Objetivo:** cada projeto ter o seu processo de entrega, em passos, montado pelo Bay a partir das skills e regras do projeto e aprovado pelo usuário, com a aprovação antes de qualquer coisa visível ao time ligada por padrão.

**Status:** concluída em 2026-12-16 e fechada pelo usuário (desenho em `docs/superpowers/specs/2026-12-15-processo-de-entrega-design.md`; plano em `docs/superpowers/plans/2026-12-15-v0.14-processo-de-entrega.md`, aprovado pelo usuário em 2026-12-15). Segunda das três versões em que a antiga v0.13 foi dividida. Usa os status e o fluxo por projeto da v0.13 e absorve as ideias "Provas da entrega definidas pelo agente", "Conversar com a IA sobre a tarefa antes de rodar", "Issues novas para mim", "Cartões do Kanban com tamanho padrão" e "Bay envia a tarefa ao GitHub" (decisões do usuário em 2026-12-15). Inclui as telas do React Router 7 + Vite no indexador.

Pedidos do usuário (2026-12-15) que entram aqui:

- **Processo por projeto:** no PainelWave a entrega segue o POP do Devlytics, escrito em três skills do usuário (`wave-pegar-issue`, `wave-entregar`, `wave-revisao-e-merge`). O processo vira um arquivo em passos (`processo.yaml`), cada passo feito pelo Bayeux, por um agente com uma skill, pela equipe ou pelo usuário, e o Bay o monta a partir das skills, das regras e das colunas do board; o usuário revisa e aprova. Projeto sem processo segue o fluxo de hoje.
- **Aprovação antes do GitHub:** push, PR, tirar de rascunho, comentário e campo não declarado só saem com a aprovação do usuário (trava ligada por padrão, desligável por projeto e por passo). Aprovar o processo autoriza as colunas que cada passo declara. Commit, push e PR são sempre do Bayeux; a skill prepara título, corpo e evidência.
- **Skill nativa:** o passo "agente com skill" usa a skill como ela é (`.claude/skills` ou plugin da sessão); o prompt manda usá-la e traz o aviso do Bayeux (worktree e branch já existem, nada de push ou PR, entrega por `entregar_para_revisao`).
- **Provas por passo:** prints, vídeo ou saída de testes, definidos pelo passo, com conferência das ferramentas antes de começar.
- **Itens absorvidos:** telas do React Router 7 + Vite no indexador; conversa com a IA sobre o pedido antes de rodar; issues novas para mim; cartões do Kanban com altura padrão; o Bay envia a tarefa ao GitHub.

### Contexto

O Bayeux tem um fluxo fixo (equipe, `entregar_para_revisao`, aprovar, e então commit, push e PR). Rodando as skills do PainelWave fora dele, elas criam worktrees soltos e fazem push por conta própria. A v0.14 faz o Bayeux seguir o processo do time sem virar espectador: o processo é dado em passos, o Bayeux faz o git e fala com o GitHub por uma porta única que respeita a trava, e as colunas do board mudam a cada passo. Uma mudança vinda do board continua só movendo coluna e campos (D-024). Decisões em D-026.

### Seções da especificação

- [Roadmap por versões → v0.14](docs/ESPECIFICACAO.md#v014--processo-de-entrega-por-projeto)
- [GitHub, CI e notificações](docs/ESPECIFICACAO.md#github-ci-e-notificações) (PR, rascunho, board e issues)
- [Equipes de agentes](docs/ESPECIFICACAO.md#roadmap-por-versões) (o passo `equipe` é o orquestrador da v0.10)

### Tarefas

- [x] Documentação da versão: ROADMAP e decisão D-026
- [x] Core: processo, passos, provas e eventos
- [x] Banco e `ProcessoService` (arquivo, cópia congelada e andamento)
- [x] Execução: passos `equipe`, `aprovar-entrega` e `publicar` (processo padrão igual ao fluxo atual)
- [x] GitHub em rascunho, porta única e negação dura no agente
- [x] Passos `agente` com skill, `preparar-git`, `tirar-rascunho`, colunas e o gatilho `revisao-no-pr`
- [x] Provas por passo e conferência das ferramentas
- [x] O Bay propõe o processo e os trechos que conflitam
- [x] Telas do processo e do andamento
- [x] Telas do React Router 7 + Vite no indexador
- [x] Conversa sobre o pedido e histórico de versões
- [x] Issues novas para mim
- [x] Cartões do Kanban com altura padrão
- [x] O Bay envia a tarefa ao GitHub
- [x] Bay: guia e destinos da ação "abrir"
- [x] Ponta a ponta do "Pronto quando" da v0.14 e `CHANGELOG.md`
- [x] Verificação do usuário no app e tag `v0.14.0`

### Fora de escopo

- O Bay executando todas as ações do app (v0.15): aqui ele ganha só `propor_processo` e `enviar_tarefa_github`
- Merge pelo Bayeux: o merge continua sendo do time, no GitHub
- Ligações entre repositórios no grafo, Jenkins e Projects da organização (v0.16)
- Reescrever skills do usuário (D-023): o Bayeux só marca os trechos que conflitam
- Outros provedores de IA (v1.2)

### Pronto quando

> o Bay monta o processo do PainelWave a partir das minhas skills, eu aprovo; uma tarefa puxada do board segue esse processo do começo ao PR, mudando de coluna no board a cada passo; nada vai para o GitHub sem a minha aprovação.

- [x] Schema e YAML do processo (exemplos válidos e inválidos, regra trava e publicar), processo padrão, trechos que conflitam, heurística do React Router 7 (três formas) e cartão do Kanban (unitários)
- [x] Processo do PainelWave do começo ao PR em rascunho, com a coluna mudando no board falso a cada passo; nada chega ao GitHub falso antes de "Aprovar" (integração)
- [x] Trava desligada num passo publica direto e registra; comentário e campo não declarado viram pergunta; agente sem permissão de push (integração)
- [x] Revisão no PR dispara o passo e a correção vai para o mesmo PR (integração)
- [x] Projeto sem processo se comporta como na v0.13 (integração)
- [x] Provas que faltam seguram o passo (integração)
- [x] Bay propõe o processo e só grava com o sim; Bay envia a tarefa ao GitHub com o sim (integração)
- [x] Conversa do pedido grava versão e desfaz; issues novas não duplicam e não avisam de novo (integração)
- [x] Montar o processo com o Bay, aprovar, importar do board falso e seguir os passos até o PR em rascunho, com o PR só depois de "Aprovar" (e2e)
- [x] Com o board real do PainelWave e as skills `wave-*`; grafo do `wave-frontend-next` com as telas do React Router (verificação do usuário)

---

## v0.15 — Bay que faz tudo

**Objetivo:** o Bay operar o Bayeux inteiro, não só levar à tela, e o agente ganhar um `gh` só de leitura de verdade.

**Status:** concluída em 2026-12-16 e fechada pelo usuário (plano aprovado em 2026-12-16; desenho em `docs/superpowers/specs/2026-12-16-bay-que-faz-tudo-design.md`; plano em `docs/superpowers/plans/2026-12-16-v0.15-bay-que-faz-tudo.md`). Pedido do usuário em 2026-12-15, na validação da v0.12. Fica depois das v0.13 e v0.14 porque passa a operar o que elas criam. O item "Bay surgindo na tela" saiu desta versão e virou a [v0.15.1](#v0151--bay-na-tela) (decisão do usuário em 2026-12-16).

- Ações do Bay, cada uma com cartão de prévia e confirmação: importar issues, criar workspace e clonar, adicionar repositório, importar skills e regras, ligar board, issues novas (importar e dispensar), abrir pasta de projeto, gerar instruções, reindexar o grafo e mover a tarefa de coluna. A última muda a regra "eu não movo cartões".
- O Bay pede o que não se dita com um campo no próprio chat: link para colar, pasta ou arquivo pelo seletor do sistema. Nunca segredos.
- Confirmação certeira, falada e escrita: o "sim" por voz volta a valer, com duas travas (teste determinístico no daemon e classificação por IA no contexto); "o que é isso?" nunca confirma.
- Palavra que não faz sentido na transcrição: o daemon confere o termo de filtro contra o resumo e o board antes de propor a ação (a regra básica entrou na v0.12).
- `gh` só de leitura para o agente (achado da revisão de segurança depois do push da v0.14; decisão do usuário em 2026-12-16): a sessão do agente deixa de usar o login do `gh` da máquina e passa por um intermediário no daemon que só aceita uma lista fechada de leituras.

### Contexto

Hoje o Bay conversa, cria, inicia e responde tarefas, grava equipe, agente e processo, e envia a tarefa ao GitHub; para o resto ele só abre a tela. A v0.15 o faz operar o app, sempre pelo mesmo service que a tela usa e com a confirmação do usuário. Junto entra a correção de segurança: o filtro de comandos (`packages/providers/src/github-negado.ts`) barra só comandos que começam com `git` ou `gh`, e um script ou `node -e` que chame o `gh` escapa. A divergência com a especificação (a C só estava no ROADMAP) foi resolvida atualizando a especificação. Decisões em D-027 e a revisão da D-019.

### Seções da especificação

- [Roadmap por versões → v0.15](docs/ESPECIFICACAO.md#v015--bay-que-faz-tudo)
- [GitHub, CI e notificações](docs/ESPECIFICACAO.md#github-ci-e-notificações) (o `gh` do agente)

### Tarefas

- [x] Documentação da versão: ROADMAP, especificação, D-027 e desenho
- [x] Classificador do `gh` só de leitura
- [x] Intermediário do `gh` no daemon e sessão sem credencial
- [x] Core das ações, do campo e da confirmação
- [x] Confirmação certeira
- [x] Campo no chat
- [x] Ações de GitHub: importar issues, ligar board, issues novas
- [x] Ações de workspace e projeto
- [x] Ações de instruções e grafo
- [x] Mover a tarefa de coluna
- [x] Palavras estranhas da transcrição
- [x] Prompt e guia do Bay
- [x] Ponta a ponta do "Pronto quando" da v0.15 e `CHANGELOG.md`
- [x] Verificação do usuário no app e tag `v0.15.0`

### Fora de escopo

- O Bay por cima de outros apps (v0.15.1)
- Contas e login, tokens, configurações, biblioteca e docs, edição fina de equipes e colunas pelo Bay: continuam na tela (o Bay explica e abre)
- O Bay aprovando a entrega ou as perguntas da trava do GitHub (D-026): continua só no app
- Ligações entre repositórios, Jenkins e Projects da organização (v0.16)
- Isolamento do sistema (sandbox) em toda sessão do agente: vai para "Ideias para depois"

### Pronto quando

> peço por voz "importa minhas tarefas em Ready do board" e o Bay pede o link num campo (ou usa o board ligado), mostra a prévia no cartão e importa quando eu confirmo; o mesmo para criar um workspace e enviar uma tarefa ao GitHub, sem eu abrir as telas; "o que é isso?" nunca confirma nada; e o agente lê PRs e issues pelo `gh`, mas não consegue escrever no GitHub nem por script.

- [x] Classificador do `gh` (tabela com leituras e escritas, incluindo `api -X POST`, `-f`, `mutation`, alias e `gh` por caminho absoluto), `ehConfirmacao` com frases reais, detector de segredo no anexo e schemas das ações novas (unitários)
- [x] Para cada ação nova: prévia no cartão, nada antes do sim, roda uma vez (integração)
- [x] Campo de link, importar com prévia; criar workspace com clone a partir dos links falsos (integração)
- [x] "O que é isso?" por voz não roda; "sim" por voz no prazo roda; termo desconhecido volta como pergunta (integração)
- [x] Rota `/agente/gh` recusa escrita, aceita leitura e recusa repositório de fora; sessão do agente sem `GH_TOKEN` e com o `gh` do Bayeux no `PATH` (integração)
- [x] Pelo chat do Bay: importar do board falso pelo campo, criar um workspace e enviar uma tarefa ao GitHub, sem abrir as telas (e2e)
- [x] Com o board real do PainelWave, por voz; uma tarefa com a skill `wave-revisao-e-merge` lendo o PR pelo `gh` do Bayeux e um `gh pr comment` recusado (verificação do usuário)

---

## v0.15.1 — Bay na tela

**Objetivo:** chamar o Bay por cima de qualquer app, sem abrir o Bayeux.

**Status:** a planejar. Ganha seções completas quando chegar a vez. Saiu da v0.15 por decisão do usuário em 2026-12-16.

- Com o usuário em outro app, chamar o Bay (pela palavra de ativação da v0.11 ou por um atalho global) abre uma janela transparente por cima de tudo: uma animação "rasga" um pedaço da tela, como um buraco abrindo no chão, e o rosto do Bay sai dali para ouvir o pedido e responder por voz e texto. Com o mouse em cima, aparece um X vermelho que fecha o Bay e o buraco.
- A janela não rouba o foco do app em uso, respeita "reduzir movimento" do sistema (aparece sem a animação) e some sozinha depois de responder, se o usuário não interagir.
- As ações continuam com o cartão de confirmação da v0.15.

---

## v0.16 — Ligações entre repositórios e CI ampliado

**Objetivo:** o grafo do workspace ligar frontend, backend e infra; o Jenkins aparecer na tarefa pelos status que ele publica no GitHub; e itens de um Project da organização caírem no repositório certo.

**Status:** a planejar. Ganha seções completas quando chegar a vez.

- **Infra no grafo vem antes de outras linguagens** (decisão do usuário em 2026-12-15): Dockerfile e Compose, Kubernetes, Jenkinsfile, Terraform e Ansible (absorve a ideia "Grafo da infra com Ansible"), ligando cada serviço ao que o implanta. Se a infra entrar como os primeiros pacotes para baixar ou ativar (ideia "Linguagens do grafo como pacotes"), isso se decide no plano da versão; outras linguagens (C#/.NET, Python...) ficam para depois.

---

## v1.0 — Versão estável no desktop

**Objetivo:** consolidar, sem funcionalidades novas.

### Contexto

Fecha o ciclo desktop. Nada novo entra; o foco é estabilidade, instaladores e documentação, validados com uso real no dia a dia. Tudo o que for web, celular e acesso remoto fica para depois.

### Seções da especificação

- [Roadmap por versões → v1.0](docs/ESPECIFICACAO.md#v10--versão-estável-no-desktop)
- [Decisões de engenharia](docs/ESPECIFICACAO.md#decisões-de-engenharia) (testes, licença, versões e entrega)

### Tarefas

- [ ] Correção dos bugs encontrados no uso real
- [ ] Testes de ponta a ponta (Playwright) dos fluxos principais: abrir projeto, indexar, gerar instruções, criar tarefa, executar com equipe, abrir PR e o fluxo do workspace (criar, importar, tarefa em vários repositórios)
- [ ] Instaladores com electron-builder: `.dmg` (macOS), `.exe` (Windows), `.AppImage` e `.deb` (Linux), sem assinatura da Apple
- [ ] Ampliar o CI para Windows e Linux (lint, typecheck e testes), gerando os instaladores das três plataformas
- [ ] README e documentação de uso
- [ ] Licença MIT
- [ ] `CHANGELOG.md` completo e tag `v1.0.0`

### Fora de escopo

- Qualquer funcionalidade nova
- Atualização automática
- Assinatura e notarização da Apple

### Pronto quando

> uso o Bayeux no dia a dia em pelo menos dois projetos reais por duas semanas sem precisar abrir o código dele para contornar problemas.

- [ ] Dois projetos reais em uso por duas semanas, um deles o workspace do PainelWave, sem contornos no código do Bayeux (verificação do usuário)
- [ ] Testes de ponta a ponta dos fluxos principais passando nas três plataformas

---

## Depois da 1.0

Resumo do que vem depois. Cada uma ganha seções completas (contexto, tarefas, fora de escopo, pronto quando) quando chegar a vez.

- **v1.1 — Notas e reuniões:** notas em `.bayeux/notas/`, gerar tarefas e issues com prévia, gravação do áudio do sistema e transcrição local ([Notas e reuniões](docs/ESPECIFICACAO.md#notas-e-reuniões)). Decidir entre whisper.cpp e faster-whisper.
- **v1.2 — Outros provedores:** GPT e OpenRouter pela interface `AIProvider`, contas do Codex e limites desses provedores ([Provedores de IA](docs/ESPECIFICACAO.md#provedores-de-ia-e-roadmap)).
- **v2.0 — Web, celular e acesso remoto:** app web/PWA, túnel seguro, login, sync com a VPS (PostgreSQL), notificações push; só começa com um modelo de segurança escrito e revisado ([Arquitetura](docs/ESPECIFICACAO.md#arquitetura)).
- **v2.x — Comunidade:** servidor de pacotes de documentação e da biblioteca, publicação e moderação ([Biblioteca de documentação versionada](docs/ESPECIFICACAO.md#biblioteca-de-documentação-versionada)).

---

## Ideias para depois

<!-- Ideias que surgirem durante o trabalho entram aqui, com data e versão em que surgiram. Não implementar antes da 1.0 sem pedido do usuário. -->

- **2026-12-14 (v0.11) — Detector pessoal do nome do Bay.** Se aparecerem chamados falsos no uso (uma frase que começa com "Bem, ..."), o usuário grava uns 10 "Bay" no app e um modelo pequeno aprende a voz dele (openWakeWord ou um classificador sobre embeddings de fala). Conferir antes a licença dos modelos de base.
- **2026-12-14 (v0.11) — Transcrição mais forte para o pedido.** Parakeet-TDT 0.6B v3 (sherpa-onnx) ou whisper.cpp large-v3-turbo com Metal, no lugar do Whisper small q8, se a qualidade do pedido não bastar.
- **2026-12-10 (v0.1) — Ícone do app com a marca.** O app usa o ícone padrão do Electron; a especificação prevê logo e ícone em azul-marinho com acabamento cromado.
- **2026-12-10 (v0.1) — Enxugar o daemon empacotado (133 MB).** O `@nestjs/swagger` traz o TypeScript (24 MB) como dependência, e o better-sqlite3 inclui binários de todas as plataformas e o código-fonte do SQLite.
- **2026-12-10 (v0.1) — CSP sem `'unsafe-inline'`.** O Next.js exportado usa scripts inline; dá para trocar por hashes gerados no build.
- **2026-12-10 (v0.1) — Manter o app aberto ao fechar a janela no macOS.** Hoje fechar a última janela encerra o app e o daemon em todas as plataformas.
- **2026-12-10 (v0.2) — Comunidades e nós centrais no grafo.** Detectar comunidades (agrupamentos de nós muito ligados) e "god nodes" (os nós com mais ligações), como faz o graphify, para facilitar a leitura de projetos grandes.
- **2026-12-10 (v0.2) — Consultas de caminho no grafo.** Caminho mais curto entre dois nós e "explicar nó" via API e MCP, para a IA navegar o mapa sem ler o código inteiro.
- **2026-12-10 (v0.2) — Telas do TanStack Router.** Reconhecer `src/routes/**` (arquivos de rota do TanStack Router, como `$id`) como telas, para projetos React + Vite. Surgiu ao testar o grafo no PregAI.
- **2026-12-10 (v0.2) — Grafo para Python (FastAPI e Django).** Gramáticas tree-sitter de Python e heurísticas de rotas (`@app.get`, `urls.py`), models (SQLAlchemy, Django ORM) e serviços. Surgiu ao testar o PregAI e o SowNations; "outras linguagens" está fora da v0.2.
- **2026-12-13 (v0.4) — Reimportar tarefas das pastas.** Ao abrir num computador novo um projeto que já tem `.bayeux/tarefas/`, recriar as tarefas no quadro a partir dos `pedido.md` (hoje só a numeração considera as pastas; status e histórico ficam no SQLite, D-007).
- **2026-12-13 (v0.4) — Sugestão de complexidade aprendida.** Ajustar os pesos da heurística com as tarefas concluídas (quanto cada uma realmente custou), quando houver dados de custo (v0.6).
- **2026-12-13 (v0.4) — "Arquivos prováveis" com os arquivos que a tela usa.** No teste do terminal, o prompt citou só o `page.tsx` da tela e o agente achou os componentes pelos imports. Incluir os arquivos dos nós ligados à tela pelas arestas (`renderiza`, `importa`), com um limite.
- **2026-12-13 (v0.4) — Critério padrão de teste que respeita o projeto.** "Um teste cobre o caso do bug" forçou o agente a propor uma ferramenta de teste num frontend sem nenhuma. Trocar por "se o projeto tiver testes, um teste cobre o caso" ou usar o que a detecção de stack achar.
- **2026-12-13 (v0.4) — Print no formulário de bug.** Num bug visual ("fica tudo quebrado no celular"), o agente não conseguiu ver a tela. Anexar imagens ao pedido, guardadas na pasta da tarefa e citadas no prompt.
- **2026-12-13 (v0.5) — Aviso de confiança antes do primeiro agente.** O Agent SDK aplica hooks e regras de permissão de `.claude/settings.json` do projeto sem o aviso "Você confia nesta pasta?" do terminal (D-009). Mostrar esse aviso na primeira sessão de um projeto que tenha hooks ou regras próprias.
- **2026-12-13 (v0.5) — Resumo legível das ferramentas do Bayeux no chat.** Hoje a linha de `atualizar_status` ou `concluir_etapa` mostra a entrada em JSON; trocar por frases ("Status: Estudando", "Concluiu estudo.md").
- **2026-12-13 (v0.5) — Ver o diff da tarefa no app.** Ao chegar em Pronto, mostrar os arquivos alterados pelo agente com o diff, antes do usuário abrir o editor ou o git.
- **2026-12-13 (v0.5) — Dependência entre tarefas e conversa entre agentes visível.** Com vários agentes, um por tarefa, marcar que uma tarefa depende de outra (fica Bloqueado até a outra chegar em Pronto) e mostrar a comunicação entre eles: quem falou com quem, o que foi pedido, o que se resolveu e o que cada um foi fazer depois. Complementa `enviar_mensagem`, `ver_quadro` e as travas da v0.10, que hoje não preveem dependência explícita nem um registro legível dessas conversas.
- **2026-12-13 (v0.5) — Agente especialista para perguntar e delegar.** Um agente preparado com o conhecimento de um sistema ou empresa (regras, convenções, como as coisas funcionam), com quem dá para conversar fora de uma tarefa (tirar dúvidas) e a quem dá para entregar as tarefas daquele sistema. Parte vem da biblioteca de agentes (v0.7), das docs versionadas (v0.8) e das equipes (v0.10); falta a conversa livre com o agente, sem tarefa, e escolher o agente ao iniciar uma tarefa.
- **2026-12-13 (v0.5) — Modo foco para conversas de agentes.** _(Entrou na v0.5.1; o painel redimensionável entrou na v0.5.)_ O painel do chat é estreito para acompanhar o agente. Além das abas lado a lado da v0.5.1, um modo que esconde barra lateral e detalhes e mostra só as conversas (uma, ou várias em colunas), com volta rápida à visão completa; e o painel do chat redimensionável.
- **2026-12-13 (v0.5) — Assistente geral do Bayeux.** Um orquestrador de tudo que o usuário tem, numa bolinha no canto, que escuta por voz e responde perguntas como "o que tenho para entregar hoje?" ou "como foi a noite?", olhando projetos, tarefas e agentes que ficaram trabalhando. Depende do orquestrador da v0.10 e do acesso remoto da v2.0; voz é nova. **2026-12-14:** virou a [v0.11 — Bay](#v011--bay-o-assistente-geral); a voz e o acesso remoto continuam para depois da v2.0.
- **2026-12-13 (v0.6) — Histórico da tarefa compacto.** Quando o agente pergunta várias vezes, o histórico enche de idas e voltas "Estudando ↔ Aguardando você" e pode ficar enorme. Agrupar as repetições seguidas ("Estudando ↔ Aguardando você · 4×, 15:07–15:24"), mostrar só as últimas mudanças com "ver tudo" e manter o motivo de cada mudança.
- **2026-12-14 (v0.9) — Ver o que o agente está fazendo agora.** _(Entrou na v0.9, a pedido do usuário; a saída ao vivo de um comando ainda rodando ficou de fora: o Agent SDK só entrega o resultado no fim.)_ No teste da v0.9 ("suba as coisas e veja as telas"), o chat mostrou só "Bash docker info…" e nada mais: não dava para saber se o comando ainda rodava, há quanto tempo, nem o que estava em segundo plano. Mostrar na conversa a ferramenta em andamento com um cronômetro (e o tempo total da sessão), a saída do comando ao vivo, a lista de processos em segundo plano que o agente iniciou (comando, há quanto tempo, saída) com um botão para parar cada um, e deixar o botão de interromper o agente mais visível.
- **2026-12-14 (v0.9) — Instalar skills, agentes e outros itens de repositórios do GitHub.** Hoje a biblioteca (v0.7) só tem itens criados no app, e os pacotes de docs (v0.8) vêm de link ou PDF. Colar a URL de um repositório (ou de uma pasta dele) com skills e agentes no formato do Claude Code (`SKILL.md`, `.claude/agents/*.md`), ver a prévia dos itens com o filtro de injeção, escolher quais instalar e guardar a origem (repositório, commit) para avisar quando houver versão nova. É o começo dos "registries privados" da especificação; o registry público da comunidade continua na v2.x. Conteúdo baixado é dado: nada roda na instalação.
- **2026-12-14 (v0.9) — Status e fluxo configuráveis por projeto.** _(Entra na v0.13; o fluxo do agente entre os status liga com o processo da v0.14)_ Hoje os status das tarefas e as etapas do agente são fixos. Deixar cada projeto definir seus status (ex.: "Teste", "Revisão 1", "Revisão 2") e o fluxo do agente entre eles (depois da execução vai para Teste, depois para a primeira revisão...). Ao importar tarefas de um GitHub Project, ler a coluna Status de lá e, para cada valor, escolher entre criar um status novo no Bayeux ou mapear para um existente; o mapeamento fica salvo e vale nos dois sentidos (status no Bayeux → coluna no Project). Por enquanto, só Projects da conta do GitHub conectada. Conversa com as equipes da v0.10 (etapas, retornos), que é onde o fluxo do agente passa a ser definido.
- **2026-12-14 (v0.9) — Provas da entrega definidas pelo agente.** _(Entrou na v0.14)_ Hoje a entrega sempre pede testes e prints, do jeito do usuário. Cada pessoa trabalha de um jeito: o que vai para a revisão deve vir da definição do agente (ou da etapa da equipe), por exemplo "prints das telas", "vídeo do fluxo", "só a saída dos testes" ou nada. Antes de começar, o Bayeux confere se a IA em uso tem as ferramentas para gerar a prova pedida (ex.: gravar vídeo exige um MCP de navegador com gravação). Se faltar, avisa e sugere o que instalar. A entrega e a prévia do PR mostram a prova no formato pedido. Liga com as equipes da v0.10 e com a ideia de status e fluxo configuráveis.
- **2026-12-14 (v0.10) — Vários agentes numa etapa e criar equipe a partir de um link ou PDF.** Rodar dois revisores em paralelo numa etapa (custa mais) e montar a equipe com IA a partir de um material externo, como a v0.9 faz com agentes e skills.
- **2026-12-14 (v0.11) — Enxugar a voz no instalador.** O transformers.js importa o `onnxruntime-web` (~140 MB) mesmo rodando no Node, e o daemon empacotado chegou a ~845 MB (o binário do Claude Code é ~340 MB). Ver se dá para carregar só o `onnxruntime-node` ou trocar por whisper.cpp.
- **2026-12-15 (v0.12) — Grafo da infra com Ansible.** _(Entra na v0.16)_ O PainelWave tem um repositório de infra; se ele usa Ansible (playbooks, inventários, roles), ligar cada serviço ao playbook que o implanta. Ansible não está na especificação (que prevê Docker, Kubernetes, Jenkinsfile e Terraform na v0.16).
- **2026-12-15 (v0.12) — Migrar a pasta antiga do PainelWave (pastas de tarefa soltas).** A pasta atual tem ~190 pastas de tarefa soltas na raiz (planos, prints, corpos de PR) e 78 worktrees no backend. A v0.12 começa numa pasta nova; uma importação que leve essas tarefas para `tarefas/T-xxx/` fica para depois, se o usuário quiser.
- **2026-12-15 (v0.13) — Issue em mais de um board ligado.** Na v0.13 uma issue fica num board só: o primeiro em que foi ligada (os outros boards avisam ao ligar e o envio diz "já está no board X"). Uma issue que é item de dois Projects ligados (ex.: o board do time e o de um épico) poderia sincronizar com os dois, cada um com a sua coluna e os seus campos.
- **2026-12-15 (v0.13) — Conversar com a IA sobre a tarefa antes de rodar.** _(Entrou na v0.14)_ Na tela da tarefa (criada no formulário ou importada), uma conversa com a IA sobre o pedido: ela lê o pedido, o grafo e o código citado, aponta o que está ambíguo ou faltando, pergunta o que não dá para deduzir e propõe o que vai fazer (arquivos, passos, o que fica de fora). A cada resposta, ela reescreve o `pedido.md` (cada versão no histórico de prompts, com o diff) e o usuário aceita ou desfaz. A tarefa só inicia com o pedido aceito. Objetivo: evitar que o agente alucine ou faça o que o usuário não quis quando a explicação veio ruim. Não muda código nem inicia agente; a etapa de estudo do fluxo continua existindo.
- **2026-12-15 (v0.13) — Issues novas para mim.** _(Entrou na v0.14)_ Hoje a sincronização com o board acompanha só as issues já ligadas a uma tarefa; issue nova ou em que o usuário vira responsável só chega importando. Junto da sincronização, ver as issues do board em que o usuário conectado é responsável e que ainda não estão no Bayeux, avisar ("3 issues novas para você no Wave Painel") e importar com um clique (ou sozinho, se o usuário ligar essa opção por projeto). O texto continua sendo dado; issue de pessoa de fora continua pedindo aprovação antes do agente.
- **2026-12-15 (v0.13) — Cartões do Kanban com tamanho padrão.** _(Entrou na v0.14)_ No board do PainelWave, um cartão com labels e campos fica bem mais alto que outro sem eles. Altura padrão para todos (título em até duas linhas, uma linha de metadados, campos e labels numa linha só com "+N"), com os detalhes completos na tarefa.
- **2026-12-15 (v0.13) — Bay envia a tarefa ao GitHub.** _(Entrou na v0.14, adiantado da v0.15)_ Ao criar uma tarefa conversando, o Bay oferece "enviar ao GitHub" e, com a confirmação do usuário no cartão, cria a issue no repositório certo e no board, com os campos (o mesmo envio do botão "Enviar ao GitHub").
- **2026-12-15 (v0.13) — Bay surgindo na tela.** _(Entra na v0.15.1)_ Com o usuário em outro app, chamar o Bay (pela palavra de ativação da v0.11 ou por um atalho global) abre uma janela transparente por cima de tudo: uma animação "rasga" um pedaço da tela, como um buraco abrindo no chão, e o rosto do Bay sai dali para ouvir o pedido e responder por voz e texto. Com o mouse em cima, aparece um X vermelho que fecha o Bay e o buraco. A janela não rouba o foco do app em uso, respeita "reduzir movimento" do sistema (aparece sem a animação) e some sozinha depois de responder, se o usuário não interagir. Ações continuam com o cartão de confirmação da v0.15.
- **2026-12-15 (v0.13) — Linguagens do grafo como pacotes para baixar ou ativar.** Hoje o indexador entende só TypeScript/JavaScript (e Prisma). Cada linguagem nova (Python, Java, C#/.NET, Go, PHP...) viria como um pacote separado: a gramática tree-sitter (WASM, ~0,4–1,5 MB cada, roda isolado) e as regras dos frameworks escritas como dados (consultas do tree-sitter + arquivo de regras: o que é rota, model, serviço), nunca como código executável baixado; com checksum, como os pacotes de docs da v0.8. TypeScript/JavaScript continuam embutidos. Ao abrir um projeto, a detecção de stack (`pom.xml`, `*.csproj`, `requirements.txt`, `go.mod`...) oferece "Baixar suporte a C# (1,2 MB)?"; em Configurações → Linguagens, ativar e remover. Quem não usa uma linguagem não carrega nada dela, e cada pacote atualiza sem nova versão do app. A infra vem primeiro, na v0.16 (decisão do usuário em 2026-12-15); as outras linguagens ainda sem versão.
- **2026-12-16 (v0.15) — Isolamento do sistema em toda sessão do agente.** O `gh` do agente passa por um intermediário no daemon (D-027), mas sem o isolamento do sistema (sandbox) ligado em toda sessão, um agente decidido ainda poderia achar outra credencial na máquina (outro token, o chaveiro). Ligar o sandbox em toda sessão fecha o `gh` e as outras credenciais por completo.
- **2026-12-16 (v0.15) — Clone de workspace longo fora da fila da conversa.** Hoje o `criar_workspace` do Bay clona os repositórios dentro da fila da conversa: um clone grande segura a conversa até terminar. Rodar o clone como trabalho de fundo, com o estado `rodando` do cartão gravado (para um reinício do daemon no meio não deixar o cartão sem resultado), e a conversa livre enquanto isso.
- **2026-12-16 (v0.15) — Permissões do `gh` do agente atualizadas no meio da sessão.** A lista de repositórios e pastas que o `gh` só de leitura aceita é montada quando a sessão começa (ou retoma). Se a tarefa ganha issues ou worktrees de outro repositório no meio da sessão, o `gh` do agente só os aceita na próxima sessão; atualizar a lista quando a tarefa muda.
- **2026-12-16 (v0.15) — Ler o GitHub dentro do daemon, sem o `gh`.** Hoje o intermediário do `gh` só de leitura roda o `gh` real com o token no ambiente do processo, que um script do mesmo usuário consegue ler enquanto a chamada dura (o leitor de comandos barra `ps -E` e `/proc/N/environ`, mas não um script). Fazer as leituras de PR, issue e CI no próprio daemon, com o token só na memória, fecha essa janela.
