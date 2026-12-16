# v0.15 — Bay que faz tudo: desenho

## Contexto

Hoje o Bay conversa, cria, inicia e responde tarefas, grava equipe, agente e processo, e envia a tarefa ao GitHub. Para todo o resto ele só abre a tela. A v0.15 faz o Bay **operar** o Bayeux: o usuário pede por voz ou texto ("importa minhas tarefas em Ready do board", "cria o workspace do PainelWave", "envia a T-012 ao GitHub") e o Bay faz, sem o usuário abrir as telas. Cada ação passa por um cartão com prévia e só roda com uma confirmação certeira. O Bay pede link, pasta ou arquivo num campo dentro do chat, nunca segredos.

Junto entra a correção de segurança achada depois do push da v0.14: o agente passa a ter um `gh` **só de leitura** de verdade. Hoje ele usa o login do `gh` da máquina, e só o leitor de comandos (`packages/providers/src/github-negado.ts`) barra a escrita, então um script ou um `node -e` escapa.

Decisões do usuário (2026-12-16, neste planejamento):
- A v0.15 tem a frente **A** (o Bay executa as ações e pede dados num campo no chat) e a **C** (`gh` só de leitura). A **B**, o Bay surgindo por cima de qualquer app, sai da v0.15. Minha proposta: ela vira a **v0.15.1 — Bay na tela** no ROADMAP. A especificação é atualizada para incluir a C, que hoje só está no ROADMAP (divergência apontada).
- Ações novas: importar issues, criar workspace, adicionar repositório, importar skills e regras, ligar board, issues novas (importar e dispensar), abrir pasta de projeto, gerar instruções, reindexar o grafo e **mover a tarefa de coluna**. A última muda a regra atual "eu não movo cartões".
- Confirmação: "se eu confirmo, ele faz", mas a confirmação tem que ser certeira, entendida no contexto. "O que é isso?" não é um "isso" de confirmação.
- `gh` só de leitura por um **intermediário no daemon**, sem credencial nova.

## Abordagem

Fica o modelo que já existe (D-019): um tipo de ação por operação, validado no daemon, com a prévia montada pelo daemon e um cartão que roda uma vez. Duas alternativas foram descartadas:
- uma ação genérica "chamar API" pelo OpenAPI: prévia e validação genéricas, e o Bay poderia fazer qualquer coisa;
- ferramentas MCP para o Bay: já recusadas na D-019 por custo e por rodar sem o usuário ver.

### A1. Ações novas (`packages/core/src/schemas/bay.ts`, `apps/daemon/src/bay/bay.service.ts`)

Cada ação nova entra em `TIPOS_ACAO_BAY`, em `ROTULO_ACAO_BAY` e em `DadosAcaoBay`. Ganha também uma validação em `validar()`, que monta a prévia em `detalhes`, e uma execução em `executar()`, que chama o **mesmo service** da tela:

| Ação | Prévia no cartão (validação) | Executa com |
|---|---|---|
| `importar_issues` | `IssuesService.previa(projeto, filtro)`: contagem, até 10 títulos, quais já estão no Bayeux (atualiza em vez de duplicar). Com board ligado e sem link, usa o board; filtro por coluna (ex.: Ready) e responsável "eu" | `POST github/issues/importar` (`IssuesService`) |
| `criar_workspace` | nome, pasta e repositórios (links). Confere que a pasta não existe ou está vazia e que os links são do GitHub | `WorkspacesService.criar` + clone com andamento pelos eventos que já existem |
| `adicionar_repositorio` | link ou pasta, papel | `WorkspacesService.adicionar*` |
| `importar_skills` | `ImportacaoService.analisar(pasta)`: itens, destino sugerido e avisos (caminhos fixos, trechos suspeitos) | `ImportacaoService.aplicar` com os destinos sugeridos |
| `ligar_board` | link do Project e a proposta (`BoardService.proposta`). Depois de ligar, oferece "Configurar agora" como outro cartão | `BoardService.ligar` (+ `configurar` só com outro sim) |
| `importar_issues_novas` / `dispensar_issues_novas` | lista das issues novas | `IssuesNovasService.importar/dispensar` |
| `abrir_projeto` | caminho (campo de pasta), "repositório" ou "criar novo" | `ProjetosService.abrir/criar` |
| `gerar_instrucoes` | o que será gerado (relatório em modo prévia, se existir; senão a lista de arquivos) | `InstrucoesService.gerar` (sem `sobrescrever`) |
| `reindexar_grafo` | projeto ou repositório do workspace | `GrafoService.indexar` |
| `mover_coluna` | tarefa, coluna atual → coluna nova, e o aviso "move no GitHub" quando há board | `QuadrosService.arrastar` (a mesma regra do arrastar: board só leitura ou sem configurar recusa) |

- Ação demorada (clone, importação grande): o cartão fica em "rodando" e o resultado volta à conversa quando termina, como hoje.
- Ação que falha por falta de algo (sem GitHub conectado, token sem `read:project`) volta com o que falta e com a oferta de abrir a tela certa.

### A2. Campo no chat para o que não se dita

- Nova marca na resposta do Bay: `<campo tipo="link|pasta|arquivo" para="importar_issues" rotulo="Link do board"/>`. O daemon valida e grava em `MensagemBay.campo` (novo, opcional): só esses três tipos, no máximo um por mensagem.
- `Bay.tsx` mostra, abaixo da mensagem:
  - para link, um input de texto e o botão "Enviar";
  - para pasta e arquivo, o botão "Escolher…", que usa `window.bayeux.escolherPasta` e um novo `escolherArquivo` no preload e no `main.ts`.
- O valor vai como mensagem estruturada (`MensagemParaBay.anexo = {tipo, valor}`) e entra no prompt como dado (`<anexo tipo="link">…</anexo>`). O daemon confere:
  - o link é http(s);
  - a pasta e o arquivo existem;
  - o texto não tem cara de segredo (`ghp_`, `github_pat_`, `gho_`, `sk-`, `xox`, chave PEM). Se tiver, o daemon recusa, não grava e responde "isso parece uma chave; chaves só nas Configurações".
- Sem campo de senha nem de token em nenhum tipo.

### A3. Confirmação certeira (falada e escrita)

O "sim" por voz volta a valer (D-019 desligou), com duas travas que precisam concordar:
1. **Daemon (determinístico):** `ehConfirmacao` (`apps/daemon/src/bay/conversa.ts`) fica mais rígido:
   - nunca confirma uma frase com cara de pergunta, mesmo sem "?": começa ou tem "o que", "que", "qual", "como", "por que", "quem", "quando", "onde", "é o quê", "isso aí";
   - nunca confirma uma frase com "não", "espera", "muda" ou "troca";
   - "isso" e "pode" sozinhos só valem se a frase inteira for curta e afirmativa;
   - continua valendo só para os cartões da última pergunta do Bay. Por voz vale ainda um prazo de 60 s depois da pergunta, e a fala tem que vir da escuta (Silero) e não ser fantasma.
2. **IA no contexto:** se a frase passa no teste 1, uma chamada curta e barata (Haiku, sem ferramentas) recebe a pergunta do Bay, o título do cartão e a frase, e classifica: `confirma` | `pergunta` | `muda` | `nega` | `outro`. Só `confirma` roda.
   - Com texto digitado e um único cartão, a classificação também acontece. Se o custo incomodar, o "sim" digitado e exato pode pular a IA (minha proposta: pula).
   - Qualquer outra classificação segue a conversa normal (responde a dúvida, ajusta o cartão).
- Antes de ações que publicam ou gastam (iniciar, enviar ao GitHub, importar, criar workspace, mover coluna com board), a pergunta diz o que vai acontecer ("Importo 7 issues de Ready para o PainelWave?").
- `D-019` ganha a revisão: confirmação falada religada com essas travas.

### A4. Palavras estranhas da transcrição

A regra básica (v0.12) está só no prompt. Entra uma conferência no daemon:
- antes de propor uma ação, se o pedido veio por voz e o termo usado como filtro (coluna, label, nome de projeto ou repositório) não existe no resumo nem no board, a ação volta como erro de validação ("coluna 'cama' não existe; as colunas são …"). O motor já devolve erros à IA uma vez, e ela pergunta "Você quis dizer Ready?".

### C. `gh` só de leitura para o agente

- **Sessão do agente sem credencial do usuário:** `ClaudeCodeProvider` (`packages/providers/src/claude-code.ts`, no `env` da sessão) passa a usar:
  - `GH_CONFIG_DIR` apontando para uma pasta vazia do Bayeux;
  - `GH_TOKEN`, `GITHUB_TOKEN` e `GH_ENTERPRISE_TOKEN` removidos;
  - `GH_PROMPT_DISABLED=1`;
  - um `gh` do Bayeux no começo do `PATH` (`~/.bayeux/bin/gh`, script Node gerado pelo daemon).
- **O intermediário:** o `gh` do Bayeux manda `argv` e o diretório atual para o daemon (`POST /agente/gh`, com um token por sessão no ambiente, `BAYEUX_GH_SESSAO`, que vale só enquanto a sessão existir). O daemon:
  - confere uma **lista fechada de leituras**: `pr view|list|diff|checks|status`, `issue view|list|status`, `run view|list`, `repo view`, `search issues|prs`, `api` só com GET (sem `-X` diferente de GET, sem `-f/-F` que viram POST, e GraphQL só com `query`, nunca `mutation`), `--json/--jq/--template`;
  - roda o `gh` real com a conexão do GitHub do Bayeux (token do cofre, por `GH_TOKEN` no processo do daemon) e devolve stdout, stderr e o código de saída;
  - recusa todo o resto com exit 1 e a mesma mensagem de `MSG_GITHUB_NEGADO` (falha fechada);
  - restringe o repositório aos da tarefa e do workspace (o daemon descobre pelo `cwd`; fora disso recusa).
- **O que continua:** o leitor de comandos e a barreira do push (`barreiraDoPush`) ficam como primeira camada. Somam-se a eles duas regras:
  - o hook nega ler `~/.config/gh` e o token do `gh` no chaveiro (`security find-generic-password … gh:`, `gh auth token`);
  - o `gh` real chamado por caminho absoluto (`/opt/homebrew/bin/gh`) cai sem credencial.
- Limite assumido (vai para a D-027): sem o isolamento do sistema ligado em toda sessão, um agente decidido ainda poderia achar outra credencial na máquina. O intermediário tira o caminho fácil e normal. O isolamento total fica para quando ligarmos o sandbox em toda sessão (Ideias).
- A skill `wave-revisao-e-merge` continua lendo o PR (`gh pr view`, `gh api …/comments` GET).

## Tarefas (ordem)

1. **Documentação da versão:**
   - ROADMAP: seções completas da v0.15, a B movida para uma nova v0.15.1 "Bay na tela" e a linha na visão geral;
   - especificação: v0.15 com a C;
   - D-027 (`gh` pelo intermediário, ações do Bay com campo e a confirmação certeira) e a revisão da D-019;
   - desenho em `docs/superpowers/specs/2026-12-16-bay-que-faz-tudo-design.md`.
2. **C — `gh` só de leitura:** classificador de comandos `gh` de leitura em `packages/providers` (puro, com testes de tabela), rota do daemon, script `gh` gerado, ambiente da sessão e as regras novas do hook. É a primeira por ser segurança e por ser independente.
3. **Core:** tipos e schemas das ações novas, `MensagemBay.campo`, `MensagemParaBay.anexo` e o resultado da classificação da confirmação.
4. **Confirmação certeira:** `ehConfirmacao` mais rígido, o classificador por IA (Haiku), o prazo por voz e o "sim" por voz religado.
5. **Campo no chat:** marca `<campo>`, validação do anexo (anti-segredo), `escolherArquivo` no preload e `Bay.tsx`.
6. **Ações de GitHub:** `importar_issues` (com prévia e o board ligado), `ligar_board` e issues novas.
7. **Ações de workspace e projeto:** `criar_workspace` (com clone), `adicionar_repositorio` e `abrir_projeto`.
8. **Ações de instruções e grafo:** `importar_skills`, `gerar_instrucoes` e `reindexar_grafo`.
9. **`mover_coluna`:** troca a regra "eu não movo cartões" no guia e no prompt.
10. **Palavras estranhas:** conferência dos termos de filtro contra o resumo e o board.
11. **Bay:** prompt do sistema (ações, `<campo>`, confirmação), `GUIA_DO_BAYEUX` (atualizado até a v0.15) e destinos do "abrir", se surgir tela nova (não deve surgir).
12. **Ponta a ponta do "Pronto quando", `CHANGELOG.md`, verificação do usuário no app e tag `v0.15.0`.**

## Fora de escopo

- O Bay por cima de outros apps (v0.15.1).
- Contas e login, tokens, configurações, biblioteca e docs, edição fina de equipes e colunas pelo Bay: continuam na tela (o Bay explica e abre).
- O Bay aprovando a entrega ou as perguntas da trava do GitHub: continua só no app.
- Sandbox do sistema em toda sessão do agente (vai para Ideias).

## Pronto quando (proposta)

> peço por voz "importa minhas tarefas em Ready do board" e o Bay pede o link num campo (ou usa o board ligado), mostra a prévia no cartão e importa quando eu confirmo; o mesmo para criar um workspace e enviar uma tarefa ao GitHub, sem eu abrir as telas; "o que é isso?" nunca confirma nada; e o agente lê PRs e issues pelo `gh`, mas não consegue escrever no GitHub nem por script.

Testes:
- **Unitários:**
  - classificador do `gh` (tabela com leituras e escritas, incluindo `api -X POST`, `-f`, `mutation`, alias e `gh` por caminho absoluto);
  - `ehConfirmacao` com frases reais ("o que é isso", "isso", "isso aí é o quê", "pode", "pode mas muda", "sim, importa");
  - detector de segredo no anexo;
  - schemas das ações novas.
- **Integração (supertest + FakeProvider + GitHub falso):**
  - para cada ação nova: prévia no cartão, nada antes do sim, roda uma vez;
  - campo de link → importar com prévia;
  - criar workspace com clone a partir dos links falsos;
  - "o que é isso?" por voz não roda;
  - "sim" por voz no prazo roda;
  - termo desconhecido volta como pergunta;
  - rota `/agente/gh` recusa escrita, aceita leitura e recusa repositório de fora;
  - sessão do agente sem `GH_TOKEN` e com o `gh` do Bayeux no `PATH`.
- **e2e (Playwright no Electron, `BAYEUX_PROVEDOR=fake`):** pelo chat do Bay, importar do board falso pelo campo, criar um workspace e enviar uma tarefa ao GitHub, sem abrir as telas.
- **Verificação do usuário:**
  - com o board real do PainelWave, por voz;
  - uma tarefa com a skill `wave-revisao-e-merge` lendo o PR pelo `gh` do Bayeux.

## Verificação

- `pnpm typecheck && pnpm lint && pnpm test` e `pnpm test:e2e`.
- `pnpm --filter @bayeux/daemon test bay` e `pnpm --filter @bayeux/providers test`.
- No app (`pnpm dev`): conversar com o Bay e conferir os cartões, o campo e a confirmação. Numa tarefa, pedir ao agente `gh pr view` (funciona) e `gh pr comment` / `node -e "execSync('gh pr comment …')"` (recusado).
