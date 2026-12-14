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
