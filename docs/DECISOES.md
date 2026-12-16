# Decisões técnicas

Registro das decisões de engenharia do Bayeux: o que foi decidido, quando e por quê. Decisões novas entram no fim, com data e versão do roadmap.

---

## D-001 — Next.js em exportação estática dentro do Electron

- **Data:** 2026-12-09
- **Versão:** v0.1 (vale para todas as versões)
- **Status:** aceita

**Decisão**

O `apps/web` usa exportação estática do Next.js (`output: 'export'`). Não usa rotas de API, server actions nem renderização no servidor. Toda a lógica e todos os dados vêm do daemon, pela API REST e pelo WebSocket `/eventos`.

**Motivo**

- **O daemon é o único back-end.** A especificação diz que o daemon é o único componente que mexe em arquivos e roda agentes, e que a interface nunca acessa arquivos diretamente. Rotas de API ou server actions no Next.js criariam um segundo back-end, com regras duplicadas e fora do controle de token do daemon.
- **Um processo a menos no desktop.** Com exportação estática, o Electron carrega arquivos HTML/JS/CSS empacotados. Não há servidor Node do Next.js rodando junto, o que simplifica a inicialização, o empacotamento com electron-builder e a superfície de ataque local.
- **Mesma interface na v2.0.** O mesmo build estático pode ser servido como app web/PWA, falando com a mesma API do daemon pelo túnel, sem reescrever lógica de servidor.
- **Segurança do Electron.** Com `contextIsolation` ligado e sem Node na tela, a interface só fala com o daemon por HTTP/WebSocket com o token; não há código de servidor do Next.js com acesso ao sistema.

**Consequências**

- Sem rotas dinâmicas geradas no servidor: telas que dependem de um ID (projeto, tarefa) leem o ID no cliente (parâmetro de busca ou estado da aplicação) e buscam os dados no daemon.
- Recursos do Next.js que exigem servidor (middleware, `next/image` com otimização no servidor, ISR, cookies no servidor) não são usados.
- Em modo de desenvolvimento, o servidor do Next.js serve só para hot reload; o comportamento precisa ser o mesmo do build estático.

---

## D-002 — Node.js 24 em vez do 22

- **Data:** 2026-12-10
- **Versão:** v0.1 (vale para todas as versões)
- **Status:** aceita

**Decisão**

O monorepo fixa o Node.js 24 (`.nvmrc` e `engines`), em vez do Node.js 22 previsto inicialmente na especificação.

**Motivo**

- O daemon empacotado roda sobre o Node embutido no Electron. O Electron 45 traz o Node 24.23; fixar o 22 deixaria desenvolvimento e testes numa versão e o app instalado em outra.
- A máquina de desenvolvimento já usa o Node 24, e as dependências principais (NestJS 12, Next.js 16, Vitest 5, better-sqlite3 13) suportam o 24.
- O Node 24 permite `require()` de módulos ESM sem flag, o que deixa o daemon (CommonJS) consumir `packages/core` (ESM) sem etapa extra.

**Consequências**

- A especificação, o `AGENTS.md` e o `ROADMAP.md` citam o Node.js 24.
- Ao atualizar o Electron, conferir a versão do Node embutido e acompanhar a linha dele.

---

## D-003 — Daemon em `utilityProcess` e better-sqlite3 sem recompilação

- **Data:** 2026-12-10
- **Versão:** v0.1 (vale para todas as versões)
- **Status:** aceita

**Decisão**

- O Electron inicia o daemon com `utilityProcess.fork`: um processo separado, com Node próprio, fora do processo principal. Em desenvolvimento, nos testes e no app empacotado o daemon roda sempre no Node embutido no Electron.
- O better-sqlite3 (13.x) é usado como vem do npm, sem `@electron/rebuild`.
- Para empacotar, `apps/desktop/scripts/preparar-daemon.mjs` gera uma cópia autônoma do daemon com `pnpm deploy --prod --legacy --config.node-linker=hoisted` em `apps/desktop/.estagio/daemon`, que o electron-builder copia para `Resources/daemon`.

**Motivo**

- O plano inicial previa duas cópias do better-sqlite3 (uma compilada para o Node, outra para o Electron). A versão 13 usa N-API, cujo binário é estável entre runtimes: o mesmo arquivo funciona no Node 24 e no Electron 45. Isso eliminou a recompilação.
- `utilityProcess` é o caminho recomendado pelo Electron para processos Node em segundo plano e não depende do fuse `runAsNode`, que pode ser desligado em builds endurecidos.
- A cópia "hoisted" não tem links simbólicos, o que evita problemas ao copiar e assinar o app.

**Consequências**

- O daemon recebe `BAYEUX_PID_PAI` e encerra sozinho se o app sumir; ao receber SIGTERM, apaga `daemon.json` e fecha o banco.
- O electron-builder sempre descarta o `node_modules` da raiz de uma pasta copiada em `extraResources`. Por isso a cópia parte de `.estagio/` (o `node_modules` fica em `daemon/node_modules`, uma subpasta).
- Ao atualizar o better-sqlite3, conferir que ele continua usando N-API (pasta `prebuilds/` sem versão de ABI no nome).
- O daemon continua podendo rodar com o Node do sistema (`node apps/daemon/dist/main.js`), o que prepara a v2.0.

---

## D-004 — tree-sitter em WASM no indexador

- **Data:** 2026-12-10
- **Versão:** v0.2 (vale para todas as versões)
- **Status:** aceita

**Decisão**

O `packages/indexer` usa o `web-tree-sitter` (0.27, WASM) com as gramáticas `.wasm` publicadas nos pacotes `tree-sitter-typescript` (TS e TSX) e `tree-sitter-javascript`. O build copia só os três `.wasm` para `packages/indexer/gramaticas/`; os pacotes das gramáticas ficam como dependências de desenvolvimento.

**Motivo**

- **Sem binário nativo:** o binding nativo do tree-sitter precisaria ser compilado para o Electron e para cada plataforma. O WASM roda igual no Node 24, no Electron 45 (testado no Node embutido) e no Linux e Windows da v1.0, como o better-sqlite3 da D-003.
- **Rápido o bastante:** 1 a 2 ms por arquivo; um projeto sintético de 2.011 arquivos indexa em cerca de 1 s.
- **Daemon empacotado menor:** os pacotes das gramáticas trazem fontes C e binários de todas as plataformas (dezenas de MB); o daemon leva só os `.wasm` (3,2 MB).

**Consequências**

- O indexador é ESM (como o `packages/core`) e o daemon o carrega com `require()` de ESM do Node 24.
- A gramática TS 0.23 usa a ABI 14 e a JS 0.25, a ABI 15; o runtime 0.27 aceita as duas. Ao atualizar o `web-tree-sitter`, rodar os testes do indexador.
- A indexação roda no processo do daemon, cedendo o event loop a cada 25 arquivos analisados. Se um projeto muito grande travar a API, ela passa para `worker_threads`.

---

## D-005 — Sigma.js para a visualização do grafo

- **Data:** 2026-12-10
- **Versão:** v0.2 (resolve a "Decisão em aberto" da especificação)
- **Status:** aceita

**Decisão**

A aba "Grafo do projeto" usa Sigma.js 4 (WebGL) com graphology e o layout ForceAtlas2, mais `@sigma/node-border` para o anel do nó selecionado e o contorno dos nós desatualizados.

**Comparação**

Medida no Electron 45 (Chromium) com grafos sintéticos em clusters (cerca de 1,4 aresta por nó), layout force-directed em cada biblioteca, FPS contados durante 3 s de zoom e pan programáticos:

| Biblioteca | Nós | Até estabilizar | FPS no zoom/pan | Heap JS | Bundle (min + gzip) |
| --- | --- | --- | --- | --- | --- |
| Sigma.js 4 + graphology + ForceAtlas2 | 1.000 | 0,7–1,1 s | 60 | 25 MB | 114 KB |
| Sigma.js 4 + graphology + ForceAtlas2 | 3.000 | 2,7 s | 60 | 52 MB | 114 KB |
| force-graph 1.52 (base do react-force-graph-2d) | 1.000 | 5,1 s | 60 | 25 MB | 79 KB |
| force-graph 1.52 | 3.000 | 5,6 s | 60 | 16 MB | 79 KB |
| Cytoscape 3.35 (layout cose) | 1.000 | 28,6 s | 52 | 37 MB | 140 KB |
| Cytoscape 3.35 (layout cose) | 3.000 | mais de 3 min | — | — | 140 KB |

**Motivo**

- Sigma.js foi o mais rápido para mostrar um grafo estável e manteve 60 FPS com 3.000 nós, porque desenha em WebGL. É a opção que aguenta crescer.
- force-graph também fica fluido, mas o layout anima por vários segundos e o desenho em canvas 2D perde fôlego acima de alguns milhares de nós.
- Cytoscape ficou inviável já com 1.000 nós no layout padrão.

**Consequências**

- O layout roda em lotes pequenos por quadro (`requestAnimationFrame`) na própria tela, sem web worker: o worker do ForceAtlas2 usa `blob:`, que a CSP do app não permite.
- O Sigma 4 usa "primitives" e "styles" em vez dos programas da v3; ao atualizar, conferir o desenho do anel e do contorno.
- A página de comparação foi removida antes do merge; react-force-graph e Cytoscape não ficaram como dependência.

---

## D-006 — Edição à mão detectada por hash em `.bayeux/gerados.json`

- **Data:** 2026-12-10
- **Versão:** v0.3
- **Status:** aceita

**Decisão**

O Bayeux guarda em `.bayeux/gerados.json` o SHA-256 do que gravou em cada arquivo gerado (`CLAUDE.md`, `.claude/...`). Ao gerar, um gerado cujo hash no disco difere do registrado foi editado à mão e não é sobrescrito: fica como "editado à mão" até o usuário trazer a edição para a fonte ou descartá-la. O `AGENTS.md` é fonte: o Bayeux só reescreve os trechos entre `<!-- bayeux:inicio X -->` e `<!-- bayeux:fim X -->` (comandos, stack e mapa).

**Motivo**

- O registro vai para o git com o projeto, então a detecção funciona em qualquer máquina e depois de um `git pull`, sem depender do SQLite local.
- Comparar com o que o Bayeux geraria hoje separa os dois casos: "a fonte mudou" (o disco ainda é o que o Bayeux gravou) e "editado à mão" (o disco é outro).
- Trechos marcados deixam o `AGENTS.md` ser do usuário e, ainda assim, manter comandos e stack em dia.

**Consequências**

- Arquivos em `.claude/` sem registro e sem a marca "Gerado pelo Bayeux" vêm de fora: na geração, são importados para a fonte (agentes traduzidos para o formato neutro, o que não tem tradução vai para `.bayeux/adaptadores/claude-code/agentes/<nome>.yaml`).
- O registro vem do repositório: só caminhos da lista de gerados são aceitos, para um `gerados.json` adulterado não apagar nada fora dela.
- Um agente ou skill inicial apagado pelo usuário não volta: eles só são criados na primeira geração.

---

## D-007 — Tarefa no SQLite, entregáveis em `.bayeux/tarefas/`

- **Data:** 2026-12-13
- **Versão:** v0.4
- **Status:** aceita

**Decisão**

O estado da tarefa (status, histórico, complexidade, lugares do grafo, detalhes do formulário) fica no SQLite, nas tabelas `tarefas` e `etapas`. Os arquivos da tarefa ficam no projeto: `.bayeux/tarefas/T-xxx-slug/` com `pedido.md` e os entregáveis das etapas, e o histórico de prompts em `.bayeux/prompts/`.

**Motivo**

- O status muda muito (à mão agora, pelos agentes a partir da v0.5) e o quadro consulta por projeto e por status: isso é estado do app, como o grafo.
- O que a IA lê e escreve (pedido, estudo, execução, revisão, testes) precisa estar no projeto e no git, para qualquer ferramenta e qualquer máquina.
- O código da tarefa considera as pastas já existentes, para um `git pull` de outra máquina não gerar dois `T-001`.

**Consequências**

- Clonar o projeto noutra máquina traz as pastas e os prompts, mas não o status nem o quadro. Reimportar tarefas a partir das pastas fica para quando houver sincronização (v2.0) ou se o uso pedir antes.
- O `pedido.md` é regravado pelo Bayeux ao salvar o prompt no app; uma edição feita direto no arquivo não volta para o app.


## D-008 — Limites de uso vêm do `rate_limit_event` do Agent SDK

- **Data:** 2026-12-13
- **Versão:** v0.5 (resolve a "Decisão em aberto" da especificação; usada na v0.6)
- **Status:** aceita

**Verificação**

`packages/providers/scripts/verificar-limites.mjs` rodou uma sessão mínima (Haiku, uma resposta, login padrão do Claude Code, `@anthropic-ai/claude-agent-sdk` 0.3.346 com Claude Code 2.1.346). Mensagens recebidas: `system/init`, `rate_limit_event`, `assistant` e `result/success`. Custo: US$ 0,0003.

O `rate_limit_event` trouxe `rate_limit_info` com `status`, `rateLimitType` e `resetsAt` da janela mais próxima do limite e, em `unifiedWindows`, as janelas `five_hour` e `seven_day`, cada uma com `utilization` (fração de 0 a 1), `resetsAt` (segundos desde 1970) e `status`. O `result` não trouxe `rate_limits`, e o método `usage_EXPERIMENTAL_...` do SDK não respondeu depois do fim da consulta (e é marcado como instável).

**Decisão**

- A v0.6 lê os limites do `rate_limit_event` das sessões do app; o provedor guarda o último evento de cada sessão.
- Só aparece depois da primeira resposta de uma sessão, como na status line da CLI. Antes disso (ou sem sessão recente), o painel mostra o último valor conhecido com a data, ou a estimativa do registro local.
- A status line da CLI fica como alternativa se o evento mudar de formato; o método experimental não é usado.

**Consequências**

- `unifiedWindows` não está nas tipagens públicas do SDK (só `utilization` e `rateLimitType` da janela principal estão). A v0.6 valida o evento com zod e trata a falta dos campos como "sem dado".

## D-009 — Agente no app: Agent SDK no daemon, permissões e configurações do projeto

- **Data:** 2026-12-13
- **Versão:** v0.5
- **Status:** aceita

**Decisão**

- O daemon roda o agente com `@anthropic-ai/claude-agent-sdk`, uma consulta por vez do agente (mensagem do usuário → resposta), com entrada em streaming (o `interrupt` só funciona assim). O ID da sessão do Claude Code é escolhido pelo Bayeux (`sessionId`) e guardado; as vezes seguintes usam `resume`, também depois de reiniciar o app.
- As ferramentas do Bayeux (`atualizar_status`, `concluir_etapa`, `pedir_ajuda`, `registrar_memoria`) rodam num servidor MCP em processo (`createSdkMcpServer`), ligado em toda sessão e aprovado pelo `canUseTool` quando a origem é `sdk` (não por `allowedTools`, que esconderia o `canUseTool`).
- `permissionMode: 'acceptEdits'` (decisão do usuário): ler e editar no projeto não pergunta; terminal, web e arquivos fora do projeto viram pergunta no app.
- "Permitir sempre nesta tarefa" fica no banco do Bayeux, nunca nos arquivos de configuração do Claude Code. A regra é calculada da entrada original e mostrada no botão: prefixo de duas palavras só em comandos simples do terminal; interpretadores (`node`, `python`, `npx`, `env`, `xargs`, `sudo`...), opções e comandos compostos ficam com regra exata; `WebFetch` por domínio; ferramentas de arquivo e caminhos fora do projeto nunca são lembrados.
- `settingSources: ['user', 'project', 'local']`, como o Claude Code no terminal: é o que carrega o `CLAUDE.md`, os agentes e as skills gerados pelo Bayeux (princípio "formato nativo").

**Risco aceito**

No terminal, o Claude Code pergunta se o usuário confia na pasta antes de aplicar as configurações do projeto (hooks, regras de permissão). O Agent SDK não faz essa pergunta. No Bayeux, abrir a pasta no app é o gesto de confiança; para um repositório de terceiros com `.claude/settings.json` (hooks), isso pode rodar comandos do repositório sem aviso. Fica como ideia para depois um aviso de confiança na primeira sessão de um projeto com hooks ou regras de permissão próprias.

## D-010 — Contas: um perfil do Claude Code por conta, login no terminal embutido

- **Data:** 2026-12-13
- **Versão:** v0.5.1
- **Status:** aceita

**Verificação (macOS, Claude Code 2.1.346)**

- Duas contas reais (uma Team, uma Pro) logadas em perfis diferentes com `CLAUDE_CONFIG_DIR`, ao mesmo tempo que o login padrão (`~/.claude`). Cada perfil ganha o seu item no Keychain, `Claude Code-credentials-<código da pasta>`; o login padrão segue em `Claude Code-credentials`. Os três ficaram logados juntos.
- `claude auth logout` num perfil apaga só o item dele: o outro perfil e o login padrão continuaram logados.
- `claude auth status --json` informa, por perfil, se está logado, o tipo de assinatura e o email, sem chamar o modelo. A conferência foi feita só pelos nomes dos itens do Keychain, sem ler segredo.
- `node-pty` 1.1.0 (N-API, com binários prontos para macOS e Windows) roda no Node 24 e no Electron 45. O executável auxiliar `spawn-helper` vem sem permissão de execução quando os scripts de instalação ficam bloqueados (política do pnpm); o Bayeux acerta a permissão ao iniciar e no empacotamento.
- O Agent SDK aceita agentes pela opção `agents` e skills por um plugin local (`plugins: [{ type: 'local', path }]`) fora do repositório; as skills aparecem como `<plugin>:<skill>`.

**Decisão**

- Cada conta de assinatura é uma pasta `~/.bayeux/contas/<slug>/claude` (permissão só do usuário), usada como `CLAUDE_CONFIG_DIR` na sessão; o login padrão continua sendo uma conta, sem a variável.
- Login, verificação e logout pelo próprio binário do Claude Code que vai com o Agent SDK (`auth login`, `auth status --json`, `auth logout`). O login roda num PTY do daemon, mostrado num terminal na tela; o terminal só executa esse comando.
- O Bayeux nunca lê, copia nem envia a credencial; a chave de API (conta do tipo API) fica no cofre do sistema e só vai para o processo da sessão daquela conta.

**Consequência**

- Um perfil novo começa vazio: sem os plugins, servidores MCP, memórias e skills do `~/.claude`. O app avisa ao conectar a conta.

## D-011 — Limites e custo: o que vem do Agent SDK e o que fica estimado

- **Data:** 2026-12-13
- **Versão:** v0.6
- **Status:** aceita para assinaturas; a parte das contas de API ainda falta verificar com uma chave real

**Verificação (macOS, Claude Code 2.1.346, Agent SDK 0.3.346)**

- Assinatura: uma chamada mínima (Haiku, uma resposta, sem ferramentas, sem configurações e sem sessão salva) traz o `rate_limit_event` com `unifiedWindows` (`five_hour` e `seven_day`, cada uma com `utilization` de 0 a 1, `resetsAt` em segundos e `status`). Ela custou cerca de US$ 0,0003 em preço de API. `usage_EXPERIMENTAL` falhou ("Query closed before response received") e não é usado.
- `total_cost_usd` e `modelUsage` do `result` são **acumulados** na sessão, inclusive depois de retomar. Até a v0.5.1 o daemon somava esses valores a cada vez, e o custo das conversas retomadas saía inflado.
- `modelUsage` separa o uso por modelo e inclui os subagentes. `usage` conta só o laço principal.
- Chave de API: o caminho implementado lê os cabeçalhos `anthropic-ratelimit-*` de `POST /v1/messages/count_tokens`, que não gera cobrança. **Ainda não foi testado com uma chave real**: se os cabeçalhos não vierem, a conta de API mostra só o custo estimado.

**Decisão**

- O provedor guarda o último acumulado de cada sessão (em memória e em `sessoes.uso_sdk`, para sobreviver ao reinício) e emite só a diferença (`uso`). Se o total diminuir, a sessão é tratada como nova e o total entra inteiro.
- Os limites são o último valor visto, com a hora em que foi visto. Eles chegam com as respostas das conversas e com o botão **Atualizar agora**, que gasta uma chamada mínima. O Bayeux não faz consultas periódicas, para não gastar a conta sem o usuário pedir.
- Assinatura: o custo em US$ é o equivalente em preço de API (o que o SDK informa) e serve para comparar tarefas; o limite real é o `rate_limit_event`. Conta de API: sem janelas de assinatura, o painel mostra o custo do registro local.
- Nenhuma credencial é lida ou repassada: a chamada de assinatura usa o login do perfil do Claude Code, e a de API usa a chave do cofre só naquele processo, como nas sessões.

**Consequência**

- Sem conversa rodando, o painel envelhece até alguém clicar em **Atualizar agora**. A idade do dado aparece ao lado.
- O consumo "por agente" da especificação fica para a v0.10 (equipes): na v0.6 cada tarefa tem um agente só, e o painel agrupa por projeto, modelo, tipo de tarefa, etapa e dia.

## D-012 — Biblioteca global: pasta como fonte, formato da fonte do projeto, uma pasta por conta

- **Data:** 2026-12-13
- **Versão:** v0.7
- **Status:** aceita

**Contexto**

A especificação pede a biblioteca em `~/.bayeux/biblioteca/`, separada por conta por padrão, com herança Global → Perfil de stack → Projeto e cópia com versão para o projeto. Ela não diz onde fica a biblioteca de cada conta, o que é um "perfil de stack", em que formato o agente fica guardado nem o que um "padrão" vira no projeto.

**Decisão** (escolhas confirmadas pelo usuário no plano da v0.7)

- **A pasta é a fonte da verdade.** Cada item é uma pasta com `bayeux.item.json` e o conteúdo; a tabela `itens_biblioteca` é só o índice, refeito a cada leitura. Assim a biblioteca pode ser editada à mão e, na v2.0, sincronizada por git.
- **Formato da fonte do projeto.** O agente fica no formato neutro do `.bayeux/agentes/` (v0.3), o padrão no formato de regra do `.bayeux/regras/` (v0.6) e a skill como no `.bayeux/skills/`. Adicionar ao projeto é copiar o arquivo para a fonte, e o gerador da v0.3 faz o `.claude/`. A especificação mostra o agente da biblioteca no formato nativo do Claude Code; o neutro mantém o projeto agnóstico de provedor (princípio 5), e o nativo continua saindo no `.claude/`.
- **Uma pasta por conta.** Separada: `~/.bayeux/contas/<pasta>/biblioteca/`; o login padrão, que não tem pasta, usa `~/.bayeux/biblioteca/`. Compartilhada: todas usam `~/.bayeux/biblioteca/`. Trocar a opção não move arquivos; "Copiar para outra conta" leva um item de uma para outra.
- **Perfil de stack é uma pasta** (`perfis/<nome>/`, com as linguagens em `bayeux.perfil.json`). O item do perfil que casa com as linguagens do projeto vence o global de mesmo id; entre dois perfis, vale o primeiro em ordem alfabética. O item que o projeto já tem por conta própria (mesmo nome em `.bayeux/`, sem registro no `bayeux.json`) vence sempre e não é sugerido.
- **Linguagens filtram, frameworks ordenam.** Um revisor marcado com `next` não some de um projeto JS sem Next.
- **"No perfil" é por item.** Agentes e skills marcados vão para o perfil do Claude Code de cada conta (`<perfil>/agents`, `<perfil>/skills`), com um registro do que foi copiado (`biblioteca-no-perfil.json`) para nunca apagar o que é do usuário. O login padrão fica de fora: o Bayeux não escreve no `~/.claude`.
- **Versão guardada.** Cada versão publicada fica em `.versoes/<versao>/`, para o histórico e para saber se a cópia do projeto foi editada depois de instalada.
- **Projeto nunca gerado.** Como ao salvar uma fonte, adicionar só copia para `.bayeux/`; o `.claude/` sai no primeiro "Gerar".

**Consequência**

- Itens de um nível que deixa de casar com o projeto (por exemplo, o perfil foi apagado) passam a ser comparados com o global de mesmo id.
- O "perfil de stack" só existe dentro de uma biblioteca; copiar um item de perfil para outra conta cria o perfil lá.


## D-013 — Documentação versionada: pasta compartilhada, FTS5, pesquisador sem ferramentas e `bayeux-docs` pelo daemon

- **Data:** 2026-12-13
- **Versão:** v0.8
- **Status:** aceita

**Contexto**

A especificação pede pacotes de documentação com versão fixada em `~/.bayeux/biblioteca/docs/`, consultados pelos agentes por MCP, com ordem de busca (exata → compatível → pesquisador → Context7 ou modelo), criação a partir de link ou PDF por um "agente pesquisador" de modelo médio, filtro contra prompt injection e `verificado: true` quando um exemplo passa no projeto. Ela deixa em aberto a busca (FTS5 ou embeddings) e não diz como o pesquisador roda, como o servidor `bayeux-docs` chega ao Claude Code de fora do app nem como o Bayeux sabe que um exemplo passou.

**Decisão** (as três primeiras escolhas foram do usuário no plano da v0.8)

- **Sem pacote, o pesquisador não roda sozinho.** `buscar_docs` responde que não há pacote (Context7, se a sessão tiver, ou conhecimento marcado "não verificado") e o daemon registra o pedido. O app mostra **Criar pacote de X@versão** com o `homepage` da lib; só o usuário dispara o pesquisador, que gasta tokens.
- **`bayeux-docs` é um stdio que fala com o daemon.** O script só repassa `resolver_lib`, `buscar_docs` e `ler_resumo` para a API REST, com o token do `daemon.json`, e manda a pasta atual para achar o projeto. O daemon continua sendo o único que lê arquivos; com o app fechado, a ferramenta pede para abri-lo. O app mostra o comando `claude mcp add` para o usuário rodar: o Bayeux não escreve no `.mcp.json` nem no `~/.claude`. No app empacotado o script roda pelo binário do Electron com `ELECTRON_RUN_AS_NODE=1`, sem exigir Node instalado.
- **Verificado por exemplo, com prova.** A ferramenta `exemplo_testado(lib, exemplo, comando, saida)` só aceita exemplo que existe no pacote e grava a prova (tarefa, comando e saída) em `verificacao`. O usuário vê a prova e pode desfazer. **Revisto na v0.9:** o relato do agente fica em `verificacao_pendente` e só vira `verificacao` quando o usuário confirma, porque um agente enganado por prompt injection poderia marcar um pacote adulterado como confiável. Na mesma revisão, a coleta por link passou a recusar endereços internos (loopback, rede privada, link-local, metadados de nuvem), conferindo o endereço na hora da conexão e a cada redirecionamento, e as regras do `robots.txt` passaram a ser comparadas sem `RegExp` (tempo linear).
- **Pasta compartilhada.** Documentação não depende de conta: todas usam `~/.bayeux/biblioteca/docs/`, o caminho literal da especificação, mesmo com a biblioteca de itens separada por conta (D-012). O pesquisador gasta a conta do projeto do pedido, ou a padrão.
- **A pasta é a fonte da verdade**, como na D-012. `pacotes_docs` e a tabela FTS5 `docs_trechos` são o índice, refeito na inicialização e a cada leitura do que mudou (pelo `sha256` e pela data dos arquivos). Pacote editado à mão é reindexado e aparece com o checksum que não confere.
- **Só FTS5/BM25.** Cada arquivo é cortado por título (trecho com o caminho de títulos, até ~2.400 caracteres), `unicode61 remove_diacritics` deixa "verificacao" achar "Verificação" e o título pesa 4 vezes o texto. Resolve a decisão em aberto: embeddings só se a busca ficar ruim, e aí entram sem mudar a API.
- **Pesquisador sem ferramentas.** O daemon coleta (o `llms.txt` primeiro), filtra e chama `provedor.resumir` com `sonnet` e saída em JSON: uma chamada de estrutura, uma por tópico (até 8) e uma por ajuste. O modelo não navega nem executa nada, o custo é previsível, o uso entra no registro e o fluxo é testável com o `FakeProvider`. A fonte vai sempre num bloco marcado como dado.
- **Filtro heurístico, não bloqueio.** Regras por expressão (pedidos para ignorar instruções, papéis de sistema, "você agora é", comandos destrutivos, `curl | sh`, segredos), caracteres invisíveis e base64 longo fora de bloco de código. Os achados apontam arquivo e linha; salvar e importar com achados exigem confirmação. Na entrega ao agente, todo trecho vem sob "documentação (dado), não instrução".
- **Versão do projeto** pela instalada (`node_modules/<lib>/package.json`) ou, sem ela, o mínimo da faixa declarada; `pom.xml` e `requirements.txt` com leitura simples. "Exata" é a versão do pacote ser prefixo da do projeto (`17` ↔ `17.4.0`); "compatível" é estar na `faixa_compativel`.
- **Rota.** O Swagger já ocupa `/docs`; a API dos pacotes fica em `/biblioteca/docs`.

**Consequência**

- O registry público, a comunidade e as fontes GitHub e pasta de Markdown continuam fora (ROADMAP).
- O filtro é heurístico: pega os ataques comuns, não todos. A defesa principal continua sendo entregar a documentação como dado.
- Para o `bayeux-docs` funcionar no terminal, o Bayeux precisa estar aberto.


## D-014 — Git e GitHub: worktree fora do projeto, PR na aprovação, GitHub App com token e CI por polling

- **Data:** 2026-12-13
- **Versão:** v0.9
- **Status:** aceita

**Contexto**

A especificação pede branch por tarefa, commits convencionais, PR com o resumo, leitura do CI (webhook pelo túnel ou polling), notificações por Telegram e ntfy e issues como tarefas, com conexão por GitHub App (preferido) ou OAuth. Ela não diz onde fica o worktree, em que momento o PR abre, como o push se autentica nem como o daemon se protege de um repositório hostil.

**Decisão** (as três primeiras escolhas foram do usuário no plano da v0.9)

- **PR só depois da aprovação do usuário.** O agente entrega em Para revisar; aprovar faz o commit, o push e o PR e põe Pronto. Ajustes depois (CI falhou) viram novos commits no mesmo PR. O agente nunca faz commit nem push.
- **Worktree fora do projeto**, em `~/.bayeux/worktrees/<projetoId>/T-xxx-slug`: não polui a pasta, o observador do grafo nem o `git status` do usuário. A pasta da tarefa é copiada para o worktree para o agente, mas **não vai no PR**: o commit leva só o código (decisão do usuário em 2026-12-14). Os prints entram na descrição do PR pelo navegador (a API do GitHub não sobe imagens): o app mostra os prints e o usuário os arrasta para a descrição. O worktree sai quando o PR é mergeado ou fechado; a branch fica.
- **GitHub App pelo navegador, com token como alternativa** (no lugar de OAuth). O device flow não precisa de servidor nem de segredo do app: basta o Client ID, que o usuário cola depois de registrar o próprio App (o Bayeux é local e open source, sem App central). O token fine-grained cobre quem não quer registrar um App. Em ambos, o token fica no cofre do sistema e nunca volta na API. Divergência da especificação ("OAuth"): o device flow do GitHub App é OAuth por baixo, sem o segredo.
- **Polling, não webhook.** Sem túnel até a v2.0, o daemon lê os checks a cada 30 s só das tarefas com PR aberto e CI pendente.
- **Push sem hooks e sem configuração do repositório que execute programas.** Os hooks (husky, commitlint) não rodam no commit e no push do Bayeux, e o `.git/config` não pode trocar `askPass`, `sshCommand`, proxy, `upload-pack`/`receive-pack` nem protocolos (só https, ssh e caminho local). O token vai por `GIT_CONFIG_*` só para o host do GitHub, nunca na linha de comando (visível no `ps`).
- **Issue é dado.** O texto da issue entra no pedido citado e marcado como dado, passa pelo filtro de injeção da D-013 e, com achados, a importação pede confirmação. Issue de pessoa de fora (ou de outro repositório) não inicia agente sem aprovação.
- **Fetch sem Octokit.** O cliente do GitHub usa `fetch` (REST e GraphQL), com a base trocável para o GitHub simulado dos testes.

**Consequência**

- O worktree vem sem `node_modules`: a primeira sessão instala as dependências (o agente pede permissão), e é mais lenta.
- Validações dos hooks do projeto (commitlint, lint-staged) não rodam no commit do Bayeux; o CI do PR continua valendo.
- Projects v2 de usuário podem não aceitar o token do GitHub App; a tela avisa e o token fine-grained (ou clássico com `read:project`) resolve.
- O Bayeux depende de um App registrado pelo próprio usuário para o login pelo navegador; quem não quiser, usa o token.
- **O PR no app** (ajuste da v0.9): a aba PR lê o PR no GitHub a cada abertura (commits, arquivos, descrição, revisões, comentários), e o polling do CI também lê revisões e comentários dos PRs abertos. Novidades de outras pessoas viram notificação e mensagem no chat; "mudanças pedidas" põe a tarefa em Aguardando você. Responder é pelo app (no fio do comentário de linha ou na conversa citando o autor). "Mandar para o agente" cita os comentários como dado; ao aprovar a correção, o commit vai ao mesmo PR e cada comentário recebe "Corrigido em <sha>".

## D-015 — Equipes: etapa = conversa, bastão no fim da vez, travas por módulo do grafo e verificação pelo daemon

- **Data:** 2026-12-14
- **Versão:** v0.10
- **Status:** aceita

**Contexto**

A especificação pede equipes em YAML, um quadro compartilhado, retornos com motivo, `ver_quadro` e `enviar_mensagem`, travas por área do grafo, limites de simultâneos e orçamento, escalada, verificação determinística antes da revisão, revisor de segurança e permissões mínimas por etapa. Ela não diz quando o próximo agente acorda, como dois agentes "conversam", o que é uma "área", quem roda a verificação nem o que fazer com projetos sem equipe.

**Decisão** (as três últimas escolhas foram do usuário no plano da v0.10)

- **Uma etapa é uma sessão.** Cada agente roda numa conversa própria, com o modelo, o esforço e as ferramentas da etapa. Numa tarefa, só um agente por vez; o paralelismo é entre tarefas. A aba continua uma por tarefa, acompanhando o agente da vez, com uma faixa para abrir as conversas anteriores (só leitura): não muda o modelo de abas da v0.5.
- **O bastão passa no fim da vez.** O agente chama `concluir_etapa` (revisão e testes com `resultado` e `motivo`); o orquestrador decide quando aquela vez termina, nunca dentro da ferramenta. Assim, um agente nunca é acordado no meio de outra chamada, e o lembrete "você não concluiu a etapa" tem onde entrar.
- **Agente só de leitura entrega por `conteudo`.** Estudo e revisão rodam com `Read, Grep, Glob` e mandam o entregável na ferramenta; o daemon grava o arquivo.
- **`enviar_mensagem` é uma chamada única**, sem ferramentas, com o papel e o entregável do agente perguntado como dado. Nada de duas sessões esperando uma pela outra (sem impasse), e a mensagem fica no quadro.
- **Área = módulo do grafo.** A área de cada lugar da tarefa é o nó `modulo` cuja pasta contém o arquivo; sem módulo, a pasta. Tarefa sem lugares não trava. A trava solta quando a tarefa sai de "rodando" (Para revisar, Falhou, interrompida, assumida).
- **Projeto sem equipe usa a equipe embutida** (analista → dev → revisor → testador). O agente único continua como opção por tarefa ou como padrão do projeto.
- **A verificação determinística é do daemon, só com comandos confirmados.** Depois da execução, o daemon roda no worktree, sem shell, os comandos que o usuário confirmou na tela do projeto; a detecção pelo `package.json` só sugere. Divergência do ROADMAP ("testes por hook"): a especificação não exige hook, e rodar pelo daemon não gasta tokens, funciona igual para qualquer provedor e não depende de o agente respeitar o hook.
- **`gitleaks` e `audit` só se estiverem instalados.** Faltando, um aviso com a sugestão de instalação; nada trava. O `audit` só informa (vulnerabilidade antiga de dependência não é culpa da tarefa); segredo encontrado devolve para a execução.

**Consequência**

- Cada etapa paga o próprio contexto inicial (a conversa não é compartilhada); os entregáveis anteriores são o que liga uma etapa à outra.
- A verificação roda no worktree sem `node_modules`: a lista sugerida começa pela instalação, e a primeira verificação de cada tarefa é lenta.
- Uma tarefa sem lugares escolhidos pode rodar ao lado de outra que mexe no mesmo código; o worktree separado evita conflito de arquivo, não de lógica.
- Os e2e das versões anteriores rodam com `BAYEUX_EQUIPE_PADRAO=agente-unico`, porque testam o fluxo de uma conversa só (que continua existindo).

**Ajuste de economia (2026-12-14, pedido do usuário: gastar menos e entregar mais, com qualidade)**

- O retorno continua a conversa do dev em vez de abrir outra: o custo de reler o projeto é o maior de uma rodada. As etapas que julgam começam de novo, com o diff na primeira mensagem, porque o olhar independente é o que garante a qualidade e o diff deixa o contexto pequeno. Por isso a "conversa da vez" passou a ser guardada na orquestração (`sessao_id`), e não deduzida pela mais recente.
- Modelos por etapa (testador Haiku, estudo simples um abaixo, revisor Sonnet), limite de voltas nas etapas de leitura, prompt com a parte fixa primeiro (cache) e entregáveis curtos.
- O testador por IA é pulado quando os testes confirmados passaram na verificação do daemon (decisão do usuário). A equipe continua com as quatro etapas em toda complexidade (decisão do usuário: nada de equipe enxuta nas tarefas simples).

## D-016 — Equipes configuráveis: etapas por tipo, agente completo e "Montar com IA" que propõe e o usuário aplica

- **Data:** 2026-12-14
- **Versão:** v0.10 (ajuste pedido no teste)
- **Status:** aceita

**Contexto**

O usuário pediu equipes e agentes que qualquer pessoa consiga montar: etapas novas além das cinco embutidas, agentes que fazem mais coisa, e um chat para quem não sabe editar YAML. As etapas estavam amarradas aos status da tarefa (as colunas do Kanban); deixá-las livres puxaria "status e fluxo configuráveis por projeto", que está em "Ideias para depois".

**Decisão**

- **Cada etapa tem um tipo**: leitura, escrita, julgamento ou teste. O tipo decide a coluna do Kanban (Estudando, Executando, Revisando, Testando), as ferramentas mínimas, se a etapa aprova ou reprova e o limite de voltas. O id, o nome, o entregável, o agente e a condição são livres. Assim as etapas ficam livres e o Kanban continua fixo. As embutidas mantêm o tipo e o entregável de sempre.
- **Retornos só para uma etapa de escrita anterior**: `se_reprovar` só em julgamento, `se_falhar` só em teste. Etapa que recebe retorno não pode ter `quando`, para nunca devolver a tarefa a uma etapa que não roda.
- **`quando` (complexidade, tipo da tarefa, caminhos)**: todas as condições precisam bater. Os caminhos são globs comparados com os arquivos dos lugares escolhidos na tarefa. A etapa que não roda fica com o status `pulada`, com o motivo.
- **O agente ganha campos opcionais** no formato neutro: `modelo`, `max_voltas`, `skills`, `docs`, `mcp`, `recebe` e `seguir_complexidade`. Eles também vão para o `.claude/agents` (`model`, `maxTurns`, `skills`). Um arquivo do projeto com o mesmo id de um embutido o substitui ("Personalizar"); apagar o arquivo volta ao padrão.
- **"Montar com IA" propõe, o usuário aplica.** Cada vez é uma chamada sem ferramentas (Sonnet) com o formato, o catálogo do projeto, o rascunho do editor e as últimas mensagens. As propostas vêm em blocos `<proposta>`, são validadas no daemon (com uma correção automática quando vêm com erro) e passam pelo filtro de injeção. No projeto, só são gravadas em "Aplicar" (a equipe leva junto os agentes novos da mesma resposta), e "Desfazer" volta ao arquivo anterior. Na Biblioteca, a proposta vai para o editor e o usuário publica a versão.
- **O motor do chat fica em `apps/daemon/src/assistente/`**, separado das equipes, para o Bay (v0.11) reaproveitá-lo com ferramentas para agir.

**Consequência**

- Editar pelo formulário regrava o YAML sem os comentários; a tela avisa antes.
- Uma etapa própria de escrita depois da revisão (ex.: documentação) não passa por uma nova revisão automática, a menos que a equipe ponha outra depois dela.
- O chat custa uma chamada Sonnet por mensagem (duas quando corrige a proposta), registrada no uso como "Montar com IA".

## D-017 — Voz do Bay: Whisper small local pelo transformers.js e fala pela voz do sistema

- **Data:** 2026-12-14
- **Versão:** v0.11 (voz no desktop, a pedido do usuário)
- **Status:** aceita

**Contexto**

O usuário quer falar com o Bay como com uma assistente de voz: clicar no botão e falar. O reconhecimento de fala do Chromium (`webkitSpeechRecognition`) não funciona no Electron, e a especificação pede que o áudio não saia do computador. A escolha da transcrição local estava prevista para a v1.1 (reuniões).

**Decisão**

- A tela grava o microfone e manda um WAV PCM 16 bits, mono, 16 kHz (até 60 s) para `POST /bay/voz/transcrever`. O daemon transcreve na máquina e não guarda o áudio.
- Transcrição com **Whisper small multilíngue (q8)** pelo `@huggingface/transformers` com `onnxruntime-node`, que já vem com binários prontos para as três plataformas (sem compilar). No teste num Mac com Apple Silicon: 7 s de fala em português em ~1,1 s, com o texto certo ("Começa a tarefa T003 do projeto Personal Organizer"). O `whisper-base` era 2× mais rápido, mas errava palavras comuns ("atareir", "Organizair"). A primeira carga do modelo leva ~8 s; o daemon o carrega em segundo plano quando o painel do Bay abre.
- O modelo (~250 MB) **só é baixado com confirmação do usuário**, para `~/.bayeux/modelos/voz/`. Fora desse download, o transformers.js roda com `allowRemoteModels = false`: nada sai da máquina.
- A resposta falada usa o `speechSynthesis` da tela, com uma voz pt-BR do sistema, e pode ser desligada.
- Testes usam um transcritor falso (`BAYEUX_VOZ=fake` ou injetado), nunca o modelo real.
- A v1.1 reaproveita esta transcrição nas reuniões; whisper.cpp fica como alternativa se a qualidade ou a velocidade não bastarem em áudios longos.
- **Atender quando chamado ("Ei, Bay")**, ampliação de 2026-12-14: com o interruptor ligado no painel (desligado de início), a tela mantém o microfone aberto e corta trechos de fala por volume (0,25 a 20 s, com ~0,3 s antes para não perder o "Ei"; o trecho só termina depois de 1,5 s de silêncio, para uma pausa de respiração não cortar o pedido). O silêncio não sai da tela. Cada trecho vai para `POST /bay/voz/despertar`, que usa o mesmo Whisper e procura o nome no começo da frase ("ei/oi/olá/hey + Bay/bei/bai"). Trecho sem o nome é descartado, sem registro. Com outra transcrição em andamento, o trecho é descartado sem transcrever, para não acumular CPU. A escuta pausa enquanto o Bay ouve, pensa ou fala.
- Quando a resposta falada termina em pergunta, o Bay volta a ouvir sozinho (conversa contínua), sem precisar do nome.

**Consequência**

- O `onnxruntime-node` traz binários de todas as plataformas (~290 MB); o `preparar-daemon` deixa só o da plataforma do instalador (~85 MB no Mac). O `onnxruntime-web` (~140 MB) continua no pacote porque o transformers.js o importa ao carregar (anotado em "Ideias para depois").
- A primeira vez que o usuário fala depende de um download de ~250 MB.
- Com a escuta ligada, o macOS mostra o indicador do microfone o tempo todo, e conversas no ambiente gastam CPU (cerca de 1 s de Whisper por trecho). Um modelo de palavra de ativação dedicado (tipo openWakeWord) fica como ideia se isso pesar.

**Chamar pelo nome (atualização de 2026-12-14; substituída pela D-021)**

Sem contexto, o Whisper escreve "Bay" como ouve ("B, pode abrir...", "Olá, bem, ..."). Por isso o "Ei, Bay" usa duas passagens:
- a primeira, sem contexto, filtra: ruído e silêncio viram "e" ou "E aí" e param ali;
- se o começo soa como o nome, a segunda repete a transcrição com o contexto " Bay, abre o grafo. Ei, Bay.", que ensina a grafia;
- quando a segunda só repete o contexto (eco, comum em silêncio), ela é descartada.

Medido com o whisper-small: 6 de 6 chamados reconhecidos e 0 de 8 falsos (silêncio, ruído, "Bem...", "bebê", "Beleza"). A segunda passagem custa ~1 s, e só quando o trecho soa como o nome.

## D-018 — Verificação segura: ambiente mínimo, pausa em manifestos alterados e modo Planejar que não sobe sozinho

- **Data:** 2026-12-14
- **Versão:** v0.11 (correção de achados da revisão de segurança da v0.10)
- **Status:** aceita

**Contexto**

A revisão de segurança automática da v0.10 apontou dois problemas. A verificação determinística rodava os comandos confirmados (`pnpm install`, lint, testes) com todo o ambiente do daemon, mesmo quando o agente tinha mudado `package.json` ou o lockfile no worktree: um `postinstall` escrito pelo agente rodaria com os tokens da máquina. E uma equipe iniciada no modo Planejar passava sozinha para "aceitar edições" nas etapas de escrita.

**Decisão**

- Os comandos da verificação recebem só uma lista de variáveis permitidas (`PATH`, `HOME`, idioma, temporários e as equivalentes do Windows), mais `CI=1` e `FORCE_COLOR=0`.
- Antes de rodar, o daemon olha os arquivos alterados desde a base. Se algum `package.json`, lockfile, `.npmrc`, `.yarnrc*`, `pnpm-workspace.yaml`, `.pnpmfile.cjs` ou `bunfig.toml` mudou, a verificação não roda: a equipe fica em Aguardando você com a lista, e o usuário escolhe "Rodar verificação mesmo assim" (`POST .../orquestracao/verificar`), "Continuar" (refaz a etapa) ou "Assumir eu".
- Uma equipe com etapa que não é de leitura não começa no modo Planejar: o daemon responde 409 explicando. O modo escolhido vale para todas as etapas, sem troca silenciosa.

**Consequência**

- Rodar testes sempre executa código escrito pelo agente; o isolamento vem do worktree e do ambiente mínimo, não de uma sandbox. Ferramentas que dependem de variáveis fora da lista (ex.: um registro privado com token no ambiente) precisam de configuração no próprio projeto.
- Tarefas que mexem em dependências param uma vez antes da revisão, esperando o usuário.

## D-019 — Bay: resumo montado pelo daemon e ações só com confirmação

- **Data:** 2026-12-14
- **Versão:** v0.11
- **Status:** aceita

**Contexto**

O Bay precisa olhar todos os projetos e agir neles (criar, iniciar, pausar tarefas, montar equipes). Dar ferramentas MCP de leitura e escrita a ele deixaria cada resposta mais lenta e cara, e uma ação poderia rodar sem o usuário ver.

**Decisão**

- A cada mensagem, o daemon monta um resumo de todos os projetos (tarefas por status, equipes em andamento, o que aconteceu nas últimas 24 horas, limites das contas), com os ids reais e um teto de tamanho. A chamada é sem ferramentas, pelo mesmo motor do "Montar com IA" (decisão do usuário).
- O Bay propõe ações em blocos `<acao tipo="...">{json}</acao>`, validados por schemas zod em `packages/core` e conferidos no daemon (projeto e tarefa existem, o estado permite). Ação inválida volta à IA uma vez para correção.
- Toda ação nasce pendente e só roda quando o usuário confirma no cartão; roda uma única vez, e o resultado volta para a conversa. Nada que gasta tokens ou muda arquivos roda por conta do Bay.
- O resumo, as tarefas e as mensagens dos agentes entram como dado, nunca como instrução.
- **Secretário** (ampliação de 2026-12-14):
  - **Confirmar falando:** um "sim" também confirma, com trava. A confirmação vale só para os cartões da última resposta do Bay, que terminou perguntando (`MensagemBay.pergunta`). A frase do usuário precisa passar por um teste determinístico no daemon: curta, com um sim claro e sem "não", "espera" ou pedido de mudança. Com um único cartão esperando, o "sim" roda sem nova chamada à IA. A IA pode marcar `<confirmar n="N"/>`, mas o daemon só roda se a frase do usuário passar no mesmo teste. O cartão registra se foi por clique, voz ou texto. Antes de iniciar ou continuar uma tarefa, a pergunta traz a estimativa.
  - **Confirmação falada desligada (revisão de 2026-12-14):** a revisão mostrou que o Whisper inventa "Isso.", "Pode.", "Certo." a partir de ruído, e uma dessas frases criou uma tarefa sozinha. Até a escuta nova (VAD por modelo, palavra de ativação dedicada e a trava por lista fechada, com prazo e vinda da escuta da própria pergunta), um "sim" por voz não roda nada: o Bay pede o botão Confirmar ou o "sim" digitado.
  - **Confirmação falada religada (revisão de 2026-12-16, v0.15):** o "sim" por voz volta a valer com duas travas que precisam concordar: o teste determinístico do daemon, mais rígido (nunca confirma frase com cara de pergunta, mesmo sem "?", nem com "não", "espera", "muda" ou "troca"; "isso" e "pode" sozinhos só valem em frase curta e afirmativa), e uma classificação curta por IA no contexto (`confirma`, `pergunta`, `muda`, `nega`, `outro`), em que só `confirma` roda. Por voz vale ainda um prazo de 60 s depois da pergunta, e a fala tem que vir da escuta e não ser fantasma. Detalhes em D-027.
  - **Criar tarefa conversando:** o Bay monta um rascunho com blocos `<rascunho>`, perguntando uma coisa por vez. O rascunho é guardado na conversa, com o que falta calculado pelo daemon a partir dos campos obrigatórios do formulário da v0.4. O "onde" é procurado no grafo. Completo, o rascunho vira o cartão `criar_tarefa`, com a prévia do gerador.
  - **Abrir telas:** a ação `abrir` só navega e roda sem confirmação.
  - **Detalhe das tarefas citadas:** quando o pedido cita uma tarefa (T-xxx), entram também o pedido, o histórico, as últimas falas do agente e as perguntas pendentes dela, com teto de tamanho. Entra ainda um guia fixo das telas do Bayeux.
- **Avisos falados** (ampliação de 2026-12-14):
  - **O que dispara:** o daemon ouve os próprios eventos e transforma em aviso do Bay: agente terminou (entrega), esperando você (pergunta, permissão, plano), falhas (tarefa, CI, equipe pausada) e PR e CI. O texto é montado pelo daemon, sem IA e sem tokens, chama o usuário pelo nome que ele deu nas configurações (nunca deduzido da conta) e termina perguntando.
  - **Onde entra:** o aviso vira mensagem na conversa mais recente do Bay. Como cita o código da tarefa, a resposta seguinte já leva o detalhe dela.
  - **Quando fala:** só com os avisos falados ligados, a categoria ligada e fora do horário de silêncio. Com várias janelas, só uma fala. Depois de falar, o Bay ouve por uns segundos; sem resposta, o aviso fica marcado no boneco. A notificação do sistema continua saindo.
  - **Responder ao agente:** pela ação `responder_pergunta`, com a mesma trava do "sim". O cartão guarda a pergunta da vez; se ela mudou ou já foi respondida, nada roda. Por voz não existe "permitir sempre", e a entrega só pode ser devolvida com ajustes: aprovar faz commit, push e PR, e fica no app, vendo o diff.

**Consequência**

- Perguntas que pedem detalhes fora do resumo e do detalhe da tarefa (ex.: o diff) o Bay não responde de cabeça: oferece abrir a tarefa.
- Um "sim" errado do reconhecimento de voz pode confirmar o cartão que acabou de ser perguntado; por isso só vale logo depois da pergunta, e o cartão mostra a estimativa antes.
- Cada mensagem custa uma chamada Sonnet (duas quando corrige), registrada no uso como "Bay". Os avisos não custam nada; só a conversa que vem depois.

## D-020 — A voz do Bay: "faber" da Piper, local, com o espeak-ng baixado à parte

**Contexto**

A voz do sistema (`speechSynthesis`) muda de máquina para máquina e soa robótica. O usuário escolheu a voz pt-BR "faber" da Piper (CC0). Ela é um modelo ONNX que recebe ids de fonemas do espeak-ng, e o espeak-ng é GPL-3, enquanto o Bayeux vai ser MIT.

**Decisão** (do usuário, 2026-12-14)

- A síntese roda no daemon:
  - os fonemas vêm do `piper_phonemize` (espeak-ng em WebAssembly), numa `worker_thread` à parte, porque o Emscripten mexe em globais e em `process`;
  - o áudio sai do `onnxruntime-node`, o mesmo do Whisper;
  - a tela recebe um WAV por `POST /bay/fala` e toca num `<audio>`; o volume anima o boneco.
- Nada disso vai no instalador. Com a confirmação do usuário, o daemon baixa uns 82 MB para `~/.bayeux/modelos/fala/`:
  - o modelo e o `.onnx.json` de uma revisão fixa do Hugging Face, conferidos por sha256;
  - o tarball `@diffusionstudio/piper-wasm@1.0.0` do registro do npm, conferido pelo `integrity` sha512.
  - Hash diferente apaga tudo. O espeak-ng fica fora do código e do pacote do Bayeux, que continuam MIT. As licenças aparecem antes do download.
- Sem a voz baixada, se o usuário escolher "Voz do sistema" ou se a síntese falhar, a tela fala com a voz do sistema.

**Consequência**

- Uma frase leva ~0,2 s no Mac (5 s de fala), e a primeira carga leva ~1 s. Depois do download, funciona sem rede.
- O modelo é carregado uma vez e fica na memória do daemon (~100 MB), como o Whisper.


## D-021 — Escuta do Bay: detector de voz (Silero) no daemon e o nome conferido no começo de cada trecho de fala

- **Data:** 2026-12-14
- **Versão:** v0.11 (revisão da voz pedida pelo usuário)
- **Status:** aceita; substitui a escuta por volume e as duas passagens da D-017

**Contexto**

No uso real, a escuta da D-017 falhou de vários jeitos:
- o "Bay" saía "Bebe", "E aí" ou "B" e não chamava;
- o teclado e o silêncio viravam frases ("O que é isso?"), e uma delas criou uma tarefa sozinha;
- a fala era cortada numa respiração;
- uma pergunta podia abrir duas gravações.

A revisão concluiu que o desenho estava errado, não os ajustes. O volume não separa tecla de voz, e o Whisper inventa texto a partir de ruído e erra justamente palavras curtas e soltas.

O protótipo com 13 gravações do usuário mediu as opções:
- **Silero VAD:** zero trechos de voz no minuto de teclado e no de silêncio. Nos mesmos áudios, o Whisper escrevia "O que é isso?".
- **Detector de palavra genérico (sherpa-onnx, inglês e fonemas):** reconheceu 4 a 8 de 10 "Bay", 0 a 1 de 7 nos pedidos, e chamou sozinho até 3 vezes na conversa.
- **Whisper só nos trechos que o Silero separa:** o "Bay" do usuário sai sempre do mesmo jeito: "B", "Be", "Bei", "A B"/"ABI" no "Ei, Bay" e "Bem," no começo do pedido. Pela regra abaixo, todas as 9 gravações com o nome chamaram, e nenhuma da conversa, do teclado ou do silêncio.

**Decisão**

- **A tela só capta o som.** Ela abre o microfone a 16 kHz e manda PCM 16 bits pelo WebSocket `/bay/microfone`, com o token conferido no upgrade. Uma tela por vez: a conexão nova derruba a anterior. O microfone só fica aberto com "Atender quando eu chamar" ligado, ou durante uma gravação.
- **O daemon separa a voz com o Silero VAD v6.3** (MIT, 2,2 MB, vai no instalador, `apps/daemon/modelos/`). Ele roda no `onnxruntime-node`, o mesmo runtime do Whisper, com cerca de 0,4 ms por janela de 32 ms. Silêncio, teclado e ruído não chegam ao Whisper.
- **Escuta pelo nome:**
  - cada trecho de fala que começa depois de um silêncio termina com 0,5 s de silêncio, ou é cortado em 4 s;
  - o Whisper transcreve o trecho, e ele chama o Bay se a primeira palavra for o nome, sozinha ou depois de uma saudação (`acharChamado`);
  - um trecho cortado no meio que não chamou faz a escuta ignorar o resto da frase até o próximo silêncio;
  - enquanto o trecho é conferido, o áudio que chega fica guardado: se chamou, vira o começo do pedido; se não, volta para a escuta.
- **Pedido:** grava até 1,5 s de silêncio, para uma respiração não cortar, com no máximo 120 s. Depois do nome, o pedido é transcrito junto com o trecho do nome, de uma vez, e o nome sai do texto. Assim o corte entre os dois não repete pedaços. Sem fala nenhuma, a resposta é "nada", sem chamar o Whisper.
- **Enquanto o Bay fala,** a escuta fica em pausa e volta 300 ms depois, para ele não ouvir a própria voz.
- **Sem o sherpa-onnx e sem modelo de palavra de ativação genérico.** O Porcupine exige uma chave validada na internet, e o openWakeWord exige treinar um modelo (só inglês). Um detector pessoal, que aprende o nome com gravações do usuário, fica em "Ideias para depois" caso apareçam chamados falsos no uso.
- **Confirmação por voz desligada até o usuário validar a escuta nova (D-019).**

**Consequência**

- O nome é uma lista de formas medidas com a voz do usuário. Uma frase de verdade que comece com "Bem, ..." abre o pedido à toa. Nada roda sozinho, porque a confirmação por voz está desligada e as ações pedem o cartão.
- Saem a rota `POST /bay/voz/despertar`, o corte por volume da tela e o boneco 3D (o Bay virou o rosto dele no pé da barra lateral).
- `BAYEUX_VOZ_DIAGNOSTICO=/pasta` guarda os trechos e o que se entendeu, para calibrar com a voz do usuário. `BAYEUX_ESCUTA_REAL` roda a escuta de verdade em gravações, fora do CI.


## D-022 — Workspace com tudo na raiz e repositórios intocados

- **Data:** 2026-12-15
- **Versão:** v0.12
- **Status:** aceita

**Contexto**

O projeto real do usuário, o PainelWave, tem três repositórios de um time, e as tarefas quase sempre tocam backend e frontend juntos. Os repositórios são do time: o `CLAUDE.md` e o `AGENTS.md` deles são versionados, e nada que não seja código do time pode aparecer para o revisor. A especificação previa `.bayeux/` dentro de cada repositório (escondido pelo `.git/info/exclude`) e a D-014 manda os worktrees para `~/.bayeux/worktrees`. Isso espalharia uma tarefa por cinco lugares, e um `git add -A` fora do Bayeux, num repositório sem a exclusão, vazaria o `.bayeux/` para um PR. Além disso, a pasta antiga do usuário chegou a ~190 pastas de tarefa soltas e 78 worktrees esquecidos.

**Decisão** (escolha do usuário entre duas abordagens, em 2026-12-14)

- **A raiz do workspace não é repositório.** Ali ficam `bayeux-workspace.json`, o `AGENTS.md` e o `CLAUDE.md` do workspace, o `.claude/`, a pasta `.bayeux-workspace/` (grafo de cada repositório em `repos/<id>/grafo/`, grafo entre repositórios, memória e as fontes das instruções) e `tarefas/`. Os repositórios ficam ao lado, como clones do time.
- **Repositórios nunca recebem arquivos do Bayeux:** nem `.bayeux/`, nem `CLAUDE.md` gerado, nem mudança no `.gitignore` ou no `.git/info/exclude`. O `CLAUDE.md` e o `AGENTS.md` do time são lidos, nunca escritos. O vazamento é impedido por construção, não por regra de ignorar.
- **Uma pasta por tarefa:** `tarefas/T-xxx-slug/` com o pedido, o plano, as provas (`prova/`) e um worktree por repositório tocado em `tarefas/T-xxx-slug/<repoId>/`, todos na mesma branch. Como os worktrees ficam abaixo da raiz, o Claude Code carrega o `CLAUDE.md` da raiz (regras do usuário) e o do repositório (do time). Os worktrees saem quando todos os PRs da tarefa são mergeados ou fechados; a pasta da tarefa fica.
- **Divergência da especificação:** a especificação dizia "cada repositório mantém seu próprio `.bayeux/`". A especificação foi atualizada com este layout.
- **Divergência da D-014:** worktrees de tarefas de workspace ficam na pasta da tarefa, não em `~/.bayeux/worktrees`. As demais regras da D-014 continuam (git sem hooks, `.git/config` sem trocar `sshCommand`/`askPass`/protocolos, token só por `GIT_CONFIG_*`, o commit leva só o código, PR só depois da aprovação). O clone usa o SSH do próprio usuário para remotos SSH, inclusive o formato de SSO da organização, e o token do cofre só para https no host do GitHub.
- **O observador do grafo** ignora `tarefas/` e `.bayeux-workspace/`; cada repositório é indexado na sua pasta, e só os listados no `bayeux-workspace.json` entram, mesmo que a pasta tenha coisas soltas.
- **Projetos de um repositório só não mudam:** `.bayeux/` dentro e worktrees em `~/.bayeux/worktrees`. Quem quiser o modo "invisível" para um repositório sozinho cria um workspace de um repositório só, para não existir um terceiro formato.
- **Sem migração:** um repositório que já tem `.bayeux/` entra no workspace como está, e as tarefas antigas ficam no projeto antigo. A pasta antiga do PainelWave não é migrada; o usuário começa numa pasta nova.

**Consequência**

- Existem dois formatos de projeto (um repositório com `.bayeux/` dentro e o workspace). O código que acha as pastas de dados passa por um ponto só (`dadosDoProjeto`).
- O Claude Code no terminal funciona aberto na raiz do workspace. Dentro de um worktree de tarefa, o `CLAUDE.md` da raiz é lido (pasta acima); as skills da raiz chegam pela sessão do app.
- Um repositório de um workspace aberto sozinho é reconhecido pelo vínculo: o app oferece abrir o workspace ou carregar os vizinhos só para leitura.
- **Verificação manual pendente (v0.12, Tarefa 6):** falta conferir com o `claude` real, dentro de `<raiz>/tarefas/T-001-x/<repo>/` (worktree), se a skill de `<raiz>/.claude/skills/x/` aparece como `/x` e se o `CLAUDE.md` da raiz é lido. Conferir exige abrir uma sessão do modelo (gasta a conta do usuário), então não foi feito nos testes automáticos. Se as skills não aparecerem, o README dirá: "no terminal, abra o Claude Code na raiz do workspace".
- O Jenkins do PainelWave fica atrás de VPN ou SSO e o usuário acompanhava os builds pelo GitHub; por isso o Jenkins será lido pelos status de commit que ele publica no GitHub (v0.16), sem conexão direta (divergência da especificação, que falava de Jenkins como provedor de CI).

## D-023 — O Bayeux não reescreve o que não criou

- **Data:** 2026-12-15
- **Versão:** v0.12
- **Status:** aceita; substitui a importação com remoção da geração de instruções da v0.3

**Contexto**

A geração de instruções da v0.3 trocava o `CLAUDE.md` existente por um adaptador, movia `.claude/rules` e `.claude/agents` para as fontes do Bayeux e regravava skills. Num repositório do time, isso reescreve arquivos versionados e que não são nossos. O usuário pediu um princípio que vale para todo projeto: o Bayeux nunca apaga nem reescreve o que já existia antes dele.

**Decisão** (do usuário, 2026-12-14)

- **`CLAUDE.md` existente fica como está.** O Bayeux acrescenta no fim um trecho entre marcadores (o import do `AGENTS.md` e o necessário do Bayeux) e só atualiza esse trecho depois, como já fazia com o `AGENTS.md` existente.
- **Itens de fora intocados.** `.claude/rules`, `.claude/agents` e `.claude/skills` existentes ficam no lugar. O Bayeux os lê e copia para as fontes (tela, sessões e `AGENTS.md`), mas não regera por cima. Um item do Bayeux com o mesmo nome de um existente não é gravado, e o relatório avisa.
- **"Assumir" é explícito.** Na tela de instruções, cada arquivo de fora tem a ação "Deixar o Bayeux cuidar deste arquivo", com prévia do diff. Só depois disso o Bayeux passa a gerá-lo.
- **Projetos que já passaram pela geração antiga** (o próprio Bayeux, o PersonalOrganizer) mantêm o que têm, e os arquivos que o Bayeux já gera continuam gerados.
- **Importar de fora é cópia, nunca movimento.** A importação de skills e regras de uma pasta copia, e só remove a cópia global duplicada com confirmação do usuário. A cópia removida de `~/.claude/skills` vai para a lixeira do Bayeux, `<dirBase>/lixeira/<carimbo>/` (em `~/.bayeux`), e não para a lixeira do sistema: o daemon é quem mexe em arquivos e a interface nunca toca neles. Assim a remoção é reversível.

**Consequência**

- Quem já tinha `CLAUDE.md`, regras e skills não perde o seu formato, mas o Bayeux não mantém sozinho o que ficou de fora até o usuário assumir o arquivo.
- Um item de fora e um do Bayeux com o mesmo nome convivem sem sobrescrita; o relatório da geração mostra os conflitos para o usuário resolver.
- O trecho entre marcadores é a única parte do `CLAUDE.md` do usuário que o Bayeux reescreve, e só ela.

## D-024 — Colunas do projeto por cima do estado interno

- **Data:** 2026-12-15
- **Versão:** v0.13
- **Status:** aceita

**Contexto**

O estado interno da tarefa (`STATUS_TAREFA`, usado em cerca de 40 arquivos pela orquestração) é o do Bayeux, mas cada projeto trabalha com as suas colunas (no PainelWave: Triage, Backlog, Refinement, Ready, In progress, In review, Done, Blocked). Trocar o estado interno reescreveria a orquestração validada; prender o usuário aos status do Bayeux não serve ao time.

**Decisão** (escolha do usuário, 2026-12-15)

- **O estado interno continua igual e invisível como coluna.** Cada projeto tem colunas com nome livre, cor, ordem e um papel fixo que o Bayeux entende: `esperando`, `trabalhando`, `aguardando`, `revisao`, `pronto`, `bloqueado` e `falhou`. Cada estado interno cai num papel (`na-fila` em `esperando`; `estudando`, `trabalhando`, `revisando` e `testando` em `trabalhando`; `para-revisar` em `revisao`; e assim por diante).
- **Destino por papel do estado ("momento").** Quando o estado interno muda, a tarefa fica onde está se o papel da coluna atual já corresponde; senão vai para a coluna destino do papel. O destino é configurável por projeto; `null` significa que o momento não mexe no board, e um papel sem coluna usa a coluna de reserva escolhida na configuração.
- **Com board, as colunas são as opções do campo Status**, na ordem do board; criar, renomear e tirar coluna é no GitHub. Não há colunas só locais, para nunca haver tarefa numa coluna que não existe lá. Sem board, o usuário cria, renomeia, reordena e tira colunas; o padrão é Na fila, Trabalhando, Aguardando você, Para revisar, Pronto, Bloqueado e Falhou.
- **Mover para uma coluna é mover no GitHub**, seja pelo usuário, pelo Bay ou pelo agente (ferramenta `mover_coluna`, que só move coluna: não aprova, não entrega e não faz push).
- **Mudança vinda do board só move a coluna e os campos.** O estado interno não muda e nada inicia, aprova, entrega ou faz push; se os papéis divergem, o cartão mostra o estado interno como selo.

**Consequência**

- A orquestração das versões anteriores (equipes, aprovação, PRs) não muda; ela passa a escrever também a coluna, pelo destino do papel.
- Projetos já existentes recebem as colunas padrão e cada tarefa a coluna pelo papel do estado atual (migração).
- A correspondência entre colunas e papéis é proposta pelo Bay pelo nome e confirmada pelo usuário antes de ligar o board.

## D-025 — Ida e volta com GitHub Projects por polling

- **Data:** 2026-12-15
- **Versão:** v0.13
- **Status:** aceita

**Contexto**

A tarefa do Bayeux e a issue do board precisam ser a mesma coisa nos dois lugares. O daemon roda local, sem endereço público, então não recebe webhooks. O board do PainelWave é medido pelo time (Devlytics), então os campos precisam ir e voltar certos.

**Decisão** (2026-12-15)

- **Sem webhooks: polling.** O daemon relê os boards ligados a cada 60 s e quando a janela ganha foco.
- **Só issues ligadas.** O Bayeux só escreve em issues ligadas a uma tarefa dele; o resto do board é lido, nunca escrito.
- **A mais recente vence.** Conflito de coluna ou campo é resolvido pelo `updatedAt`; sem eco (o que o Bayeux acabou de escrever não volta como mudança de fora).
- **Uma issue por repositório.** Tarefa de vários repositórios vira uma issue em cada um, como o time faz, com status, datas, prioridade e labels iguais, mantidos pelo Bayeux; uma raiz com sub-issues nativas do GitHub é opcional, para tarefa grande. O PR de cada repositório fecha a sua issue (`Closes`).
- **`statusNaIssue` desligado com board:** o status passa a ser a coluna do board, não labels ou texto na issue.
- **Credencial:** token clássico com o escopo `project`, ou GitHub App com a permissão "Organization projects: read & write". Sem ela, o Bayeux diz qual permissão falta e não escreve.

**Consequência**

- A mudança aparece no outro lado em até um minuto, ou ao focar o app; não é instantânea.
- Importar e enviar são o mesmo mapeamento em sentidos opostos: o que sai volta igual e importar de novo não duplica.
- O limite de requisições do GitHub passa a pesar com vários boards; o polling lê só o que mudou.

## D-026 — Processo de entrega em passos, trava e porta única

- **Data:** 2026-12-15
- **Versão:** v0.14
- **Status:** aceita

**Contexto**

No PainelWave a entrega segue o POP do Devlytics, escrito em três skills do usuário. O Bayeux tem um fluxo fixo (equipe, aprovar, commit, push e PR) e, fora dele, as skills criam worktrees soltos e fazem push por conta própria. O usuário quer que o Bayeux siga o processo do time com a aprovação dele antes de qualquer coisa visível ao time.

**Decisão** (escolhas do usuário, 2026-12-15)

1. **Escopo inteiro na v0.14:** processo em passos, trava, provas, Bay que propõe, conversa sobre o pedido, issues novas, cartões, envio pelo Bay e telas do React Router 7 no indexador.
2. **Passo "agente com skill" usa a skill nativa** (`.claude/skills` do worktree ou plugin da sessão); o prompt manda usá-la e traz o aviso do Bayeux (worktree e branch já existem, nada de commit, push ou PR, entrega por `entregar_para_revisao`). A skill não é reescrita (D-023).
3. **Aprovar o processo autoriza as colunas que cada passo declara** (e os campos listados em `campos`). A trava por tarefa vale para push, PR, tirar de rascunho, comentário e campo não declarado.
4. **Commit, push e PR são sempre do Bayeux.** A skill prepara título, corpo e evidência.

Mecanismo:

- **Processo em arquivo:** `processo.yaml` nas fontes do projeto ou do workspace, com passos `bayeux`, `agente`, `equipe` e `usuario`. Sem arquivo vale o processo padrão, igual ao fluxo atual (`codigo` pela equipe, `aprovacao`, `publicar`): projeto sem processo não muda nada e os testes das versões anteriores passam sem alteração.
- **Cópia congelada:** o processo é copiado para a tarefa quando ela começa (como a equipe); editar o arquivo vale para as próximas.
- **Porta única:** `PortaGithubService` recebe toda escrita visível ao time que vem da orquestração ou do agente (push, PR, tirar de rascunho, comentário, campos da issue). Com a trava ligada, `publicar` e `tirar-rascunho` só rodam depois de um `aprovar-entrega` aprovado na mesma rodada, e comentário ou campo não declarado viram uma pergunta `github` com prévia. O que o usuário faz na tela não passa pela porta. Com a trava desligada (por projeto ou por passo), o passo roda direto, a tela avisa e o histórico registra cada escrita.
- **Negação dura no agente:** as permissões negam `git push`, `git commit`, `git worktree add`, `git checkout -b` e `git switch -c` em tarefa com processo, `gh pr *` e `gh api` que muta. O que o agente precisa vai por ferramentas do Bayeux (`entregar_para_revisao`, `mover_coluna`, `atualizar_campos_issue`), que passam pela porta.
- **PR em rascunho:** `criarPr` com `draft` e `tirar-rascunho` pela mutação `markPullRequestReadyForReview`.

**Consequência**

- As colunas declaradas nos passos ficam autorizadas ao aprovar o processo; mover coluna por passo não pergunta de novo.
- Merge continua sendo do time, no GitHub; uma mudança vinda do board continua sem iniciar passo, aprovar nem publicar (D-024).
- O Bay propõe o processo (revisão e desfazer pelo usuário) e marca os trechos das skills que conflitam com o Bayeux, sem reescrevê-las.
- Passos `agente` antes de `preparar-git` rodam na pasta do projeto só com leitura e as ferramentas do Bayeux.

---

## D-027 — Bay que opera o app, campo no chat, confirmação certeira e `gh` do agente pelo daemon

- **Data:** 2026-12-16
- **Versão:** v0.15
- **Status:** aceita

**Contexto**

Até a v0.14 o Bay só criava, iniciava e respondia tarefas, gravava equipe, agente e processo e enviava a tarefa ao GitHub; o resto ele só abria na tela. O usuário quer pedir por voz ou texto ("importa minhas tarefas em Ready do board") e o Bay fazer. Além disso, a revisão de segurança depois do push da v0.14 mostrou que o agente usa o login do `gh` da máquina e só o leitor de comandos (`packages/providers/src/github-negado.ts`) barra a escrita: um script ou `node -e` escapa.

**Decisão** (escolhas do usuário, 2026-12-16)

1. **A1 — Ações novas no modelo da D-019:** um tipo de ação por operação (`importar_issues`, `criar_workspace`, `adicionar_repositorio`, `importar_skills`, `ligar_board`, `importar_issues_novas`, `dispensar_issues_novas`, `abrir_projeto`, `gerar_instrucoes`, `reindexar_grafo`, `mover_coluna`), validado no daemon, com a prévia montada pelo daemon e um cartão que roda uma vez. Cada uma chama o mesmo service da tela, com as mesmas regras (board só leitura, pasta dentro de um repositório, achados de injeção). Ficaram descartadas uma ação genérica "chamar API" pelo OpenAPI e ferramentas MCP para o Bay (já recusadas na D-019). `mover_coluna` troca a regra "eu não movo cartões". Só `abrir` roda sem confirmação.
2. **A2 — Campo no chat:** a marca `<campo tipo="link|pasta|arquivo" .../>` (no máximo uma por mensagem) mostra um input ou o seletor do sistema, e o valor volta como anexo estruturado, tratado como dado. O daemon confere o link http(s), a existência da pasta e do arquivo, e recusa e não grava texto com cara de segredo (`ghp_`, `github_pat_`, `gho_`, `sk-`, `xox`, chave PEM). Não existe campo de senha nem de token.
3. **A3 — Confirmação certeira:** `ehConfirmacao` mais rígido no daemon mais a classificação por IA no contexto (revisão da D-019). O "sim" digitado e exato com um único cartão pode pular a IA. Antes de ações que publicam ou gastam, a pergunta diz o que vai acontecer, com os números da prévia. O Bay nunca aprova a entrega nem as perguntas da trava do GitHub (D-026).
4. **A4 — Palavras estranhas:** antes de propor a ação, se o pedido veio por voz e a coluna não existe no board, a ação volta como erro de validação com as opções e o Bay pergunta "Você quis dizer Ready?". Hoje só a coluna é conferida: o status do filtro de `importar_issues` (com um board ligado) e a coluna de `mover_coluna`. Label, projeto e repositório não são conferidos por voz; um valor que não existe cai no erro normal da prévia ("Nenhuma issue aberta com esses filtros."). O pedido conta como "por voz" se alguma mensagem do usuário desde a última pergunta do Bay sobre um cartão veio por voz (o pedido falado continua valendo quando o resto, como o link no campo, vem digitado).
5. **C — `gh` só de leitura por um intermediário no daemon:** a sessão do agente nunca recebe `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` nem o `~/.config/gh` do usuário (`GH_CONFIG_DIR` aponta para uma pasta vazia do Bayeux, `GH_PROMPT_DISABLED=1`), e um `gh` do Bayeux (`~/.bayeux/bin/gh`) fica no começo do `PATH`. Ele manda `argv` e o diretório atual para `POST /agente/gh` com um token por sessão (`BAYEUX_GH_SESSAO`). O daemon confere uma lista fechada de leituras, roda o `gh` real com a conexão do GitHub do Bayeux, restringe o repositório aos da tarefa e do workspace e recusa todo o resto com a mensagem de `MSG_GH_SO_LEITURA` (falha fechada). `gh api graphql` e `gh search` ficam recusados, mesmo os de leitura: o GraphQL não dá para conferir só pelo `argv` e a busca não se restringe aos repositórios da tarefa (decisões 7 e 11 do controlador durante a implementação).

**Consequência**

- O leitor de comandos e a barreira do push continuam como primeira camada; o hook passa a negar também a leitura de `~/.config/gh`, da pasta do `gh` do daemon, do `~/.bayeux/daemon.json` (o token da API do daemon), do token do `gh` no chaveiro (`security`) e dos ajudantes de credencial do git (`git-credential-*`).
- A skill `wave-revisao-e-merge` continua lendo o PR (`gh pr view`, `gh api` com GET).
- **Limite assumido:** sem o isolamento do sistema ligado em toda sessão, um agente decidido ainda poderia achar outra credencial da máquina. O intermediário tira o caminho fácil e normal, não o impossível. O isolamento total ficou em "Ideias para depois" (2026-12-16). Exemplos do risco que sobra, porque o agente roda com o mesmo usuário do sistema que o daemon:
  - ler outra credencial que já está na máquina: um token num `.env` de outro projeto, no chaveiro de outro app ou num arquivo de configuração de outra ferramenta (o filtro do `security` é uma barreira do leitor de comandos, e um script em Python ou Node o contorna);
  - ler o `~/.bayeux/daemon.json` por um script (Python, Node, um caminho montado numa variável) e chamar qualquer rota do daemon com o token dele: enviar ao GitHub, mover o board, responder a pergunta da própria trava do GitHub. O hook nega o `Read` do arquivo e o comando que cita `daemon.json`, mas um script com o mesmo usuário do sistema ainda o lê; só o isolamento do sistema fecha esse caminho;
  - ler o token do Bayeux durante a chamada ao `gh` real, pelo ambiente do processo filho (`ps -E` mostra o ambiente de processos do mesmo usuário);
  - sobrescrever o `~/.bayeux/bin/gh` ou mexer na pasta de configuração do `gh` real entre a conferência e a execução (o daemon grava o próprio `config.yml` numa pasta por chamada, com nome aleatório e permissão só do usuário, o que estreita a janela mas não a fecha).

  Só o isolamento do sistema (sandbox) fecha esses caminhos.
- Cada ação nova entra no guia do Bay na mesma versão; ação que falha por falta de algo volta com o que falta e a oferta de abrir a tela certa.
