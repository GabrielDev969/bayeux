# Changelog

Todas as mudanças relevantes do Bayeux. O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [0.15.0-2] — 2026-12-16

### Corrigido

- A troca da pergunta do Bay ao perguntar de novo por um cartão podia travar o daemon num laço sem fim com certos textos da IA (ex.: "abc.?"). Agora corta numa passada só.

## [0.15.0-1] — 2026-12-16

Correções de segurança achadas pela revisão automática depois do push da v0.15.

### Corrigido

- Ao voltar a perguntar por um cartão antigo (`<perguntar n>`), a pergunta é sempre a do Bayeux, com o título do cartão: a IA não consegue marcar um cartão e perguntar outra coisa. Num cartão perguntado de novo, até o "sim" digitado e exato passa pela classificação da IA.
- O agente não lê o ambiente de outro processo (`ps -E`, `ps eww`, `/proc/N/environ`), onde o `gh` que o daemon roda leva o token do GitHub. O risco por script do mesmo usuário continua no limite da D-027; ler o GitHub dentro do daemon, sem o `gh`, foi para "Ideias para depois".

## [0.15.0] — 2026-12-16

Bay que faz tudo: o Bay passa a operar o Bayeux, não só levar à tela. Importar issues, criar um workspace, ligar o board, importar skills, gerar instruções, reindexar o grafo e mover a tarefa de coluna viram ações do Bay, cada uma com o cartão da prévia e só depois do sim, pelo mesmo service que a tela usa. O que não se dita (link, pasta, arquivo) o Bay pede num campo no próprio chat. E o agente ganha um `gh` só de leitura de verdade: a sessão não recebe mais a credencial do `gh` da máquina (D-027).

### Adicionado

- **Ações novas do Bay** (D-027): `importar_issues`, `ligar_board`, `importar_issues_novas`, `dispensar_issues_novas`, `criar_workspace` (cria e clona os repositórios do GitHub um por vez), `adicionar_repositorio`, `abrir_projeto` (abre ou cria a pasta), `importar_skills`, `gerar_instrucoes`, `reindexar_grafo` e `mover_coluna`. O daemon valida e monta a prévia com os mesmos services da tela, com as mesmas regras (board só leitura até configurar, pasta fora de um repositório, achados de injeção fora do cartão); o cartão roda uma vez, mostra "Rodando…" nas ações longas (clone) e diz o que deu certo e o que falhou. A pergunta usa os números da prévia ("Importo 2 issues de Ready para o backend?"). `mover_coluna` troca a regra antiga "eu não movo cartões". Só `abrir` roda sem confirmação.
- **Campo no chat**: a marca `<campo tipo="link|pasta|arquivo" .../>` mostra uma caixa para colar o link ou o seletor do sistema (pasta e arquivo; `escolherArquivo` na ponte do Electron). O valor volta como anexo, tratado como dado; o daemon confere o link http(s) e se a pasta ou o arquivo existem, e recusa sem gravar texto com cara de segredo (`ghp_`, `github_pat_`, `sk-`, `xox`, chave PEM, URL com usuário e senha...). Não existe campo de senha nem de token. Sem board ligado, importar pede o link do board no campo mesmo que a IA não peça.
- **Confirmação certeira, falada e escrita** (revisão da D-019): o "sim" por voz volta a valer com duas travas que precisam concordar, o teste determinístico do daemon (nunca confirma frase com cara de pergunta, "não", "espera", "muda") e uma classificação curta por IA (`confirma`, `pergunta`, `muda`, `nega`, `outro`); por voz, só no prazo de 60 s depois da pergunta. "O que é isso?" nunca confirma, e o cartão continua pendente. A IA volta a perguntar por um cartão só com a marca `<perguntar n="N"/>`, conferida pelo daemon.
- **Palavras estranhas da transcrição**: por voz, a coluna é conferida contra o board antes da prévia (o status do filtro de `importar_issues` com board ligado e a coluna de `mover_coluna`); a coluna que não existe volta como pergunta ("Você quis dizer Ready?"), sem propor a ação. Label, projeto e repositório não são conferidos por voz: caem no erro normal da prévia. O pedido falado continua valendo quando o resto (o link no campo) vem digitado.
- **`gh` só de leitura para o agente**: a sessão do agente não recebe `GH_TOKEN`, `GITHUB_TOKEN` nem o `~/.config/gh` do usuário, e o `~/.bayeux/bin/gh` fica no começo do `PATH`. Ele manda o comando para `POST /agente/gh`, com um token por sessão; o daemon aceita só uma lista fechada de leituras (`pr view|list|diff|checks|status`, `issue view|list|status`, `run view|list`, `repo view` e `api` com GET em `repos/...`), restringe o repositório aos da tarefa e do workspace e roda o `gh` real com a conexão do GitHub do Bayeux, numa pasta de configuração própria por chamada. Todo o resto é recusado (falha fechada), inclusive `api graphql`, `search` e escritas por script. O agente também não lê a pasta do `gh` do usuário e a do daemon, o `~/.bayeux/daemon.json` (token da API do daemon), o chaveiro (`security`) nem os ajudantes de credencial do git (`git-credential-*`).
- **Guia do Bay**: cada ação nova entra no guia e no prompt, com o que pedir no campo e a tela que resolve quando falta algo (GitHub desconectado, board não configurado...).
- **Testes**: providers (classificador do `gh` com leituras e escritas, ambiente da sessão sem credencial), core (schemas das ações, do campo e da confirmação), daemon `bay-acoes-*.test.ts`, `bay-campo.test.ts`, `bay-voz-termos.test.ts`, `gh-leitura.test.ts` (com um `gh` falso) e `bay.test.ts`, web (`bay-campo.test.tsx`) e o e2e `bay-faz-tudo.spec.ts` com o "Pronto quando": pelo painel do Bay, sem abrir outra tela, importar do board falso pelo campo do link, criar um workspace pelo seletor de pasta (clonando de remotos locais, sem rede) e enviar a T-001 ao GitHub falso com um "sim" digitado; "o que é isso?" logo depois do cartão não confirma.

### Observações

- **Limite assumido** (D-027): o agente roda com o mesmo usuário do sistema que o daemon. Um agente decidido ainda pode ler outra credencial da máquina (um token num `.env`, o chaveiro de outro app) ou o token do Bayeux durante a chamada ao `gh` real, e um script (não o `Read` nem um comando que cite o arquivo) ainda lê o `~/.bayeux/daemon.json` e alcança o daemon. O intermediário tira o caminho normal; só o isolamento do sistema (sandbox, em "Ideias para depois") fecha o resto.
- Contas, tokens, configurações, biblioteca e docs, e a configuração fina de equipes e colunas continuam na tela: o Bay explica e abre. O Bay nunca aprova a entrega nem as perguntas da trava do GitHub (D-026).
- O Bay por cima de outros apps é a v0.15.1; ligações entre repositórios, Jenkins e Projects da organização, a v0.16.

### Como testar no app

1. **Por voz, com o board real do PainelWave**: num projeto (ou workspace) do PainelWave ainda sem board ligado, com o GitHub conectado em **Configurações**, abra o Bay e diga "importa minhas tarefas em Ready do board". O Bay pede o link num campo no chat: cole o link da visão do Project e clique em **Enviar**. O cartão mostra as issues; a pergunta diz quantas. Diga "o que é isso?": o Bay explica e o cartão continua pendente. Diga "sim" (ou clique em **Confirmar**): as tarefas aparecem em **Tarefas**. Com o board já ligado, o mesmo pedido usa o board, sem o campo.
2. **Criar um workspace de teste**: diga ou digite "cria o workspace Teste com https://github.com/<dono>/<repo>" (um ou mais links). O Bay pede a pasta: **Escolher…** abre o seletor do sistema; escolha uma pasta vazia fora de um repositório. Confira a pasta e os repositórios no cartão e confirme: o cartão fica "Rodando…" durante o clone e o workspace aparece em **Projetos** com os repositórios.
3. **Enviar uma tarefa ao GitHub**: num projeto com o board ligado e configurado, crie uma tarefa e diga "envia a T-00X ao GitHub": o cartão mostra a issue, o board e a coluna; nada é criado antes do "sim".
4. **O `gh` do Bayeux numa tarefa de verdade**: com um PR aberto do PainelWave, inicie uma tarefa em que o processo use a skill `wave-revisao-e-merge`. O agente lê o PR pelo `gh` do Bayeux (`gh pr view`, `gh pr diff`, `gh api` com GET) sem o login do `gh` da máquina. Peça ao agente um `gh pr comment`: ele é recusado com a mensagem de só leitura, e nada aparece no PR.

## [0.14.0] — 2026-12-16

Processo de entrega por projeto: o time (no PainelWave, o POP do Devlytics) passa a ser um arquivo em passos que o Bayeux segue do começo ao PR, mudando a coluna do board a cada passo. O Bay monta o processo a partir das skills do usuário, o usuário aprova, e nada vai para o GitHub antes da aprovação da entrega. Projeto sem `processo.yaml` se comporta exatamente como na v0.13.

### Adicionado

- **Processo de entrega** (D-026): `.bayeux/processo.yaml` com os passos, cada um feito pelo Bayeux (`preparar-git`, `publicar`, `tirar-rascunho`), por um agente com uma skill, pela equipe (o orquestrador da v0.10, sem mudança por dentro) ou pelo usuário (`aprovar-entrega`, `confirmar`). Cada passo pode declarar a coluna ao começar e ao terminar, as provas, os campos que pode escrever e um gatilho (`revisao-no-pr`). A tarefa congela uma cópia do processo ao começar e mostra o andamento (passos, estado, rodadas, avisos) numa faixa, com Continuar, Pular e Feito. O processo padrão é o fluxo da v0.13.
- **Skill nativa e aviso do Bayeux**: o passo de agente usa a skill como ela é (`.claude/skills`, `~/.claude/skills` ou da sessão); o prompt manda usá-la e acrescenta o aviso: o worktree e a branch já existem, nada de commit, push, PR ou escrita no GitHub por `gh`, a entrega vai por `entregar_para_revisao` (título, corpo e evidência do PR no formato da skill), a coluna por `mover_coluna` e os campos por `atualizar_campos_issue`. A skill nunca é reescrita (D-023): o Bayeux só marca os trechos que conflitam (criar worktree ou branch, push, PR, escrita no GitHub).
- **Trava de aprovação e porta única**: toda escrita visível ao time vinda da orquestração ou do agente (push, PR, tirar de rascunho, comentário, campo) passa por uma porta, que com a trava ligada (padrão, desligável por projeto e por passo) só publica depois do `aprovar-entrega` da mesma rodada. Coluna declarada no passo e campo em `campos` passam sem pergunta; comentário e campo não declarado viram uma pergunta com prévia ("vai comentar na issue #123: …"); com a trava desligada o histórico registra cada escrita. Commit, push e PR são sempre do Bayeux, e o PR sai em rascunho.
- **Agente sem push**: as permissões negam `git push`, `gh pr …`, `gh api` com método de escrita ou `mutation` e, em tarefa com processo, `git commit`, `git worktree add`, `git checkout -b` e `git switch -c`; a negação é dura, sem pergunta. O passo antes do git (`pegar-issue`) roda na pasta do projeto com leitura, terminal e Skill, e sempre pede permissão por comando.
- **Revisão no PR**: o passo com `gatilho: revisao-no-pr` espera; revisão de outra pessoa o acorda, com o texto citado como dado, e a correção volta por aprovação ao mesmo PR. Revisão de gente de fora do repositório ou com trechos suspeitos de instrução fica retida, com "Ver no PR" e "Mandar para o agente" depois de você confirmar. O merge do PR conclui o passo.
- **Provas por passo**: `prints`, `video`, `saida-testes` ou `nenhuma`, com conferência das ferramentas antes de começar (MCP de navegador, gravação, verificação confirmada); se faltar, o passo espera com o aviso do que instalar e o botão "Começar assim mesmo". A entrega aceita vídeo e saída de testes, e o cartão mostra cada prova pelo tipo.
- **Montar com o Bay**: o Bay lê as skills, as regras e as colunas do board e propõe o `processo.yaml` (validado, com uma correção automática), com o diff, os avisos e os trechos das skills que conflitam; só grava com "Aplicar", e "Desfazer" volta ao anterior. Também pela conversa com o Bay ("monta o processo de entrega"), com cartão de confirmação.
- **Telas**: **Visão geral → Processo de entrega** (lista de passos, editor, validação ao vivo, aviso de trava desligada, "Personalizar" a partir do padrão) e a faixa do andamento na tarefa. O painel do agente acompanha a conversa do passo da vez, inclusive a da aprovação.
- **Telas do React Router 7 + Vite no grafo**: rotas JSX, objetos de rota e o modo framework (`app/routes.ts`) viram nós `tela` com o caminho completo e a aresta para o componente; stack reconhecida pelo detector.
- **Conversa sobre o pedido**: aba "Conversar sobre o pedido" na tarefa; a IA aponta o que está ambíguo, pergunta uma coisa por vez e propõe um pedido novo com diff; "Aceitar" grava versão e "Desfazer" volta. Aba "Histórico" com as versões e o diff. `pedidoAceito` no processo segura o "Iniciar" até aceitar.
- **Issues novas para mim**: o Bayeux acha no board as issues abertas atribuídas a você que ainda não são tarefas, avisa uma vez por issue ("Ver e importar", "Importar todas") e, se ligar a opção do quadro, importa sozinho (nunca inicia agente).
- **Cartões do Kanban com altura padrão**: título em duas linhas, uma linha de metadados e uma de campos, com "+N" no que não couber.
- **Bay envia a tarefa ao GitHub**: ação `enviar_tarefa_github` com o cartão da prévia (repositórios, board, coluna, campos) e o envio só com o sim; o guia do Bay cobre o processo, a conversa do pedido, as issues novas e o envio, e a ação `abrir` ganha os destinos `processo` e `issues_novas`.
- **API e banco**: rotas `GET`/`PUT /projetos/:id/processo`, `POST …/processo/proposta` e `…/processo/desfazer`, `GET /projetos/:id/tarefas/:tarefaId/processo` e `POST …/processo/passos/:passo/(forcar|feito|pular|continuar)`; eventos `tarefa.processo` e `processo.revisao-retida`. Migrações `0023_tarefas_issues_pai` a `0027_issues_novas_sozinho`.
- **Testes**: core (schema e YAML do processo, trechos que conflitam), indexador (React Router 7), daemon `processo*.test.ts`, `pedido.test.ts`, `board-issues-novas.test.ts` e `bay-enviar-github.test.ts`, web (cartão, processo, andamento) e e2e `processo.spec.ts` com o "Pronto quando": o Bay monta o processo com as skills `wave-*`, a issue Ready do board falso vai de In progress a In review, e o falso não recebe PR, comentário nem campo além da coluna declarada antes do "Aprovar".

### Corrigido

- O painel do agente ficava na conversa do primeiro passo de agente e não mostrava a entrega para aprovar; agora acompanha a conversa nova da tarefa.

### Observações

- O filtro de comandos do agente para escrita no GitHub é defesa em profundidade, não a barreira: as barreiras reais são o pedido de permissão, o ambiente que bloqueia o push e a porta única com a trava. Um script que o agente rode ainda pode tentar `gh` com escrita; isso cai no pedido de permissão.
- Mudança vinda do board continua só movendo coluna e campos: nunca inicia, conclui nem pula passo (D-024).
- O merge continua sendo do time, no GitHub. O Bay executando todas as ações do app fica para a v0.15; ligações entre repositórios no grafo, Jenkins e Projects da organização, para a v0.16.

### Como testar no app

Com o board real do PainelWave (use um projeto de teste ou uma issue sua que possa ser mexida):

1. Garanta as skills `wave-pegar-issue`, `wave-entregar`, `wave-revisao-e-merge` em `~/.claude/skills` e o token do GitHub conectado em **Configurações**.
2. Abra o repositório (ou o workspace) do PainelWave, vá em **Visão geral → Board**, cole o link do Project e configure. Confira as colunas (Ready, In progress, In review...).
3. Em **Processo de entrega**, clique em **Montar com o Bay**, peça "pegar a issue, codar, testar e abrir o PR em rascunho" e **Propor processo**. Confira o diff, os avisos e os **trechos das skills que conflitam** (as skills não são alteradas). **Aplicar**; o `.bayeux/processo.yaml` aparece na pasta. **Desfazer** volta ao anterior.
4. **Tarefas → Importar do GitHub**: Status Ready e você como responsável; importe uma issue. Inicie com agente.
5. Acompanhe a faixa **Processo**: `pegar-issue` roda só com leitura e pede permissão por comando; `preparar-git` cria a branch e o worktree e o cartão vai para **In progress** no board real; o código roda com a equipe; `portoes` usa a `wave-entregar` (se faltar ferramenta para as provas, aparece o aviso e **Começar assim mesmo**).
6. Antes de aprovar, confira no GitHub: nenhum PR, comentário ou push novo (só a coluna mudou). No painel do agente aparece a **Entrega para revisão** com as provas e o texto do PR no formato da skill.
7. **Aprovar**: o PR abre **em rascunho** e a issue vai para **In review**. Em outro usuário, comente uma revisão no PR (ou use o polling ao focar o app): o passo `revisao` acorda com a revisão citada como dado e a correção vai para o mesmo PR depois de nova aprovação.
8. Teste a trava: peça ao agente para comentar na issue; deve virar uma pergunta com prévia, sem escrever antes do sim.
9. **Grafo** do `wave-frontend-next`: reindexe e procure as telas do React Router 7 (nós `tela` com o caminho completo, ligados ao componente).
10. Pelo Bay: "monta o processo de entrega do painel" e "envia a T-00X ao GitHub" mostram o cartão de confirmação e só agem com o sim.

## [0.13.0] — 2026-12-15

Tarefas e board: a tarefa do Bayeux e a issue do board passam a ser a mesma coisa em dois lugares. Cada projeto tem as suas colunas (com board, as do GitHub Project), a tarefa ganha os campos do board, importar e enviar usam o mesmo mapeamento e as mudanças vão e voltam nos dois sentidos, sem que uma mudança vinda do board inicie agente, aprove entrega ou faça push.

### Adicionado

- **Colunas por projeto** (D-024): nome livre, cor, ordem e um papel que o Bayeux entende (esperando, trabalhando, aguardando, revisão, pronto, bloqueado, falhou), por cima do estado interno, que a orquestração continua usando. Destino por momento ("agente começa", "entrega para revisar"...) e coluna de reserva configuráveis. Sem board, o editor de colunas da seção **Board** cria, renomeia, reordena e tira colunas (padrão: Na fila, Trabalhando, Aguardando você, Para revisar, Pronto, Bloqueado e Falhou). O Kanban mostra o quadro escolhido ("Só no Bayeux" ou um por board, com o seletor quando há mais de um); arrastar ou "Mover para…" muda a coluna, e o cartão mostra o estado do agente quando ele diverge do papel da coluna.
- **Campos da tarefa**: labels, início, entrega, prioridade, tamanho, pontos e Item Type, no formulário ("Campos"), no detalhe e no cartão; com board, as listas vêm dele. Na importação, Item Type sugere o tipo e Size a complexidade; campos do board que o Bayeux não conhece aparecem só para leitura.
- **Ligar o board**: colar o link do GitHub Project (também de uma visão) na seção **Board** da visão geral; o Bayeux lê colunas, campos, labels, milestones e modelos de issue e propõe os papéis das colunas e os campos (no PainelWave: Ready e anteriores esperando, In progress trabalhando, In review revisão, Done pronto). "Configurar agora" ou "Deixar para depois"; enquanto não configura, o Bayeux só lê. "Ler de novo", "Tirar board" e a permissão que falta, dita na tela.
- **Importar com o board**: o diálogo lê o board e troca os campos por listas com os valores reais (Status com a contagem, responsável, labels, milestone, Priority, Item Type, Size); o link de uma visão salva ou com `filterQuery` preenche as listas, e um board com mais de 2000 itens avisa que as contagens são parciais. As tarefas chegam na coluna e com os campos do board, lidos pela issue (boards com milhares de itens, como o do Wave Painel, não são percorridos); issue já importada aparece como "já no Bayeux (T-…)" e importar de novo (mesmo duas vezes ao mesmo tempo) atualiza em vez de duplicar. Issue raiz marcada traz cada sub-issue aberta como tarefa própria (mesmo as que não estão no board), com a raiz registrada; a raiz vira uma tarefa de acompanhamento, que não roda agente (409 ao iniciar): o cartão dela mostra "N sub-issues · M prontas", o da filha mostra "Raiz T-…" (ou "Raiz #N") e a tela da tarefa liga uma à outra. Importar de novo uma raiz importada antes separa as sub-issues em tarefas próprias, se o agente ainda não trabalhou nela (se já trabalhou, elas continuam na tarefa e o histórico avisa). Marcar só filhas importa só elas. Issues de repositórios diferentes ainda podem virar uma tarefa só com "Juntar numa tarefa". O texto da issue é lido pelas seções do modelo (`## O que está acontecendo`, `## Por que acontece`, `## Ao final`, `## Checklist`, `## O que NÃO muda`, `## Decisões tomadas` e nomes parecidos, com ou sem acento): cada uma vai para o seu campo da tarefa, sempre citada como dado, e as caixas da checklist viram critérios; issue sem seções entra inteira, como antes.
- **Enviar ao GitHub**: tarefa criada no Bayeux vira uma issue por repositório, entra no Project escolhido na coluna inicial e leva os campos; raiz opcional com sub-issues nativas. Falha no meio é retomável ("Concluir envio ao GitHub") sem recriar o que já foi criado. Depois do envio, a tarefa fica ligada como uma importada.
- **Dois sentidos** (D-025): mudar coluna ou campo no Bayeux (você ou o agente) escreve no board; o daemon relê os boards ligados a cada 60 s e quando a janela ganha foco, sem eco, com a mudança mais recente vencendo o conflito. Escrita que falha depois das novas tentativas fica pendente, com aviso na tarefa, e a próxima leitura tenta de novo. Issue fechada segue o Status do board; issue que some do board em duas leituras seguidas (com o board acessível) para de sincronizar e vira aviso na tarefa, e **Ler de novo** a religa se ela voltar. Board sem configurar ou só de leitura não move o cartão pelo Bayeux (409 com o motivo, arrastar desligado no Kanban); ao configurar, as tarefas ligadas vão para a coluna do Status do board. O PR de cada repositório fecha a sua issue (`Closes`). Com board, o status deixa de ir para labels ou texto da issue.
- **Ferramenta `mover_coluna`** do agente: move a tarefa de coluna (e no board), sem aprovar, entregar nem fazer push. Os nomes das colunas entram no prompt limpos (sem crases nem quebras de linha, até 40 caracteres) e marcados como dado.
- **Importar e Board mais claros** (ajustes da validação): botões que leem ou escrevem no GitHub (Ligar, Ler de novo, Configurar, Salvar, Tirar, Buscar, Importar, Enviar) mostram que estão trabalhando e não aceitam clique repetido; "Selecionar todas" no topo da prévia; as escolhas do Importar (Status, Responsável e os outros filtros) e as listas do board ficam guardadas por projeto, e a leitura do board ao abrir só atualiza as listas.
- **Grafo do workspace**: todos os repositórios juntos ou um por vez, pelo seletor no topo da tela Grafo, lembrado por workspace (as ligações entre eles ficam para a v0.16). Em "Todos", cada repositório numa cor de borda, "Reindexar" reindexa todos e o estado diz qual está indexando, nunca indexado ou sem pasta; a busca cobre todos e leva ao repositório do nó.
- **Bay**: o guia cobre colunas, campos, board, importar e enviar, e a ação `abrir` ganha os destinos `board` e `enviar_tarefa`.
- **API e banco**: rotas `GET /projetos/:id/quadros`, `POST /projetos/:id/quadros/:quadroId/colunas`, `PATCH`/`DELETE /projetos/:id/colunas/:colunaId`, `PATCH /projetos/:id/tarefas/:tarefaId/coluna`, `PATCH /projetos/:id/tarefas/:tarefaId/campos`, `POST /projetos/:id/board` (ligar), `POST /projetos/:id/board/sincronizar`, `GET /projetos/:id/board/:quadroId/proposta`, `PUT /projetos/:id/board/:quadroId/configuracao`, `POST /projetos/:id/board/:quadroId/ler`, `DELETE /projetos/:id/board/:quadroId`, `GET /projetos/:id/board/filtros` e `GET`/`POST /projetos/:id/tarefas/:tarefaId/github` (prévia e envio); evento `tarefa.board`. Migração `0022_quadros` (quadros, colunas, coluna e campos da tarefa, `tarefas_issues`), com as colunas padrão para os projetos que já existiam.
- **Testes**: core `quadros.test.ts`; daemon `quadros.test.ts`, `github-projects.test.ts`, `board.test.ts`, `board-importar.test.ts`, `board-enviar.test.ts`, `board-sincronizar.test.ts`, `fluxo-colunas.test.ts` e `secoes-issue.test.ts`, com o GitHub falso servindo Projects v2 no formato do board do PainelWave; web `quadro.test.ts`, `quadros.test.ts`, `importar-issues.test.ts` e `grafo-workspace.test.ts`; e2e `board.spec.ts` com o "Pronto quando" e o seletor do grafo em `workspace.spec.ts`.

### Observações

- A escrita no board precisa de token clássico com o escopo `project` ou de GitHub App com "Organization projects: read & write" instalado na organização; sem isso, o Bayeux diz o que falta e só lê.
- A mudança feita no GitHub aparece no Bayeux em até 60 s (polling, sem webhooks), ou ao voltar para a janela do app.

## [0.12.0] — 2026-12-15

Workspaces: um projeto de vários repositórios (backend, frontend, infra) trabalhado como um só. Tudo do Bayeux fica na raiz do workspace, os repositórios do time ficam intocados, cada tarefa tem uma pasta com um worktree por repositório e a entrega abre um PR por repositório, vinculados entre si. Vale também para todo projeto a regra nova: o Bayeux nunca apaga nem reescreve o que não criou.

### Adicionado

- **Workspace** (D-022): criar numa pasta nova colando os links do GitHub (o daemon clona, com progresso ao vivo) ou escolhendo da conta, ou com repositórios que já estão no disco. `bayeux-workspace.json` com id, papel e stack de cada repositório; grafo, memória, skills, agentes e docs na raiz; nenhum arquivo do Bayeux nos repositórios nem no `git status`. Comandos de verificação por repositório. Repositório do workspace aberto sozinho, com os vizinhos só para leitura (isolamento do sistema).
- **Preservação** (D-023): o `CLAUDE.md` que já existia fica intacto e ganha só um trecho do Bayeux entre marcadores; regras, agentes e skills de fora não são reescritos; "Deixar o Bayeux cuidar deste arquivo" mostra o diff antes.
- **Tarefas com vários repositórios**: uma pasta por tarefa em `tarefas/` com o pedido, o plano, as provas e um worktree por repositório, todos na mesma branch. A equipe implementa um repositório por vez (infra → backend → frontend); a revisão vê todos e, se reprovar, devolve só o repositório com problema.
- **Entrega**: um PR por repositório, cada um citando os outros; repositório sem mudança não ganha PR; CI de cada um na tarefa; prévia da aprovação por repositório.
- **Importar skills e regras** de uma pasta (`~/.claude/skills`, o `CLAUDE.md` antigo): a IA sugere o destino de cada item (workspace ou biblioteca global), aponta caminhos fixos, trechos que criam worktree e instruções escondidas; você confirma item a item. "Tirar a cópia global" move para `~/.bayeux/lixeira/`.
- **Issues de todo o workspace** e "Onde" com os nós de todos os repositórios. O filtro por GitHub Project aceita o link colado do navegador, filtra no próprio GitHub (responsável, label, milestone e o novo **Status no board**) e lê todas as páginas (até 2.000 itens). No workspace, o Bayeux não escreve status nas issues do time por padrão (**Issues importadas → Status nas issues**).
- **Carregamento**: uma agulha costurando a malha, no centro da área que carrega, no lugar dos "Carregando…" de texto.
- **Bay**: o guia cobre o Bayeux até a v0.12 (GitHub, workspaces, importação, entrega) e a ação `abrir` ganha `workspace`, `importar_issues` e `importar_skills`; o resumo mostra o workspace com os repositórios. Pedido por voz com palavra fora de contexto é confirmado antes de agir, termos em inglês que a transcrição troca são lidos pelo som, e link, pasta ou nome exato ele pede para colar ou digitar. O `AGENTS.md` pede o guia em dia a cada versão.
- **API e banco**: rotas `/workspaces` (criar; repositórios por pasta ou link, com o clone no evento `workspace.clone`) e `/importacao` (`origens`, `analisar`, `aplicar`, `tirar-globais`); migrações `0017_workspaces` a `0021_workspace_status_na_issue`.
- **Testes**: integração dos workspaces, clone, preservação, importação, entrega e issues; e2e `workspace.spec.ts` com o "Pronto quando".

### Corrigido

- Clone por https sem GitHub conectado explica como conectar em vez de "could not read Username".
- Token do GitHub recusado (401) desconecta e pede para conectar de novo, em vez de aparecer como conectado; aviso quando o GitHub App emite tokens que expiram em 8 h.
- "Verificação" de um repositório do workspace abria um carregamento sem fim; agora abre num diálogo.

### Observações

- Comparando Whisper small, medium, large-v3-turbo e o reconhecimento do macOS 26 com as mesmas frases, todos trocam os termos em inglês; o modelo de voz continua o small.
- Ficaram para a v0.13: status e campos do board (Start, Target, prioridade, tamanho, pontos) nos dois sentidos, enviar tarefa do Bayeux como issue, filtros que se preenchem pelo link do board e o Bay que faz tudo.

## [0.11.0] — 2026-12-14

Bay, o assistente geral: um secretário de projeto que olha todos os projetos, conversa por texto e por voz, monta tarefas perguntando, avisa falando quando um agente termina ou espera você, e só faz o que gasta ou muda algo depois da sua confirmação.

### Adicionado

- **Bay** (D-019): no pé da barra lateral, com o rosto dele e o estado (atento, ouvindo, pensando, falando); um clique abre a conversa ao lado da barra; Cmd/Ctrl+J fala com ele. O daemon monta a cada mensagem um resumo de todos os projetos (pendências, equipes, últimas 24 h, limites) com os ids reais. Motor de conversa extraído do "Montar com IA" (`assistente/motor.ts`).
- **Ações com cartão de confirmação**: criar, iniciar e continuar tarefas, responder ao agente que espera, pausar, interromper, propor equipe e agente (com **Desfazer**). Cada ação roda uma vez só; a IA sozinha nunca confirma. A ação `abrir` só navega (telas do projeto, grafo, tarefa) e roda direto.
- **Secretário**: monta a tarefa conversando, uma pergunta por vez, com o rascunho se preenchendo, a prévia do gerador da v0.4 e "muda o título para…". Conhece as telas do Bayeux e o detalhe das tarefas citadas. Respostas curtas, do tamanho da pergunta.
- **Avisos falados**: o Bay chama pelo nome quando um agente termina, espera você, falha ou mexe no PR (texto montado pelo daemon, sem IA), lê a pergunta do agente com as opções e responde por ele com confirmação; aprovar a entrega continua no app. Interruptor, categorias e horário de silêncio em **Configurações → Bay**; sem resposta, o aviso fica marcado no Bay.
- **Voz local** (D-017): transcrição com o Whisper small (q8) no daemon, modelo de ~250 MB baixado só com confirmação. **Escuta** (D-021): o microfone vai por WebSocket (`/bay/microfone`, com token) para o daemon, onde o Silero VAD v6.3 (MIT, no instalador) separa a voz de ruído e teclado; com **Atender quando eu chamar**, dizer "Bay" ou "Ei, Bay" abre o pedido, que só termina depois de 1,5 s de silêncio. Uma janela escuta por vez, e ele não se ouve enquanto fala.
- **Voz do Bay** (D-020): "faber", da Piper, sintetizada no daemon (~0,2 s por frase); o modelo (CC0) e o espeak-ng (GPL-3) são baixados à parte, com confirmação e hashes fixos; a voz do sistema fica como reserva.
- **Correções de segurança da v0.10** (D-018): verificação com ambiente mínimo e pausa quando o agente mexe em manifestos ou lockfiles (**Rodar verificação mesmo assim**); o modo Planejar não sobe sozinho para equipes com etapas de escrita.
- **API**: `/bay/conversas` (mensagens, ações `confirmar`/`cancelar`/`desfazer`, `rascunho/descartar`), `/bay/voz` (`baixar`, `transcrever`), `/bay/fala` (`baixar`, síntese) e o WebSocket `/bay/microfone`; eventos `bay.acao`, `bay.aviso`, `bay.voz` e `bay.fala`; configurações `bayNome`, `bayAvisosFalados`, `bayAvisos`, `baySilencio` e `bayVoz`. Migrações `0015_verificacao_segura` e `0016_bay`.
- **Testes**: integração com o `FakeProvider` (`bay.test.ts`, `bay-avisos.test.ts`, `bay-conversa.test.ts`), voz, fala e escuta com detector e transcritor falsos (`voz.test.ts`, `fala.test.ts`, `escuta.test.ts`), testes reais fora do CI com `BAYEUX_FALA_REAL` e `BAYEUX_ESCUTA_REAL`, e2e `bay.spec.ts`. Roteiro manual em `docs/roteiros/v0.11.md`.

### Observações

- A confirmação por voz ficou desligada depois da revisão de 2026-12-14 (um "sim" inventado pelo Whisper criou uma tarefa); confirme no cartão ou digitando "sim".
- O Whisper escreve o "Bay" de vários jeitos ("B", "Bei"); a escuta aceita as formas medidas com a voz do usuário. O detector pessoal do nome ficou em "Ideias para depois".

## [0.10.0] — 2026-12-14

Equipes de agentes: cada etapa da tarefa é um agente numa conversa própria, o bastão passa pelos entregáveis, a revisão reprovada volta para a execução e várias tarefas rodam em paralelo em worktrees separados, com travas por módulo do grafo. Equipes e agentes são configuráveis, pelo formulário, pelo YAML ou conversando com a IA.

### Adicionado

- **Orquestrador** (D-015): uma etapa = uma sessão, com o modelo, o esforço e as ferramentas do agente. O orquestrador age quando a vez termina: avança, ou devolve a tarefa à etapa de `se_reprovar`/`se_falhar` com o motivo. Depois de `max_retornos`, Aguardando você com **Continuar** e **Assumir eu**. "Pedir ajustes" volta para a execução numa rodada nova. Tabelas `orquestracoes` e `mensagens_quadro`, várias sessões por tarefa (migração `0013_equipes`).
- **Equipe padrão** do Bayeux (analista → dev → revisor → testador, orçamento US$ 2,00, `max_retornos 3`) para projetos sem equipe; agente único continua como opção por tarefa ou padrão do projeto.
- **Admissão**: fila por ordem de chegada, **Agentes ao mesmo tempo** nas Configurações (padrão 3) e `max_paralelo` da equipe; travas por área (o módulo do grafo de cada lugar da tarefa), com o status Bloqueado e quem bloqueia; orçamento por tarefa (estouro → Falhou); escalada após duas reprovações (esforço, depois modelo); perto do limite, a tarefa não urgente espera a renovação e as etapas rotineiras descem um modelo. Tarefa **Urgente**.
- **Verificação determinística** pelo daemon, só com os comandos confirmados no projeto (sugeridos do `package.json`), no worktree e sem shell; `gitleaks` e `audit` quando instalados. Falhou → volta para a execução sem gastar tokens. Relatório em `verificacao.md`.
- **Ferramentas MCP** `ver_quadro` e `enviar_mensagem`; `concluir_etapa` com `conteudo`, `resultado` e `motivo` (estudo e revisão rodam só com `Read, Grep, Glob`).
- **Economia**: o retorno continua a conversa do dev; o revisor recebe o diff pronto; testador em Haiku, estudo de tarefa simples um modelo abaixo; limite de voltas por etapa; prompt com a parte fixa primeiro (cache); o testador por IA fica de fora quando os testes confirmados passaram na verificação.
- **Equipes configuráveis** (D-016): etapas próprias com tipo (leitura, escrita, julgamento, teste), nome, entregável, instruções e condição `quando` (complexidade, tipo da tarefa, caminhos); a etapa que não roda fica "pulada", com o motivo. Agente com modelo exato, limite de voltas, skills, pacotes de docs, conjuntos MCP e o que recebe ao começar. Agentes embutidos à vista com **Personalizar** e **Voltar ao padrão**; agente `dev-completo`. Editor visual de equipe (arrastar, validação na hora, aba YAML, modelos Padrão, Enxuta, Com segurança e Vazia) e editor de agente, no projeto e na Biblioteca.
- **Montar com IA**: chat ao lado dos editores que pergunta, propõe a equipe e os agentes novos, mostra as diferenças e só grava em **Aplicar**, com **Desfazer**. Propostas validadas no daemon, com uma correção automática e o filtro de injeção. Uso registrado como "Montar com IA" (migração `0014_assistente`).
- **Interface**: no Kanban, etapa, agente e rodada de cada tarefa, fila, bloqueio, pausa e selos de retornos, escalada e urgente; na aba da tarefa, a faixa de etapas e rodadas abre a conversa de cada agente (só leitura); na tela da tarefa, a seção Equipe; na tela do projeto, o cartão "Equipe e verificação". Notificações de tarefa liberada do bloqueio e de equipe pausada pelo limite.
- **API**: `iniciar`, `orquestracao` (`continuar`, `assumir`), `sessoes`, `equipe` da tarefa, `orquestracoes`, `quadro`, `equipe` e `verificacao` do projeto, `equipes` (`validar`, criar, gravar, apagar), `agentes-equipe` (`personalizar`) e `/assistente/conversas` (mensagens, `aplicar`, `desfazer`). Eventos `orquestracao.atualizada` e `quadro.mensagem`.
- **Testes**: integração do daemon com o `FakeProvider` (`equipes.test.ts`: fluxo completo, retorno, escalada, orçamento, paralelo com travas, fila, limites, verificação, quadro, etapas próprias, condições, edição de equipes e agentes, assistente), unitários do core e da web, e2e `equipes.spec.ts` e `equipes-config.spec.ts`. Roteiro manual em `docs/roteiros/v0.10.md`.

## [0.9.0] — 2026-12-14

Git e GitHub: cada tarefa trabalha na própria branch e num worktree; aprovar a entrega faz o commit, o push e abre o PR; o CI do PR é acompanhado e, se falhar, a tarefa vai para Falhou com notificação no sistema, no Telegram e no ntfy. Issues do GitHub viram tarefas.

### Adicionado

- **Branch e worktree por tarefa** (D-014): `bayeux/T-xxx-slug` em `~/.bayeux/worktrees/<projeto>/`, criados na primeira sessão do agente a partir da `origin/<branch padrão>`; a pasta da tarefa é copiada para o agente (mas fica fora do commit) e a pasta do projeto entra só como contexto. Ligado por padrão em repositório git, com a opção **Branch e worktree por tarefa** na tela do projeto. Sem git, tudo continua como na v0.8. Tabela `tarefas_git` e `tarefas.origem` (migração `0010_git`).
- **PR na aprovação**: **Aprovar e abrir PR** no cartão da entrega faz o commit convencional (pelo tipo da tarefa), o push sem hooks e o PR com a entrega, a execução, a revisão e `Closes #N`. Ajustes depois viram commits no mesmo PR. Falha na publicação deixa a tarefa em Para revisar com **Tentar de novo**.
- **Conexão com o GitHub**: login pelo navegador com o GitHub App do usuário (device flow, só o Client ID) ou token fine-grained; o token fica no cofre do sistema. Camadas `GitProvider`, `CIProvider` e `TaskSourceProvider` com a implementação do GitHub (REST e GraphQL com `fetch`).
- **CI por polling** (30 s): checks e statuses do último commit; CI falhou → Falhou com notificação alta; passou → baixa; sem checks → "sem CI"; PR mergeado ou fechado remove o worktree. Opcional: o Haiku resume a falha a partir do log (`ci.md`, etapa de uso "Resumo de falhas do CI").
- **Notificações** por Telegram e ntfy, com prioridade mínima por canal, **Enviar teste** e as prioridades da especificação. O desktop mostra também PR aberto, CI falhou e CI passou.
- **Issues como tarefas**: **Importar do GitHub** nas Tarefas, com filtros (label, milestone, responsável, GitHub Project), prévia com tipo, lugares do grafo e complexidade editáveis, achados do filtro de injeção e a marca de pessoa de fora. Issue de pessoa de fora só inicia o agente depois de **Aprovar issue de pessoa de fora**. O status volta para a issue por label `bayeux:<status>` ou comentário.
- **Interface**: seções **GitHub** e **Notificações** nas Configurações; seção **Git** e **Origem** no detalhe da tarefa (branch, worktree, PR, selo e checks do CI, resumo da falha, remover worktree); **Git e GitHub** na tela do projeto. Links do GitHub abrem no navegador do sistema.
- **API**: `/github`, `/projetos/:id/git`, `/projetos/:id/tarefas/:tid/git` (`publicar`, `ci`, `worktree`), `aprovar-origem`, `/projetos/:id/github/issues` (`previa`, `importar`) e `/notificacoes`. Eventos novos: `github.conexao`, `tarefa.git` e `notificacao`.
- **Ver o que o agente está fazendo** (pedido no teste da v0.9): acima do campo de mensagem, há quanto tempo o agente trabalha, a ferramenta rodando agora e há quanto tempo, e a lista do que ele deixou em segundo plano, com **Parar** em cada item; **Parar agente** com texto, no lugar do ícone pequeno. Cada ferramenta no chat mostra se está rodando, se terminou (✓ e quanto levou) ou falhou (✗), e abre o fim da saída. Evento `sessao.atividade` e `POST .../sessao/fundo/:id/parar`.
- **Prévia do PR na revisão**: o cartão da entrega mostra **Ao aprovar** com o commit, o push (branch → base) e o PR, com a descrição em markdown, igual ao que vai subir (`GET .../git/previa`). Na seção **Git** do detalhe, **Descrição do PR**. Depois de aprovar, o chat mostra o commit, o sha, a branch e o link do PR, e o resultado do CI e o resumo da falha entram na conversa. Tarefa sem worktree num projeto git (conversa de antes da v0.9 ou opção desligada) explica por que aprovar não abre PR.
- **O PR no app**: aba **PR #N** no detalhe da tarefa com o PR como está no GitHub (estado, decisão das revisões, branch → base, descrição em markdown, commits, arquivos e a conversa). Revisões e comentários novos de outras pessoas chegam por notificação (Telegram e sistema) e no chat; mudanças pedidas põem a tarefa em Aguardando você. **Responder** pelo app e **Mandar para o agente**: os comentários escolhidos vão citados como dado, a correção vai ao mesmo PR ao aprovar e cada comentário recebe "Corrigido em <commit>". Os prints da entrega aparecem para arrastar até a descrição do PR no navegador (a API do GitHub não sobe imagens), com **Mostrar no Finder**. `GET .../git/pr`, `POST .../git/pr/responder`, `POST .../sessao/corrigir-pr`, evento `tarefa.pr` e migração `0011_pr`.
- **Padrões de git por projeto**: na tela do projeto, ligar o repositório do GitHub (cria o `origin` se faltar), branch base (ex.: `develop`), modelos de branch, commit e título do PR (ex.: `{tipo}/{issue}-{slug}` e `{tipo}({escopo}): {resumo}`) com prévia, e a skill de padrões do projeto, que o agente segue ao entregar (escopo, resumo, título e descrição do PR). Migração `0012_padroes_git`.
- **Conjuntos de servidores MCP**: Marcar todos, Desmarcar todos, Usar conjunto e Salvar como conjunto no projeto e na tarefa; conjuntos comuns a todos os projetos, com um padrão para os projetos sem lista própria.
- **Criar com IA na Biblioteca**: skill, agente ou padrão escrito a partir de um link, PDF ou texto e do que você pede; a fonte passa pelo filtro de injeção e o rascunho abre no editor para revisar antes de criar.
- **Commit só com o código**: a pasta `.bayeux/tarefas` (entregáveis e prints) não entra mais no commit do PR.
- **Testes**: integração com repositório git temporário, remoto bare e GitHub, Telegram e ntfy simulados (`apps/daemon/test/git.test.ts`: device flow e token, PR aberto na aprovação, CI que falha leva a Falhou com notificação, merge remove o worktree, publicação sem conexão e "tentar de novo", projeto sem git, importação com achados, pessoa de fora e labels) e unitários das regras (`git-unidades.test.ts`). Roteiro manual em `docs/roteiros/v0.9.md`.

### Corrigido

- **Segurança (achados da v0.8)**: a coleta de páginas recusa endereços internos (loopback, rede privada, link-local, metadados de nuvem), conferindo o endereço na conexão e a cada redirecionamento; as regras do `robots.txt` são comparadas sem `RegExp` (tempo linear); `exemplo_testado` só registra a prova como pendente, e o pacote vira verificado quando o usuário confirma na Biblioteca. Os nomes das ferramentas do Bayeux entram no filtro de injeção.
- Modo foco: a conversa voltou a rolar (o painel crescia com o conteúdo, sem barra de rolagem).
- O git rodado pelo daemon não executa programas indicados pelo `.git/config` do projeto (`askPass`, `sshCommand`, proxy, `upload-pack`) e só usa os protocolos https, ssh e caminho local.

## [0.8.0] — 2026-12-13

Documentação versionada local: pacotes com a versão fixada (por exemplo `stripe-node@17`), criados a partir de um link ou PDF, revisados numa prévia e consultados pelos agentes com `buscar_docs` na versão que o projeto usa, em vez de chutar a API de memória.

### Adicionado

- **`packages/docs`** (ESM, usado pelo daemon): formato do pacote (`bayeux.doc.json`, `resumo.md`, `mudancas.md`, `armadilhas.md`, `topicos/`, `exemplos/`) validado por schema, checksum SHA-256, filtro contra prompt injection (arquivo e linha de cada achado), corte em trechos por título, faixa semver (`semver` 7.8.6), leitura das dependências do projeto (`package.json` com a versão instalada, `pom.xml`, `requirements.txt`), coleta a partir de link (`llms.txt` primeiro, senão as páginas do site, com `robots.txt`, limite e pausa; `node-html-markdown` 2.0.0) e de PDF (`unpdf` 3.0.0), e os prompts do pesquisador.
- **Pacotes no daemon** (D-013): `~/.bayeux/biblioteca/docs/<id>@<versao>/`, compartilhada por todas as contas. Tabelas `pacotes_docs`, `pedidos_docs` e o índice FTS5 `docs_trechos` (migração `0009_docs`), refeito a partir da pasta. Busca com BM25 que devolve só os trechos relevantes.
- **Ordem de busca**: versão exata do projeto → compatível (na faixa), com aviso → sem pacote. Sem pacote, a resposta orienta a usar o Context7 (se a sessão tiver) ou marcar "não verificado", e o projeto ganha o pedido **Criar pacote de X@versão** com o link da lib preenchido.
- **Pesquisador**: o daemon coleta e filtra a fonte e o modelo médio (`sonnet`, sem ferramentas) escreve o resumo, as mudanças, as armadilhas e até 8 tópicos com exemplo. A fonte entra sempre como dado. Prévia com editor, remover e criar arquivos, **Pedir ajuste** em linguagem natural, achados destacados e **Salvar** com `verificado: false`. O custo entra no registro de uso (etapa "Pacotes de documentação").
- **Segurança**: importar uma pasta confere o checksum e mostra o autor e os achados; salvar ou importar com achados pede confirmação. Fontes e licença ficam no manifesto.
- **Verificado**: **Marcar como revisado** (e desfazer) e a ferramenta `exemplo_testado`, que marca o pacote quando um exemplo dele roda no projeto, com a prova (tarefa, comando e saída) à vista.
- **Ferramentas MCP**: `resolver_lib`, `buscar_docs`, `ler_resumo` e `exemplo_testado` no servidor das tarefas. O prompt da tarefa manda consultar `buscar_docs` antes de usar a API de uma biblioteca externa, e o `AGENTS.md`/`CLAUDE.md` lista os pacotes do projeto.
- **Servidor `bayeux-docs`** (stdio, `@modelcontextprotocol/sdk` 1.32.2): as três consultas para o Claude Code do terminal ou outro cliente MCP, repassadas para o daemon com o token do `daemon.json`. **Usar fora do app** mostra o comando `claude mcp add` para copiar; o Bayeux não escreve na configuração do Claude Code.
- **No projeto**: faixa **Docs do projeto** nas Instruções para IA, com os pacotes referenciados em `biblioteca.docs` do `bayeux.json`, sugestões pelas dependências, **Adicionar da biblioteca** para escolher qualquer pacote à mão, aviso quando a versão do projeto sai da faixa do pacote (também ao mudar o `package.json` e ao voltar para a janela) e os pedidos do agente.
- **Interface**: aba **Docs** na Biblioteca (lista com selo verificado, criar por link ou PDF com progresso, importar pasta, detalhe com fontes, verificação e remover) e "Documentação versionada" na paleta de comandos. O preload ganha `escolherPdf` (o daemon recebe só o caminho).
- **API**: `/biblioteca/docs` (pacotes, `resolver`, `buscar`, `resumo`, `criacoes`, `importar`, `mcp-comando`) e `/projetos/:id/docs`. Eventos novos: `docs.atualizada`, `docs.criacao` e `projeto.docs`.
- `BAYEUX_FAKE_ROTEIRO=docs` faz o agente simulado chamar `buscar_docs` antes de executar.
- **Testes**: 46 no core, 24 nos docs (novo), 9 no servidor MCP, 30 nos provedores, 156 no daemon (11 novos: busca por trecho, índice que acompanha a pasta, ordem de busca e pedido, projeto com sugestão, `AGENTS.md` e aviso de faixa, exemplo testado, importar com checksum e achados, criar por link com prévia, ajuste e salvar, recusas, Pronto quando numa tarefa e o `bayeux-docs` por stdio), 195 no web, 45 no indexador e 13 de ponta a ponta (novo: `docs.spec.ts`). Roteiro manual em `docs/roteiros/v0.8.md`.

### Corrigido

- O e2e de contas contava os cartões de pedido de permissão como colunas de conversa e falhava conforme a ordem em que a tela carregava.

## [0.7.0] — 2026-12-13

A biblioteca global: agentes, skills, padrões e equipes criados uma vez só e copiados, com versão, para cada projeto que combina com a stack. O agente "revisor-js" aparece como sugestão num projeto JS e não num projeto Java.

### Adicionado

- **`packages/library`** (ESM, usado pelo daemon): itens em pasta (`<tipo>/<id>/bayeux.item.json` + conteúdo, cada versão publicada guardada em `.versoes/<versao>/`), detecção de linguagens (`package.json` → JS e, com `typescript` ou `tsconfig.json`, TS; `pom.xml` → Java; `requirements.txt` → Python; raiz e subpastas de 1º nível), filtro por stack, herança Global → Perfil de stack → Projeto, semver e diff de linhas.
- **Biblioteca no daemon** (D-012): separada por conta (padrão, em `~/.bayeux/contas/<pasta>/biblioteca/`; o login padrão usa `~/.bayeux/biblioteca/`) ou compartilhada (Configurações → Biblioteca). Tabela `itens_biblioteca` (migração `0008_biblioteca`) como índice da pasta. O conteúdo é conferido antes de gravar: agente no formato neutro, skill com `name` igual ao id, padrão no formato de regra e equipe com nome e etapas.
- **Itens no perfil das contas**: agentes e skills marcados "Instalar no perfil das contas" são copiados, já no formato do Claude Code, para o perfil de cada conta. O Bayeux só apaga o que ele mesmo copiou e ninguém editou, e não escreve no `~/.claude` do login padrão.
- **No projeto**: sugestões pela stack (frameworks em comum vêm primeiro); **Adicionar** copia para a fonte em `.bayeux/` (padrão → `.bayeux/regras/`, equipe → `.bayeux/equipes/`), registra `id@versao` no `bayeux.json` e regenera o `.claude/` se as instruções já foram geradas. Versão nova na biblioteca vira aviso, com diff e **Aplicar**, que avisa quando a cópia do projeto foi editada. Um item com o mesmo nome que o projeto já tem por conta própria não é sugerido (o projeto vence).
- **Interface**: página **Biblioteca** (barra lateral e paleta de comandos) com busca, filtro por tipo, criar, publicar nova versão (correção, melhoria ou grande), histórico, remover, copiar para outra conta e perfis de stack; faixa **Da biblioteca** nas Instruções para IA com sugestões, adicionados e versões novas.
- **API**: `/biblioteca` (listar, itens, nova versão, versões, copiar, perfis) e `/projetos/:id/biblioteca` (estado, adicionar, diff, atualizar, tirar). Eventos novos: `biblioteca.atualizada` e `projeto.biblioteca`.
- `bayeux.json` ganha `biblioteca.equipes` (manifestos antigos continuam válidos) e as configurações ganham `bibliotecaPorConta`.
- **Testes**: 46 no core, 17 na biblioteca (novo), 30 nos provedores, 145 no daemon (11 novos: Pronto quando, cópia para fonte e adaptador, projeto nunca gerado, padrão/skill/equipe, aviso, diff e aplicar, herança e item próprio, separada × compartilhada, cópia para o perfil), 190 no web, 45 no indexador e 12 de ponta a ponta (novo: `biblioteca.spec.ts`). Roteiro manual em `docs/roteiros/v0.7.md`.

## [0.6.0] — 2026-12-13

O Bayeux passa a medir e mostrar quanto cada conta já usou (janelas de 5 horas e semanal, conferidas com o uso do Claude) e a economizar por padrão. Uma tarefa simples roda sozinha com Sonnet e esforço baixo, e as complexas com Opus.

### Adicionado

- **Limites das contas** (D-011): o `rate_limit_event` do Agent SDK vira amostras por conta e janela (tabela `amostras_limites`), vindas das conversas e do botão **Atualizar agora** (chamada mínima com Haiku). O ritmo e a projeção só aparecem depois de passados 10% da janela. Alertas de 80% e 95% saem uma vez por ciclo (tabela `alertas_limites`) e viram notificação do sistema, que abre o painel ao clicar.
- **Interface**:
  - anel de uso ao lado do campo de mensagem (janela mais perto de acabar e, por dentro, o contexto ocupado), com detalhes ao passar o mouse;
  - modelo e esforço no cabeçalho do chat;
  - anel por conta no rodapé da barra lateral;
  - página **Limites e consumo** com porcentagem, renovação, ritmo, projeção e consumo por dia, projeto, modelo, tipo de tarefa e etapa, em 7 ou 30 dias;
  - cores `--uso-ok`, `--uso-atencao` e `--uso-critico` nos dois temas.
- **Registro de uso** (tabela `registros_uso`, migração `0007_uso`): tokens, modelo, esforço e custo por etapa da tarefa (estudo, execução, revisão, testes, conversa), além dos resumos do grafo e das verificações de limite. `etapas.tentativas` mostra se uma etapa foi aprovada de primeira.
- **Modelo e esforço pela complexidade**: simples → Sonnet baixo, média → Sonnet médio, complexa → Opus alto. Dá para escolher outro no formulário e nos detalhes da tarefa. Ficam fixos na conversa, e retomar mantém os mesmos.
- **Aviso de tarefa grande**: antes de iniciar o agente, se a média das tarefas parecidas provavelmente não cabe no limite restante, o app pergunta se é para iniciar mesmo assim.
- **Servidores MCP por tarefa**: os servidores vistos nas conversas ficam no projeto. Há uma lista padrão na Visão geral, e cada tarefa pode mudar os seus. Os de fora são desligados na sessão; o do Bayeux nunca.
- **Regras com escopo**: `.bayeux/regras/<nome>.md` (`caminhos:`) gera `.claude/rules/<nome>.md` (`paths:`), com "Nova regra" na tela de Instruções, importação das regras que já existirem e a lista no `AGENTS.md`.
- **Filtro de saída**: hook `PostToolUse` do Bash (`.claude/hooks/bayeux-filtrar-saida.mjs`) que reduz saídas com mais de 80 linhas às linhas de erro e às últimas 40. Desliga com `"filtrarSaidas": false` no `bayeux.json`.
- **Pausar** no chat: interrompe, compacta a conversa e grava `resumo-sessao.md` na pasta da tarefa. O agente lê o resumo ao continuar.
- **API**: `GET /limites`, `POST /contas/:id/limites/atualizar`, `GET /uso`, `GET .../tarefas/:id/estimativa`, `PATCH .../tarefas/:id/economia`, `GET` e `PUT /projetos/:id/mcps` e `POST .../sessao/pausar`. Eventos novos: `limites.atualizados` e `limites.alerta`.
- `BAYEUX_FAKE_LIMITES` para o agente simulado informar limites nos testes.
- **Testes**: 46 no core, 30 nos provedores, 134 no daemon (roteamento, modelo fixo ao retomar, uso por etapa sem inflar depois de reiniciar, alerta uma vez só, "Atualizar agora", estimativa, MCP desligado, pausar, regras e filtro de saída), 190 no web, 45 no indexador e 11 de ponta a ponta (novo: `limites.spec.ts`). Roteiro manual em `docs/roteiros/v0.6.md`.

### Corrigido

- O custo de uma conversa retomada saía inflado: o Agent SDK informa o total acumulado da sessão, e o daemon somava esse total a cada vez. Agora entra só a diferença, guardada em `sessoes.uso_sdk` para valer também depois de reiniciar.

## [0.5.1] — 2026-12-13

Várias contas com logins e memórias separados (por exemplo, pessoal e trabalho), escolhidas por projeto e por tarefa e rodando ao mesmo tempo; abas avançadas com conversas lado a lado e modo foco; opção "não gerar arquivos"; e resumos do grafo escritos por IA.

### Adicionado

- **Contas** (D-010): tabela `contas` (migração `0005_contas`) com a conta **Claude Code (padrão)** para o login da máquina; contas de assinatura em perfis próprios (`~/.bayeux/contas/<id>/claude`, via `CLAUDE_CONFIG_DIR`) e de chave de API no cofre do sistema (`@napi-rs/keyring` 2.1.2); conta da conversa escolhida ao iniciar, senão a da tarefa, do projeto ou a padrão; conversa fica com a sua conta; remover faz o logout oficial e apaga o perfil.
- **Login no terminal do app**: terminal embutido (`node-pty` 1.1.0 no daemon, `@xterm/xterm` 6.0.0 na tela) que só roda o login oficial do Claude Code; ao terminar, confere email e plano com `claude auth status`, sem tocar na credencial.
- **Interface de contas**: Configurações → Contas (adicionar, conectar, verificar, renomear, conta padrão, trocar chave, remover); conta do projeto na Visão geral; seletor de conta na nova tarefa, na página da tarefa e no chat antes de iniciar; conta no cabeçalho de cada conversa; filtro por conta ("espaços") na barra lateral.
- **Abas**: fixar, arrastar, menu da aba (também no botão direito), reabrir a última fechada (`⌘⇧T`), até 4 conversas lado a lado no painel, e **modo foco** (`⌘⇧F` ou botão; `Esc` volta) que mostra só as abas e as conversas. Abas fixadas e a divisão voltam ao reabrir a janela.
- **"Não gerar arquivos"** (Instruções para IA → "Só AGENTS.md"): o projeto fica com `AGENTS.md` e `CLAUDE.md`; desligar mostra a prévia e preserva gerados editados à mão; as conversas do app recebem agentes, skills (plugin local fora do repositório) e as regras do `settings.json` na hora.
- **Grafo com IA**: botão **Resumir com IA** com quantidade de nós, conta e custo estimado; resumo de cada nó com Haiku a partir só do código dele, das features e da visão geral (`.bayeux/grafo/visao-geral.md`) com Sonnet; seção **Resumo** nas notas enquanto o código não muda; progresso e cancelar; depois da primeira vez, os nós que mudarem são resumidos sozinhos (dá para desligar). Tabela `resumos_nos` (migração `0006_resumos`).
- **API**: `/contas` (listar, criar, renomear, padrão, chave, verificar, login, remover), conta do projeto e da tarefa, filtros `?contaId=`, `PUT .../instrucoes/gerar-arquivos`, `GET .../instrucoes/sem-arquivos`, `/projetos/:id/grafo/resumos` (estado, resumir, cancelar, automático); eventos `contas.atualizadas` e `grafo.resumos.atualizados`; WebSocket `/terminal/<id>`.
- **Testes**: 32 no core, 25 nos provedores, 121 no daemon (duas contas em paralelo com o ambiente de cada perfil, chave no cofre, login pelo terminal com scripts falsos, hook sem `~/.claude`, "não gerar arquivos" com as regras na sessão, resumos nas notas, só o que mudou refeito, desligado não gasta, cancelar), 164 no web, 45 no indexador e 10 de ponta a ponta (novo: `contas.spec.ts`, do login pelo terminal até os resumos do grafo). Roteiro manual com contas reais em `docs/roteiros/v0.5.1.md`.

### Alterado

- O provedor de IA é um só no daemon (`ProvedorModule`), usado pelas conversas e pelos resumos; `AIProvider` ganhou `resumir`.
- O modo foco veio de "Ideias para depois" para esta versão (decisão do usuário em 2026-12-13).

### Corrigido

- Escolher um item do menu da aba (que fica num portal) ativava a aba e desfazia o "Abrir ao lado".

### Segurança

- Com "não gerar arquivos", as conversas do app continuam com as regras de negação do `settings.json` (leitura de `.env` e afins) e o hook do grafo, passados pela opção `settings` do Agent SDK (achado da revisão automática de segurança).

- "Permitir sempre nesta tarefa" não cria mais regra de prefixo para comandos com `=` nas duas primeiras palavras (por exemplo `FOO=1 python script.py`): a variável de ambiente escondia o interpretador da checagem e a regra liberaria qualquer código. Esses comandos viram regra exata.

## [0.5.0] — 2026-12-13

O app passa a executar: a tarefa é entregue a um agente do Claude Code dentro do Bayeux, que muda o status sozinho até Para revisar e entrega o trabalho com provas para o usuário aprovar (só ele põe Pronto), pergunta e pede permissão pelo chat (com notificação do sistema) e continua a conversa depois de fechar e reabrir o app. Usa o login padrão do Claude Code da máquina.

### Adicionado

- **`packages/providers`**: interface `AIProvider`; `ClaudeCodeProvider` com o Agent SDK (`@anthropic-ai/claude-agent-sdk` 0.3.346): sessão por tarefa com ID escolhido pelo Bayeux e retomada com `resume`, texto ao vivo, custo e tokens, `canUseTool` como pergunta pendente, `AskUserQuestion` como escolha, interrupção; `FakeProvider` com roteiro (o fluxo do "Pronto quando") para testar sem tokens. O Bayeux não lê, copia nem envia a credencial do Claude.
- **`packages/mcp-server`**: `atualizar_status`, `concluir_etapa(arquivo)`, `pedir_ajuda(pergunta, opcoes?, multipla?)`, `entregar_para_revisao(resumo, criterios, comandos, provas)` e `registrar_memoria(assunto, texto)`, independentes de provedor; no Claude Code entram como servidor MCP em processo, ligado em toda sessão do app.
- **Daemon (módulo `agentes`)**: tabelas `sessoes`, `mensagens` e `perguntas` (migrações `0003_sessoes` e `0004_modo_permissao`); fluxo estudo → execução → revisão → testes no prompt de sistema; permissões com `acceptEdits` e "Permitir sempre nesta tarefa" com regras estreitas; pergunta pendente põe a tarefa em Aguardando você e a resposta volta ao status anterior; erro do provedor põe Falhou; sessões interrompidas ao reiniciar e retomadas por mensagem ou resposta; histórico de status com a origem (você, agente ou Bayeux); memória em `.bayeux/memoria/`.
- **Status Para revisar** (rosa): o agente termina com `entregar_para_revisao`; o daemon junta os arquivos alterados pelo git, grava `entrega.md` na pasta da tarefa e espera a revisão. Aprovar põe Pronto (pelo usuário); pedir ajustes volta para Trabalhando e manda o texto ao agente. Nova coluna no Kanban.
- **API**: `POST`/`GET /projetos/:id/tarefas/:tarefaId/sessao`, `POST .../sessao/modo`, `GET .../sessao/entregas/:perguntaId/diff`, `GET .../sessao/entregas/:perguntaId/provas/:arquivo`, `POST .../sessao/mensagens`, `POST .../sessao/perguntas/:perguntaId`, `POST .../sessao/interromper`, `GET /sessoes` e os eventos `sessao.atualizada`, `sessao.mensagem`, `sessao.delta`, `sessao.pergunta` e `sessao.pergunta.atualizada`.
- **Desktop**: notificações do sistema para perguntas do agente, entrega para revisão e tarefa que falhou (clicar abre a aba do agente na janela do projeto); PATH do shell do usuário no daemon, para o agente achar `pnpm` e `node` com o app aberto pelo Finder; o binário do Claude Code do SDK vai no pacote.
- **Interface**:
  - chat do agente no painel da direita: texto em Markdown que aparece enquanto o agente escreve, ferramentas em uma linha, prompt longo recolhido, custo da conversa, campo de mensagem (Enter envia, Shift+Enter quebra) e **Interromper**;
  - cartões de **pedido de permissão** (Permitir, Permitir sempre nesta tarefa — mostrando o que "sempre" cobre —, Negar com motivo), de **escolha** (`AskUserQuestion` e `pedir_ajuda` com opções, sempre com resposta própria) e de **pergunta** livre (`pedir_ajuda`); cartão **Entrega para revisão** com resumo, critérios, comandos, arquivos alterados com diff, prints e **Aprovar** / **Pedir ajustes**; uma pergunta que expirou ao fechar o app ainda pode ser respondida e retoma o agente;
  - **abas dos agentes**: iniciar uma tarefa abre a aba `T-xxx · Status` com o ponto de status; ao focar um projeto, as abas dos agentes trabalhando, esperando ou interrompidos voltam sozinhas;
  - **Iniciar com agente** na página da tarefa, no painel e no menu do cartão do Kanban; **Abrir conversa** quando já houver conversa; **Abrir em nova conversa** no último passo de "Nova tarefa";
  - barra de status com agentes ativos e "aguardando você", que abre a conversa;
  - **modo do agente**, como o Shift+Tab do Claude Code: Aceitar edições (padrão), Perguntar tudo, Plano e Auto, escolhido antes de iniciar e trocado a qualquer momento no rodapé do chat; no modo Plano, o plano chega num cartão com "Aprovar e executar" (passa para Aceitar edições) ou "Ajustar".
- **Testes**: 29 no core, 19 nos provedores, 6 no servidor MCP, 113 no daemon (fluxo completo até Para revisar só pelas ferramentas MCP e Pronto ao aprovar, ajustes pedidos na revisão, entrega com git e diff, perguntas e permissões, modo plano e troca de modo, retomada após reiniciar, interrupção, fila de mensagens, falha), 150 no web, 44 no indexador e 9 de ponta a ponta no Electron (inclui o fluxo da v0.5 com entrega, print e aprovação, notificações, o fechar no meio de uma pergunta e o modo plano). O modo plano também foi conferido com o Claude Code real (`packages/providers/scripts/verificar-modo-plano.mjs`). Roteiro manual com o Claude Code em `docs/roteiros/v0.5.md`.

### Alterado

- **Pronto é só do usuário** (decisão do usuário): o agente entrega para revisão e o usuário aprova. A especificação ganhou o status Para revisar (dez status) e o "Pronto quando" da v0.5 foi ajustado.
- O fluxo do agente pede que ele resolva sozinho o que der (subir Docker e servidores, ver a tela pelas ferramentas de navegador do Claude Code da máquina), sempre com permissão pelo app, e que mande perguntas de escolha com opções.
- A tela do chat junta a resposta de uma ação com os eventos que já chegaram, em vez de trocar a conversa inteira (uma mensagem podia sumir até recarregar). Uma sessão de um daemon anterior ao modo abre em "Aceitar edições", e um daemon desatualizado mostra um erro claro.
- O painel da direita ficou mais largo (352 px) para o chat; o botão "Criar tarefa" virou secundário ao lado de "Abrir em nova conversa".
- O modo de permissão deixou de ser fixo em "aceitar edições" (decisão do usuário depois de testar o app). "Permitir sempre" não aparece mais em comandos compostos, em que a regra seria o comando inteiro.
- `descreverRegra` foi para o `core`, usada pelo provedor e pela interface.
- **Ícones do app**: ícone novo (versões escura e clara). O pacote usa o escuro (`build/icon.icns`, com a margem da grade do macOS); em Configurações, "Ícone do app" troca o do Dock entre Escuro, Claro e Seguir o tema. O logo da barra lateral virou o ícone, acompanhando o tema. Fontes em `apps/desktop/recursos/`, derivados gerados por `apps/desktop/scripts/gerar-icones.py`.
- Painel do agente redimensionável (arrastar a borda, setas do teclado, duplo clique volta a 352 px), com a largura guardada.
- Barra de rolagem fina, nas cores do tema.
- Testes de ponta a ponta usam uma pasta própria de dados do Electron (antes gravavam na pasta real do usuário e dividiam a trava de instância única com o app aberto).

### Notas

- Fechada pelo usuário sem o roteiro manual completo com o Claude Code real (`docs/roteiros/v0.5.md`): os ajustes vêm do uso no dia a dia. Com o Claude Code real foram vistos o chat, permissões, perguntas e a retomada (tarefa T-001 do projeto de teste) e o modo plano (Haiku); a entrega para revisão, as perguntas com opções e a autonomia (Docker, navegador) só com o agente simulado.
- **D-008**: o Agent SDK expõe os limites de 5 horas e semanal no `rate_limit_event` (fonte dos números da v0.6). **D-009**: agente no daemon, MCP em processo, `acceptEdits`, regras "sempre" guardadas pelo Bayeux, e o risco aceito de o SDK aplicar as configurações do projeto sem o aviso de confiança do terminal (ideia registrada).
- Uma revisão de segurança automática apontou regras de permissão largas demais; viraram regra exata para interpretadores (com caminho ou versão), subcomandos que executam código (`pnpm exec`, `npm run`, `go run`…), comandos compostos e ferramentas de arquivo.

## [0.4.0] — 2026-12-13

Pedidos organizados antes de irem para a IA: um formulário em etapas vira um prompt "com endereço" (cita as notas e os arquivos reais do grafo) e uma tarefa com pasta de entregáveis e status, num quadro Kanban.

### Adicionado

- **Daemon (módulo `tarefas`)**:
  - tabelas `tarefas` e `etapas` (migração `0002_tarefas`); código `T-001` sequencial por projeto, contando também as pastas `.bayeux/tarefas/` vindas do git;
  - nove status (Na fila, Estudando, Trabalhando, Revisando, Testando, Pronto, Aguardando você, Bloqueado, Falhou), mudados à mão livremente, com histórico datado;
  - prompt no formato da especificação: contexto com as notas do grafo, arquivos prováveis (os do nó ou só o do componente escolhido), docs da stack que existem em `.bayeux/docs/`, campos do tipo, critérios de aceite (ou padrões do tipo), pasta de entregáveis e regras; caminhos simples, sem @-menção;
  - sugestão de complexidade por heurística, com os motivos; a escolha do usuário e a sugestão ficam guardadas;
  - `.bayeux/tarefas/T-xxx-slug/` com `pedido.md` e `estudo.md`, `execucao.md`, `revisao.md` e `testes.md` vazios; cada versão do prompt em `.bayeux/prompts/` (D-007);
  - árvore do seletor "Onde": telas com os componentes e as rotas de API alcançadas pelas arestas.
- **API**: `GET /projetos/:id/grafo/arvore-local`, `POST /projetos/:id/tarefas/prompt` (prévia), `POST`/`GET /projetos/:id/tarefas`, `GET /projetos/:id/tarefas/:tarefaId`, `PATCH .../status`, `PUT .../prompt` e os eventos `tarefa.criada`, `tarefa.atualizada` e `tarefa.status`.
- **Interface**:
  - **projeto em foco por janela**: seletor no topo da barra lateral; tarefas, grafo, instruções, "Nova tarefa" e a busca da paleta valem só para ele, e o título da janela mostra o nome. Sem foco, "Nova tarefa" pergunta o projeto;
  - **várias janelas**: "Abrir X em nova janela" (seletor e paleta) e Cmd/Ctrl+Shift+N; cada janela guarda o seu foco (`#projeto=<id>`);
  - página "Nova tarefa" com o formulário em etapas (tipo → onde → detalhes → complexidade → prompt), seletor "Onde" em árvore com busca no grafo e seleção múltipla, prompt editável no CodeMirror com "Copiar" e "Criar tarefa";
  - página "Tarefas" com o quadro Kanban: nove colunas com as cores de status, arrastar e soltar (dnd-kit) e, pelo teclado, "Mover para…" em cada cartão;
  - página da tarefa com o status, que acompanha as mudanças ao vivo; prompt editável (salva com Cmd/Ctrl+S), lugares, entregáveis e histórico;
  - paleta de comandos com Cmd/Ctrl+K (ou P): criar tarefa, gerar prompt, ver tarefas e grafo, abrir projeto ou pasta, focar em outro projeto ou abri-lo em nova janela e buscar no grafo (abre o nó no grafo);
  - botão destacado "Nova tarefa" e a seção do projeto na barra lateral (Visão geral, Tarefas, Grafo, Instruções para IA); botão "Tarefas" na tela do projeto;
  - tokens `--status-na-fila` (`#94A3B8`) e `--status-bloqueado` (`#64748B`), e etiquetas de status com fundo a 15% e contraste testado nos dois temas.
- **Testes**: 29 no core, 99 no daemon (prompt por tipo, complexidade, entregáveis, endpoints, numeração, transições e eventos), 133 no web, 44 no indexador e 6 de ponta a ponta no Electron (inclui o fluxo da v0.4 e as janelas com projetos diferentes). Roteiro manual com o Claude Code em `docs/roteiros/v0.4.md`.

### Alterado

- **Abas são dos agentes** (decisão do usuário): projetos, grafo, instruções, tarefas e configurações deixaram de abrir em abas e viram páginas no centro, trocadas pela barra lateral. A barra de abas só aparece quando houver agente trabalhando (v0.5). A lista "Recentes" da barra lateral foi para o seletor de projeto.
- Ajudantes de arquivo seguro (sem `..` e sem links simbólicos) e a busca de projeto foram para `apps/daemon/src/comum/`, compartilhados por instruções e tarefas.
- A especificação ganhou as cores de Na fila e Bloqueado, os campos de documentação/outro, o que é "componente" no seletor, a seção "API da v0.4" e a troca da @-menção por caminhos simples.

### Notas

- A paleta de comandos foi feita com o `Dialog` do Radix e um filtro próprio, sem o `cmdk`, para não somar dependências.
- A verificação manual do "Pronto quando" no Claude Code do terminal foi feita depois da tag, numa tarefa real do PersonalOrganizer: o agente começou pelo arquivo citado, leu só os componentes da tela e escreveu o plano em `estudo.md` antes de mudar código. As melhorias que o teste mostrou estão em "Ideias para depois" no `ROADMAP.md`.
- O status e o quadro ficam no SQLite: clonar o projeto noutra máquina traz as pastas e os prompts, não o quadro (ver "Ideias para depois").

## [0.3.0] — 2026-12-10

O projeto fica pronto para o Claude Code, inclusive no terminal: o Bayeux gera a fonte única de instruções (`AGENTS.md` + `.bayeux/`) e o adaptador do Claude Code, e trata edições feitas à mão nos arquivos gerados.

### Adicionado

- **Geração (daemon, módulo `instrucoes`)**:
  - `AGENTS.md` com comandos (scripts úteis dos `package.json`, já com o gerenciador e a pasta), stack, convenções, proibições e "onde está o mapa" (contagem de nós do grafo e os agentes e skills que existem); os trechos entre `<!-- bayeux:inicio X -->` e `<!-- bayeux:fim X -->` são atualizados a cada geração e o resto é do usuário;
  - `.bayeux/projeto.md` (o que é, objetivo, público e stack), `.bayeux/memoria/` (`decisoes.md`, `convencoes.md`, `bugs-conhecidos.md`, `glossario.md`, entradas com data);
  - formato neutro de agentes em `.bayeux/agentes/*.md` (`papel`, `nivel_modelo`, `esforco`, `ferramentas`) e skills em `.bayeux/skills/<nome>/`;
  - adaptador Claude Code: `CLAUDE.md` com `@AGENTS.md` e o aviso de gerado, `.claude/agents/` (`nivel_modelo` → `model`, `esforco` → `effort`, `ferramentas` → `tools`), `.claude/skills/`, `.claude/settings.json` (regras `permissions.deny` de leitura e hook `PostToolUse`), `.claudeignore` e o script do hook;
  - agentes iniciais `explore` (vira `Explore` com `model: haiku`, substituindo o nativo), `revisor` e `testador`; skills `mapa-do-projeto` e `memoria-do-projeto`;
  - extras só do Claude Code em `.bayeux/adaptadores/claude-code/` (texto do `CLAUDE.md`, `settings.json`, padrões do `claudeignore` e campos de cada agente);
  - `.bayeux/gerados.json` com o hash de cada gerado: edições à mão não são sobrescritas e podem ser trazidas para a fonte ou descartadas (D-006);
  - `CLAUDE.md`, `.claude/agents`, `.claude/skills`, `.claude/settings.json` e `.claudeignore` que já existiam são importados para a fonte na geração;
  - stack e comandos lidos da raiz, dos workspaces e das subpastas de 1º nível (projetos como `frontend/` + `backend/` sem `package.json` na raiz agora têm stack).
- **API**: `POST /projetos/:id/instrucoes/gerar`, `GET /projetos/:id/instrucoes`, `GET`/`PUT /projetos/:id/instrucoes/arquivo`, `GET /projetos/:id/instrucoes/comparar`, `POST /projetos/:id/instrucoes/trazer-para-fonte`, `GET`/`PUT /projetos/:id/instrucoes/projeto`, `POST /grafo/arquivos-alterados` (hook) e o evento `instrucoes.atualizadas`.
- **Interface**: aba "Instruções para IA" (botão na tela do projeto) com geração e resumo, lista por grupo com o estado de cada arquivo, editor CodeMirror 6 (Markdown, JSON, YAML; salvar com Cmd/Ctrl+S), formulário do `projeto.md`, criação de agente e skill, e aviso de gerado editado à mão com diff, "Trazer para a fonte" e "Descartar minha edição".
- **Testes**: 23 no core, 70 no daemon (inclui geração, tradução ida e volta, importação, edição à mão, links simbólicos e o script do hook), 77 no web, 44 no indexador e 4 de ponta a ponta no Electron (inclui o fluxo da v0.3). Roteiro manual com `/context` e `/agents` em `docs/roteiros/v0.3.md`.

### Notas

- O Claude Code não lê `.claudeignore`; quem bloqueia a leitura são as regras `Read(...)` do `permissions.deny`, geradas da mesma lista. As regras não valem para comandos no terminal.
- O hook roda com `node` e nunca atrapalha o Claude Code: sai sempre com 0 e sem saída, mesmo com o Bayeux fechado.
- Nada é lido ou gravado através de links simbólicos, e o `gerados.json` (que vem do repositório) só aceita caminhos da lista de gerados.

## [0.2.0] — 2026-12-10

O mapa do projeto: um grafo gerado por análise estática, sem IA, navegável numa aba e mantido em dia sozinho.

### Adicionado

- **`packages/indexer`** (novo, ESM):
  - varredura com `.gitignore` aninhados, `.claudeignore` e pastas fixas ignoradas; hash sha256 por arquivo, com atalho por tamanho e data;
  - análise com tree-sitter em WASM (TS, TSX, JS; D-004): imports (inclusive `require` e `import()`), exports, funções, classes, decorators, componentes, JSX usado, chamadas `fetch`/`axios` com URL literal, Prisma, `Repository<X>` e `new Worker`;
  - resolução de imports relativos, `paths` do `tsconfig` (com `extends`) e pacotes do workspace;
  - chamadas do front para a API por `fetch`/`axios` e por clientes do próprio projeto (`apiRequest('/x', ..., { method: 'POST' })`), casando também quando o caminho vem sem o prefixo global do Nest (URL base com `/api`), só a partir de outro pacote;
  - heurísticas de Next.js (App e Pages Router, rotas de API por método), NestJS (`@Module`, `@Controller` com prefixo global), entidades (TypeORM, Mongoose, Prisma), serviços externos (SDKs conhecidos), jobs (`@Processor`, `@Cron`, BullMQ, pastas de jobs) e configuração;
  - regra "a pasta vira módulo" para o código que sobra; arestas com evidência (arquivo e linha) e só uma por par de nós;
  - notas Markdown em `.bayeux/grafo/<tipo>/<id>.md`, compatíveis com o Obsidian, reescritas só quando mudam; só apaga as notas que ele mesmo gerou.
- **Daemon**:
  - tabelas `nos`, `arestas`, `arquivos_indexados` (cache da análise) e `estado_grafo`;
  - `POST /projetos/:id/grafo/indexar`, `GET /projetos/:id/grafo`, `GET /projetos/:id/grafo/nos/:noId`, `GET /projetos/:id/grafo/busca`;
  - uma indexação por projeto de cada vez, com no máximo uma pendente; grava no banco só o que mudou;
  - observador da pasta (`fs.watch` recursivo): marca como desatualizados os nós dos arquivos que mudaram de verdade e reindexa depois de 0,5 s sem mudanças; abrir o projeto reindexa;
  - eventos `grafo.indexacao.*` e `grafo.nos.desatualizados`/`grafo.nos.atualizados`.
- **Interface**:
  - aba "Grafo do projeto" com Sigma.js (WebGL; D-005): zoom, enquadrar, filtros por tipo com contagem, busca acessível pelo teclado, destaque do nó e dos vizinhos, anel no nó selecionado e contorno âmbar nos desatualizados;
  - painel da nota: arquivos com linhas, "Depende de" e "Usado por" clicáveis, Markdown da nota com os `[[links]]` virando navegação;
  - botão "Reindexar" com progresso e "N nós · indexado há X"; um projeto nunca indexado indexa ao abrir a aba;
  - "Ver grafo" na tela do projeto e o item "Grafo" na barra lateral;
  - cores por tipo de nó nos dois temas, com contraste mínimo de 3:1 testado.
- **Testes**: 44 no indexador (heurísticas, Obsidian, incremental, desempenho com 2.011 arquivos em cerca de 1 s), 34 de integração no daemon, 72 no web, 15 no core e 3 de ponta a ponta no Electron (inclui o fluxo do grafo e a atualização de um arquivo).

### Notas

- No macOS, o FSEvents repete os eventos recentes da pasta quando o observador é ligado; o daemon compara tamanho e data com o que foi indexado e ignora esses avisos.
- O `@sigma/node-border` 4.0 não desenha o nó com borda de 0 ou 1 px; a borda padrão tem 2 px na cor do próprio nó.
- Validado no PersonalOrganizer (Next.js 16 + NestJS 11 + Prisma): 405 arquivos, 323 nós e 871 arestas em 0,8 s, com 128 das 170 rotas ligadas às telas e módulos que as chamam.
- As notas nunca são gravadas nem lidas através de links simbólicos: um projeto com `.bayeux/grafo` (ou uma subpasta) apontando para fora faz a indexação falhar com aviso, e um arquivo de nota que é link é substituído, não seguido.
- O teste com um projeto real roda com `BAYEUX_PROJETO_REAL=/caminho pnpm --filter @bayeux/indexer test desempenho` e grava as notas numa pasta temporária.

## [0.1.0] — 2026-12-10

Primeira versão: o esqueleto do app desktop rodando no macOS.

### Adicionado

- **Monorepo** com pnpm + Turborepo, TypeScript 6, Node.js 24 (D-002), ESLint, Prettier e CI no GitHub Actions (macOS: lint, typecheck e testes).
- **`packages/core`**: schemas zod compartilhados (projeto, manifesto `bayeux.json`, configurações, API, eventos), detecção de stack pelo `package.json` e cálculo de contraste WCAG.
- **Daemon (NestJS)**:
  - escuta só em `127.0.0.1`, numa porta livre, e exige `Authorization: Bearer <token>`; porta e token em `~/.bayeux/daemon.json` com permissão 600;
  - SQLite com Drizzle + better-sqlite3 e migrações;
  - `GET /saude`, `GET /projetos`, `POST /projetos/abrir`, `POST /projetos/criar`, `GET /projetos/:id`, `DELETE /projetos/:id`, `GET` e `PATCH /configuracoes`;
  - abrir uma pasta cria `.bayeux/bayeux.json` só quando falta, sem sobrescrever um existente;
  - WebSocket `/eventos` (`projeto.aberto`, `projeto.atualizado`, `projeto.removido`, `daemon.status`), com o token no subprotocolo;
  - documentação OpenAPI em `/docs`.
- **App web (Next.js em exportação estática, D-001)**:
  - tokens de cor da especificação, temas claro e escuro (seguindo o sistema ou escolhidos à mão);
  - barra lateral recolhível com os atalhos no topo (Cmd/Ctrl+B, estado salvo; recolhida, mostra só ícones), abas no topo ou na vertical, painel do agente reservado e barra de status;
  - telas de projetos recentes, projeto (stack e manifesto), criar projeto e configurações; telas vazias com a próxima ação.
- **App desktop (Electron 45)**:
  - inicia o daemon em processo separado (`utilityProcess`, D-003) e o encerra ao sair;
  - serve a interface em `app://bayeux` com política de conteúdo;
  - `contextIsolation`, `sandbox` e preload mínimo (conexão com o daemon e seletor de pasta);
  - `.dmg` para macOS (arm64) com assinatura ad-hoc.
- **Testes**: 12 unitários no core, 24 de integração no daemon, 30 no web (contraste dos tokens e abas) e 2 de ponta a ponta no Electron cobrindo o "Pronto quando".

### Notas

- `ws` está em 8.23.1 e Electron em 45.6.2 porque as versões 8.23.2 e 45.7.0 tinham menos de 24 h de publicação e a política de supply-chain do pnpm as recusou. Subir assim que a janela passar.
