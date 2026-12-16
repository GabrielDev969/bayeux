# v0.14 — Processo de entrega por projeto (desenho)

Data: 2026-12-15. Versão: v0.14 do `ROADMAP.md`. Especificação: `docs/ESPECIFICACAO.md` → "v0.14 — Processo de entrega por projeto". Desenho de origem: `docs/superpowers/specs/2026-12-14-workspaces-design.md` → "processo de entrega por projeto (abordagem C)". Plano aprovado em plan mode em 2026-12-15.

## Por que

No PainelWave a entrega segue o POP do Devlytics, escrito em três skills do usuário: `wave-pegar-issue` (passos 1–2), `wave-entregar` (3–4) e `wave-revisao-e-merge` (5–7). O Bayeux tem um fluxo fixo: equipe → `entregar_para_revisao` → aprovar (commit, push e PR). Rodando fora do Bayeux, as skills criam worktrees soltos (78 no backend) e fazem push por conta própria. O usuário quer que o Bayeux siga o processo do time sem virar espectador: cada passo feito por alguém (o Bayeux, um agente com uma skill, a equipe ou ele mesmo), com a aprovação antes de qualquer coisa visível ao time.

## Metas

1. Processo de entrega por projeto ou workspace, em passos, num arquivo nas fontes, editável pela tela.
2. Processo padrão igual ao fluxo de hoje: projeto sem processo não muda nada.
3. Passos `bayeux`, `agente` (com skill), `equipe` e `usuario`.
4. Trava de aprovação ligada por padrão, desligável por projeto e por passo, com uma porta única no daemon.
5. Fluxo pelas colunas da v0.13: cada passo declara a coluna que põe; aprovar o processo autoriza essas colunas.
6. Provas da entrega definidas pelo passo, com conferência das ferramentas antes de começar.
7. O Bay propõe o processo a partir das skills, das regras e das colunas do board; o usuário revisa e aprova.
8. PR em rascunho e "tirar de rascunho".
9. Itens absorvidos: telas do React Router 7 + Vite no indexador; conversa com a IA sobre o pedido antes de rodar; issues novas para mim; cartões do Kanban com altura padrão; o Bay envia a tarefa ao GitHub.

## Fora (não-metas)

- O Bay executando todas as ações do app (v0.15); aqui ele ganha só `propor_processo` e `enviar_tarefa_github`.
- Merge pelo Bayeux: o merge continua sendo do time, no GitHub.
- Ligações entre repositórios no grafo, Jenkins e Projects da organização (v0.16).
- Reescrever skills do usuário (D-023): o Bayeux só marca os trechos que conflitam.
- Outros provedores de IA (v1.2).

## Anti-metas (falharia mesmo funcionando)

- Algo chegar ao GitHub (push, PR, tirar de rascunho, comentário, campo não declarado) sem a aprovação do usuário, com a trava ligada.
- O agente fazer push, abrir PR ou mutar o GitHub por `gh` por conta própria.
- Projeto sem processo se comportar diferente da v0.13.
- Uma skill criar worktree ou branch fora da pasta da tarefa quando o processo dá esse passo ao Bayeux.
- Uma mudança vinda do board iniciar passo, aprovar ou publicar (continua valendo a D-024).

## Decisões do usuário (2026-12-15)

1. Escopo: tudo na v0.14.
2. Passo "agente com skill": a skill fica nativa (`.claude/skills` do worktree ou o plugin da sessão) e o prompt do passo manda usá-la, com o aviso do Bayeux.
3. Aprovar o processo autoriza as colunas que cada passo declara. A trava por tarefa vale para push, PR, tirar de rascunho, comentário e campo não declarado.
4. Commit, push e PR são sempre do Bayeux. A skill prepara título, corpo e evidência.

## Desenho

### 1. O arquivo do processo

`<dados>/processo.yaml` (`.bayeux/processo.yaml` no projeto; pasta de dados do workspace, D-022). Sem o arquivo, vale o processo padrão. Exemplo (PainelWave):

```yaml
nome: POP do Devlytics
trava: true              # padrão; false pede confirmação na tela
pedidoAceito: false      # true: só começa com o pedido aceito na conversa (§8)
passos:
  - pegar-issue:
      quem: agente
      skill: wave-pegar-issue
      campos: [responsavel, inicio, pontos]   # campos que o passo pode escrever sem pedir
  - preparar-git:
      quem: bayeux
      acao: preparar-git
      coluna: In progress
  - codigo:
      quem: equipe        # a equipe da tarefa (ou `equipe: enxuta`)
  - portoes:
      quem: agente
      skill: wave-entregar
      provas: [saida-testes, prints]
  - aprovacao:
      quem: usuario
      acao: aprovar-entrega
  - publicar:
      quem: bayeux
      acao: publicar
      rascunho: true
      colunaAoTerminar: In review   # só quando o PR saiu (push que falha não deixa "In review" sem PR)
  - revisao:
      quem: agente
      skill: wave-revisao-e-merge
      gatilho: revisao-no-pr
```

**Campos do passo** (normalizado como as etapas das equipes, `{ <id>: {...} }`):

| Campo | Valores | Para quê |
| --- | --- | --- |
| `quem` | `bayeux`, `agente`, `equipe`, `usuario` | quem faz |
| `acao` | `bayeux`: `preparar-git`, `publicar`, `tirar-rascunho`; `usuario`: `aprovar-entrega`, `confirmar` | o que o Bayeux ou o usuário faz |
| `skill` | nome de skill do projeto, importada ou da biblioteca | a skill do passo `agente` |
| `agente` | agente do projeto (padrão: embutido `executor-de-skill`) | modelo, esforço e ferramentas |
| `equipe` | id de equipe (padrão: a da tarefa) | passo `equipe` |
| `texto` | até 2.000 caracteres | o que conferir (`confirmar`) ou instruções extras (`agente`) |
| `rascunho` | booleano | `publicar` em rascunho |
| `coluna` / `colunaAoTerminar` | nome de coluna do quadro | coluna posta ao começar / ao terminar |
| `campos` | campos da tarefa (`responsavel`, `inicio`, `entrega`, `prioridade`, `tamanho`, `pontos`, `labels`) | campos que o passo escreve sem pedir |
| `trava` | booleano | sobrescreve a do processo neste passo |
| `provas` | `prints`, `video`, `saida-testes`, `nenhuma` | o que o passo entrega |
| `quando` | `CondicaoEtapa` | roda só se bater |
| `gatilho` | `revisao-no-pr` | o passo espera o evento antes de começar |

**Validação** (como `validarEquipe`): ids únicos; no máximo um `publicar` antes de cada `aprovar-entrega` exigido pela trava (um `publicar` com trava ligada precisa de um `aprovar-entrega` antes dele, senão o arquivo é recusado com a explicação); `equipe` no máximo uma vez; skill e agente existentes (aviso, não erro, se a skill não for achada: ela pode vir de `~/.claude/skills`); coluna existente no quadro ligado (aviso); `gatilho` só depois de um `publicar`.

**Processo padrão** (embutido, sem arquivo): `codigo` (equipe) → `aprovacao` (aprovar-entrega) → `publicar` (sem rascunho, sem coluna própria). As colunas seguem os destinos de papel da v0.13 (D-024), como hoje. É o fluxo atual, passo por passo; os testes das versões anteriores passam sem mudança.

Uma cópia do processo é congelada quando a tarefa começa (como `orquestracoes.equipe`): editar o arquivo vale para as próximas.

### 2. Execução

- **Andamento por tarefa:** tabela `tarefas_processo` (tarefa, processo congelado, passo atual, estado do passo `esperando-gatilho|rodando|aguardando-usuario|concluido|falhou|pulado`, rodadas, início e fim de cada passo). A tela da tarefa mostra a lista de passos com o estado de cada um.
- **Começar a tarefa** começa o primeiro passo que roda (`quando`). Iniciar continua sendo do usuário (ou do Bay com sim).
- **Passo `equipe`:** o orquestrador da v0.10, sem mudança por dentro. Quando a última etapa entrega, o passo termina:
  - se o próximo passo que roda é `aprovar-entrega`, a entrega vira a pergunta de hoje (para-revisar), como sempre;
  - senão, a entrega fica gravada (`entrega.md`, `git.json` e a cópia estruturada `entrega.json`), sem pergunta, e o processo segue.
- **Passo `agente`:** uma sessão nova, como uma etapa, com o agente do passo. O prompt traz: o pedido; a skill a usar (`Use a skill \`wave-entregar\``); as provas pedidas; a seção de git; e o **aviso do Bayeux** (§4). O passo termina com `concluir_etapa` (entregável `passo-<id>.md` na pasta da tarefa) ou com `entregar_para_revisao`, que substitui a entrega gravada (resumo, provas, `tituloPr`/`descricaoPr`). Antes de `preparar-git`, o passo roda na pasta do projeto só com ferramentas de leitura e as do Bayeux (não há worktree ainda).
- **Passo `bayeux`:** `preparar-git` chama `GitService.preparar`/`prepararWorkspace` (branch pelo `modeloBranch`, worktree na pasta da tarefa); `publicar` e `tirar-rascunho` passam pela porta (§3).
- **Passo `usuario`:** `aprovar-entrega` cria a pergunta `entrega` a partir da entrega gravada (o `CartaoEntrega` e a `PreviaPublicacao` de hoje). Aprovar conclui o passo; "Pedir ajustes" volta ao passo `equipe` (pelo `aoPedirAjustes` de hoje) e o processo refaz os passos dali em diante. `confirmar` mostra o texto e os botões "Feito" e "Voltar ao passo X".
- **Gatilho `revisao-no-pr`:** o passo espera no estado `esperando-gatilho`; o polling de PR (`pr.service.ts`) já lê revisões e comentários; quando chega revisão de outra pessoa, o passo começa, com a revisão citada como dado. A correção volta por `aprovar-entrega` → `publicar` no mesmo PR (novo commit, sem PR novo). O passo pode rodar mais de uma vez (uma por rodada de revisão) até o PR ser fechado ou mesclado.
- **Estado interno:** `STATUS_TAREFA` não muda. Passos `agente` usam `trabalhando` (ou o do tipo, como as etapas); `bayeux`, `trabalhando`; `usuario`, `para-revisar` (`aprovar-entrega`) ou `aguardando` (`confirmar`); depois de `publicar`, `pronto`, como hoje.
- **Falha:** passo que falha deixa a tarefa em `aguardando` com aviso; "Continuar" refaz o passo; "Pular passo" existe para passos `agente` e `confirmar` (nunca para `aprovar-entrega` com a trava ligada).

### 3. Trava de aprovação e porta única

- **Porta única** (`PortaGithubService`): toda escrita visível ao time que vem da orquestração ou do agente passa por ela: `publicar` (push e PR), `tirar-rascunho`, comentários (`statusNaIssue`, resposta em PR) e campos da issue.
- **Com a trava ligada:**
  - `publicar` e `tirar-rascunho` só rodam depois de um `aprovar-entrega` aprovado na mesma rodada (a aprovação vale para o que estava na prévia: se o worktree mudou depois, pede de novo);
  - comentário e campo não declarado viram uma pergunta `github` na tarefa, com a prévia ("vai comentar na issue #123: …"), e só seguem com o sim;
  - coluna declarada no passo e campo listado em `campos` passam sem pergunta (autorizados ao aprovar o processo);
  - o que o próprio usuário faz na tela (mover coluna, editar campo, "Enviar ao GitHub") não passa pela porta.
- **Com a trava desligada** (por projeto ou por passo): o passo roda direto. A tela do processo mostra o aviso ("este passo publica sem perguntar") e o histórico da tarefa registra cada escrita feita sem pergunta.
- **O agente:** as permissões negam `git push`, `git commit` nos worktrees de tarefa com processo, `gh pr *`, `gh api` com `-X POST/PATCH/PUT/DELETE`, `--method` ou `graphql` com `mutation`. Ferramenta MCP nova `atualizar_campos_issue` (campos da tarefa, que o Bayeux escreve no board pela sincronização da v0.13) passa pela porta.
- **PR em rascunho:** `criarPr` com `draft`; `tirar-rascunho` pela mutação `markPullRequestReadyForReview`. O `GithubFalso` ganha os dois.

### 4. O aviso do Bayeux no prompt do passo

Acrescentado ao prompt de todo passo `agente` (em `fluxo.ts`):

- O worktree e a branch desta tarefa já existem (caminho e branch), feitos pelo Bayeux. Não crie outro worktree nem outra branch, mesmo que a skill mande.
- Não faça commit, push nem PR, e não mude a issue ou o board por `gh`. Quando a skill pedir isso: entregue com `entregar_para_revisao` (título, corpo e evidência do PR no formato da skill); mova a coluna com `mover_coluna`; mude campos com `atualizar_campos_issue`. O Bayeux publica depois da aprovação do usuário.
- Se a skill pedir algo que o Bayeux não oferece, use `pedir_ajuda`.
- As provas pedidas por este passo: … (com onde gravar).

### 5. O Bay propõe o processo

- **Onde:** na tela do processo ("Montar com o Bay") e no Bay (ação `propor_processo`, com cartão de confirmação, D-019).
- **Motor:** `conversarComIa` (`apps/daemon/src/assistente/motor.ts`), como o "Montar com IA" das equipes. Entrada montada pelo daemon: lista de skills (nome, descrição e as primeiras linhas), regras do `CLAUDE.md`/`AGENTS.md`, colunas do quadro ligado com papéis, equipes do projeto. Saída: um `processo.yaml` validado (uma correção automática, como em `AssistenteService.validar`).
- **Revisão:** a tela mostra a proposta passo a passo e o diff com o arquivo atual (`diffLinhas`). O usuário edita e aprova; só então o arquivo é gravado, com desfazer (o anterior fica guardado).
- **Trechos que conflitam:** o daemon procura nas skills usadas pelo processo trechos que criam worktree ou branch (`git worktree`, `git checkout -b`, `git switch -c`), fazem push/PR (`git push`, `gh pr create`, `gh pr ready`) ou mutam o GitHub (`gh api … mutation`, `-X PATCH`). A proposta e a importação de skills (v0.12) listam esses trechos com a linha e a nota "este passo é do Bayeux no processo". Nada é reescrito (D-023).

### 6. Provas da entrega

- `provas` do passo: `prints`, `video`, `saida-testes`, `nenhuma`.
- **Antes de começar o passo**, o Bayeux confere as ferramentas: `prints` exige um MCP de navegador (Playwright, Chrome DevTools ou Claude in Chrome) nos conjuntos da sessão ou o Playwright no projeto; `video` exige um MCP de navegador com gravação; `saida-testes` exige os comandos de verificação confirmados. Se faltar, o passo não começa: a tarefa fica em `aguardando` com o aviso do que instalar e "Começar assim mesmo".
- `EntradaEntrega.provas` passa a aceitar vídeo (`.mp4`, `.webm`, `.gif`, até 50 MB) e texto (`saida-testes`, guardado como arquivo `.txt` em `provas/`). A saída de testes também pode vir da verificação determinística (`verificacao.md`), sem o agente mandar.
- O `CartaoEntrega` mostra as provas pelo tipo (imagem, vídeo, bloco de texto) e avisa quando falta uma prova pedida. A prévia do PR mostra onde cada prova entra no corpo.

### 7. React Router 7 + Vite no indexador

- `analise.ts` (tree-sitter) passa a guardar nos fatos do arquivo: rotas JSX (`<Route path="…" element={<X/>}>` e `Component={X}`, aninhadas), objetos de rota (`createBrowserRouter`, `createHashRouter`, `createMemoryRouter`, `useRoutes` com `{ path, element|Component|lazy, children }`) e as chamadas do modo framework em `app/routes.ts` (`route(path, arquivo)`, `index(arquivo)`, `layout(arquivo, filhos)`, `prefix(path, filhos)`). `VERSAO_ANALISE` sobe.
- Heurística `heuristicas/react-router.ts` (projeto com `react-router` ou `react-router-dom` nas dependências): um nó `tela` por rota com caminho completo (prefixos e aninhamento somados), dono o arquivo do componente (ou o módulo do `route()`), aresta `renderiza` da tela ao componente. Rotas sem caminho (layouts) viram dono do grupo. Chamada em `montarGrafo()` depois de `aplicarNext`.
- `packages/core/src/stack.ts` reconhece React Router + Vite.

### 8. Conversa sobre o pedido

- Na tela da tarefa, aba "Conversar sobre o pedido" (tarefa criada no formulário ou importada, antes de começar).
- `PedidoService`: `conversarComIa` sem ferramentas; o daemon monta o contexto (pedido, nós do grafo citados e trechos dos arquivos citados, com o mesmo limite do gerador de prompt). A IA aponta o que está ambíguo ou faltando, pergunta uma coisa por vez e propõe o que vai fazer (arquivos, passos, o que fica de fora) e um `pedido.md` novo.
- Cada proposta mostra o diff; "Aceitar" grava pelo `editarPrompt` (que já registra a versão em `prompts/`); "Desfazer" volta à versão anterior.
- **Histórico de versões do pedido:** endpoint que lista as versões em `prompts/` da tarefa e devolve o diff entre duas; a tela mostra a lista e o diff.
- Texto de issue continua sendo dado (citado). A conversa não muda código e não inicia agente.
- Com `pedidoAceito: true` no processo, "Iniciar" recusa enquanto a última proposta não foi aceita (ou o usuário não marcou "pedido está bom").

### 9. Issues novas para mim

- No `SincronizacaoService`, a cada 5 voltas e ao focar o app, para cada quadro ligado: `itensDoProject` com `responsavel = login` do GitHub conectado (o login real; `@me` não filtra nesse caminho), itens abertos e não ligados (`!jaImportada`).
- Evento `board.issues-novas` com a contagem e a lista; aviso na barra do projeto e no quadro: "3 issues novas para você no Wave Painel", com "Ver e importar" (abre a importação filtrada) e "Importar todas".
- Opção por quadro "Importar sozinho as issues novas para mim" (desligada por padrão). Importar sozinho nunca inicia agente; issue de pessoa de fora continua pedindo aprovação antes do agente.
- Um aviso por issue: a mesma issue não volta a avisar depois de vista ou dispensada.

### 10. Cartões com altura padrão

`Cartao` do Kanban: título em até duas linhas (`line-clamp-2`), uma linha de metadados (código, tipo, repositório, selo do estado), uma linha de campos e labels (prioridade, tamanho, pontos, entrega e até 2 labels, com "+N" no que não couber). Altura fixa por densidade; os detalhes completos ficam na tarefa e no `title` do cartão.

### 11. O Bay envia a tarefa ao GitHub

- Ação `enviar_tarefa_github` (`{ projetoId, tarefaId, quadroId?, colunaId? }`). `validar()` chama `EnvioService.previa()` e o cartão mostra repositório(s), board, coluna e campos; `executar()` chama `EnvioService.enviar()` com a prévia. Retomável como o botão.
- Depois de criar uma tarefa conversando num projeto com board ligado, o Bay oferece "enviar ao GitHub" (só oferece; envia com o sim).

### 12. Bay: guia e destinos

Guia (`guia.ts`) com: processo de entrega (o que é, passos, trava, como montar com o Bay), conversa sobre o pedido, histórico do pedido, issues novas, envio pelo Bay. Destinos "abrir": `processo` (tela do processo do projeto) e `issues_novas`; a conversa do pedido abre pela `tarefa` com a aba.

### 13. Telas

- **Projeto → Processo de entrega:** lista de passos (quem, skill, coluna, provas, trava), editor de passo, "Montar com o Bay", aviso de trava desligada, trechos de skills que conflitam, validação ao vivo. Projeto sem arquivo mostra o processo padrão com "Personalizar".
- **Tarefa:** faixa com os passos e o estado de cada um; ações do passo (Continuar, Pular, Feito); pergunta `github` com prévia; aba "Conversar sobre o pedido" e o histórico.
- **Quadro:** aviso das issues novas.

## Testes

- Unitários: schema e YAML do processo (exemplos válidos e inválidos, regra trava × publicar), processo padrão, detecção de trechos que conflitam, heurística RR7 (três formas), cartão.
- Integração (supertest, `FakeProvider`, `GithubFalso`, repositórios `bare`): processo do PainelWave do começo ao PR em rascunho com a coluna mudando no board falso a cada passo; nada chega ao GitHub falso antes de "Aprovar"; trava desligada num passo publica direto e registra; comentário não declarado vira pergunta; agente sem permissão de push; revisão no PR dispara o passo e a correção vai para o mesmo PR; projeto sem processo igual à v0.13; provas que faltam seguram o passo; Bay propõe e só grava com o sim; conversa do pedido grava versão e desfaz; issues novas não duplicam e não avisam de novo; Bay envia ao GitHub com o sim.
- e2e (Playwright no Electron): montar o processo com o Bay (FakeProvider), aprovar, importar uma tarefa do board falso, seguir os passos até o PR em rascunho, com o PR só depois de "Aprovar".
- Verificação do usuário: o board real do PainelWave com as skills `wave-*`; o grafo do `wave-frontend-next` com as telas do React Router.

## Documentação

- `ROADMAP.md`: seção completa da v0.14; as ideias absorvidas saem de "Ideias para depois" com a nota de onde entraram.
- `docs/DECISOES.md`: D-026 (processo em passos, trava e porta única, o Bayeux publica sempre, rascunho).
- `docs/ESPECIFICACAO.md`: seção do processo de entrega, se divergir do que está no roadmap da especificação.
- `CHANGELOG.md` ao fechar.
