# Bayeux — Especificação do sistema de projetos para desenvolvimento com IA

Dec 9, 2026 · @Gabriel Santos

## Visão geral

O Bayeux é um app open source, instalável no Linux, no Windows e no macOS, que transforma qualquer pasta de projeto em um ambiente otimizado para desenvolver com IA. Ele gera e mantém um mapa do projeto (grafo), memória, skills, agentes e prompts, e coordena agentes de IA trabalhando nas tarefas — acessível pelo desktop e pelo celular.

**Por que "Bayeux":** o nome vem da Tapeçaria de Bayeux, a obra de tapeçaria mais famosa do mundo, e foi inspirado na canção "Tapeceiro", de Stênio Március, que compara Deus a um tapeceiro: no começo o trabalho parece sem forma, mas cada fio tem propósito e, no fim, aparece uma obra bonita. O sistema segue a mesma ideia: organiza pacientemente fios soltos (código, notas, tarefas, agentes) até formar um projeto completo.

**O que o sistema faz**

- Abre uma pasta existente ou cria um projeto do zero a partir de uma entrevista guiada.
- Escaneia o código e gera um grafo navegável (telas, features, módulos, entidades, rotas), no estilo Obsidian, com uma nota explicativa por nó.
- Gera o "README para IA" do projeto, o CLAUDE.md, skills, agentes e memória no formato nativo do Claude Code.
- Oferece um gerador de prompt guiado por formulário (feature, melhoria, bug, refatoração), com seleção do local no grafo.
- Transforma cada pedido em uma tarefa com status (Estudando, Trabalhando, Revisando, Testando, Para revisar, Pronto).
- Orquestra equipes de agentes com passagem de bastão entre etapas.
- Mantém uma biblioteca global de padrões, skills, agentes, equipes e documentação de tecnologias versionada.
- Integra GitHub e CI, e envia notificações ao celular.
- Persiste tudo, para que conversas e memória não se percam ao trocar de computador.

**Princípios**

1. **Local-first:** o computador do usuário roda tudo; nuvem só para sync e acesso remoto.
2. **Anti-alucinação:** toda informação dada à IA aponta para arquivos e trechos reais, e é atualizada quando o código muda.
3. **Formato nativo:** gerar CLAUDE.md, `.claude/skills` e `.claude/agents` para que o Claude Code use sem adaptação.
4. **Economia por padrão:** modelo, esforço e contexto do tamanho da tarefa (seção "Economia de tokens e qualidade").
5. **Agnóstico de provedor:** Claude Code primeiro; GPT e OpenRouter depois, pela mesma interface.
6. **Open source e modular:** documentação de tecnologias e itens da biblioteca instalados sob demanda, não tudo de uma vez.

## Arquitetura

Um daemon local é o único componente que mexe em arquivos e roda agentes; o desktop e o web/celular são só telas que falam com ele pela mesma API.

**Componentes**

| Componente | Responsabilidade | Tecnologia sugerida |
| --- | --- | --- |
| Daemon (orquestrador) | Arquivos, indexação, agentes, tarefas, Git, CI, notificações, API HTTP + WebSocket | Node.js + NestJS |
| App desktop | Interface local; inicia e monitora o daemon | Electron |
| App web / celular | Mesma interface acessada remotamente; PWA com web push (a partir da v2.0) | Next.js / React |
| Banco local | Cache e estado offline | SQLite |
| Banco de sync | Conversas, tarefas, biblioteca e estado entre máquinas (a partir da v2.0) | PostgreSQL na VPS (Hostinger) |
| Motor de IA | Executar agentes Claude Code | Claude Agent SDK (TypeScript) |
| Parser de código | Extrair estrutura do projeto | tree-sitter |
| Grafo | Visualização navegável | react-force-graph, Sigma.js ou Cytoscape |
| Acesso remoto | Expor o daemon com segurança (a partir da v2.0) | Tailscale ou Cloudflare Tunnel + login |

**Persistência — nada se perde ao trocar de máquina**

- **Dentro do projeto (git):** `.bayeux/`, CLAUDE.md, `.claude/skills`, `.claude/agents`. Vai junto com o repositório.
- **Fora do projeto (SQLite até a 1.0; sync com Postgres na VPS a partir da v2.0):** conversas, IDs de sessão, histórico de tarefas, preferências e biblioteca global. Ao fazer login em outro computador, tudo é restaurado.
- As conversas ficam salvas no banco do próprio sistema, sem depender só do histórico local do Claude Code.

**Monorepo sugerido**

```
bayeux/
├── apps/
│   ├── daemon/      ← NestJS: API, orquestrador, workers
│   ├── desktop/     ← Electron shell
│   └── web/         ← Next.js (usado também dentro do desktop)
├── packages/
│   ├── core/        ← modelos de dados, tipos, regras de status
│   ├── indexer/     ← tree-sitter + geração de notas
│   ├── providers/   ← ClaudeCodeProvider, OpenAIProvider, OpenRouterProvider
│   ├── library/     ← biblioteca global + registry de pacotes
│   └── mcp-server/  ← ferramentas MCP expostas aos agentes
└── registry/        ← índice público de pacotes de docs/skills/agentes
```

## Design da interface

A interface segue a lógica do Obsidian (navegação lateral, notas e grafo no centro, tudo em abas) com o acabamento do app web do Claude (calmo, muito espaço em branco, chat confortável). É a mesma interface no desktop e no web, porque o desktop carrega o app Next.js.

&#91;embedded content: layout da janela principal · desktop e web\]

*Descrição do diagrama:* no topo, as abas dos agentes (T-012 · Trabalhando, T-015 · Revisando); à esquerda, a barra lateral com os atalhos principais no topo (Projetos, com frontend, backend e infra; Tarefas; Biblioteca, com Docs instaladas); no centro, o grafo ou a nota aberta; à direita, o chat do agente com status e campo de mensagem; embaixo, a barra de status (agentes ativos, aguardando você, custo de hoje).

A barra lateral à esquerda reúne os atalhos principais (no topo), projetos, tarefas e biblioteca; recolhida, vira uma barra fina só de ícones. O centro mostra a página escolhida na barra lateral (grafo, notas, tarefas, instruções) do projeto em foco. O painel da direita é o chat do agente da aba ativa.

**Projeto em foco e janelas** (decisão do usuário, 2026-12-13)

- Cada janela tem um projeto em foco, escolhido no seletor do topo da barra lateral. Tarefas, grafo, instruções, "Nova tarefa" e a busca da paleta valem só para ele; o título da janela mostra o nome.
- Vários projetos ao mesmo tempo: cada um na sua janela ("Abrir X em nova janela" no seletor ou na paleta; Cmd/Ctrl+Shift+N abre uma janela vazia). A janela guarda o foco no endereço (`#projeto=<id>`), então recarregar mantém o projeto.
- Sem projeto em foco, as páginas de projeto perguntam qual ("Para qual projeto é a tarefa?") e a escolha vira o foco da janela.
- Projetos de qualquer linguagem e framework entram na lista; o que depende do grafo (seletor "Onde", contexto do prompt) só tem conteúdo nas linguagens que o indexador entende.

**Abas**

- As abas, como as de um navegador, são dos agentes: cada agente trabalhando numa tarefa abre em uma aba com o nome e um indicador de status (ponto colorido: estudando, trabalhando, revisando, testando, pronto, aguardando você). Grafo, notas, tarefas e o Kanban abrem no centro, sem aba (decisão do usuário, 2026-12-13).
- Sem agente trabalhando, a barra de abas não aparece.
- O usuário escolhe nas configurações: abas no topo, como no Chrome, ou na vertical, na lateral. A posição vertical funciona melhor com muitos agentes ao mesmo tempo.
- As abas podem ser fixadas, arrastadas, divididas lado a lado (split view) e reabertas depois de fechar.

**Princípios visuais**

- Interface neutra e silenciosa: cinzas suaves, um único tom de destaque e cores reservadas para status.
- Temas claro e escuro desde o início, com cores definidas por tokens (variáveis CSS).
- Tipografia legível: fonte sem serifa para a interface, monoespaçada para código, e boa largura de leitura no chat e nas notas.
- Bordas finas, cantos levemente arredondados, sem sombras pesadas.
- Paleta de comandos (Cmd/Ctrl+K ou Cmd/Ctrl+P) para tudo: abrir projeto, criar tarefa, gerar prompt, trocar de aba, buscar no grafo.
- Identidade própria: a referência são os princípios desses apps, não a cópia de logos, ícones ou cores de marca.

**Paleta de cores**

Os dois temas têm o azul como base: no claro, branco azulado com azul-marinho e azul claro; no escuro, preto espacial levemente azulado. O cromado entra só como acabamento.

| Token | Tema claro | Tema escuro | Uso |
| --- | --- | --- | --- |
| `--fundo` | `#F7F9FC` branco azulado | `#0A0E14` preto espacial | Fundo da janela |
| `--superficie` | `#FFFFFF` | `#111723` | Painéis, cartões, chat |
| `--superficie-2` | `#EEF3FA` | `#172031` | Barra lateral, abas inativas |
| `--borda` | `#D9E2EE` | `#243047` | Divisórias e contornos |
| `--texto` | `#0B1B33` azul-marinho quase preto | `#E6EDF7` | Texto principal |
| `--texto-2` | `#51627A` | `#8A9AB3` | Texto secundário |
| `--marinho` | `#13294B` | `#13294B` | Cabeçalhos, aba ativa (claro), ícones fortes |
| `--primaria` | `#1D5FD9` | `#4C8DFF` | Botões, links, foco, nó selecionado |
| `--azul-claro` | `#DCEBFF` | `#16294A` | Fundo de seleção, mensagem do usuário, destaque suave |
| `--cromado` | `#E6ECF3 → #B8C4D3 → #F5F8FB` | `#2A3446 → #8C9BB2 → #D6DEEA` | Gradiente metálico (uso pontual) |

**Cores de status** (iguais nos dois temas, com fundo a 15% de opacidade nas etiquetas)

| Status | Cor |
| --- | --- |
| Na fila | `#94A3B8` ardósia clara |
| Estudando | `#8B5CF6` violeta |
| Trabalhando | `#3B82F6` azul |
| Revisando | `#F59E0B` âmbar |
| Testando | `#06B6D4` ciano |
| Para revisar | `#EC4899` rosa |
| Pronto | `#22C55E` verde |
| Aguardando você | `#F97316` laranja |
| Bloqueado | `#64748B` ardósia, com ícone de cadeado |
| Falhou | `#EF4444` vermelho |

Na fila e Bloqueado entraram na v0.4 em tons neutros, para não disputar atenção com os status de trabalho ativo. Para revisar entrou na v0.5, em rosa, porque também pede a atenção do usuário, mas não deve se confundir com Aguardando você. Nas etiquetas, o texto usa `--texto` sobre o fundo a 15%; o ponto colorido sempre vem com o nome do status.

**Onde usar o cromado**

- Logo e ícone do app.
- Linha do topo da janela.
- Anel do nó selecionado no grafo e do agente em execução.
- Nunca em blocos grandes nem atrás de texto, para não pesar nem prejudicar a leitura.

```css
.cromado {
  background: linear-gradient(135deg, var(--cromado-1), var(--cromado-2) 45%, var(--cromado-3) 55%, var(--cromado-2));
}
```

**Contraste:** no tema escuro, botões em `--primaria` usam texto `#0A0E14` (escuro) em vez de branco, para manter boa leitura. Antes de fechar a paleta, validar todos os pares texto/fundo com uma ferramenta de contraste (meta: 4,5:1 para texto normal).

**Ícones e barra lateral**

A referência é o app do Claude: barra lateral discreta que some quando não é usada, ícones de traço fino e muito espaço entre os itens. O Bayeux segue esses princípios com ícones e identidade próprios.

- **Ícones:** biblioteca open source de traço fino e consistente (Lucide ou Phosphor, peso "light" ou "regular"), tamanho de 16 a 18 px, traço de 1,5 px, sempre na cor do texto secundário; só o item ativo usa `--texto` ou `--primaria`.
- **Barra lateral recolhível:** aberta mostra ícone + nome; recolhida mostra só ícones com dica ao passar o mouse. Atalho para abrir e fechar (Cmd/Ctrl+B). O estado fica salvo.
- **Ordem dos itens:**
  1. Topo: botão destacado "Nova tarefa" e busca.
  2. Navegação: Projetos, Tarefas, Grafo, Biblioteca, Docs.
  3. Recentes: últimas tarefas e conversas, com o ponto de status ao lado do nome.
  4. Rodapé: conta, sincronização (online/offline) e configurações.
- **Estados sutis:** hover com fundo `--superficie-2`; item ativo com fundo `--azul-claro` e texto `--marinho` (claro) ou `--primaria` (escuro); nada de bordas grossas ou sombras.
- **Espaçamento:** itens de 32 a 36 px de altura, grade de 4 px, cantos de 8 px.
- **Animações curtas:** 150 a 200 ms para abrir, recolher e trocar de aba; respeitar a preferência do sistema por menos movimento.
- **Vazio que ajuda:** telas vazias (projeto sem tarefas, biblioteca sem docs) trazem uma frase curta e um botão com a próxima ação.
- **O que não copiar:** logo, ícones proprietários, ilustrações e cores de marca da Anthropic. O Bayeux tem sua própria marca (azul-marinho + cromado).

**Celular**

- Uma coluna só, com navegação por abas na parte de baixo: Tarefas, Chat, Grafo, Notificações.
- O quadro Kanban vira lista agrupada por status.
- Responder perguntas e aprovar permissões com um toque, direto da notificação.

**Componentes sugeridos:** shadcn/ui + Tailwind (tokens e temas), Sigma.js com graphology (grafo; ver `docs/DECISOES.md`, D-005), CodeMirror (editor e diffs), dnd-kit (arrastar abas e cartões).

## Estrutura gerada dentro de cada projeto

Todo projeto aberto no Bayeux ganha uma pasta `.bayeux/` e os arquivos nativos do Claude Code; tudo é versionado no git do próprio projeto.

```
meu-projeto/
├── AGENTS.md                ← fonte única de instruções, lida por qualquer IA
├── CLAUDE.md                ← opcional: só "@AGENTS.md" + extras do Claude
├── .claudeignore            ← exclui build, node_modules, logs, binários
├── .claude/
│   ├── skills/              ← skills do projeto + importadas da biblioteca
│   ├── agents/              ← subagentes (com model e effort definidos)
│   └── settings.json        ← hooks, permissões, servidores MCP
└── .bayeux/
    ├── bayeux.json         ← manifesto: stack, versões, itens da biblioteca instalados
    ├── projeto.md           ← o "README para IA": o que é, objetivo, público, stack
    ├── grafo/               ← notas Markdown com [[links]] (compatível com Obsidian)
    │   ├── telas/
    │   ├── features/
    │   ├── modulos/
    │   ├── entidades/
    │   ├── rotas-api/
    │   ├── servicos-externos/
    │   ├── jobs/
    │   └── configuracoes/
    ├── memoria/             ← decisões, convenções, bugs conhecidos, glossário
    ├── docs/                ← pacotes de documentação de tecnologias (versão fixada)
    ├── tarefas/             ← uma pasta por tarefa com os entregáveis de cada etapa
    └── prompts/             ← histórico de prompts gerados
```

**Regras para os arquivos gerados**

- **CLAUDE.md enxuto:** só o que a IA não deduz do código (comandos com flags silenciosas, convenções, proibições, onde está o mapa). Instruções de fluxo específicas viram skills, que só carregam quando usadas.
- **projeto.md:** fonte única da descrição do projeto; o CLAUDE.md aponta para ele em vez de repeti-lo.
- **memoria/:** um arquivo por assunto (decisoes.md, convencoes.md, bugs-conhecidos.md), com data em cada entrada. Agentes acrescentam ao concluir tarefas.
- **bayeux.json:** manifesto lido pelo daemon. Exemplo:

```json
{
  "nome": "meu-projeto",
  "stack": { "node": "21", "nestjs": "11", "next": "15", "stripe": "17" },
  "biblioteca": {
    "padroes": ["arquitetura-hexagonal@1.2.0"],
    "agentes": ["revisor-js@2.0.1", "testador-jest@1.0.0"],
    "skills": ["commits-convencionais@1.0.0"],
    "docs": ["stripe-node@17", "nestjs@11"]
  },
  "equipe": "web-js"
}
```

## Instruções únicas para qualquer IA

O projeto tem um único arquivo de instruções, o `AGENTS.md`, e um único lugar para skills e agentes, o `.bayeux/`. O Bayeux gera a partir deles o que cada ferramenta precisa, então ninguém mantém um arquivo para o GPT, outro para o OpenRouter e outro para o Claude.

**Por que AGENTS.md**

- É o formato aberto já usado por Codex, Cursor, Copilot e outros agentes.
- Desde a versão 2.1.277, o Claude Code lê o `AGENTS.md` sozinho quando o projeto não tem `CLAUDE.md`, sem import, link simbólico ou configuração.
- Se os dois arquivos existirem, o Claude Code lê só o `CLAUDE.md`. Para não duplicar, o `CLAUDE.md` deve importar o `AGENTS.md` com a linha `@AGENTS.md`.
- Ressalvas: o Claude Code não lê `AGENTS.local.md`, `AGENTS.override.md` nem nada dentro de uma pasta `.agents/`, e a leitura automática não funciona na primeira sessão depois de instalar ou atualizar. Por isso, o Bayeux gera o `CLAUDE.md` com o import como garantia.

**Fonte única → adaptadores gerados**

| Fonte única (editada pelo usuário) | Claude Code | GPT / OpenRouter / outros |
| --- | --- | --- |
| `AGENTS.md` | Lido nativamente ou via `CLAUDE.md` com `@AGENTS.md` | Lido nativamente (Codex, Cursor) ou injetado como prompt de sistema pelo provedor |
| `.bayeux/agentes/*.md` | Gerados em `.claude/agents/` (com `model` e `effort` traduzidos) | Viram prompts de sistema por etapa, com o modelo equivalente do provedor |
| `.bayeux/skills/*/SKILL.md` | Copiadas para `.claude/skills/` | Carregadas sob demanda pelo provedor: nome e descrição primeiro, conteúdo quando usada |
| `.bayeux/memoria/`, `grafo/`, `docs/` | Referenciados no `AGENTS.md` e via MCP | Referenciados no `AGENTS.md` e via MCP (se o provedor suportar) ou injetados por trecho |

**Regras**

- **Só se edita a fonte.** Arquivos gerados (`CLAUDE.md`, `.claude/agents/`, `.claude/skills/`) levam no topo o aviso "gerado pelo Bayeux, edite .bayeux/". Se alguém editar o gerado, o app detecta a diferença e oferece trazer a mudança de volta para a fonte.
- **Formato neutro para agentes:** o cabeçalho usa campos genéricos (`papel`, `nivel_modelo: pequeno|medio|grande`, `esforco: baixo|medio|alto|muito-alto|maximo`, `ferramentas: leitura|escrita|terminal|web`) e cada adaptador traduz. `nivel_modelo: medio` vira `sonnet` no Claude e o modelo configurado pelo usuário no OpenRouter; no Claude Code, `esforco` vira `effort` (`low` a `max`) e `leitura` vira `Read, Grep, Glob`. O agente `explore` vira `Explore`, que substitui o Explore nativo do Claude Code.
- **Extras de uma ferramenta específica** (hooks do Claude Code, por exemplo) ficam em `.bayeux/adaptadores/<ferramenta>/` e só entram no arquivo gerado daquela ferramenta.
- **Workspace com vários repositórios:** cada repositório tem seu `AGENTS.md`, e o workspace tem um na raiz com as regras comuns. O formato usa o arquivo mais próximo, então as regras de cada repositório valem dentro dele.
- **O Bayeux não reescreve o que não criou (D-023).** Um `CLAUDE.md` que já existia fica como está: o Bayeux acrescenta só um trecho entre marcadores `<!-- bayeux:inicio claude-code -->` e `<!-- bayeux:fim claude-code -->` (com `@AGENTS.md` e os extras) e atualiza só ele. `.claude/agents`, `.claude/rules`, `.claude/skills`, `.claude/settings.json` e `.claudeignore` que já existiam ficam no lugar, sem importação nem remoção: aparecem na tela como "de fora" e no mapa do `AGENTS.md`, e um item do Bayeux com o mesmo caminho não é gravado (o relatório os lista como mantidos). Para o Bayeux passar a cuidar de um deles, o usuário usa "Deixar o Bayeux cuidar deste arquivo", que copia o conteúdo para a fonte e passa a gerá-lo.
- **Opção "não gerar arquivos":** para quem quer o repositório limpo, o Bayeux pode manter só o `AGENTS.md` (e o `CLAUDE.md` que o importa) e entregar agentes, skills e as regras do `settings.json` apenas em tempo de execução, pelo Agent SDK.

Fontes: [changelog do Claude Code](https://claude.com/changelog/claude-code-reads-agents-md), [DevOps.com](https://devops.com/claude-code-adds-agents-md-fallback-cutting-instruction-file-sprawl/), [eesel](https://www.eesel.ai/blog/claude-code-agents-md).

## Grafo do projeto

O grafo é o mapa que a IA e o usuário consultam antes de mexer no código: cada nó é uma nota Markdown que aponta para arquivos e linhas reais.

**Pipeline de indexação**

1. **Varredura:** lista os arquivos respeitando `.gitignore` e `.claudeignore`.
2. **Análise estática (sem IA, custo zero):** tree-sitter extrai imports, exports, funções, classes, rotas, componentes e entidades. Gera nós e arestas.
3. **Agrupamento:** heurísticas por framework (rotas do Next.js viram telas, controllers do NestJS viram rotas de API, entities do TypeORM/Prisma viram entidades).
4. **Resumo com IA (modelo pequeno):** um agente com `model: haiku` escreve a nota de cada nó a partir do código já recortado. Um modelo maior só escreve as notas de alto nível (features e visão geral).
5. **Incremental:** hash por arquivo; só regenera os nós cujos arquivos mudaram.
6. **Atualização automática:** hook `PostToolUse` do Claude Code marca nós afetados como "desatualizados" após cada edição; o daemon reprocessa em segundo plano.

**Formato de uma nota**

```markdown
---
tipo: tela
id: tela-checkout
arquivos:
  - src/app/checkout/page.tsx
  - src/components/checkout/CartSummary.tsx:1-120
atualizado: 2026-12-09
hash: 9f2c1a
---
# Tela de checkout

O que faz: mostra o carrinho e cria a sessão de pagamento.
Como funciona: chama [[rota-post-payments]], que usa [[modulo-stripe]].
Depende de: [[entidade-pedido]], [[modulo-auth]]
Pontos de atenção: valores em centavos; webhook confirma o pagamento.
```

**Tipos de nó:** tela, feature, módulo, entidade, rota de API, serviço externo, job/worker, configuração.

**Tipos de aresta:** importa, chama, renderiza, persiste em, depende de, pertence a (feature).

**Visualização:** grafo navegável com filtros por tipo; clicar em um nó abre a nota e os arquivos; busca por nome; destaque de nós desatualizados. Como as notas usam `[[links]]`, a pasta também abre no Obsidian.

**Regras da indexação estática (v0.2)**

- **Granularidade, a pasta vira módulo:** só existem os 8 tipos de nó acima. O que as heurísticas reconhecem vira nó próprio (`page`/`route` do Next.js, `@Module`/`@Controller` do NestJS, `@Entity` e `model` do Prisma, `@Processor`/`@Cron`/`new Worker`, arquivos de configuração e SDKs conhecidos como serviços externos). Uma pasta com `*.module.ts` pertence àquele módulo do NestJS, com as subpastas; na raiz do código (`src/` ou a pasta do pacote), o módulo fica só com os arquivos da própria pasta. O código que sobra é agrupado por pasta em nós `modulo` (ex.: `modulo-components-checkout`, com nome `src/components/checkout`); pastas `jobs/`, `workers/`, `queues/` viram nós `job`. Funções, classes e componentes, com as linhas, ficam na nota do nó.
- **Fora do grafo:** além do `.gitignore` e do `.claudeignore`, as pastas `node_modules`, `.git`, `.bayeux`, `.claude`, `dist`, `build`, `out`, `.next`, `coverage`, `test`, `tests`, `e2e`, `__tests__`, `__mocks__` e `__fixtures__`, os arquivos de teste (`*.test.*`, `*.spec.*`), `*.d.ts`, `*.min.js` e arquivos acima de 1 MB.
- **Ids estáveis:** `<tipo>-<slug>` (ex.: `tela-checkout`, `rota-api-post-api-pagamentos`), com sufixo `-2` quando há colisão. O nome da nota é o id.
- **Chamadas à API:** `fetch`, `axios` e clientes do próprio projeto (funções com `api`, `fetch`, `request`, `http`, `query`, `mutate` ou `client` no nome) com caminho literal começando com `/` viram arestas "chama" para as rotas que casam pelo método e pelos segmentos. Um caminho sem o prefixo global do NestJS (front com URL base terminando em `/api`) também casa, desde que a chamada venha de outro pacote.
- **Toda aresta tem evidência:** arquivo e linha que a provam. Só há ligações extraídas do código; nada é deduzido. Entre o mesmo par de nós fica uma aresta só, com o tipo mais forte (pertence a > depende de > persiste em > renderiza > chama > importa).
- **Notas só com as ligações de saída** (`Depende de`): as de entrada aparecem no painel do app e nos backlinks do Obsidian. Assim, mudar um arquivo reescreve só as notas dos nós dele.
- **Notas geradas sem IA:** o frontmatter traz `tipo`, `id`, `arquivos` (com linhas quando o nó cobre só um trecho), `atualizado`, `hash` e `gerado_por: bayeux`. O Bayeux só apaga notas com `gerado_por: bayeux`. O `atualizado` só muda quando o hash do nó muda.
- **Desatualizado:** o daemon observa a pasta do projeto. Um arquivo que mudou de verdade (tamanho ou data diferentes do indexado) marca os nós dele como desatualizados; meio segundo sem novas mudanças, a reindexação incremental atualiza só esses nós. Abrir o projeto também reindexa, para pegar as mudanças feitas com o app fechado.

**Modo projeto do zero:** a entrevista guiada gera um grafo "planejado" (features e telas sem código, marcadas como `status: planejado`). Conforme o código surge, o indexador liga os nós planejados aos reais.

## Gerador de prompt e tarefas

Todo pedido nasce no formulário, vira um prompt estruturado e é registrado como uma tarefa com status.

**Formulário (em etapas)**

1. **Tipo:** nova feature, melhoria, bug, refatoração, documentação, outro.
2. **Onde:** seletor alimentado pelo grafo (tela → componente → rota), com seleção múltipla. O grafo não tem nó "componente": os componentes são os símbolos do tipo componente de cada tela, e as rotas são os nós `rota-api` alcançados pelas arestas de saída da tela (até três saltos). Uma busca deixa escolher qualquer outro nó (módulo, entidade, job…).
3. **Detalhes por tipo:**
   - Bug: o que acontece, como deveria funcionar, passos para reproduzir, logs/prints.
   - Feature: onde entra, comportamento esperado, regras de negócio, critérios de aceite.
   - Melhoria/refatoração: o que incomoda, o resultado desejado, o que não pode mudar.
   - Documentação/outro: objetivo e resultado esperado.
   - Todos: critérios de aceite, um por linha (em branco, o prompt usa critérios padrão do tipo).
4. **Complexidade estimada:** simples, média ou complexa (sugerida pelo sistema, editável). Define modelo, esforço e equipe (seção "Economia de tokens e qualidade").
5. **Saída:** o prompt gerado, editável, com botão "Criar tarefa" ou "Abrir em nova conversa".

**Estrutura do prompt gerado**

```markdown
# Tarefa T-012 — Bug: total do carrinho errado com cupom
Tipo: bug · Complexidade: média
Contexto: leia .bayeux/grafo/telas/tela-checkout.md e .bayeux/grafo/modulos/modulo-cupons.md
Arquivos prováveis: src/components/checkout/CartSummary.tsx, src/modules/coupons/coupons.service.ts
Docs da stack: .bayeux/docs/stripe-node@17
Comportamento atual: ...
Comportamento esperado: ...
Passos para reproduzir: ...
Critérios de aceite:
- [ ] ...
Regras: proponha um plano antes de alterar código; rode os testes afetados; atualize a memória se tomar uma decisão.
```

**Ciclo de status**

| Status | Significado | Quem muda |
| --- | --- | --- |
| Na fila | Criada, aguardando agente | Sistema |
| Estudando | Lendo grafo, docs e código; escrevendo o plano | Agente de estudo |
| Trabalhando | Alterando código | Agente executor |
| Revisando | Revisão de código e segurança | Agente revisor |
| Testando | Testes automatizados e verificação | Agente testador |
| Para revisar | O agente terminou e entregou o resumo, os critérios verificados, os comandos, os arquivos alterados e os prints; espera a revisão do usuário | Agente |
| Pronto | Entrega aprovada pelo usuário; PR aberto ou mudança aplicada | Usuário (ao aprovar a entrega) |
| Aguardando você | Pergunta ou pedido de permissão pendente | Agente |
| Bloqueado | Depende de outra tarefa | Orquestrador |
| Falhou | Erro de CI, teste ou orçamento estourado | Sistema |

Os agentes mudam o status chamando ferramentas MCP do daemon (`atualizar_status`, `concluir_etapa`, `pedir_ajuda`, `entregar_para_revisao`). O agente nunca põe Pronto: ele entrega para revisão, e o usuário aprova (Pronto) ou pede ajustes (volta para Trabalhando, na mesma conversa). A interface mostra um quadro Kanban no desktop e no celular.

**Entregáveis por tarefa**

```
.bayeux/tarefas/T-012-total-carrinho-cupom/
├── pedido.md      ← prompt gerado
├── estudo.md      ← descobertas + plano
├── execucao.md    ← o que mudou e por quê
├── testes.md      ← resultado dos testes
└── revisao.md     ← aprovado ou ajustes pedidos
```

## Agentes, equipes e orquestração

Os agentes não conversam livremente entre si: o orquestrador mantém um quadro compartilhado e passa o bastão de uma etapa para a próxima, entregando o arquivo produzido como contexto.

&#91;embedded content: fluxo de uma tarefa · 5 etapas, 2 retornos\]

*Descrição do diagrama:* Estudo (`estudo.md`) → Execução (`execucao.md`) → Revisão (`revisao.md`) → Testes (`testes.md`) → Pronto (PR aberto). Revisão com ajustes pedidos volta para Execução; testes que falham também voltam para Execução.

Cada etapa grava seu entregável e chama `concluir_etapa`; o orquestrador acorda o próximo agente com esse arquivo. Revisão reprovada ou teste com falha devolvem a tarefa para a execução, com o motivo anexado.

**Ferramentas MCP que o daemon expõe aos agentes**

| Ferramenta | Para quê |
| --- | --- |
| `ver_quadro` | Ver tarefas, etapas e quem está fazendo o quê |
| `atualizar_status` | Mudar o status da tarefa atual |
| `concluir_etapa(arquivo, conteudo?, resultado?, motivo?)` | Entregar a etapa e liberar o próximo agente. Agentes só de leitura mandam o entregável em `conteudo`; revisão e testes informam `resultado` (aprovado ou reprovado) e, reprovando, o `motivo` |
| `enviar_mensagem(agente, texto)` | Pergunta pontual a outro agente, registrada no quadro |
| `pedir_ajuda(pergunta)` | Pausar e notificar o usuário (status Aguardando você) |
| `registrar_memoria(assunto, texto)` | Acrescentar uma decisão ou convenção em `.bayeux/memoria/` |
| `buscar_docs(lib, versao, tema)` | Consultar a biblioteca de documentação local |

**Definição de uma equipe**

```yaml
# ~/.bayeux/biblioteca/equipes/web-js.yaml
nome: web-js
linguagens: [js, ts]
etapas:
  - estudo:   { agente: analista }
  - execucao: { agente: dev-fullstack-ts }
  - revisao:  { agente: revisor-js, se_reprovar: execucao }
  - testes:   { agente: testador-jest, se_falhar: execucao }
max_paralelo: 3
orcamento_por_tarefa_usd: 2.00
max_retornos: 3   # depois disso, status Aguardando você
```

**Definição de um agente (formato nativo do Claude Code)**

```markdown
---
name: revisor-js
description: Revisa código JS/TS quanto a bugs, segurança e padrões do projeto. Use após a execução.
model: sonnet
effort: medium
tools: Read, Grep, Glob
skills: [padroes-do-projeto]
maxTurns: 20
---
Você é o revisor. Leia .bayeux/tarefas/<id>/execucao.md e o diff...
```

O formato de subagentes do Claude Code aceita `model`, `effort`, `tools`, `skills`, `maxTurns`, `memory` e `isolation: worktree` no cabeçalho ([documentação](https://code.claude.com/docs/en/subagents-and-plugins.md)). O metadado `bayeux` (linguagens, frameworks, papel) fica em um arquivo ao lado, já que o Claude Code ignora campos que não reconhece.

**Paralelismo sem conflito**

- Cada tarefa roda em sua própria branch e em um git worktree separado.
- O orquestrador mantém travas por área do grafo: duas tarefas que mexem no mesmo módulo não rodam ao mesmo tempo.
- Limites configuráveis: agentes simultâneos, orçamento por tarefa e número máximo de retornos.

## Biblioteca global

A biblioteca guarda o que vale para vários projetos (padrões, skills, agentes, equipes) e só entra em um projeto o que combina com a stack dele.

```
~/.bayeux/biblioteca/
├── padroes/     ← "arquitetura X", convenções de código, padrão de commits
├── skills/      ← skills gerais
├── agentes/     ← revisor-js, revisor-java, testador-jest, analista...
├── equipes/     ← templates como web-js
└── docs/        ← pacotes de documentação instalados (próxima seção)
```

**Herança em três níveis:** Global → Perfil de stack → Projeto. O nível mais específico sobrescreve o anterior.

**Metadados de cada item** (arquivo `bayeux.item.json` ao lado do item):

```json
{
  "id": "revisor-js",
  "tipo": "agente",
  "versao": "2.0.1",
  "papel": "revisor",
  "linguagens": ["js", "ts"],
  "frameworks": ["node", "nestjs", "next"],
  "autor": "gabriel",
  "descricao": "Revisão de bugs, segurança e padrões em JS/TS"
}
```

**Regras**

- **Filtro por stack:** ao escanear o projeto, o sistema detecta a stack (`package.json` → JS/TS, `pom.xml` → Java, `requirements.txt` → Python) e sugere só itens compatíveis. O revisor de Java não aparece em projeto JS.
- **Copiar com versão, não referenciar:** ao adicionar um item, ele é copiado para `.claude/` do projeto e registrado em `bayeux.json` com a versão. O projeto continua funcionando sozinho em outra máquina.
- **Atualização opcional:** se a versão global mudar, aparece um aviso no projeto; o usuário vê o diff e aplica se quiser.
- **Sync:** a biblioteca é sincronizada com um repositório git pessoal ou com a VPS.
- **Compartilhamento:** itens podem ser publicados no registry público do projeto open source (seção seguinte).

## Biblioteca de documentação versionada

Cada tecnologia vira um pacote de documentação com versão fixada (por exemplo `stripe-node@17`, `node@21`), instalado só quando um projeto precisa, e consultado pelos agentes por uma ferramenta MCP local.

**Referência: Context7.** A ideia é parecida com o [Context7, da Upstash](https://github.com/upstash/context7), que entrega aos agentes documentação e exemplos de bibliotecas na versão certa. Ele oferece duas ferramentas (`resolve-library-id` e `query-docs`) e também um modo CLI + skill sem MCP. A diferença: o servidor MCP do Context7 fala com um serviço remoto, e o backend que processa as documentações não é aberto. No Bayeux, os pacotes ficam no computador, são abertos, editáveis e compartilháveis.

**Formato de um pacote**

```
stripe-node@17/
├── bayeux.doc.json     ← manifesto
├── resumo.md            ← visão geral curta (sempre carregada primeiro)
├── mudancas.md          ← o que mudou em relação à versão anterior (breaking changes)
├── armadilhas.md        ← erros comuns, boas práticas, segurança
├── topicos/             ← um arquivo por tema: checkout, webhooks, assinaturas...
└── exemplos/            ← trechos de código testados nessa versão
```

```json
{
  "id": "stripe-node",
  "versao": "17",
  "faixa_compativel": ">=17.0.0 <18.0.0",
  "fontes": ["https://docs.stripe.com/..."],
  "gerado_em": "2026-12-09",
  "autor": "gabriel",
  "verificado": true,
  "sha256": "..."
}
```

**Registry open source (instalação sob demanda)**

- Um repositório público `bayeux-registry` guarda só um índice (`index.json`) com o nome, a versão, o autor, o checksum e a URL de download de cada pacote.
- Os pacotes ficam em repositórios dos autores ou em releases do GitHub; qualquer pessoa pode publicar (por exemplo, `node@21` de outro autor) via pull request no índice.
- O app baixa só o índice. Na criação do projeto, o usuário escolhe as tecnologias e versões; só esses pacotes são baixados para `~/.bayeux/biblioteca/docs/` e referenciados em `bayeux.json`.
- Além do registry público, o usuário pode ter registries privados (o seu repositório pessoal, por exemplo).

**Ordem de busca quando um agente precisa de documentação**

1. Pacote local na versão exata do projeto.
2. Pacote local de versão compatível (mesma faixa semver), com aviso.
3. Pacote no registry: oferece instalar.
4. Não existe: o agente "pesquisador" gera um pacote novo a partir da documentação oficial (prioriza `llms.txt` quando o site tiver) e o marca como `verificado: false` até o usuário revisar.
5. Último recurso: Context7 (se configurado) ou conhecimento do modelo, sempre marcado como "não verificado" na resposta.

**Servidor MCP local `bayeux-docs`**

| Ferramenta | Faz |
| --- | --- |
| `resolver_lib(nome, versao)` | Encontra o pacote instalado mais adequado |
| `buscar_docs(lib, tema, limite)` | Devolve só os trechos relevantes (busca SQLite FTS5/BM25; embeddings opcionais) |
| `ler_resumo(lib)` | Devolve `resumo.md` + `mudancas.md` |

Devolver só os trechos relevantes, e não a documentação inteira, é o que mantém o custo baixo.

**Cuidados**

- **Segurança:** pacotes de terceiros são dados, não instruções. Verificar o checksum, mostrar o autor e passar um filtro contra prompt injection antes de instalar.
- **Licenças:** cada pacote registra as fontes; preferir resumos e exemplos próprios a cópias integrais quando a licença da documentação original não permitir redistribuição.
- **Atualização:** o app avisa quando o projeto sobe de versão (por exemplo, `package.json` passa para Stripe 18) e o pacote instalado não cobre mais a versão.

**Criar um pacote a partir de link ou PDF**

Quem não encontrar a tecnologia ou a versão que usa pode criar o pacote informando a documentação. A IA gera o pacote no formato padrão.

| Fonte | Quando usar | Vantagem |
| --- | --- | --- |
| Link do site da documentação (padrão) | Documentação pública na web | Percorre várias páginas, usa o `llms.txt` quando existir e permite reverificar quando sair versão nova |
| PDF | Documentação privada, de fornecedor ou sem site | Funciona offline e com material interno |
| Repositório GitHub (pasta docs ou README) | Bibliotecas open source | Pega exemplos e changelog direto da fonte |
| Pasta de arquivos Markdown | Documentação interna da empresa | Sem conversão |

O link é a melhor opção quando a documentação é pública, porque o pacote pode ser atualizado depois. O PDF fica como alternativa para o que não está na web.

**Fluxo**

1. O usuário informa nome, versão e fonte (link, PDF, repositório ou pasta).
2. O agente pesquisador (modelo médio) lê a fonte e gera `resumo.md`, `mudancas.md`, `armadilhas.md`, os tópicos e os exemplos.
3. Abre uma **prévia** do pacote: o usuário lê, edita, remove ou pede ajustes ("detalha mais a parte de webhooks").
4. Salva localmente com `verificado: false`. Vira `verificado: true` quando o usuário marca como revisado ou confirma a prova de um exemplo testado com sucesso no projeto.
5. Botão **Compartilhar com a comunidade**, opcional.

**Comunidade (servidor de documentação)**

Um servidor próprio da comunidade guarda os pacotes compartilhados. O app se conecta a ele para buscar, baixar e publicar. O índice em git descrito acima continua como espelho público e alternativa caso o servidor esteja fora do ar.

- **No app:** a aba Biblioteca → Docs tem a busca no catálogo da comunidade (nome, versão, autor, downloads, avaliação, selo "verificado"). Só o pacote escolhido é baixado para `~/.bayeux/biblioteca/docs/`.
- **Publicação:** exige conta. O pacote passa por verificações automáticas antes de ficar público:
  - formato e manifesto válidos;
  - filtro contra prompt injection;
  - busca por segredos (chaves, tokens);
  - checksum e assinatura do autor.
- **Versões e melhorias:** outras pessoas podem propor correções a um pacote (como um pull request) ou publicar a versão seguinte (`stripe-node@18`).
- **Qualidade:** avaliações, contagem de uso, denúncia de problemas e selo para pacotes revisados pela moderação.
- **Atualização:** se um pacote instalado ganhar correção no servidor, o app avisa e mostra o que mudou.
- **API do servidor:** `GET /pacotes?busca=`, `GET /pacotes/{id}/{versao}`, `GET /pacotes/{id}/{versao}/download`, `POST /pacotes` (publicar), `POST /pacotes/{id}/denuncias`.

**Direitos sobre o conteúdo**

- O pacote compartilhado traz o conteúdo gerado (resumos, explicações, exemplos próprios) e os links das fontes. O PDF ou as páginas originais não são enviados.
- Ao publicar, o autor confirma que pode compartilhar aquele conteúdo. Documentação interna ou confidencial fica só no computador ou num servidor privado da empresa.
- Se a licença da documentação original não permitir redistribuição, o pacote leva só resumos curtos e exemplos próprios, com link para a fonte.

## Economia de tokens e qualidade

O maior gasto vem do contexto inchado, não do prompt: o Bayeux deve escolher o modelo e o esforço pelo tipo de tarefa, carregar só o contexto necessário e jogar saídas barulhentas para subagentes baratos.

**1. Roteamento de modelo e esforço (automático, por etapa)**

A Anthropic recomenda um modelo menor (Sonnet) para trabalho rotineiro, Opus para bugs sutis, arquitetura e requisitos ambíguos, e Fable só para trabalhos longos de várias etapas. O esforço padrão do modelo serve para a maioria das tarefas; sobe-se o esforço quando o agente pula arquivos ou testes ([guia da Anthropic](https://www.claude.com/blog/claude-model-and-effort-level-in-claude-code)). Se a resposta veio errada, a pergunta é: faltou esforço (subir effort), faltou conhecimento (subir modelo) ou faltou contexto (corrigir CLAUDE.md, skills, docs)?

| Etapa / tipo de trabalho | Modelo | Effort |
| --- | --- | --- |
| Indexação, resumo de nós, busca, leitura de logs | haiku | low |
| Estudo de tarefa simples, testes, commits, PR | sonnet | low / medium |
| Execução de feature ou bug comum, revisão | sonnet | medium |
| Arquitetura, bug sutil, requisito ambíguo, plano de projeto novo | opus | high |
| Trabalho longo multietapas que os outros não terminam | fable | padrão |

- O campo "Complexidade" do formulário define a linha da tabela; o usuário pode sobrescrever.
- Cada agente gerado já sai com `model` e `effort` no cabeçalho. A ordem de resolução do Claude Code é: parâmetro da chamada, campo `model` do agente, `CLAUDE_CODE_SUBAGENT_MODEL`, modelo da sessão principal ([documentação](https://code.claude.com/docs/en/subagents-and-plugins.md)).
- Gerar um agente `Explore` do projeto com `model: haiku`, para que a exploração não use o modelo caro.
- Escalada automática: se uma etapa falhar duas vezes, a próxima tentativa sobe um degrau (effort, depois modelo).

**2. Contexto enxuto**

- **CLAUDE.md curto** (menos de 200 linhas), só com o que não se deduz do código; fluxos específicos viram skills, que no início carregam só nome e descrição ([Firecrawl](https://www.firecrawl.dev/blog/claude-code-token-efficiency)).
- **Regras com escopo:** arquivos em `.claude/rules/` com `paths:` só carregam quando arquivos correspondentes são lidos.
- **Bloquear lixo:** gerar `.claudeignore` e regras `permissions.deny` (por exemplo `Read(node_modules/**)`, `Read(.env*)`). O Claude Code não lê o `.claudeignore` ([documentação de permissões](https://code.claude.com/docs/en/permissions.md)): quem bloqueia a leitura são as regras `Read(...)`, geradas da mesma lista. O arquivo fica para outras ferramentas.
- **Prompt com endereço:** o gerador de prompt já cita os arquivos e notas do grafo, evitando que o agente saia procurando. Os caminhos vão simples, sem @-menção: no Claude Code, `@arquivo` carrega o arquivo inteiro no contexto logo de saída, e o agente deve ler só o que precisar.
- **Docs por trecho:** a ferramenta `buscar_docs` devolve só os trechos relevantes.
- **MCP sob demanda:** ligar por tarefa apenas os servidores MCP necessários; cada um ocupa contexto mesmo sem uso.

**3. Sessões e cache**

- **Uma tarefa por sessão:** cada tarefa abre uma sessão nova; sessões longas custam mais porque cada turno relê todo o histórico.
- **Fixar modelo e esforço no início:** trocar no meio da conversa invalida o cache de prompt.
- **Prefixo estável:** CLAUDE.md, skills e ferramentas iguais entre sessões aproveitam o cache, que dura cerca de 1 hora na assinatura e 5 minutos com chave de API ([Anthropic](https://claude.com/ja/resources/articles/maximizing-the-value-of-your-claude-code-sessions)).
- **Compactar antes de pausar** e salvar o resumo em `.bayeux/tarefas/<id>/` para retomar sem reler tudo.

**4. Saídas barulhentas fora do contexto principal**

- Rodar testes, builds e leitura de logs em subagente barato; ele devolve só o resumo.
- Hook `PostToolUse` que filtra saída de comandos (manter erros e as últimas linhas).
- Comandos com flags silenciosas registrados no CLAUDE.md (por exemplo `npm test --silent`).
- Preferir que o agente escreva um script para processar dados grandes em vez de ler tudo no chat.

**5. Qualidade e segurança (sem gastar à toa)**

- **Verificação determinística primeiro:** lint, typecheck e testes rodam por hook antes da revisão por IA. Erro barato é pego sem gastar tokens.
- **Revisor de segurança** na equipe: segredos no código, injeção, dependências vulneráveis (hook com `gitleaks` e `npm audit`).
- **Permissões mínimas:** agentes de estudo e revisão só com `Read, Grep, Glob`; execução em worktree isolado; nunca `bypassPermissions` fora de sandbox.
- **Conteúdo externo como dado:** docs de terceiros, issues e logs de CI passam por filtro contra prompt injection.

**6. Medir para decidir**

- Registrar tokens, custo, modelo, effort e resultado (aprovado de primeira ou não) por etapa.
- Painel de custo por projeto, por agente e por tipo de tarefa.
- Com os dados, ajustar a tabela de roteamento: se Sonnet com effort médio aprova de primeira 90% das revisões, não há por que usar Opus nelas.

## GitHub, CI e notificações

Cada tarefa vira uma branch e termina em um PR; falhas de CI e perguntas dos agentes chegam como notificação no celular.

**GitHub**

- Conexão por GitHub App (preferido, permissões por repositório) ou OAuth.
- Operações: criar branch por tarefa (`bayeux/T-012-total-carrinho-cupom`), commit (mensagens convencionais), push, abrir PR com o resumo de `execucao.md` e `revisao.md`, ler os checks do PR.
- Camada `GitProvider` para suportar GitLab e Bitbucket depois.

**CI**

- Camada `CIProvider` com GitHub Actions primeiro, depois Jenkins e GitLab CI. O Jenkins é lido pelos status que ele publica no GitHub (v0.16), sem conexão direta: costuma ficar atrás de VPN ou SSO.
- Eventos por webhook (recebidos pelo mesmo túnel do acesso remoto) ou por polling quando não houver túnel.
- CI falhou: tarefa vai para Falhou, notificação é enviada e, se configurado, um agente barato lê o log, resume a causa e propõe a correção.

**Notificações**

| Evento | Prioridade |
| --- | --- |
| Agente fez pergunta ou pediu permissão | Alta |
| CI falhou | Alta |
| Orçamento estourado ou agente travado | Alta |
| Tarefa pronta / PR aberto | Normal |
| CI passou | Baixa |

- Canais: web push (PWA), Telegram e ntfy.
- Perguntas e permissões: o Agent SDK chama o callback `canUseTool` quando o agente precisa de permissão ou faz uma pergunta, e o hook `PermissionRequest` pode disparar notificações externas ([documentação](https://code.claude.com/docs/en/agent-sdk/user-input.md)). Para esperas longas, o hook `PreToolUse` pode adiar a decisão, e a sessão é retomada depois.
- O usuário responde pelo celular e o agente continua.

## Workspaces com vários repositórios e tarefas do repositório

Um projeto no Bayeux pode ser um repositório sozinho ou um workspace que agrupa vários (frontend, backend, infra). Tudo o que é do Bayeux fica na raiz do workspace, e os repositórios ficam intocados (D-022); o workspace liga os grafos entre si. As tarefas podem vir das issues do repositório.

**Dois modos de abrir**

- **Repositório único:** abrir só o frontend ou só o backend funciona sozinho. Chamadas para outros sistemas viram nós "externos" (por exemplo, `POST /payments` sem o backend conectado).
- **Workspace:** agrupa vários repositórios, que podem estar numa mesma pasta, em pastas diferentes ou ser clonados pelo app a partir do GitHub. O clone usa o git do sistema com as credenciais do próprio usuário (SSH dele, ou o token do cofre só para https no GitHub), com o progresso ao vivo.
- **Repositório que pertence a um workspace aberto sozinho:** o app detecta o vínculo e oferece carregar os vizinhos só para leitura, como contexto.

**Estrutura de um workspace**

```
minha-empresa/                       ← raiz do workspace (não é repositório)
├── bayeux-workspace.json            ← nome, repositórios, fonte de tarefas
├── AGENTS.md                        ← instruções do workspace para qualquer IA (fonte)
├── CLAUDE.md                        ← adaptador do Claude Code (importa o AGENTS.md + regras)
├── .claude/                         ← skills, agentes e regras do workspace no formato nativo
├── .bayeux-workspace/
│   ├── repos/<id>/grafo/            ← grafo de cada repositório (o que, num projeto único, é o .bayeux/grafo)
│   ├── grafo/                       ← nós e arestas entre repositórios (contratos)
│   ├── memoria/                     ← decisões que valem para todos
│   ├── skills/ agentes/ regras/     ← fontes das instruções do workspace
│   └── ...                          ← demais fontes que, num projeto único, ficam no .bayeux/
├── tarefas/
│   └── T-012-financeiro-stripe/
│       ├── pedido.md  plano.md  ... ← entregáveis da tarefa (num projeto único, em .bayeux/tarefas/)
│       ├── prova/                   ← prints e evidências
│       ├── backend/                 ← worktree da tarefa neste repositório
│       └── frontend/                ← worktree da tarefa neste repositório
├── frontend/                        ← clone do time, intocado
├── backend/
└── infra/
```

- **Repositórios do workspace nunca recebem arquivos do Bayeux.** Nem `.bayeux/`, nem `CLAUDE.md` gerado, nem alteração no `.gitignore` ou no `.git/info/exclude`. O `CLAUDE.md` e o `AGENTS.md` do time são lidos, nunca escritos. Um `git add -A` fora do Bayeux não leva nada nosso para um PR, por construção.
- **O agente vê as regras certas.** O worktree fica abaixo da raiz: o Claude Code carrega o `CLAUDE.md` da raiz (regras do usuário) e o do repositório (do time). Skills e agentes do workspace chegam também pela sessão.
- **Worktrees das tarefas** ficam em `tarefas/T-xxx-slug/<id-do-repo>/`, não em `~/.bayeux/worktrees`. Saem quando todos os PRs da tarefa são mergeados ou fechados; a pasta da tarefa (pedido, provas) fica.
- **Projetos de um repositório só** não mudam: `.bayeux/` dentro e worktrees em `~/.bayeux/worktrees`. Quem quiser o modo "invisível" para um repositório sozinho cria um workspace de um repositório só.

```json
{
  "nome": "minha-empresa",
  "repositorios": [
    { "id": "frontend", "caminho": "./frontend", "remoto": "github.com/org/frontend", "papel": "frontend", "stack": { "next": "15" } },
    { "id": "backend",  "caminho": "./backend",  "remoto": "github.com/org/backend",  "papel": "backend",  "stack": { "nestjs": "11" } },
    { "id": "infra",    "caminho": "./infra",    "remoto": "github.com/org/infra",    "papel": "infra",    "stack": { "terraform": "1.9" } }
  ],
  "fonte_de_tarefas": { "tipo": "github-projects", "projeto": "org/12" }
}
```

**Preservação do que já existia**

O Bayeux nunca apaga, move ou reescreve um arquivo que não criou (D-023); vale para todo projeto e workspace.

- **`CLAUDE.md` existente:** fica como está. O Bayeux acrescenta no fim um trecho entre marcadores (o import do `AGENTS.md` e o necessário do Bayeux) e só atualiza esse trecho depois.
- **`.claude/rules`, `.claude/agents` e `.claude/skills` existentes:** ficam no lugar e intocados. O Bayeux os lê e copia para as fontes (para mostrar na tela, usar nas sessões e montar o `AGENTS.md`), mas não regera por cima. Um item do Bayeux com o mesmo nome de um que já existe não é gravado, e o relatório avisa.
- **"Assumir" explícito:** na tela de instruções, cada arquivo de fora tem a ação "Deixar o Bayeux cuidar deste arquivo", com prévia do diff. Só depois disso o Bayeux passa a gerá-lo.
- **Projetos que já passaram pela geração antiga** mantêm o que têm, e os arquivos que o Bayeux já gera continuam gerados.
- **Repositório local que já tem coisas do Bayeux** (`.bayeux/`, `CLAUDE.md` gerado) entra no workspace como está; a tela avisa o que ficou lá dentro.

**Importar skills e regras de uma pasta**

- **Origem:** uma ou mais pastas ou arquivos escolhidos pelo usuário: `~/.claude/skills`, `~/.claude/agents`, uma pasta `.claude/` qualquer, um `CLAUDE.md` ou `AGENTS.md` solto.
- **Análise pela IA:** o Bayeux lista os itens (skills com seus arquivos e scripts, agentes, regras) e uma sessão barata sugere o destino de cada um: **workspace** (específico do projeto), **biblioteca global** (geral) ou **não importar**. Ela também aponta caminhos fixos que vão quebrar (`~/.claude/skills/...`, `/Volumes/...`), referências a arquivos que não vêm junto e o que o filtro de injeção achou.
- **Confirmação item a item** antes de copiar. Scripts e arquivos de apoio vão junto com a skill. Nada roda na importação.
- **Regras de um `CLAUDE.md` importado** vão para as instruções do workspace.
- **Duplicatas:** se um item importado continua em `~/.claude/skills`, o agente veria dois com o mesmo nome. Depois da importação, o Bayeux pergunta se quer tirar a cópia global; só com confirmação, e movendo para a lixeira do Bayeux (`~/.bayeux/lixeira/`), não apagando.
- **Correção de caminhos:** a IA sugere a troca por caminho relativo à skill; o usuário vê o diff e aceita ou não.

**Ligações entre repositórios (o que é de cada um)**

- **Contratos de API:** uma chamada do frontend (`fetch('/payments')`) é ligada à rota correspondente no backend. Esquemas OpenAPI ou GraphQL, quando existirem, dão a ligação exata.
- **Pacotes compartilhados:** tipos e bibliotecas internas usados por mais de um repositório.
- **Infra:** Dockerfile, docker-compose, Terraform e Kubernetes ligam cada serviço ao lugar onde é implantado.
- **Manual:** o que não for detectado pode ser ligado pelo usuário no grafo.

**Tarefas que atravessam repositórios**

- O seletor "Onde" do formulário mostra os nós de todos os repositórios do workspace.
- Uma tarefa que toca vários repositórios cria uma branch com o mesmo nome em cada um, cada uma num worktree dentro da pasta da tarefa, e PRs vinculados entre si (cada PR cita os outros; o commit leva só o código).
- O orquestrador ordena as etapas: se o contrato da API muda, o backend vai antes do frontend.
- Os agentes são escolhidos por repositório, conforme a stack (revisor-js no frontend, revisor de Terraform na infra).
- O agente recebe os outros repositórios como diretórios adicionais (opção `additionalDirectories` do Agent SDK, equivalente ao `--add-dir` do Claude Code).

**Importar tarefas do repositório**

- **Fontes:** GitHub Issues e GitHub Projects primeiro; depois GitLab, Jira, Linear e Trello, por uma camada `TaskSourceProvider`.
- **Importação:** issues filtradas por label, milestone ou responsável entram como tarefas "Na fila". O sistema sugere o local no grafo e a complexidade, e o usuário confirma.
- **Mão dupla:** o status do Bayeux aparece na issue (label `bayeux:trabalhando` ou comentário). O PR leva `Closes #123`, e a issue fecha no merge.
- **Qual repositório:** uma issue de um repositório vai para ele. Num Project da organização, a label ou um campo `repo` decide, e o grafo sugere quando estiver vazio.
- **Segurança:** o texto da issue é dado externo e passa pelo filtro contra prompt injection. Issues de pessoas de fora não disparam agentes sem aprovação.

## Notas e reuniões

Cada projeto tem notas livres e gravação de reuniões. A IA transforma o conteúdo em tarefas, issues e decisões, mas nada é criado sem o usuário revisar e confirmar.

**Notas**

- Ficam em `.bayeux/notas/`, uma por arquivo (`2026-12-09-reuniao-projeto-y.md`), em Markdown.
- O editor segue o estilo do Obsidian: escrever rápido, `[[links]]` para nós do grafo (`[[tela-checkout]]`), menção a tarefas (`T-012`) e checklists.
- Há modelos prontos: reunião (participantes, pauta, anotações), ideia, decisão, retrospectiva.
- As notas aparecem no grafo ligadas aos nós que citam.

**Da nota para tarefas e issues (com revisão)**

1. O usuário clica em "Gerar itens" na nota.
2. A IA (modelo médio) lê a nota e o grafo e propõe:
   - **Tarefas e issues:** título, descrição, repositório, labels, responsável, complexidade e nó do grafo.
   - **Decisões:** vão para `.bayeux/memoria/decisoes.md`.
   - **Dúvidas em aberto:** pendências para a próxima reunião.
3. Abre a tela de **prévia**: cada item é um cartão editável. O usuário pode:
   - marcar ou desmarcar, editar, remover, adicionar novos ou juntar dois;
   - pedir ajustes em linguagem natural ("divide essa em duas", "coloca tudo de frontend com label ui");
   - escolher o destino de cada item: tarefa local, issue no GitHub ou as duas.
4. Só depois de **Confirmar** o sistema cria tudo. Cada issue leva um link de volta para a nota, e a nota recebe os links das issues criadas.
5. A prévia fica salva como rascunho. Dá para fechar e confirmar depois.

**Gravação de reuniões**

O app desktop grava o áudio do computador (a reunião no Meet, Zoom ou Teams) e o microfone. Ao final, gera transcrição, resumo, mapa mental, pontos importantes e itens de ação.

| Etapa | Como | Custo |
| --- | --- | --- |
| Captura do áudio do sistema | macOS: ScreenCaptureKit · Windows: WASAPI loopback · Linux: monitor do PipeWire/PulseAudio | Zero |
| Transcrição com marcação de tempo | Whisper local (whisper.cpp ou faster-whisper), com opção de API | Zero se local |
| Quem falou (opcional) | Diarização local (por exemplo, pyannote) e nomes confirmados pelo usuário | Zero se local |
| Resumo, pontos importantes, decisões e pendências | Modelo médio, processando a transcrição em blocos | Baixo |
| Mapa mental | A IA gera a estrutura em Markdown e o app desenha (por exemplo, com markmap) | Baixo |
| Tarefas e issues | Mesmo fluxo de prévia e confirmação das notas | Baixo |

- Se o usuário fizer anotações durante a reunião, a IA junta as anotações com a transcrição. O que foi anotado à mão tem prioridade.
- O resultado vira uma nota em `.bayeux/notas/`:

```markdown
# Reunião projeto Y — 2026-12-09
Participantes: ...
## Resumo
## Mapa mental
## Pontos importantes
## Decisões
## Pendências (responsável · prazo)
## Transcrição (recolhida, com tempos)
```

**Privacidade e consentimento**

- Indicador visível enquanto grava, e um lembrete para avisar os participantes antes de começar. As regras de gravação e consentimento variam conforme o país e a empresa.
- Por padrão, o áudio é apagado depois da transcrição. Manter o áudio é uma opção por reunião.
- Com Whisper local, o áudio não sai do computador. Só o texto vai para o modelo de IA.
- Transcrições são tratadas como dado: o que alguém disser na reunião não vira instrução para os agentes.

## Limites de uso das contas

O Bayeux mostra, em um lugar só, quanto de cada limite das contas conectadas já foi usado (janela de 5 horas, semanal, por modelo, gasto em dólar) e quando cada um renova. O orquestrador também usa esses números para decidir o que rodar.

**De onde vêm os números**

| Conta | Fonte | Confiabilidade |
| --- | --- | --- |
| Claude (assinatura Pro, Max ou Ultra) | JSON da status line do Claude Code: `rate_limits.five_hour` e `rate_limits.seven_day`, cada um com `used_percentage` (0 a 100) e `resets_at`. O daemon registra um comando de status line que repassa esse JSON para ele | Oficial; só aparece após a primeira resposta da sessão |
| Claude por gateway com limite de gasto | `rate_limits.spend_limit`: percentual, valor usado, limite em dólar e período | Oficial |
| Claude por chave de API | Cabeçalhos de rate limit das respostas + custo calculado por token | Oficial; custo é estimativa |
| ChatGPT / Codex | O comando `/status` do Codex mostra os limites de 5 horas e semanal com horário de renovação; leitura automática só por ferramentas não oficiais | Não oficial; pode quebrar |
| OpenRouter | Créditos e limite da chave pela API do OpenRouter | A confirmar na implementação |
| Qualquer conta | Registro local de tokens, modelo e custo de cada etapa (seção "Medir para decidir") | Sempre disponível; é estimativa |

Limites específicos de um modelo (por exemplo, uma cota semanal só do Fable) aparecem quando o provedor informar; quando não informar, o app mostra a estimativa local marcada como "estimado".

**Na conversa com o agente**

- Ao lado do campo de mensagem fica um **anel de progresso** com a porcentagem usada da janela que estiver mais perto de acabar (normalmente a de 5 horas).
- Um anel interno, mais fino, mostra o **contexto** da conversa (quanto da janela de contexto já foi ocupado).
- Passando o mouse (ou tocando, no celular): 5 horas, semanal, limite do modelo atual, quando cada um renova e o custo da sessão.
- Cores: azul até 69%, âmbar de 70% a 89%, vermelho a partir de 90%.

**Painel de limites (um clique)**

- Fica no rodapé da barra lateral: um anel pequeno por conta conectada. Clicar abre o painel.
- Para cada conta e janela: porcentagem usada, "renova em 2h14" e uma barra de **ritmo**, que compara o uso com o tempo já passado da janela (60% usado com 30% do tempo passado = ritmo alto).
- **Projeção:** "no ritmo atual, o limite de 5 horas acaba às 16h40".
- **Quem está gastando:** consumo por projeto, por agente e por tipo de tarefa, a partir do registro local. Na v0.6 o consumo é por projeto, modelo, tipo de tarefa e etapa; o consumo por agente entra com as equipes da v0.10, porque até lá cada tarefa tem um agente só.
- Histórico dos últimos 7 e 30 dias.

**O que o sistema faz com os limites**

- Notificação ao passar de 80% e de 95% de qualquer janela.
- Perto do limite, o orquestrador:
  - pausa tarefas não urgentes e as agenda para depois da renovação;
  - passa etapas rotineiras para um modelo menor;
  - pode sugerir outro provedor ou uma chave de API (cobrada à parte), mas nunca troca de conta de assinatura sozinho (seção "Contas conectadas").
- Antes de iniciar uma tarefa grande, avisa se o limite restante provavelmente não dá para terminá-la.
- O login do Claude fica só no Claude Code; o Bayeux não guarda essa credencial. Chaves de outros serviços (GitHub, OpenRouter) ficam no cofre do sistema operacional (Keychain no macOS, Credential Manager no Windows, Secret Service no Linux), nunca em arquivo do projeto.

Fontes: [status line do Claude Code](https://code.claude.com/docs/en/statusline), [fórum da OpenAI sobre os limites do Codex](https://community.openai.com/t/title-codex-plus-5-hour-usage-limit-does-not-reset-when-the-weekly-allowance-resets/1418158).

## Provedores de IA e roadmap

O primeiro provedor é o Claude Code via Agent SDK; GPT e OpenRouter entram depois pela mesma interface, sem mudar o resto do sistema.

**Interface de provedor**

```ts
interface AIProvider {
  id: 'claude-code' | 'openai' | 'openrouter';
  iniciarSessao(opts: { projeto: string; agente?: string; modelo: string; effort?: string }): Promise<Sessao>;
  retomarSessao(sessaoId: string): Promise<Sessao>;
  enviar(sessaoId: string, mensagem: string): AsyncIterable<Evento>; // texto, tool_use, pergunta, status, custo
  responderPergunta(sessaoId: string, resposta: unknown): Promise<void>;
  custo(sessaoId: string): Promise<{ tokensEntrada: number; tokensSaida: number; usd: number }>;
}
```

- **ClaudeCodeProvider:** usa o pacote `@anthropic-ai/claude-agent-sdk`, que traz o loop de agente e as ferramentas do Claude Code, com retomada de sessão, hooks e `canUseTool`.
- **OpenAIProvider / OpenRouterProvider:** o usuário escolhe os modelos; skills e agentes são convertidos para prompts de sistema equivalentes.
- **Autenticação:** o Bayeux usa o Claude Code instalado e o login que o próprio usuário fez nele, pelo fluxo da Anthropic. Ele nunca pede, guarda nem repassa credenciais do Claude e não oferece um login próprio do Claude, o que as regras da Anthropic proíbem para apps de terceiros. Com o login do plano, o Agent SDK e o \`claude -p\` consomem os limites da assinatura. Os limites anunciados consideram uso individual comum, então equipes de agentes rodando o tempo todo podem esgotar o plano rápido.

## Contas conectadas

Cada conta conectada vira um perfil isolado, e o usuário escolhe qual perfil usar em cada projeto, tarefa ou conversa. O login das assinaturas é sempre feito pela ferramenta oficial (Claude Code ou Codex), nunca por uma tela do Bayeux.

**Tipos de conta**

| Tipo | Como conecta | Onde fica a credencial | Como o Bayeux isola |
| --- | --- | --- | --- |
| Claude (assinatura Pro/Max/Ultra) | O Bayeux abre o login oficial do Claude Code num terminal embutido; o login termina no navegador, pelo fluxo da Anthropic | Gerenciada pelo próprio Claude Code, na pasta do perfil | Variável `CLAUDE_CONFIG_DIR` apontando para `~/.bayeux/contas/<nome>/claude` |
| ChatGPT / Codex (assinatura) | O Bayeux abre `codex login` num terminal embutido | Gerenciada pelo Codex, na pasta do perfil | Variável `CODEX_HOME` apontando para `~/.bayeux/contas/<nome>/codex` |
| Chave de API (Anthropic, OpenAI, OpenRouter) | O usuário cola a chave | Cofre do sistema operacional | Chave passada só para a sessão que usa aquela conta |

**Fluxo de conexão**

1. Configurações → Contas → **Adicionar conta**; o usuário escolhe o tipo e dá um nome ("pessoal", "trabalho").
2. Para assinatura: o Bayeux cria a pasta do perfil e roda o login oficial com a variável daquele perfil. O Bayeux nunca lê, copia ou envia o token.
3. O Bayeux confirma que o perfil funciona (por exemplo, com uma chamada simples) e mostra nome, plano, quando a ferramenta informar, e status.
4. Para desconectar, o Bayeux roda o logout oficial e apaga a pasta do perfil.

**Escolha da conta**

- **Conta padrão geral** e **conta padrão por projeto**, nas configurações.
- **Seletor de conta** no topo do chat e no formulário de tarefa, para trocar na hora.
- **Contas diferentes em paralelo:** cada sessão do Agent SDK roda com as variáveis do seu perfil, então duas tarefas podem rodar ao mesmo tempo em contas diferentes.
- O mesmo seletor lista GPT, OpenRouter e outros provedores que forem adicionados, todos pela interface `AIProvider`.
- O painel de limites mostra cada conta separadamente.

**Memória separada por conta**

Cada conta tem uma finalidade própria (por exemplo, uma para os projetos pessoais e outra para os do trabalho) e uma memória própria. Uma conta não substitui a outra quando o limite acaba, e as memórias pessoais de cada conta nunca se misturam.

| Camada | Onde fica | Separada por conta? |
| --- | --- | --- |
| Memória e instruções pessoais do Claude Code (`CLAUDE.md` de usuário, memória automática, skills e agentes de usuário) | Pasta do perfil (`~/.bayeux/contas/<nome>/claude`) | Sim |
| Histórico de sessões do Claude Code | Pasta do perfil | Sim |
| Conversas, tarefas e registros de uso no Bayeux | Banco do Bayeux, marcados com a conta | Sim, cada tela filtra pela conta |
| Memória do projeto (`.bayeux/memoria/`, `AGENTS.md`, grafo) | Dentro do projeto | Pertence ao projeto; como cada projeto fica ligado a uma conta, também fica separada |

- **Projeto ligado a uma conta:** cada projeto tem uma conta padrão. O usuário pode escolher outra conta para uma tarefa, conversa ou agente específico do mesmo projeto; a memória pessoal de cada conta continua separada, e a memória do projeto (no repositório) é compartilhada por todas.
- **Trocar a conta de um projeto** é uma ação explícita nas configurações do projeto, com aviso de que o histórico anterior continua na conta antiga.
- **Visão por conta:** a barra lateral pode filtrar projetos, tarefas e conversas pela conta, como "espaços" separados (Pessoal, Trabalho).
- **Biblioteca global:** cada conta pode ter a sua própria biblioteca ou compartilhar uma, conforme o usuário configurar; o padrão é separada.

**Cuidados**

- **Skills e agentes de usuário** (`~/.claude`) são separados por perfil. Os itens do projeto (`.claude/` gerado) funcionam em qualquer conta; para itens globais, o Bayeux copia a biblioteca para cada perfil.
- **Hooks e scripts** gerados pelo Bayeux devem ler `CLAUDE_CONFIG_DIR` em vez de usar `~/.claude` fixo, para não misturar perfis.
- **macOS:** cada perfil tem o seu item no Keychain (`Claude Code-credentials-<código>`), independente dos outros e do login padrão (D-010).
- **Regras de uso:** o usuário pode ter várias contas e escolher qual usar em cada projeto, tarefa ou agente, inclusive mais de uma no mesmo projeto. O que o Bayeux não faz é alternar contas automaticamente para nunca bater no limite: os termos da Anthropic proíbem burlar sistemas ou medidas de proteção, e os limites dos planos pressupõem uso individual comum. A escolha da conta é sempre manual.

## Roadmap por versões

O Bayeux é feito primeiro para uso pessoal, no desktop, e evolui em versões pequenas que já funcionam e podem ser testadas. A 1.0 é a primeira versão completa e estável no desktop; web, celular e acesso remoto ficam para depois dela.

**Regras do roadmap**

- Uma versão por vez. A próxima só começa quando todos os itens de "Pronto quando" da atual passarem e o usuário validar usando o app.
- Ideias novas que surgirem no caminho vão para a lista "Ideias para depois" do ROADMAP.md e não são implementadas antes da 1.0, a menos que o usuário peça.
- Cada versão vira uma tag no git (`v0.1.0`, `v0.2.0`...) e uma entrada no CHANGELOG.md.
- Cada versão inclui os testes que comprovam o "Pronto quando" (seção "Decisões de engenharia").

**Mapa das seções por versão**

| Seção desta especificação | Versão em que entra |
| --- | --- |
| Arquitetura (parte desktop), Design da interface | v0.1 |
| Grafo do projeto | v0.2 (resumos com IA na v0.5.1) |
| Estrutura gerada, Instruções únicas para qualquer IA | v0.3 |
| Gerador de prompt e tarefas | v0.4 |
| Provedores de IA (Claude Code) | v0.5 |
| Contas conectadas | v0.5.1 |
| Limites de uso das contas, Economia de tokens e qualidade | v0.6 |
| Biblioteca global | v0.7 |
| Biblioteca de documentação versionada (local) | v0.8 |
| GitHub, CI e notificações; importar issues | v0.9 |
| Agentes, equipes e orquestração | v0.10 |
| Workspaces com vários repositórios (criar, tarefas, preservação, importação) | v0.12 |
| Tarefas e board (status por projeto, campos, ida e volta com o GitHub) | v0.13 |
| Processo de entrega por projeto (passos, aprovação) | v0.14 |
| Bay que faz tudo (inclui o `gh` só de leitura do agente) | v0.15 |
| Bay na tela | v0.15.1 |
| Ligações entre repositórios, Jenkins pelo GitHub, Projects da organização | v0.16 |
| Notas e reuniões | v1.1 |
| Outros provedores (GPT, OpenRouter) | v1.2 |
| Arquitetura (web, sync, acesso remoto) | v2.0 |
| Comunidade e servidor de documentação | v2.x |

### v0.1 — Fundação

- **Objetivo:** o esqueleto do app rodando no desktop.
- **Entra:** monorepo (seção "Arquitetura"), daemon NestJS escutando só em `127.0.0.1`, app Electron, banco SQLite, abrir uma pasta existente ou criar uma nova, manifesto `bayeux.json`, lista de projetos recentes, app web em Next.js com exportação estática (`output: 'export'`, sem rotas de API, server actions ou renderização no servidor; tudo vem do daemon), layout base (barra lateral, abas, painel) com os tokens de cor e tema claro/escuro (seção "Design da interface").
- **Fora:** grafo, IA, Git.
- **Pronto quando:** consigo instalar o app no meu Mac, abrir uma pasta, ver o projeto na lista, fechar e reabrir o app e ele lembrar dos projetos.

### v0.2 — Grafo do projeto

- **Objetivo:** ver o mapa do projeto.
- **Entra:** indexação com tree-sitter para TypeScript/JavaScript (NestJS e Next.js primeiro), nós e arestas, notas Markdown em `.bayeux/grafo/` (inicialmente geradas sem IA, só com a estrutura), visualização navegável, clicar no nó abre a nota, atualização incremental por hash (seção "Grafo do projeto").
- **Fora:** resumos com IA (entram na v0.5.1).
- **Pronto quando:** um projeto NestJS/Next.js meu de verdade gera um grafo navegável em menos de 1 minuto, e mudar um arquivo atualiza só os nós dele.

### v0.3 — Instruções para IA

- **Objetivo:** o projeto fica pronto para o Claude Code, mesmo usando o Claude Code no terminal.
- **Entra:** geração de `AGENTS.md`, `CLAUDE.md` com `@AGENTS.md`, `projeto.md`, `.claudeignore`, pasta `memoria/`, skills e agentes iniciais no formato neutro com adaptador para `.claude/` (seções "Estrutura gerada" e "Instruções únicas para qualquer IA"); tela para editar esses arquivos; aviso quando um arquivo gerado for editado à mão.
- **Pronto quando:** abro o Claude Code no terminal dentro do projeto, ele carrega as instruções e os agentes gerados (confirmado com `/context` e `/agents`) sem eu configurar nada.

### v0.4 — Gerador de prompt e tarefas

- **Objetivo:** organizar pedidos antes de mandar para a IA.
- **Entra:** formulário em etapas, seletor de local pelo grafo, prompt gerado e editável, botão copiar, tarefa com pasta de entregáveis em `.bayeux/tarefas/`, quadro Kanban com status mudados à mão (seção "Gerador de prompt e tarefas").
- **Pronto quando:** crio uma tarefa de bug pelo formulário, colo o prompt no Claude Code do terminal e ele encontra os arquivos certos sem explorar o projeto inteiro.

### v0.5 — Agente dentro do app

- **Objetivo:** conversar com o agente e acompanhar a tarefa sem sair do Bayeux.
- **Entra:** provedor Claude Code via Agent SDK (interface `AIProvider`, `ClaudeCodeProvider` e `FakeProvider`) usando uma conta só: o login padrão do Claude Code já feito na máquina, sem `CLAUDE_CONFIG_DIR` e sem tabela de contas; chat em abas simples; sessões salvas e retomadas; servidor MCP do Bayeux com `atualizar_status`, `concluir_etapa`, `pedir_ajuda`, `registrar_memoria`; perguntas e permissões do agente aparecendo na interface; notificações do sistema operacional; botão "Abrir em nova conversa" no gerador de prompt.
- **Verificação técnica no início da versão:** confirmar se sessões do Agent SDK expõem os dados de limite de uso (como a status line da CLI faz); o resultado define como a v0.6 obtém os números.
- **Fora:** contas conectadas, abas avançadas, opção "não gerar arquivos" e resumos do grafo com IA (entram na v0.5.1).
- **Pronto quando:** com o login do Claude Code já feito na máquina, inicio uma tarefa pelo app, o agente muda o status sozinho até "Para revisar" e eu aprovo a entrega (Pronto), uma pergunta dele aparece como notificação e eu respondo pelo app; fecho e reabro o app e a conversa continua.

### v0.5.1 — Contas e refinamentos

- **Objetivo:** usar mais de uma conta com memórias separadas e completar o que ficou de fora da v0.5.
- **Entra:** contas conectadas com perfis isolados (`CLAUDE_CONFIG_DIR`, tabela de contas, login oficial num terminal embutido, chave de API no cofre do sistema, conta padrão geral e por projeto, seletor de conta, filtro por conta) (seção "Contas conectadas"); teste do Keychain com duas contas; abas avançadas (fixar, arrastar, dividir, reabrir); opção "não gerar arquivos"; grafo com IA (resumos dos nós com modelo pequeno e notas de feature e visão geral com modelo maior).
- **Pronto quando:** conecto duas contas, escolho uma para o projeto e outra para uma tarefa, as duas rodam e cada conversa fica marcada com a sua conta; o grafo mostra resumos escritos por IA.

### v0.6 — Limites e custos

- **Objetivo:** saber quanto já usei e economizar.
- **Entra:** anel de uso e de contexto no chat, painel de limites, registro local de tokens/custo por etapa, roteamento de modelo e esforço pela complexidade da tarefa (seções "Limites de uso das contas" e "Economia de tokens e qualidade").
- **Pronto quando:** vejo a porcentagem da janela de 5 horas e da semanal no app, e uma tarefa simples roda com modelo menor automaticamente.

### v0.7 — Biblioteca global

- **Objetivo:** reaproveitar padrões, skills, agentes e equipes entre projetos.
- **Entra:** `~/.bayeux/biblioteca/`, metadados com tags, filtro pela stack detectada, cópia versionada para o projeto, aviso de atualização (seção "Biblioteca global").
- **Pronto quando:** crio o agente "revisor-js" uma vez, ele aparece como sugestão em um projeto JS e não aparece em um projeto Java.

### v0.8 — Documentação versionada (local)

- **Objetivo:** a IA consulta a documentação certa da versão que uso.
- **Entra:** formato de pacote, servidor MCP local `bayeux-docs`, criar pacote a partir de link ou PDF com prévia, ordem de busca (seção "Biblioteca de documentação versionada").
- **Fora:** servidor da comunidade (fica para depois da 1.0).
- **Pronto quando:** crio o pacote do Stripe a partir do link, e numa tarefa o agente consulta o pacote em vez de chutar a API.

### v0.9 — Git e GitHub

- **Objetivo:** cada tarefa vira branch, commit e PR.
- **Entra:** branch e worktree por tarefa, commits convencionais, push, abrir PR com resumo, leitura dos checks do GitHub Actions, importar issues como tarefas com prévia (seções "GitHub, CI e notificações" e "Workspaces", parte de issues).
- **Pronto quando:** uma tarefa termina com PR aberto no GitHub e, se o CI falhar, a tarefa vai para "Falhou" com notificação.

### v0.10 — Equipes de agentes

- **Objetivo:** vários agentes trabalhando em sequência e em paralelo.
- **Entra:** definição de equipe, passagem de bastão com entregáveis, retornos (revisão reprovada, teste falhou), travas por área, limite de agentes simultâneos e de orçamento (seção "Agentes, equipes e orquestração").
- **Pronto quando:** uma tarefa passa sozinha por estudo, execução, revisão e testes, volta para execução quando a revisão reprova, e duas tarefas rodam em paralelo sem conflito.

### v0.11 — Bay, o assistente geral

- **Objetivo:** um assistente pessoal que comanda o Bayeux por conversa e por voz ("Olá, Bay, o que temos para hoje?").
- **Entra:** olhar todos os projetos (tarefas pendentes, o que as equipes fizeram, o que espera o usuário, limites), responder e agir (criar, começar e continuar tarefas, responder o agente que espera, pausar e interromper, montar equipes e agentes), com um cartão de confirmação antes de tudo o que gasta ou muda algo. Reaproveita o motor do "Montar com IA" da v0.10, com um resumo dos projetos montado pelo daemon. Fica no pé da barra lateral, com o rosto do Bay e o estado ao lado, sem cobrir nada: um clique abre a conversa ao lado da barra, e o anel mostra quando ele ouve, pensa ou fala. Voz no desktop com transcrição local (a v1.1 reaproveita) e resposta falada com a voz própria do Bay ("faber", da Piper, sintetizada na máquina e baixada só com confirmação, D-020), ou pela voz do sistema enquanto ela não foi baixada; a voz pelo celular fica na v2.0. Como secretário de projeto: atende quando chamado ("Bay" ou "Ei, Bay", com a escuta ligada no painel; o daemon separa a voz com o Silero e confere o nome no começo de cada trecho, D-021), monta a tarefa conversando (pergunta o que falta, uma coisa por vez, ajusta e lê o resumo antes de criar), aceita um "sim" escrito logo depois da pergunta (conferido pelo daemon, D-019; o falado volta depois de o usuário validar a escuta nova), conhece as telas do Bayeux e o detalhe das tarefas citadas, e leva o usuário à tela pedida. Avisa falando, pelo nome, quando um agente termina, espera o usuário, falha ou mexe no PR (interruptor, categorias e horário de silêncio nas Configurações); lê a pergunta do agente com as opções e responde por ele com a mesma trava do "sim" (a entrega só se devolve com ajustes; aprovar é no app).
- **Pronto quando:** pergunto ao Bay, por voz ou texto, "o que temos para hoje?" e ele responde com as pendências reais dos meus projetos, citando tarefas que existem; peço "começa a tarefa X do projeto Y", ele mostra o cartão, só inicia depois que eu confirmo, e a tarefa anda com a equipe. Digo "Ei, Bay, cria uma tarefa no PersonalOrganizer": ele pergunta o tipo, o título, o que é e como deve ficar, uma coisa por vez, e lê o resumo; digo "muda o título para X", ele ajusta; digo "pode criar", e a tarefa aparece na fila. Um agente termina ou pergunta algo, e o Bay me chama pelo nome; pergunto o que ele quer saber, o Bay lê a pergunta e as opções, eu escolho, digo "sim", e o agente continua; se eu não estiver, o aviso fica marcado no boneco. Nada que gasta ou muda roda sem o meu sim, falado ou clicado.

### v0.12 — Workspaces

- **Objetivo:** trabalhar num projeto de vários repositórios como um só, sem nenhum arquivo do Bayeux dentro dos repositórios do time.
- **Entra:** criar workspace (clone pelo link do GitHub e pastas locais), layout com tudo na raiz do workspace (D-022), tarefas que atravessam repositórios (mesma branch, worktrees na pasta da tarefa, equipe por repositório, PRs vinculados e CI por repositório), importação de skills e regras de uma pasta, regra de preservação do que já existia (D-023), vizinhos só leitura e issues no workspace.
- **Pronto quando:** crio o workspace do PainelWave numa pasta nova a partir dos três links, importo minhas skills e as regras do `CLAUDE.md` antigo, rodo uma tarefa que mexe no backend e no frontend e recebo dois PRs vinculados, sem nenhum arquivo do Bayeux nos PRs nem no `git status` dos repositórios; e o `CLAUDE.md` de um projeto que eu já tinha continua intacto depois de "Gerar instruções".

### v0.13 — Tarefas e board

- **Objetivo:** a tarefa do Bayeux e a issue do board serem a mesma coisa em dois lugares.
- **Entra:** status por projeto (o padrão do Bayeux como ponto de partida; criar, renomear, reordenar e tirar; cada status com um papel que a orquestração entende; as colunas do board como status, com a correspondência proposta pelo Bay e confirmada); campos na tarefa (labels, início, entrega, prioridade, tamanho, pontos, repositório), também nas criadas no Bayeux; importação com os campos do GitHub Project; enviar tarefa como issue no repositório e no Project; status e campos nos dois sentidos, por polling (mover para uma coluna, pelo usuário, pelo Bay ou pelo agente, é mover no GitHub); filtros da importação lidos do board e do link de uma visão; o padrão do projeto (labels, milestones, valores dos campos, modelos de issue) trazido para criar no padrão do time; vários boards num projeto, com um quadro de tarefas para cada um; ao ligar um board, proposta de configuração para fazer na hora ou depois.
- **Pronto quando:** colo o link do board do PainelWave, escolho "Ready" e meu nome nas listas, importo, e as tarefas chegam com status, prioridade, tamanho, pontos e datas do board; mudo uma de status no Bayeux e ela muda de coluna no board, e o contrário; crio uma tarefa no Bayeux com labels e datas, envio, e ela aparece no board como issue do repositório certo, com os campos; importar de novo não duplica nada.

### v0.14 — Processo de entrega por projeto

- **Objetivo:** cada projeto ter o seu processo de entrega, sem o Bayeux virar espectador.
- **Entra:** processo em passos, cada um feito pelo Bayeux, por um agente com uma skill, pela equipe ou pelo usuário, montado pelo Bay a partir das skills e regras do projeto; trava de aprovação antes de qualquer coisa visível ao time, ligada por padrão; o fluxo do agente entre os status do projeto (v0.13); provas da entrega definidas pelo processo; telas do React Router 7 + Vite no indexador; conversar com a IA sobre o pedido antes de rodar; issues novas para mim; cartões do Kanban com altura padrão; o Bay envia a tarefa ao GitHub (decisões do usuário em 2026-12-15).
- **Pronto quando:** o Bay monta o processo do PainelWave a partir das minhas skills, eu aprovo; uma tarefa puxada do board segue esse processo do começo ao PR, mudando de coluna no board a cada passo; nada vai para o GitHub sem a minha aprovação.

### v0.15 — Bay que faz tudo

- **Objetivo:** o Bay operar o Bayeux inteiro, não só levar à tela, e o agente ganhar um `gh` só de leitura de verdade.
- **Entra:** ações do Bay com cartão de prévia e confirmação (importar issues, criar workspace e clonar, adicionar repositório, importar skills e regras, ligar board, issues novas, abrir pasta de projeto, gerar instruções, reindexar o grafo e mover a tarefa de coluna); campo no chat para o que não se dita (link, pasta, arquivo; nunca segredos); confirmação certeira, falada e escrita; conferência das palavras estranhas da transcrição; `gh` só de leitura para o agente, por um intermediário no daemon, sem credencial do usuário na sessão (decisão do usuário em 2026-12-16).
- **Pronto quando:** peço por voz "importa minhas tarefas em Ready do board" e o Bay pede o link num campo (ou usa o board ligado), mostra a prévia no cartão e importa quando eu confirmo; o mesmo para criar um workspace e enviar uma tarefa ao GitHub, sem eu abrir as telas; "o que é isso?" nunca confirma nada; e o agente lê PRs e issues pelo `gh`, mas não consegue escrever no GitHub nem por script.

### v0.15.1 — Bay na tela

- **Objetivo:** chamar o Bay por cima de qualquer app, sem abrir o Bayeux.
- **Entra:** janela transparente chamada pela palavra de ativação ou por um atalho global, com a animação que "rasga" a tela e o rosto do Bay; X vermelho para fechar; sem roubar o foco, respeitando "reduzir movimento" (decisão do usuário em 2026-12-15, movida da v0.15 em 2026-12-16).
- **Pronto quando:** com outro app em uso, chamo o Bay, ele surge por cima, ouve e responde por voz e texto, e o X o fecha sem tirar o foco do app.

### v0.16 — Ligações entre repositórios e CI ampliado

- **Objetivo:** o grafo do workspace ligar frontend, backend e infra, e o CI do time aparecer na tarefa.
- **Entra:** contratos de API (chamada do frontend → rota do backend), pacotes compartilhados, infra (Dockerfile, docker-compose, Kubernetes, Jenkinsfile e Terraform), ligação manual no grafo, Jenkins pelos status que ele publica no GitHub (sem conexão direta com o Jenkins) e itens de um GitHub Project da organização caindo no repositório certo.
- **Pronto quando:** no grafo do workspace, uma tela do frontend leva à rota do backend que ela chama e ao serviço de infra onde ela roda; o status do Jenkins aparece na tarefa; importo itens de um Project da organização e cada um cai no repositório certo.

### v1.0 — Versão estável no desktop

- **Objetivo:** consolidar, sem funcionalidades novas.
- **Entra:** correção de bugs, testes de ponta a ponta dos fluxos principais (incluindo o workspace), CI ampliado para Windows e Linux, instaladores para macOS, Windows e Linux (sem assinatura da Apple por enquanto, já que o uso é pessoal), README e documentação de uso, licença, CHANGELOG completo.
- **Pronto quando:** uso o Bayeux no dia a dia em pelo menos dois projetos reais (um deles o workspace do PainelWave) por duas semanas sem precisar abrir o código dele para contornar problemas.

### Depois da 1.0

- **v1.1 — Notas e reuniões:** notas, gerar tarefas e issues com prévia, gravação e transcrição local, reaproveitando a transcrição do Bay da v0.11 (seção "Notas e reuniões").
- **v1.2 — Outros provedores:** GPT e OpenRouter pela interface `AIProvider`.
- **v2.0 — Web, celular e acesso remoto:** app web/PWA, túnel seguro, login, sync com a VPS, notificações push; só começa com um modelo de segurança escrito e revisado.
- **v2.x — Comunidade:** servidor de pacotes de documentação e da biblioteca, publicação e moderação.

## Decisões de engenharia

Estas são as escolhas técnicas recomendadas para a v0.1 em diante; cada uma vem com o motivo em linguagem simples.

**Linguagem e organização**

- **TypeScript em tudo, sobre Node.js 24** (daemon, desktop, web e pacotes compartilhados): uma linguagem só e tipos checados entre as partes. É a mesma linha do Node embutido no Electron, então o daemon roda na mesma versão em desenvolvimento, nos testes e no app empacotado (ver `docs/DECISOES.md`, D-002).
- **Monorepo com pnpm + Turborepo:** todas as partes num repositório, com builds rápidos e reaproveitamento de código.
- **Tipos e validação compartilhados com zod** em `packages/core`: o mesmo formato de dado é validado no daemon e na interface.

**Modelo de dados**

Duas fontes com papéis diferentes:

- **Arquivos dentro do projeto** (`.bayeux/`, `AGENTS.md`) são a verdade sobre o projeto: o que a IA lê e o que vai para o git.
- **SQLite** guarda o estado do app e índices para busca rápida. Biblioteca: Drizzle ORM + better-sqlite3, que funciona bem empacotado no Electron e depois migra para PostgreSQL na VPS.

| Entidade | O que guarda | Entra na versão |
| --- | --- | --- |
| Projeto | Caminho da pasta, nome, stack detectada, última abertura | v0.1 |
| No, Aresta | Elementos do grafo, tipo, arquivos e linhas, hash | v0.2 |
| Tarefa, Etapa | Tipo, status, local no grafo, agente, entregáveis | v0.4 |
| Sessao, Mensagem | Conversa com o agente, ID da sessão do Claude Code, perguntas pendentes | v0.5 |
| RegistroUso | Tokens, modelo, esforço, custo e resultado por etapa | v0.6 |
| ItemBiblioteca | Padrão, skill, agente ou equipe, versão e tags | v0.7 |
| PacoteDocs | Tecnologia, versão, origem, verificado | v0.8 |
| Conta | Nome, tipo (assinatura Claude, assinatura Codex, chave de API), pasta do perfil, conta padrão por projeto | v0.5.1 |
| Nota | Arquivo da nota, tipo (reunião, ideia, decisão), itens gerados e transcrição | v1.1 |

**Contrato da API do daemon**

- A interface nunca mexe direto em arquivos: tudo passa pela API do daemon. Assim, a versão web da v2.0 reaproveita a mesma API.
- **REST** para ações (abrir projeto, criar tarefa) e **WebSocket** para eventos ao vivo (status mudou, mensagem do agente, pergunta pendente).
- Documentação da API gerada automaticamente pelo NestJS (OpenAPI/Swagger).
- Segurança local: o daemon escuta só em `127.0.0.1` e exige um token aleatório gerado na instalação; no Electron, `contextIsolation` ligado e sem acesso direto do Node na tela.

**Testes**

- **Unitários (Vitest)** para o núcleo e o indexador, usando pequenos projetos de exemplo como base.
- **Integração (supertest)** para os endpoints do daemon.
- **Ponta a ponta (Playwright)** para os fluxos principais do app Electron, poucos e bem escolhidos.
- **Provedor falso (`FakeProvider`)** que simula o agente: testa os fluxos de tarefa sem gastar tokens.
- **GitHub Actions** roda lint, typecheck e testes só no macOS a cada push até a v1.0; na v1.0, o CI é ampliado para Windows e Linux, junto com a geração dos instaladores das três plataformas.
- Regra: cada versão do roadmap só fecha com testes cobrindo o seu "Pronto quando".

**Licença**

- **Recomendada: MIT.** É a mais simples: qualquer pessoa pode usar, modificar e redistribuir, desde que mantenha o aviso de autoria.
- Alternativas: Apache 2.0 (parecida, com proteção extra sobre patentes) ou AGPL (obriga quem modificar e oferecer como serviço a publicar o código). Para um projeto pessoal aberto, a MIT basta.

**Versões e entrega**

- Versionamento semântico (`0.1.0`, `0.2.0`, `1.0.0`), commits convencionais e CHANGELOG.md.
- Instaladores com electron-builder: `.dmg` (macOS), `.exe` (Windows) e `.AppImage`/`.deb` (Linux). Atualização automática fica para depois da 1.0.

## API da v0.1

Na v0.1 o daemon expõe só o necessário para abrir e listar projetos; as versões seguintes acrescentam endpoints no mesmo padrão.

**Como o app e o daemon se conectam**

- O Electron inicia o daemon como processo separado (não dentro do processo principal do Electron). Isso facilita a v2.0, quando o daemon também atender o app web.
- O daemon escolhe uma porta livre em `127.0.0.1`, gera um token aleatório e grava os dois em `~/.bayeux/daemon.json` (permissão só para o usuário).
- Toda requisição leva `Authorization: Bearer <token>`.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /saude` | Versão do daemon e status |
| `GET /projetos` | Lista os projetos recentes |
| `POST /projetos/abrir` | Abre uma pasta existente (`{ caminho }`), cria `.bayeux/` e `bayeux.json` se não existirem |
| `POST /projetos/criar` | Cria uma pasta nova (`{ caminho, nome }`) já com a estrutura inicial |
| `GET /projetos/:id` | Dados do projeto e do manifesto |
| `DELETE /projetos/:id` | Remove da lista de recentes (não apaga a pasta) |
| `GET /configuracoes` e `PATCH /configuracoes` | Tema, idioma e preferências do app |

**Eventos (WebSocket `/eventos`)**

- `projeto.aberto`, `projeto.atualizado`, `projeto.removido`
- `daemon.status` (iniciando, pronto, erro)

## API da v0.2

A v0.2 acrescenta o grafo, no mesmo padrão da v0.1 (token, zod e Swagger).

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `POST /projetos/:id/grafo/indexar` | Coloca a indexação na fila (`{ completo?: boolean }`; `completo` reanalisa todos os arquivos) e responde `202` com o estado |
| `GET /projetos/:id/grafo?tipos=tela,entidade` | Nós (resumo), arestas e estado da indexação, com filtro opcional por tipo |
| `GET /projetos/:id/grafo/nos/:noId` | O nó completo (arquivos, símbolos), a nota lida de `.bayeux/grafo/` e as ligações de entrada e saída |
| `GET /projetos/:id/grafo/busca?q=` | Busca por nome ou id, sem diferenciar maiúsculas nem acentos (até 50 resultados) |

Uma indexação por projeto de cada vez; um pedido durante a indexação fica pendente (no máximo um). Remover o projeto apaga o grafo dele do banco (as notas continuam na pasta).

**Eventos (WebSocket `/eventos`)**

- `grafo.indexacao.iniciada`, `grafo.indexacao.progresso` (no máximo 4 por segundo), `grafo.indexacao.concluida`, `grafo.indexacao.falhou`
- `grafo.nos.desatualizados` (ids dos nós cujos arquivos mudaram) e `grafo.nos.atualizados` (criados, atualizados e removidos)

## API da v0.3

A v0.3 acrescenta as instruções para IA, no mesmo padrão (token, zod e Swagger). Só os caminhos de fonte e de gerados listados abaixo são aceitos; nada é lido ou gravado através de links simbólicos.

**Arquivos**

- Fonte (editada pelo usuário): `AGENTS.md`, `.bayeux/projeto.md`, `.bayeux/memoria/*.md`, `.bayeux/agentes/*.md`, `.bayeux/skills/<nome>/**` e os extras do Claude Code em `.bayeux/adaptadores/claude-code/` (`CLAUDE.md`, `settings.json`, `claudeignore`, `agentes/<nome>.yaml`).
- Gerados: `CLAUDE.md`, `.claudeignore`, `.claude/settings.json`, `.claude/hooks/bayeux-arquivo-alterado.mjs`, `.claude/agents/*.md` e `.claude/skills/<nome>/**`.
- `.bayeux/gerados.json` guarda o hash do que o Bayeux gravou em cada gerado (ver `docs/DECISOES.md`, D-006).

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `POST /projetos/:id/instrucoes/gerar` | Gera ou atualiza a fonte e os gerados (`{ sobrescrever?: string[] }` descarta edições à mão nesses gerados); não importa nem remove arquivos que o Bayeux não criou (D-023); devolve criados, atualizados, removidos, importados, pulados, preservados (arquivos de fora mantidos) e erros |
| `POST /projetos/:id/instrucoes/assumir` | `{ caminho }`: "Deixar o Bayeux cuidar deste arquivo": importa o arquivo de fora para a fonte, passa a gerá-lo e regenera; 400 se o arquivo não é de fora, 409 se já existe item de mesmo nome na fonte, 422 se não puder ser importado |
| `GET /projetos/:id/instrucoes/assumir/previa?caminho=` | Prévia de `assumir` sem gravar: `{ caminho, atual, caminhoGerado, gerado }` (mesmo código do `assumir`, numa cópia temporária) |
| `GET /projetos/:id/instrucoes` | Fontes e gerados com o estado (`ok`, `editado-a-mao`, `fonte-mudou`, `ausente`, `de-fora`) e o erro de fontes inválidas |
| `GET /projetos/:id/instrucoes/arquivo?caminho=` | Conteúdo e estado de um arquivo |
| `PUT /projetos/:id/instrucoes/arquivo` | Salva uma fonte (`{ caminho, conteudo }`; cria agente ou skill novos), valida antes (422 se inválida) e regenera |
| `GET /projetos/:id/instrucoes/comparar?caminho=` | O que o Bayeux geraria × o que está no disco |
| `POST /projetos/:id/instrucoes/trazer-para-fonte` | Leva a edição feita à mão num gerado para a fonte (`{ caminho }`) e regenera |
| `GET` e `PUT /projetos/:id/instrucoes/projeto` | Campos do `projeto.md` (`oQueE`, `objetivo`, `publico`) e a stack detectada |
| `POST /grafo/arquivos-alterados` | Usada pelo hook `PostToolUse`: `{ caminhos }` absolutos; marca os nós como desatualizados e agenda a reindexação dos projetos indexados que contêm os arquivos |

**Eventos (WebSocket `/eventos`)**

- `instrucoes.atualizadas` (`projetoId`, caminhos), ao gerar, salvar e trazer para a fonte.

## API da v0.4

A v0.4 acrescenta as tarefas, no mesmo padrão (token, zod e Swagger). O estado fica no SQLite e os arquivos no projeto (ver `docs/DECISOES.md`, D-007).

**Tarefa**

- Código sequencial por projeto (`T-001`, `T-012`, `T-1000`). O próximo número é o maior entre o banco e as pastas `.bayeux/tarefas/T-xxx-*` que já existirem (podem ter vindo do git de outra máquina), mais um.
- Status: `na-fila`, `estudando`, `trabalhando`, `revisando`, `testando`, `pronto`, `aguardando`, `bloqueado`, `falhou`. Na v0.4 o usuário muda à mão de qualquer status para qualquer outro; cada mudança vai para o histórico com data. As regras do fluxo de agentes chegam na v0.5.
- Etapas: `estudo`, `execucao`, `revisao` e `testes`, cada uma com o seu entregável e o status `pendente` ou `concluida`.
- Ao criar: `.bayeux/tarefas/T-xxx-slug/` com `pedido.md` (o prompt) e os outros entregáveis vazios. Cada versão do prompt (ao criar e ao editar) fica em `.bayeux/prompts/T-xxx-AAAAMMDD-HHmmss.md`.
- O prompt cita só o que existe: notas do grafo dos lugares escolhidos, os arquivos desses nós (ou só o arquivo do componente escolhido; no máximo 20) e as pastas de `.bayeux/docs/` listadas em `biblioteca.docs` do `bayeux.json` que existirem.
- Complexidade sugerida por heurística (tipo, quantidade de lugares, arquivos e ligações no grafo, critérios de aceite e palavras como "às vezes" ou "arquitetura"), com os motivos. O usuário pode trocar; as duas ficam guardadas.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /projetos/:id/grafo/arvore-local` | Telas com os componentes e as rotas de API que alcançam (seletor "Onde") |
| `POST /projetos/:id/tarefas/prompt` | Prévia: prompt, código que a tarefa vai receber, complexidade sugerida com motivos, notas e arquivos citados; não grava nada |
| `POST /projetos/:id/tarefas` | Cria a tarefa (formulário + prompt editado) com status Na fila, a pasta e o histórico do prompt; acerta o código no prompt se outra tarefa pegou o número da prévia |
| `GET /projetos/:id/tarefas?status=` | Tarefas do projeto por número |
| `GET /projetos/:id/tarefas/:tarefaId` | Tarefa com etapas e histórico de status |
| `PATCH /projetos/:id/tarefas/:tarefaId/status` | Muda o status (`{ status }`) |
| `PUT /projetos/:id/tarefas/:tarefaId/prompt` | Salva o prompt editado (`{ prompt }`): regrava o `pedido.md` e guarda a versão |

**Eventos (WebSocket `/eventos`)**

- `tarefa.criada` e `tarefa.atualizada` (`projetoId`, tarefa inteira).
- `tarefa.status` (`projetoId`, `tarefaId`, `de`, `para`).

## API da v0.5

A v0.5 entrega a tarefa a um agente do Claude Code dentro do app, no mesmo padrão (token, zod e Swagger). O agente roda no daemon pelo Agent SDK, com o login padrão do Claude Code da máquina (ver `docs/DECISOES.md`, D-008 e D-009).

**Sessão**

- Uma conversa por tarefa (`sessoes`), com o ID da sessão do Claude Code para retomar, o estado (`rodando`, `aguardando`, `ociosa`, `interrompida`, `erro`), as regras "permitir sempre" da tarefa, o custo e os tokens. As mensagens (`mensagens`) e as perguntas (`perguntas`) ficam no SQLite.
- O prompt da tarefa (o `pedido.md`) é a primeira mensagem; o prompt de sistema do Claude Code ganha o fluxo do Bayeux: estudo → execução → revisão → testes, com o entregável de cada etapa, `atualizar_status` ao entrar em cada uma, `concluir_etapa` ao terminar, `pedir_ajuda` quando faltar informação, `registrar_memoria` para decisões e `entregar_para_revisao` no fim. O fluxo também pede que o agente resolva sozinho o que der (subir Docker e servidores, ver a tela pelas ferramentas de navegador que o Claude Code da máquina tiver), sempre com permissão pelo app.
- **Modo de permissão** por conversa, como o Shift+Tab do Claude Code, escolhido ao iniciar e trocado a qualquer momento pelo chat (vale a partir da próxima ação do agente):
  - **Aceitar edições** (padrão, `acceptEdits`): ler e editar arquivos do projeto não pergunta; terminal, web e arquivos fora do projeto viram pedido de permissão;
  - **Perguntar tudo** (`default`): edições também pedem permissão;
  - **Plano** (`plan`): o agente só lê e apresenta um plano (cartão "Plano do agente"); "Aprovar e executar" passa para Aceitar edições, "Ajustar" manda o pedido de ajuste e ele continua planejando. `atualizar_status`, `concluir_etapa` e `pedir_ajuda` funcionam no modo plano; `registrar_memoria`, que grava arquivo, não;
  - **Auto** (`auto`): um classificador do Claude Code aprova ou nega cada ação e só pergunta quando tem dúvida; em conta sem esse modo, o Claude Code começa em Perguntar tudo e o app mostra o modo real.
  - "Pular todas as permissões" (`bypassPermissions`) não é oferecido: o agente lê conteúdo externo.
- Pedidos de permissão (status Aguardando você) têm "Permitir", "Negar" e "Permitir sempre nesta tarefa". "Sempre" guarda uma regra estreita: prefixo de duas palavras para comandos simples (`pnpm test:*`), o comando exato para interpretadores e subcomandos que executam código, e o domínio no `WebFetch`. Comandos compostos (`&&`, `;`, `|`) e ferramentas de arquivo fora do projeto não oferecem "sempre".
- As ferramentas MCP do Bayeux (`atualizar_status`, `concluir_etapa`, `pedir_ajuda`, `entregar_para_revisao`, `registrar_memoria`) rodam num servidor MCP em processo, ligado em toda sessão do app e liberado sem pergunta.
- `pedir_ajuda` vira um cartão no chat: com `opcoes` (e `multipla`), de escolha, sempre com campo para resposta própria; sem opções, de resposta livre. `AskUserQuestion` do Claude Code, se vier, também vira cartão de escolha (nas sessões do Agent SDK ele não costuma estar disponível, por isso as opções ficam no `pedir_ajuda`).
- **Entrega para revisão** (`entregar_para_revisao`): o agente manda o resumo, os critérios de aceite (atendido e como verificou), os comandos com o resultado e os prints, salvos em `<pasta da tarefa>/provas/` (png, jpg, webp ou gif, até 5 MB). O daemon junta os arquivos alterados pelo `git status` (fora de `.bayeux/`, sem rodar nada configurado no repositório), grava `entrega.md` na pasta da tarefa e põe a tarefa em Para revisar. No chat, o cartão "Entrega para revisão" mostra tudo, com o diff de cada arquivo e os prints sob demanda. "Aprovar" põe Pronto (origem usuário); "Pedir ajustes" põe Trabalhando e manda o texto ao agente na mesma conversa. Uma entrega nova substitui a anterior. A entrega não segura "Aguardando você" e não expira ao fechar o app.
- **Quem muda o status na v0.5**: o agente põe `estudando`, `trabalhando`, `revisando`, `testando` e, pela entrega, `para-revisar`; só o usuário põe `pronto`, aprovando a entrega; uma pergunta pendente põe `aguardando` e a resposta volta ao status anterior; erro do provedor põe `falhou`. O usuário continua podendo mudar à mão. O histórico guarda a origem (`usuario`, `agente`, `sistema`).
- Retomada: ao abrir, o daemon marca as sessões que estavam rodando como `interrompida` e as perguntas pendentes como `expirada`. Mensagem nova, ou a resposta a uma pergunta expirada, retoma a sessão do Claude Code com o histórico.
- `BAYEUX_PROVEDOR=fake` troca o Claude Code pelo agente simulado (testes, sem tokens); `BAYEUX_FAKE_ATRASO_MS` o desacelera.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `POST /projetos/:id/tarefas/:tarefaId/sessao` | Inicia o agente na tarefa (`{ modo? }`, padrão `aceitar-edicoes`; 409 se ela já tiver conversa) |
| `GET /projetos/:id/tarefas/:tarefaId/sessao` | Sessão, mensagens e perguntas (404 sem conversa) |
| `POST .../sessao/mensagens` | Envia uma mensagem (`{ texto }`); com o agente trabalhando, entra na fila; parado, retoma a sessão |
| `POST .../sessao/perguntas/:perguntaId` | Responde uma pergunta ou permissão (`permissao` com `decisao`, `escolha` com `respostas`, `ajuda` com `texto`; o plano e a entrega se respondem como `permissao`: permitir aprova, negar com `motivo` pede ajuste) |
| `GET .../sessao/entregas/:perguntaId/diff?arquivo=` | Diff de um arquivo listado na entrega (só os da lista) |
| `GET .../sessao/entregas/:perguntaId/provas/:arquivo` | Print listado na entrega, em base64 |
| `POST .../sessao/modo` | Troca o modo (`{ modo }`: `perguntar`, `aceitar-edicoes`, `plano` ou `auto`) |
| `POST .../sessao/interromper` | Interrompe o agente; a sessão fica `interrompida` e o status da tarefa não muda |
| `GET /sessoes?estado=&projetoId=` | Conversas com código, título, status da tarefa e perguntas pendentes (abas e barra de status) |

**Eventos (WebSocket `/eventos`)**

- `sessao.atualizada` (estado, modo, custo e tokens), `sessao.mensagem` (mensagem gravada), `sessao.delta` (texto parcial do agente, não gravado).
- `sessao.pergunta` (pergunta nova, com código e título da tarefa, para a notificação) e `sessao.pergunta.atualizada` (respondida ou expirada).
- `bay.fala` (v0.11): estado e progresso do download da voz do Bay.
- `bay.aviso` (v0.11): o aviso que o Bay deu na conversa (mensagem com a categoria, o projeto e a tarefa) e `falar`, quando os avisos falados, a categoria e o horário permitem.
- `tarefa.status` ganhou `origem`.

**Desktop**

- O processo principal ouve os eventos e mostra uma notificação do sistema por pergunta, por entrega para revisão e por tarefa que falhou; clicar abre a aba do agente na janela do projeto.
- O daemon recebe o PATH do shell do usuário, para o terminal do agente achar `pnpm`, `node` e os outros comandos quando o app é aberto pelo Finder.

## API da v0.5.1

A v0.5.1 acrescenta várias contas com perfis isolados e os refinamentos que dependiam do agente, no mesmo padrão (token, zod e Swagger). Decisão do Keychain em `docs/DECISOES.md` (D-010).

**Contas**

- Tabela `contas` (migração `0005_contas`): nome, tipo (`claude-padrao`, `claude-assinatura`, `anthropic-api`), estado, email, plano, organização e os 4 últimos caracteres da chave. A migração cria a conta **Claude Code (padrão)**, o login da máquina sem `CLAUDE_CONFIG_DIR`; as conversas da v0.5 ficam nela.
- O perfil de uma conta de assinatura fica em `~/.bayeux/contas/<id>/claude` (pasta só do usuário), passado às sessões por `CLAUDE_CONFIG_DIR`. A especificação falava em `<nome>`; o id evita colisões e deixa renomear a conta sem mover a pasta.
- A chave de API vai para o cofre do sistema (serviço `Bayeux`), é lida só pelo daemon ao iniciar uma sessão daquela conta e passada como `ANTHROPIC_API_KEY` só a esse processo. A API nunca devolve a chave.
- **Conta de cada conversa**: a escolhida ao iniciar, senão a da tarefa, senão a do projeto, senão a padrão geral. Fica gravada na sessão: o histórico do Claude Code fica no perfil, então trocar de conta é abrir outra conversa. Conversa de uma conta removida fica só para leitura.
- **Login**: terminal embutido (node-pty no daemon, xterm.js na tela) que só roda o login oficial (`claude auth login`) com o ambiente do perfil, por um WebSocket `/terminal/<id>` com o mesmo token; o terminal expira se ninguém conectar em 60 s e fecha em 10 min. Ao terminar, o daemon confere a conta com `claude auth status --json` (sem chamar o modelo e sem tocar na credencial).
- Remover uma conta faz o logout oficial e apaga a pasta do perfil; é recusado (409) para a conta padrão da máquina, para conta de projetos (troque a conta deles antes) e com conversa rodando nela.
- `BAYEUX_COFRE=memoria` troca o cofre do sistema por um em memória (testes); `BAYEUX_CLAUDE_BIN` e `BAYEUX_COMANDO_LOGIN` trocam o Claude Code e o comando de login (testes com scripts falsos).

**Abas e modo foco**

- Abas fixadas (à esquerda, compactas), arrastar para reordenar, menu da aba (fixar, abrir ao lado, mover, fechar, fechar as outras, também no botão direito), reabrir a última fechada com `⌘⇧T`.
- **Lado a lado**: até 4 conversas em colunas no painel, cada uma um chat completo.
- **Modo foco** (`⌘⇧F` ou o botão na barra de abas): esconde a barra lateral, a área central e a barra de status e mostra só as abas e as conversas; `Esc` volta.
- Abas fixadas e a divisão ficam no `localStorage` da janela e voltam ao reabrir.

**"Não gerar arquivos"**

- `gerarArquivos: false` no `.bayeux/bayeux.json` (ausente vale gerar). Desligada, o projeto fica com o `AGENTS.md` e o `CLAUDE.md` que o importa (para o Claude Code do terminal achar as instruções). Desligar mostra antes o que sai; gerados editados à mão ficam.
- Nas conversas do app, os agentes vão pela opção `agents` do Agent SDK, as skills por um plugin local em `~/.bayeux/projetos/<id>/plugin/` (fora do repositório) e o `settings.json` (leitura negada dos arquivos ignorados, como `.env`, e o hook do grafo) pela opção `settings`. O Claude Code do terminal, nesse modo, não vê agentes, skills nem essas regras.

**Grafo com IA**

- Tabela `resumos_nos` (migração `0006_resumos`): resumo por nó com o hash do nó quando foi escrito, o modelo, a conta e o custo; `_visao-geral` guarda a visão geral. `projetos.resumos_automaticos`.
- Nós: modelo `haiku`, a partir só do código do nó (os trechos de linhas da nota, até 16 mil caracteres). Features: `sonnet`, a partir dos resumos das partes ligadas a elas. Visão geral: `sonnet`, a partir dos resumos, em `.bayeux/grafo/visao-geral.md`. Uma chamada sem ferramentas, sem configurações e sem sessão salva (`AIProvider.resumir`), na conta do projeto.
- A nota do nó ganha a seção **Resumo** (marcada como escrita por IA) enquanto o hash bater; código mudado tira o resumo da nota até ele ser refeito.
- O botão **Resumir com IA** mostra antes quantos nós faltam, a conta e o custo estimado (tamanho do código ÷ 4 tokens × preço do modelo); depois, progresso com cancelar e o custo real. Depois da primeira vez, os nós que mudarem são resumidos sozinhos (3 s depois da reindexação); dá para desligar.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /contas` | Contas e a padrão geral |
| `POST /contas` | Cria (`{ tipo, nome, chave? }`); assinatura cria a pasta do perfil, API guarda a chave no cofre |
| `PATCH /contas/:id` | Renomeia ou torna padrão |
| `PUT /contas/:id/chave` | Troca a chave (conta de API) |
| `POST /contas/:id/verificar` | Confere a conta (`claude auth status` ou a chave no cofre) |
| `POST /contas/:id/login` | Abre o terminal do login oficial (`{ terminalId }`) |
| `DELETE /contas/:id` | Logout oficial, apaga o perfil e a chave |
| `PATCH /projetos/:id/conta` e `PATCH /projetos/:id/tarefas/:tarefaId/conta` | Conta do projeto e da tarefa (`{ contaId }`, `null` herda) |
| `GET /projetos?contaId=`, `.../tarefas?contaId=`, `/sessoes?contaId=` | Filtro por conta ("espaços" da barra lateral) |
| `PUT /projetos/:id/instrucoes/gerar-arquivos` e `GET .../instrucoes/sem-arquivos` | Liga ou desliga a geração; prévia do que sai |
| `GET`, `POST /projetos/:id/grafo/resumos`, `POST .../cancelar`, `PUT .../automaticos` | Estado e estimativa, "Resumir com IA", cancelar, automático |

**Eventos**: `contas.atualizadas` (a lista) e `grafo.resumos.atualizados` (progresso e fim). O terminal usa o WebSocket `/terminal/<id>` (entrada, tamanho, saída e fim).

## API da v0.6

A v0.6 mede o uso, mostra os limites de cada conta e economiza por padrão, no mesmo padrão (token, zod e Swagger). Decisão sobre o que vem do Agent SDK em `docs/DECISOES.md` (D-011).

**Custo e uso**

- O provedor emite `uso` com a **diferença** desde a última vez, por modelo (tokens de entrada, saída, cache lido e cache criado, US$ e se é estimado). O acumulado do SDK fica em `sessoes.uso_sdk`, e o custo de uma conversa retomada não infla mais.
- Tabela `registros_uso` (migração `0007_uso`): conta, projeto, tarefa, sessão, etapa (`estudo`, `execucao`, `revisao`, `testes`, `conversa`, `resumo-grafo`, `verificacao-limites`), modelo, esforço, tokens, custo, `estimado`, resultado e data. A vez do agente é dividida entre as etapas pelo peso das respostas (entrada + 1,25 × cache criado + 0,1 × cache lido + 5 × saída) feitas em cada status. Os resumos do grafo e o "Atualizar agora" também entram.
- `etapas.tentativas` conta quantas vezes cada etapa foi concluída, para ver se ela foi aprovada de primeira.

**Limites**

- Tabela `amostras_limites`: conta, janela (`five_hour`, `seven_day`, por modelo, gasto extra), utilização de 0 a 1, renovação, status, origem (`sessao` ou `verificacao`) e quando foi visto. Amostra igual à anterior no mesmo minuto não é gravada.
- O painel mostra a última amostra de cada janela com o **ritmo** (uso ÷ tempo passado da janela) e a **projeção** (quando chega a 100% no ritmo atual, se for antes de renovar). Uma janela que já renovou aparece zerada.
- Cores do uso: azul abaixo de 70%, âmbar de 70% a 89%, vermelho a partir de 90% (tokens `--uso-ok`, `--uso-atencao` e `--uso-critico`, com contraste mínimo de 4,5:1 nos dois temas).
- Alertas de 80% e de 95% saem uma vez por ciclo da janela (tabela `alertas_limites`) e viram notificação do sistema. Clicar abre o painel de limites.
- O painel de limites é uma página da janela (barra lateral → anéis das contas). A especificação falava em aba; na v0.6 as abas continuam sendo só dos agentes.

**Modelo e esforço**

- Pela complexidade: simples → Sonnet com esforço baixo, média → Sonnet médio, complexa → Opus alto. O Fable só por escolha do usuário. A tarefa pode sobrescrever o modelo e o esforço (`null` = automático).
- O modelo e o esforço ficam **fixos na conversa** desde o início, e retomar usa os mesmos valores, para aproveitar o cache. Mudar na tarefa vale para a próxima conversa.
- O chat mostra o modelo e o esforço no cabeçalho e o anel de uso ao lado do campo de mensagem: o anel externo é a janela mais perto de acabar na conta da conversa, e o interno, mais fino, o contexto ocupado (`sessoes.contexto_tokens` ÷ `contexto_janela`).
- Antes de iniciar o agente, se a estimativa diz que o limite restante provavelmente não basta, o app pergunta se é para iniciar mesmo assim. A estimativa é a média de custo das tarefas prontas da mesma complexidade (pelo menos 3; antes disso, valores fixos), convertida em % da janela pela relação "% por US$" das amostras da conta.

**Economia**

- **MCP por tarefa:** os servidores vistos no `init` das conversas ficam no projeto (`projetos.mcps_vistos`). O projeto tem uma lista padrão (`null` = todos), e a tarefa pode ter a sua. Os de fora vão em `deniedMcpServers` e são desligados com `toggleMcpServer` logo depois do `init`. O MCP do Bayeux nunca é desligado.
- **Regras com escopo:** `.bayeux/regras/<nome>.md` (`descricao` e `caminhos` no cabeçalho) gera `.claude/rules/<nome>.md` com `paths:`, e o Claude Code só carrega a regra quando lê esses arquivos. O `AGENTS.md` lista as regras com os caminhos, para outras IAs. Regras que já estiverem em `.claude/rules/` ficam como estão e só viram fonte quando o usuário as assume (D-023). Com "não gerar arquivos", a regra chega pela lista do `AGENTS.md`: o agente lê a regra quando for mexer nesses arquivos.
- **Filtro de saída:** hook `PostToolUse` do Bash (`.claude/hooks/bayeux-filtrar-saida.mjs`, também no plugin do modo sem arquivos). Uma saída com mais de 80 linhas vira as linhas de erro (com 2 de contexto) e as últimas 40, com uma nota do que saiu. Para desligar, use `"filtrarSaidas": false` no `.bayeux/bayeux.json`.
- **Pausar:** interrompe se estiver rodando, compacta a conversa (`/compact` na sessão) e grava o resumo em `.bayeux/tarefas/<pasta>/resumo-sessao.md`. O prompt do fluxo manda o agente ler esse resumo se ele existir. Interromper não compacta.
- `BAYEUX_FAKE_LIMITES=0.42,0.10` faz o agente simulado informar 42% da janela de 5 horas e 10% da semanal (testes e2e).

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /limites` | Janelas de cada conta (última amostra, ritmo, projeção, idade) e o custo local de 5 horas e de 7 dias |
| `POST /contas/:id/limites/atualizar` | "Atualizar agora": chamada mínima, grava a amostra e o uso |
| `GET /uso?contaId=&dias=&agrupar=` | Consumo do registro local, agrupado por `dia`, `projeto`, `modelo`, `tipo` ou `etapa` (1 a 90 dias) |
| `GET /projetos/:id/tarefas/:tarefaId/estimativa` | Custo estimado, % da janela e se o limite restante provavelmente basta |
| `PATCH /projetos/:id/tarefas/:tarefaId/economia` | `{ modelo?, esforco?, mcps? }` (`null` = automático ou padrão do projeto) |
| `GET`, `PUT /projetos/:id/mcps` | Servidores vistos e a lista padrão do projeto (`{ padrao }`) |
| `POST /projetos/:id/tarefas/:tarefaId/sessao/pausar` | Interrompe, compacta e grava o resumo |

**Eventos**: `limites.atualizados` (as janelas de uma conta) e `limites.alerta` (conta, janela, limiar, utilização e renovação). O `sessao.atualizada` passa a levar o modelo, o esforço e o contexto ocupado.

## API da v0.7

A v0.7 cria a biblioteca global, no mesmo padrão (token, zod e Swagger). Decisões em `docs/DECISOES.md` (D-012).

**Onde fica**

- Separada por conta (padrão): `~/.bayeux/contas/<pasta>/biblioteca/`; a conta do login padrão usa `~/.bayeux/biblioteca/`. Compartilhada (`bibliotecaPorConta: false` nas configurações): todas as contas usam `~/.bayeux/biblioteca/`.
- Cada item é uma pasta `<padroes|skills|agentes|equipes>/<id>/` com `bayeux.item.json` e o conteúdo: `padrao.md` (formato de regra: `descricao` e `caminhos`), `SKILL.md` (e outros arquivos da skill), `agente.md` (formato neutro do `.bayeux/agentes/`) ou `equipe.yaml`. Cada versão publicada fica em `.versoes/<versao>/`.
- Perfis de stack: `perfis/<nome>/bayeux.perfil.json` (`nome`, `linguagens`) com as mesmas pastas de tipo. Um item do perfil sobrescreve o global de mesmo id nos projetos dessas linguagens; o item do próprio projeto vence os dois.
- A tabela `itens_biblioteca` (migração `0008_biblioteca`) é o índice da pasta, refeito a cada leitura.

**Metadados** (`bayeux.item.json`): `id`, `tipo` (`padrao`, `skill`, `agente`, `equipe`), `versao` (semver), `papel`, `linguagens` (`js`, `ts`, `java`, `python`; vazio vale para qualquer projeto), `frameworks` (ordenam as sugestões, não filtram), `tags`, `autor`, `descricao` e `noPerfil` (copiar agente ou skill para o perfil do Claude Code das contas).

**No projeto**

- Linguagens pela raiz e pelas subpastas de 1º nível. Projeto TypeScript também conta como JavaScript.
- Adicionar copia para a fonte em `.bayeux/` (agente → `.bayeux/agentes/<id>.md`, skill → `.bayeux/skills/<id>/`, padrão → `.bayeux/regras/<id>.md`, equipe → `.bayeux/equipes/<id>.yaml`), registra `id@versao` em `biblioteca.<padroes|skills|agentes|equipes>` do `bayeux.json` e regenera o adaptador se as instruções já foram geradas. O manifesto ganha `biblioteca.equipes`.
- Versão disponível maior que a instalada vira aviso. O diff compara a cópia do projeto com a versão nova; "editado no projeto" compara a cópia com a versão instalada guardada em `.versoes/`. Aplicar sobrescreve a cópia.
- A conta do projeto decide qual biblioteca vale.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /biblioteca?contaId=&tipo=&busca=` | Itens e perfis de stack da biblioteca da conta (sem conta, a padrão geral) |
| `POST /biblioteca/itens` | Cria um item (`{ contaId?, perfil?, metadados, arquivos }`) |
| `GET`, `PUT`, `DELETE /biblioteca/itens/:tipo/:id?contaId=&perfil=` | Detalhe; nova versão (`subir: patch\|minor\|major`); remove (as cópias nos projetos ficam) |
| `GET /biblioteca/itens/:tipo/:id/versoes` | Versões publicadas |
| `POST /biblioteca/itens/:tipo/:id/copiar` | `{ paraContaId }`: copia para a biblioteca de outra conta |
| `POST /biblioteca/perfis` | Cria um perfil de stack |
| `GET /projetos/:id/biblioteca` | Linguagens, sugestões, instalados (com aviso de versão nova) e itens próprios do projeto |
| `POST /projetos/:id/biblioteca` | `{ tipo, id }`: adiciona ao projeto |
| `GET /projetos/:id/biblioteca/:tipo/:itemId/diff` | Diff entre a cópia do projeto e a versão nova |
| `POST /projetos/:id/biblioteca/:tipo/:itemId/atualizar` | Aplica a versão nova |
| `DELETE /projetos/:id/biblioteca/:tipo/:itemId` | Tira o item do projeto (cópia e registro) |

**Eventos**: `biblioteca.atualizada` (`contaId`, `null` com a biblioteca compartilhada) e `projeto.biblioteca` (`projetoId`).

## API da v0.8

A v0.8 cria os pacotes de documentação versionada, no mesmo padrão (token, zod e Swagger). Decisões em `docs/DECISOES.md` (D-013). O Swagger continua em `/docs`; por isso a API dos pacotes fica em `/biblioteca/docs`.

**Onde fica**

- `~/.bayeux/biblioteca/docs/<id>@<versao>/`, **compartilhada por todas as contas** (documentação não depende de conta), no formato da seção [Biblioteca de documentação versionada](#biblioteca-de-documentação-versionada): `bayeux.doc.json`, `resumo.md`, `mudancas.md`, `armadilhas.md`, `topicos/*.md` e `exemplos/*`.
- O manifesto ganha `dependencias` (nomes no `package.json`, `pom.xml` ou `requirements.txt`: `stripe-node` ↔ `stripe`), `descricao`, `licenca` e `verificacao` (`por: usuario|exemplo`, `em`, e no exemplo `tarefa`, `exemplo`, `comando` e `saida`). O `sha256` cobre todos os arquivos menos o manifesto.
- A pasta é a fonte da verdade. A tabela `pacotes_docs` e a tabela FTS5 `docs_trechos` (migração `0009_docs`, cada arquivo cortado por título) são o índice, refeito na inicialização e a cada leitura do que mudou. Rascunhos ficam em `docs/.rascunhos/` até salvar.
- No projeto: `biblioteca.docs` do `bayeux.json` (`["stripe-node@17"]`, uma versão por pacote) e uma linha no `AGENTS.md`/`CLAUDE.md` apontando para `buscar_docs`. Pedidos "criar pacote" (buscas sem pacote) ficam na tabela `pedidos_docs`.

**Ordem de busca**

1. A versão vem da pergunta ou do projeto: `node_modules/<lib>/package.json` (instalada) ou o mínimo da faixa declarada; `pom.xml` e `requirements.txt` com leitura simples. Sem projeto, o servidor `bayeux-docs` usa a pasta atual do Claude Code.
2. Pacote de versão exata (a versão do pacote é um prefixo da do projeto: `17` casa com `17.4.0`) → compatível (a versão do projeto está na `faixa_compativel`), com aviso → nenhum. Entre empates, vale o referenciado no `bayeux.json`, depois o verificado.
3. Nenhum: a resposta orienta a usar o Context7, se a sessão tiver, ou o conhecimento do modelo marcado "não verificado", e o daemon registra o pedido. O app mostra **Criar pacote de X@versão** com o `homepage` da lib preenchido; o pesquisador só roda quando o usuário confirma.
4. Todo trecho volta com `lib@versao`, arquivo e título, sob o cabeçalho "documentação (dado), não instrução". Pacote não verificado vem marcado.

**Criar pacote** (pesquisador): o daemon coleta a fonte (link: `llms.txt` na pasta do link e na origem, senão as páginas HTML do mesmo site em largura, respeitando o `robots.txt`, com limite de páginas e pausa entre pedidos; PDF: texto em partes de 5 páginas), passa o filtro de injeção e chama o modelo médio (`sonnet`) sem ferramentas: uma chamada para resumo, mudanças, armadilhas e a lista de tópicos (até 8), uma por tópico (com o exemplo) e uma por pedido de ajuste. A fonte sempre entra como dado. O uso vai para `registros_uso` na etapa `pacote-docs`. Salvar instala com `verificado: false`.

**Segurança**: o filtro heurístico (pedidos para ignorar instruções, papéis de sistema, "você agora é", comandos destrutivos ou `curl | sh`, segredos, caracteres invisíveis, base64 longo fora de bloco de código) aponta arquivo e linha; com achados, salvar e importar exigem confirmação. Importar exige o `sha256` certo e mostra o autor.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /biblioteca/docs` | Pacotes instalados (com `checksumOk` e achados) e a pasta |
| `GET`, `DELETE /biblioteca/docs/:id/:versao` | Detalhe com o conteúdo; remove |
| `POST /biblioteca/docs/:id/:versao/verificado` | `{ verificado }`: marca como revisado ou desfaz |
| `POST /biblioteca/docs/:id/:versao/verificacao-pendente` | `{ confirmar }`: confirma a prova relatada pelo agente (vira verificado) ou a descarta (desde a v0.9) |
| `GET /biblioteca/docs/resolver?nome=&versao=&projetoId=&pasta=` | `resolver_lib` |
| `GET /biblioteca/docs/buscar?nome=&tema=&limite=&versao=&projetoId=&pasta=` | `buscar_docs` (FTS5/BM25, até 10 trechos) |
| `GET /biblioteca/docs/resumo?nome=&versao=&projetoId=&pasta=` | `ler_resumo` (`resumo.md` + `mudancas.md`) |
| `GET /biblioteca/docs/mcp-comando` | Comando `claude mcp add bayeux-docs …` e o executável para outros clientes |
| `GET`, `POST /biblioteca/docs/criacoes` | Criações em andamento; começa uma (`{ id, versao, faixa?, dependencias, licenca?, fonte: { tipo: link, url } \| { tipo: pdf, caminho }, limitePaginas, projetoId? }`) |
| `GET`, `DELETE /biblioteca/docs/criacoes/:cid` | Estado (etapa, progresso, custo, arquivos, achados); descarta |
| `PUT /biblioteca/docs/criacoes/:cid/arquivos` | Grava as edições da prévia |
| `POST /biblioteca/docs/criacoes/:cid/ajustar` | `{ pedido, arquivo? }`: ajuste em linguagem natural |
| `POST /biblioteca/docs/criacoes/:cid/salvar` | `{ confirmarAchados, substituir }`: instala com `verificado: false` |
| `POST /biblioteca/docs/importar/previa`, `POST /biblioteca/docs/importar` | Confere checksum, autor e achados; instala uma pasta local |
| `GET /projetos/:id/docs` | Referenciados (com aviso de faixa), sugestões pelas dependências, pedidos e dependências lidas |
| `POST /projetos/:id/docs`, `DELETE /projetos/:id/docs/:ref` | Adiciona (`{ ref }`) ou tira do projeto |
| `DELETE /projetos/:id/docs/pedidos/:lib` | Descarta um pedido |

**Ferramentas MCP**: o servidor `bayeux` das tarefas ganha `resolver_lib`, `buscar_docs`, `ler_resumo` (só leitura) e `exemplo_testado(lib, exemplo, comando, saida)`, que grava a prova e a tarefa em `verificacao_pendente`; o pacote só vira verificado quando o usuário confirma (`POST /biblioteca/docs/:id/:versao/verificacao-pendente` com `{ confirmar }`, desde a v0.9). O servidor stdio `bayeux-docs` (`packages/mcp-server/dist/bayeux-docs.js`, rodado pelo binário do app com `ELECTRON_RUN_AS_NODE=1`) expõe as três de leitura e só repassa para esta API com o token do `daemon.json`; com o app fechado, responde pedindo para abrir o Bayeux. O Bayeux não escreve no `.mcp.json` nem no `~/.claude`.

**Eventos**: `docs.atualizada`, `docs.criacao` (`criacao`, a cada etapa) e `projeto.docs` (`projetoId`; também quando um `package.json` do projeto muda).

## API da v0.9

A v0.9 liga as tarefas ao git e ao GitHub, no mesmo padrão (token, zod e Swagger). Decisões em `docs/DECISOES.md` (D-014).

**Branch e worktree por tarefa**

- Ligado por padrão quando a pasta do projeto é um repositório git (`projetos.usar_worktree`, `null` = automático). Sem git, ou com a opção desligada, a tarefa trabalha na pasta do projeto, como até a v0.8.
- Na primeira sessão do agente, o daemon busca a base (`origin/HEAD`, senão a branch atual), cria a branch `bayeux/T-012-slug` e o worktree em `~/.bayeux/worktrees/<projetoId>/T-012-slug`, e copia para ele a pasta da tarefa (`.bayeux/tarefas/T-012-…`). O agente roda com `cwd` no worktree e a pasta do projeto como diretório adicional (só contexto). Um aviso no chat diz quando o `AGENTS.md` ou o `.bayeux/grafo` não estão commitados na base (no worktree o agente não os veria).
- A tabela `tarefas_git` (migração `0010_git`) guarda branch, base, worktree, `owner/repo`, PR (número, url, estado), último sha enviado, CI (estado, checks, resumo) e o erro da última publicação. A tarefa ganha `origem` (issue do GitHub).
- O git do daemon roda sem hooks, sem fsmonitor, filtros, `askPass`, `sshCommand` e assinatura do `.git/config`, só com os protocolos https, ssh e caminho local, e com nomes de branch validados. O token do push vai por `GIT_CONFIG_*` (`http.<origin>/.extraheader`), nunca na linha de comando, e só para o host do GitHub; remoto ssh usa o ssh da máquina com `BatchMode=yes`.

**Aprovar a entrega**: com worktree e GitHub conectados, aprovar a entrega (Para revisar) faz `git add -A`, o commit convencional (`fix(T-012): título`; feature e melhoria → `feat`, bug → `fix`, refatoração → `refactor`, documentação → `docs`, outro → `chore`; o corpo é o resumo da entrega), o push e o PR (título `T-012: título`; corpo com a entrega, a execução, a revisão e `Closes #N` quando a tarefa veio de uma issue do mesmo repositório). Se o PR já existe, só faz o push. Depois põe Pronto e o CI fica pendente. Se algo falha (sem conexão, push recusado), a tarefa fica em Para revisar, com a mensagem no chat e o "Tentar de novo".

**CI por polling** (`BAYEUX_CI_INTERVALO_MS`, padrão 30 s): para cada PR aberto com CI pendente, lê os check-runs e os statuses do último sha e o estado do PR. Falhou → tarefa em Falhou (origem sistema, motivo "CI falhou: nomes") e notificação alta; passou → notificação baixa; sem checks depois de 10 voltas → `sem-ci`. PR mergeado ou fechado → o worktree é removido (a branch fica). Com `ci.resumirFalha`, o `haiku` lê o fim dos logs dos jobs que falharam (até 20 KB, como dado, depois do filtro de injeção) e escreve `ci.md` na pasta da tarefa; o uso entra em `registros_uso` na etapa `ci`.

**Notificações**: o daemon assina os eventos e manda pelos canais ligados (Telegram com o token do bot e o chat; ntfy com servidor, tópico e token opcional), cada um com prioridade mínima. Alta: pergunta ou permissão, CI falhou, Falhou, limite; normal: PR aberto ou Pronto (sem PR); baixa: CI passou. No Telegram, a baixa vai sem som; no ntfy, alta = 4, normal = 3, baixa = 2. O texto leva só código, título e evento. Tokens ficam no cofre do sistema (`integracao:github`, `integracao:telegram`, `integracao:ntfy`) e nunca voltam na API. O desktop mostra no sistema as de Falhou, CI falhou, PR aberto e CI passou (além das perguntas e dos limites).

**Issues como tarefas**: a prévia traz as issues abertas do repositório do projeto (ou os itens de um GitHub Project, `org/12` ou `@me/3`) com tipo pelos rótulos, até 3 lugares do grafo pelas palavras do título e do texto, complexidade, achados do filtro de injeção e `externa` (autor fora de OWNER, MEMBER e COLLABORATOR, ou issue de outro repositório). Importar cria as tarefas Na fila com o texto da issue citado como dado; com achados, exige confirmação. Tarefa de issue externa só inicia o agente depois de `aprovar-origem` (antes, 409). A cada mudança de status, a issue recebe a label `bayeux:<status>` (as outras `bayeux:*` saem) ou um comentário, conforme o projeto.

**Endpoints**

| Método e rota | Faz |
| --- | --- |
| `GET /github` | Conexão (`conectado`, `login`, `origem: app\|token`, `clientId`, `loginPendente`, `erro`) |
| `PUT /github/config` | `{ clientId }` do GitHub App (também por `BAYEUX_GITHUB_CLIENT_ID`) |
| `POST /github/login`, `DELETE /github/login` | Começa o login pelo navegador (device flow: código e `github.com/login/device`) ou cancela |
| `POST /github/token` | `{ token }`: conecta com token fine-grained (conferido em `/user`) |
| `DELETE /github` | Desconecta e apaga o token do cofre |
| `GET`, `PATCH /projetos/:id/git` | Git do projeto (`git`, `remoto`, `repo`, `branchPadrao`, `worktreeAtivo`); `{ usarWorktree?, statusNaIssue?: label\|comentario\|nenhum }` |
| `GET /projetos/:id/tarefas/:tid/git` | `{ git }`: branch, worktree, PR e CI da tarefa (`null` antes do primeiro agente) |
| `POST /projetos/:id/tarefas/:tid/git/publicar` | Tenta de novo o commit, o push e o PR; em Para revisar, põe Pronto |
| `POST /projetos/:id/tarefas/:tid/git/ci` | Verifica o CI agora |
| `DELETE /projetos/:id/tarefas/:tid/git/worktree` | Remove o worktree (a branch fica) |
| `POST /projetos/:id/tarefas/:tid/aprovar-origem` | Aprova a issue de pessoa de fora |
| `GET /projetos/:id/github/issues/previa?label=&milestone=&responsavel=&project=` | Prévia da importação |
| `POST /projetos/:id/github/issues/importar` | `{ issues: [{ repo, numero, tipo?, locais?, complexidade? }], confirmarAchados }` |
| `GET`, `PUT /notificacoes` | Canais, prioridade mínima e `ci.resumirFalha`; tokens só entram (`null` apaga) |
| `POST /notificacoes/teste` | `{ canal: telegram\|ntfy }`: manda uma mensagem de teste |

**Eventos**: `github.conexao` (`conexao`), `tarefa.git` (`projetoId`, `tarefaId`, `git`) e `notificacao` (`notificacao`: evento, prioridade, título, corpo, tarefa e link).

**Ajuste da v0.9 — atividade do agente e prévia do PR**

- `GET /projetos/:id/tarefas/:tid/git/previa` → `{ previa }`: branch, base, repo, título e corpo do commit, título e corpo do PR (markdown) e `prExistente`, montados pelo mesmo código da publicação. `previa: null` sem worktree.
- `GET .../sessao` ganha `atividade`: `vezDesde` (começo da vez do agente), `ferramenta` em andamento (`id`, `nome`, `resumo`, `desde`) e `fundo` (comandos e subagentes em segundo plano: `id`, `tipo`, `descricao`, `desde`). Fica só na memória do daemon e zera quando a vez termina.
- `POST .../sessao/fundo/:fundoId/parar`: para um processo em segundo plano (Agent SDK `stopTask`); 404 se ele já terminou. Interromper o agente encerra todos.
- A mensagem `ferramenta` ganha `ferramentaId`, `fim`, `erro` e `saida` (os últimos 4.000 caracteres do resultado, texto puro). Ela é regravada quando a ferramenta termina e chega de novo em `sessao.mensagem` com o mesmo `id`.
- Evento novo: `sessao.atividade` (`projetoId`, `tarefaId`, `atividade`).
- A aprovação escreve no chat o commit, o sha, a branch e o link do PR. O resultado do CI (passou, falhou, sem CI) e o resumo da falha também entram na conversa da tarefa.

**Ajuste da v0.9 — o PR no app**

- O commit do PR leva só o código: `.bayeux/tarefas` (entregáveis e prints) fica fora (`:(exclude).bayeux/tarefas`).
- `GET /projetos/:id/tarefas/:tid/git/pr` → `PrDetalhe`: número, link, título, corpo, estado, rascunho, autor, head, base, repo, `decisao` (`aprovado`, `mudancas`, `pendente`: a última revisão de cada pessoa), `commits`, `arquivos`, `revisoes`, `comentarios` (`conversa` ou `linha`, com caminho, linha, `respostaA` e `meu`) e `provas` (prints da última entrega, com caminho absoluto para arrastar). 404 sem PR.
- `POST .../git/pr/responder` (`tipo`, `id`, `texto`): no fio do comentário de linha; para conversa e revisão, um comentário na conversa citando o autor.
- `POST .../sessao/corrigir-pr` (`itens` com `tipo`, `id` e o `corpo` que o usuário leu; `instrucao?`; `responderAoEnviar`; `confirmarAchados`): manda ao agente os comentários citados como dado e põe a tarefa em Trabalhando; no próximo envio ao mesmo PR, cada item recebe "Corrigido em <sha>". Mesmos controles das issues: 409 se o texto mudou no GitHub depois de lido, e 409 sem `confirmarAchados` quando um comentário tem achados do filtro de injeção ou é de pessoa de fora (`author_association` fora de OWNER, MEMBER e COLLABORATOR). Autor e caminho entram no pedido só com caracteres seguros. `RevisaoPr` e `ComentarioPr` trazem `externo` e `achados`.
- Polling: a cada volta, revisões e comentários dos PRs abertos. Novidades de outras pessoas emitem `tarefa.pr` (`numero`, `novidades`), entram no chat e notificam: `pr-mudancas` (alta, e a tarefa Pronto ou Falhou vai para Aguardando você), `pr-aprovado` e `pr-comentario` (normal). `GitTarefa.pr.decisao` guarda a decisão.
- Desktop: `arrastarPrint` e `mostrarPrint` na ponte, só para imagens em `.bayeux/tarefas/<tarefa>/provas/`, sem link simbólico.

**Ajuste da v0.9 — padrões de git, conjuntos de MCP e itens criados com IA**

- `PATCH /projetos/:id/git` aceita `padroes` (`branchBase`, `modeloBranch`, `modeloCommit`, `modeloTituloPr`, `skillPadroes`) e `repoGithub` (`dono/nome` ou link: cria o `origin` se faltar; com outro `origin`, grava `bayeux.github`). Os modelos usam `{tipo}`, `{codigo}`, `{numero}`, `{issue}`, `{slug}`, `{titulo}`, `{escopo}` e `{resumo}`; variável vazia some com o separador ao lado. O modelo de branch precisa de `{codigo}`, `{numero}`, `{slug}` ou `{issue}`; nome repetido ganha o código da tarefa. `GitDoProjeto` traz `padroes`, `skills` do projeto e `exemplos`. Padrão: `bayeux/{codigo}-{slug}`, `{tipo}({codigo}): {titulo}` e `{codigo}: {titulo}` (como antes). Coluna `projetos.padroes_git` (migração `0012_padroes_git`).
- `entregar_para_revisao` aceita `git` (`escopo`, `resumo`, `tituloPr`, `descricaoPr`), gravado em `<pasta da tarefa>/git.json` (fora do commit) e usado no commit e no PR da aprovação. O prompt da sessão explica os modelos e manda seguir a skill de padrões, quando houver. Com `descricaoPr`, o `Closes #N` da issue de origem é acrescentado se faltar.
- `GET`, `PUT /mcps/conjuntos` (`ConjuntosMcp`): conjuntos com nome comuns a todos os projetos e o `padrao`. A tarefa liga a lista dela, senão a do projeto, senão o conjunto padrão, senão todos. `McpsProjeto.conjuntoPadrao`.
- `POST /biblioteca/gerar` (`GerarItemBiblioteca`: `tipo` skill, agente ou padrão; `fonte` link, PDF ou texto; `pedido`) → `ItemGerado` (id, descrição, conteúdo, origem, páginas, `achadosFonte`, `achados`, custo). A coleta é a do pesquisador (proteções de rede, robots, até 30 páginas); o modelo médio roda sem ferramentas, com a fonte como dado; nada é gravado: o rascunho abre no editor da biblioteca. Uso na etapa `item-biblioteca`.

**Variáveis para testes**: `BAYEUX_GITHUB_API` e `BAYEUX_GITHUB_WEB` (GitHub simulado), `BAYEUX_TELEGRAM_API`, `BAYEUX_CI_INTERVALO_MS` (`0` desliga o polling automático), `BAYEUX_CI_VOLTAS_SEM_CHECK` e `BAYEUX_GITHUB_INTERVALO_MS` (espera do device flow). `git config bayeux.github owner/repo` define o repositório do GitHub quando o `origin` não é do GitHub (espelhos e testes).

## API da v0.10

A v0.10 põe as equipes para rodar, no mesmo padrão (token, zod e Swagger). Decisões em `docs/DECISOES.md` (D-015).

**Etapa = agente numa conversa própria**

- Cada etapa da equipe é uma sessão própria, com o modelo, o esforço e as ferramentas do agente. Numa tarefa, só um agente roda por vez; o paralelismo é entre tarefas.
- O orquestrador age quando a vez do agente termina, nunca dentro da ferramenta: etapa concluída e aprovada → próxima etapa; reprovada → a etapa de `se_reprovar`/`se_falhar`, numa conversa nova com o motivo na primeira mensagem. Depois de `max_retornos`, a tarefa fica em Aguardando você com "Mais uma rodada" e "Assumir eu".
- Equipe da tarefa: a escolhida nela, senão a padrão do projeto (`bayeux.json` → `equipe`), senão a embutida do Bayeux (analista → dev → revisor → testador, `max_paralelo 3`, orçamento US$ 2,00, `max_retornos 3`). O agente único (um agente faz tudo, como até a v0.9) continua como opção (`agente-unico`), por tarefa ou como padrão do projeto.
- Agentes: `.bayeux/agentes/<id>.md` (formato neutro da v0.3) ou os embutidos (`analista`, `dev`, `revisor`, `testador`, `revisor-seguranca`). O `dev` segue a complexidade da tarefa; os outros têm modelo e esforço próprios.
- Ferramentas por etapa: estudo, revisão e segurança só `Read, Grep, Glob`; testes também `Bash`; execução todas, no worktree. As do agente só restringem mais; as MCP do Bayeux ficam ligadas.
- Escalada: a cada duas reprovações ou falhas na mesma etapa, o próximo agente dela sobe um degrau (esforço baixo → médio → alto, depois modelo haiku → sonnet → opus).
- "Pedir ajustes" na entrega volta para a execução numa rodada nova.

**Economia (gastar menos sem perder qualidade)**

- Retorno para a execução continua a conversa do dev (ele já leu o projeto), com o motivo numa mensagem nova; se a escalada mudou o modelo ou o esforço, a conversa é nova. Revisão e testes começam de novo a cada rodada (olhar fresco, contexto pequeno).
- O revisor recebe o diff da tarefa pronto na primeira mensagem (até 40 mil caracteres), com o `verificacao.md`, e só abre arquivos quando o diff não basta.
- Modelo pelo tamanho da etapa: testador em Haiku; estudo de tarefa simples um modelo abaixo do agente; revisor em Sonnet (é onde a qualidade se decide); dev pela complexidade da tarefa. `enviar_mensagem` responde em Haiku.
- Limite de voltas por etapa: estudo 15, revisão e segurança 12, testes 15; a execução não tem limite. Estourou (ou a vez parou com erro), o orquestrador pede uma vez para o agente entregar o que tem; na segunda, Falhou.
- O prompt de cada etapa começa pelas regras fixas da equipe, iguais em toda tarefa, para o cache do provedor reaproveitar esse começo; o que muda (tarefa, etapa, git) vem depois. Os entregáveis são curtos (até umas 40 linhas), com `caminho:linha`.
- Testes já verificados: quando a verificação do daemon roda um comando de testes confirmado e ele passa, a etapa de testes por IA fica de fora. A etapa antes dela (a revisão) vira a última e entrega para revisão; o `testes.md` sai do relatório da verificação. Sem testes confirmados, o testador roda normalmente.

**Admissão, travas e limites**

- Fila por ordem de chegada, com vagas da máquina (`maxAgentesSimultaneos` nas configurações, padrão 3) e da equipe (`max_paralelo`).
- Área de uma tarefa: o módulo do grafo cuja pasta contém cada arquivo dos lugares escolhidos; sem módulo, a pasta do arquivo. Área ocupada por outra tarefa ativa → status Bloqueado ("T-003 está mexendo em checkout"); a tarefa começa sozinha quando a área solta (Para revisar, Falhou, interrompida). Tarefa sem lugares não trava.
- Orçamento: o gasto da tarefa desde o início da equipe; passou de `orcamento_por_tarefa_usd` → Falhou.
- Limites da conta: com 95% numa janela, a tarefa não urgente espera (ou pausa, compactando) até a renovação; com 80%, testes e estudo de tarefa simples descem um modelo. `urgente` na tarefa ignora a espera.

**Verificação determinística e segurança**

- Depois da execução, o daemon roda os comandos **confirmados** do projeto no worktree, sem shell, com tempo limite. Sem lista confirmada, nada roda. A tela sugere os scripts `lint`, `typecheck` e `test` do `package.json` (com a instalação antes, porque o worktree vem sem `node_modules`).
- `gitleaks` (nos arquivos alterados) e `npm|pnpm|yarn audit` rodam se estiverem instalados; sem eles, um aviso com a sugestão de instalação. O audit só informa.
- O resultado vai para `verificacao.md` na pasta da tarefa e entra como dado na primeira mensagem do revisor. Comando com erro ou segredo encontrado → volta para a execução com a saída, sem gastar tokens.

**Ferramentas MCP novas**

- `ver_quadro()`: tarefas abertas do projeto com status, etapa, agente, rodada, áreas e as últimas mensagens entre agentes.
- `enviar_mensagem(agente, texto)`: pergunta pontual a um agente que já trabalhou na tarefa (`revisor`) ou em outra do projeto (`T-003/dev`). Responde uma chamada única, sem ferramentas, com o papel e o entregável do agente perguntado como dado; fica no quadro.

**Equipes e agentes configuráveis (ajuste da v0.10, D-016)**

- Cada etapa tem um **tipo**: `leitura` (estuda, não edita; coluna Estudando; `Read, Grep, Glob`; 15 voltas), `escrita` (edita o código; Executando; todas as ferramentas, no worktree; sem limite), `julgamento` (aprova ou reprova; Revisando; `Read, Grep, Glob`; 12 voltas) e `teste` (roda e relata; Testando; também `Bash`; 15 voltas). As embutidas: estudo (leitura), execucao (escrita), revisao e seguranca (julgamento), testes (teste); o tipo e o entregável delas não mudam.
- Etapa própria: id em letras minúsculas, números e hífens, com `tipo`, `nome` (na tela), `entregavel` (padrão `<id>.md`), `agente`, `instrucoes` (só desta etapa) e `quando`. `se_reprovar` só em julgamento e `se_falhar` só em teste, sempre para uma etapa de escrita anterior. Pelo menos uma etapa de escrita. Entregáveis únicos; `pedido.md`, `verificacao.md` e `git.json` são reservados.
- `quando: { complexidade?, tipos?, caminhos? }`: todas precisam bater; os caminhos são globs (`apps/web/**`) comparados com os arquivos dos lugares da tarefa. Etapa que recebe retorno não pode ter `quando`. A etapa que não roda fica `pulada`, com o motivo.
- Agente (formato neutro, todos opcionais além de `papel`): `modelo` (haiku, sonnet, opus, fable; vale mais que `nivel_modelo`), `seguir_complexidade`, `max_voltas`, `skills` (do projeto), `docs` (pacotes do projeto, `id` ou `id@versao`), `mcp` (conjuntos salvos) e `recebe: { diff?, verificacao?, entregaveis?: anteriores | todos | [arquivos] }`. Embutidos: `analista`, `dev`, `dev-completo` (estuda e executa na mesma conversa), `revisor`, `testador` e `revisor-seguranca`; um arquivo do projeto com o mesmo id substitui o embutido.
- Modelos de equipe: Padrão (estudo → execução → revisão → testes), Enxuta (dev-completo → revisor), Com segurança (com a revisão de segurança) e Vazia.
- Tela do projeto, cartão "Equipe e verificação": equipes do projeto (nova a partir de um modelo, editar, apagar) e agentes (embutidos à vista com "Personalizar", "Voltar ao padrão", novo agente). O editor de equipe tem formulário (arrastar as etapas, validação na hora) e aba YAML com o mesmo conteúdo; o de agente, formulário e texto. A Biblioteca usa os mesmos editores no item de equipe.
- **Montar com IA:** chat ao lado dos editores. A IA pergunta o que falta e propõe a equipe e os agentes novos de uma vez, em blocos validados no daemon (uma correção automática quando há erro; filtro de injeção). A proposta mostra as diferenças; "Ver no editor" leva ao formulário sem gravar, "Aplicar" grava no projeto (com os agentes novos da mesma resposta) e "Desfazer" volta ao arquivo anterior. Na Biblioteca, só "Ver no editor". Cada mensagem é uma chamada Sonnet sem ferramentas, registrada no uso como "Montar com IA".

**Rotas**

| Método e rota | O que faz |
| --- | --- |
| `POST /projetos/:id/equipes/validar` | Valida um YAML de equipe sem gravar (`{ equipe, erros, yaml }`) |
| `POST /projetos/:id/equipes` | Cria a equipe (`{ id, modelo?, copiarDe? }`) |
| `PUT`, `DELETE /projetos/:id/equipes/:equipeId` | Grava (`{ equipe }` ou `{ yaml }`, validado) ou apaga (a padrão do projeto não) |
| `GET /projetos/:id/agentes-equipe` | Agentes (embutidos, do projeto e personalizados, com onde são usados) e o catálogo de skills, docs e conjuntos MCP |
| `PUT`, `DELETE /projetos/:id/agentes-equipe/:agenteId` | Grava o agente (`{ texto }`, validado) ou apaga; num personalizado, volta ao padrão; em uso numa equipe, recusa |
| `POST /projetos/:id/agentes-equipe/:agenteId/personalizar` | Copia o embutido para o projeto |
| `POST /assistente/conversas` | Conversa do "Montar com IA" (`{ escopo: equipe \| agente, destino: projeto \| biblioteca, projetoId?, alvo?, contaId? }`) |
| `GET /assistente/conversas?projetoId=` e `GET /assistente/conversas/:id` | Conversas recentes do projeto e uma conversa (mensagens e propostas) |
| `POST /assistente/conversas/:id/mensagens` | Manda `{ texto, rascunho? }`; a IA responde e pode propor |
| `POST /assistente/conversas/:id/propostas/:n/aplicar` e `/desfazer` | Grava a proposta no projeto ou volta ao que havia |
| `POST /bay/conversas`, `GET /bay/conversas` e `GET /bay/conversas/:id` | Conversas do Bay (v0.11): cria, lista as recentes e lê uma (mensagens e ações) |
| `POST /bay/conversas/:id/mensagens` | Manda `{ texto, porVoz }`; o Bay responde com o resumo dos projetos, pode propor ações e montar o rascunho de uma tarefa; um "sim" logo depois da pergunta confirma (D-019) |
| `POST /bay/conversas/:id/acoes/:n/confirmar`, `/cancelar` e `/desfazer` | Roda a ação (só uma vez), a descarta, ou volta a equipe/agente gravado; o resultado volta para a conversa |
| `POST /bay/conversas/:id/rascunho/descartar` | Descarta a tarefa que o Bay está montando na conversa |
| `GET /bay/voz`, `POST /bay/voz/baixar` e `POST /bay/voz/transcrever` | Estado do modelo de voz, download confirmado pelo usuário e transcrição local do áudio (WAV 16 kHz) |
| `GET`, `PATCH /configuracoes` (Bay) | `bayNome` (como o Bay chama o usuário), `bayAvisosFalados`, `bayAvisos` (terminou, esperando, falhou, pr) e `baySilencio` (`{ inicio, fim }` ou `null`) e `bayVoz` (`faber` ou `sistema`) |
| `GET /bay/fala`, `POST /bay/fala/baixar` e `POST /bay/fala` | Voz do Bay (D-020): estado e licenças, download confirmado pelo usuário, e o texto (`{ texto }`, até 2 000 caracteres) falado como WAV |
| WebSocket `/bay/microfone` | Escuta do Bay (D-021): a tela manda o microfone em PCM 16 bits, 16 kHz, e comandos (`atender`, `ouvir`, `encerrar`, `cancelar`, `pausar`, `retomar`); o daemon responde com o estado, `chamou`, `ouvido`, `transcrito` e `nada`. Uma tela por vez; nada é guardado |
| `POST /projetos/:id/tarefas/:tid/orquestracao/verificar` | Roda a verificação à espera (manifestos alterados pelo agente, D-018) |
| `POST /projetos/:id/tarefas/:tid/iniciar` | Inicia a tarefa (`{ modo?, contaId?, equipe? }`): com equipe, entra na fila do orquestrador; com agente único, a conversa começa na hora. `POST .../sessao` continua sendo o início do agente único |
| `GET /projetos/:id/tarefas/:tid/orquestracao` | Estado da equipe: etapa, agente, conversa da vez (`sessaoId`), rodada, retornos, degrau, fila, bloqueio, custo, orçamento, `testesVerificados` e as rodadas |
| `POST .../orquestracao/continuar` | Mais uma rodada depois de `max_retornos`, ou retoma a equipe parada |
| `POST .../orquestracao/assumir` | Encerra a equipe; a tarefa e a última conversa ficam com o usuário |
| `GET .../sessoes` e `GET .../sessoes/:sessaoId` | Todas as conversas da tarefa e uma delas (rodadas anteriores, só leitura) |
| `PATCH .../tarefas/:tid/equipe` | Equipe (`id`, `agente-unico` ou `null`) e urgência da tarefa |
| `GET /projetos/:id/orquestracoes` | Resumo da equipe de cada tarefa (cartões do quadro) |
| `GET /projetos/:id/quadro` | O mesmo do `ver_quadro`, com as mensagens |
| `GET`, `PUT /projetos/:id/equipe` | Equipes do projeto (`.bayeux/equipes/*.yaml`, com os erros das inválidas) e a padrão |
| `GET`, `PUT /projetos/:id/verificacao` | Comandos confirmados, detectados e ferramentas instaladas |

Eventos novos no `/eventos`: `orquestracao.atualizada` e `quadro.mensagem`; `tarefa.status` passa a trazer o `motivo`. Notificações novas: tarefa liberada do bloqueio e equipe pausada pelo limite.

**Interface**

- Kanban: linha "Revisão · revisor · rodada 2" (ou fila com a posição, bloqueio com quem bloqueia, pausa com a hora), selos de retornos, escalada e urgente.
- Aba da tarefa: continua uma por tarefa, acompanhando o agente da vez. A faixa de etapas e rodadas no topo abre a conversa de cada agente que já trabalhou (só leitura), com o motivo das reprovações, o custo × orçamento e os botões "Continuar" e "Assumir eu".
- Tela da tarefa: seção Equipe (equipe, urgente, estado, retornos, gasto e mensagens entre agentes). Tela do projeto: cartão "Equipe e verificação". Configurações: agentes ao mesmo tempo.

## Decisões em aberto

Pontos que ainda precisam de teste ou escolha; cada um tem a versão em que deve ser resolvido. Já resolvidas: biblioteca do grafo (Sigma.js, D-005, na v0.2), limites de uso no Agent SDK (expostos pelo `rate_limit_event`, D-008, na v0.5), credenciais de vários perfis no Keychain (um item por perfil, D-010, na v0.5.1) e busca nos pacotes de docs (só SQLite FTS5/BM25, D-013, na v0.8).

| Questão | Resolver na | Como decidir |
| --- | --- | --- |
| Transcrição: whisper.cpp ou faster-whisper | v1.1 | Comparar velocidade e qualidade em português no Mac |
| Nome `bayeux` livre no npm | antes de publicar pacotes | Verificar com `npm view bayeux` |
| Modelo de segurança do acesso remoto | antes da v2.0 | Escrever e revisar o documento antes de qualquer código da v2.0 |

## Como usar este documento com o Claude Code

Exporte este documento em Markdown, salve como `docs/ESPECIFICACAO.md` no repositório novo e use o prompt abaixo. O Claude Code cria o `ROADMAP.md` a partir da seção "Roadmap por versões" e trabalha uma versão por vez até a 1.0.

- **Repositório:** [github.com/GabrielDev969/bayeux](https://github.com/GabrielDev969/bayeux)
- **Projeto de teste:** um projeto NestJS/Next.js já iniciado pelo usuário, usado para validar o "Pronto quando" de cada versão (o grafo da v0.2, as instruções da v0.3, as tarefas da v0.4 e assim por diante).
- **Ambiente:** macOS, Node.js 24, pnpm e Claude Code instalado com login feito.

* [ ] Clonar o repositório `bayeux` e salvar este documento em `docs/ESPECIFICACAO.md`
* [ ] Rodar o prompt inicial para gerar `ROADMAP.md`, `AGENTS.md` e `CLAUDE.md`
* [ ] Revisar o `ROADMAP.md` e ajustar o que quiser antes de começar
* [ ] Para cada versão: pedir o plano em plan mode, aprovar, implementar, testar o "Pronto quando" no app e marcar como concluída
* [ ] Registrar ideias novas em "Ideias para depois" em vez de pedir no meio de uma versão

**Prompt inicial sugerido**

```markdown
Leia docs/ESPECIFICACAO.md por completo. Ela descreve o Bayeux, um app desktop pessoal e open source.

Antes de escrever qualquer código, crie três arquivos:

1. ROADMAP.md, a partir da seção "Roadmap por versões":
   - Uma seção por versão (v0.1 até v1.0, e um resumo do que vem depois).
   - Em cada versão: "Contexto" (por que ela existe e como se liga às anteriores), "Seções da especificação" (links para as partes de docs/ESPECIFICACAO.md que ela implementa), "Tarefas" (checklist técnico detalhado), "Fora de escopo" e "Pronto quando" (critérios testáveis, copiados da especificação).
   - No topo: "Versão atual" e as regras do roadmap.
   - No fim: uma seção vazia "Ideias para depois".
2. AGENTS.md com a visão do projeto, a stack da seção "Decisões de engenharia", os comandos do repositório e a regra: "trabalhe somente na versão atual do ROADMAP.md".
3. CLAUDE.md contendo apenas a linha @AGENTS.md.

Depois, pare e me mostre o ROADMAP.md para eu revisar.

Quando eu aprovar, siga para a v0.1:
- Proponha o plano em plan mode (estrutura do monorepo, dependências com versões, módulos e endpoints da versão).
- Implemente somente o que estiver na versão atual.
- Escreva os testes que comprovam o "Pronto quando".
- Ao terminar, me diga como testar no app, atualize o CHANGELOG.md e marque as tarefas concluídas no ROADMAP.md. Só avance para a próxima versão quando eu confirmar.
- Se surgir uma ideia fora da versão, anote em "Ideias para depois" e não implemente.
```

**Fontes**

- [Choosing a Claude model and effort level in Claude Code — Anthropic](https://www.claude.com/blog/claude-model-and-effort-level-in-claude-code)
- [Maximizing the value of your Claude Code sessions — Anthropic](https://claude.com/ja/resources/articles/maximizing-the-value-of-your-claude-code-sessions)
- [Subagents — documentação do Claude Code](https://code.claude.com/docs/en/subagents-and-plugins.md)
- [Agent SDK: entrada do usuário e permissões — documentação do Claude Code](https://code.claude.com/docs/en/agent-sdk/user-input.md)
- [12 Ways to Cut Token Consumption in Claude Code — Firecrawl](https://www.firecrawl.dev/blog/claude-code-token-efficiency)
- [Context7 — Upstash (GitHub)](https://github.com/upstash/context7)
