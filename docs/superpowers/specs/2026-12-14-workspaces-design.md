# Workspaces e processo de entrega antes da 1.0 — desenho (v0.12, v0.13 e v0.14)

- **Data:** 2026-12-14
- **Status:** rascunho para aprovação do usuário
- **Muda:** ROADMAP (novas v0.12, v0.13 e v0.14 antes da v1.0; a v1.2 da especificação é antecipada), especificação (Workspaces e Roadmap) e uma decisão nova em `docs/DECISOES.md`

## Por que

O usuário vai validar a v1.0 usando o Bayeux no dia a dia, e o projeto real é o **PainelWave**: três repositórios de um time (`wave-backend-next`, `wave-frontend-next`, `wave-infra-next`), onde as tarefas quase sempre tocam backend e frontend juntos. Abrir cada repositório como um projeto separado dividiria toda tarefa em duas e espalharia o contexto. Ele decidiu trazer os workspaces (v1.2 da especificação) para antes da 1.0, **inteiros**.

Dois problemas do uso real que o desenho precisa resolver:

1. **Bagunça.** A pasta atual do PainelWave tem ~190 pastas de tarefa soltas na raiz (planos, prints `antes/`/`depois/`, corpos de PR, cópias de repositório) e 78 worktrees no backend. O usuário quer "o melhor formato, para ter organização dentro dos projetos".
2. **Nada do que é nosso pode aparecer para o revisor.** Os repositórios são do time; o `CLAUDE.md` e o `AGENTS.md` deles são versionados. A regra 1 do `CLAUDE.md` pessoal do usuário: arquivo que não é código do time nunca vai para o GitHub. Hoje, "Gerar instruções" reescreveria o `CLAUDE.md` do time e criaria `.bayeux/` dentro do repositório.

Um terceiro, que apareceu ao discutir a entrega: **cada projeto tem o seu processo** (como nasce a issue, nome da branch, formato do commit, portões antes do push, PR em rascunho, campos e status do board). As skills `wave-*` do usuário codificam o processo do PainelWave; outro projeto terá outro. O Bayeux não pode impor o dele, mas também não pode virar espectador: ele orquestra, puxa as tarefas do projeto e mantém o status em mão dupla com o board.

E um pedido de princípio, que vale para todo projeto: **o Bayeux nunca apaga nem reescreve o que já existia antes dele.** Quem já tinha `CLAUDE.md`, skills e regras não pode perder o seu formato.

## Objetivos

- Criar um workspace numa pasta nova a partir dos links do GitHub (clone pelo app), ou com repositórios que já estão no disco.
- Uma pasta por tarefa, com tudo dela dentro (pedido, plano, provas e os worktrees de cada repositório tocado).
- Repositórios do time intocados: nenhum arquivo do Bayeux dentro deles, `git status` limpo, PR só com código.
- Importar as skills e regras que o usuário já tem (`~/.claude/skills`, o `CLAUDE.md` da pasta antiga), com a IA sugerindo o destino de cada item e o usuário confirmando.
- Tarefas que atravessam repositórios: mesma branch em cada um, PRs vinculados, ordem entre etapas, agente vendo os outros repositórios.
- Um processo de entrega por projeto, montado pelo Bay a partir das skills e regras do projeto, em que cada passo diz quem o faz (o Bayeux ou o agente com uma skill), com a aprovação do usuário antes do push ligada por padrão (v0.13).
- Status das tarefas iguais aos do board do projeto (GitHub Project), sincronizados nos dois sentidos (v0.13).
- O grafo do workspace liga frontend → backend → infra, o CI do Jenkins aparece na tarefa e itens de um Project da organização caem no repositório certo (v0.14).

## Não-objetivos

- Nada do v2.0 (web, celular, acesso remoto) nem do v1.1 (notas e reuniões).
- Outros provedores (GPT, OpenRouter).
- GitLab, Jira, Linear e Trello como fonte de tarefas (a camada `TaskSourceProvider` nasce com GitHub; as outras fontes ficam para depois).
- Instalar skills a partir de um repositório do GitHub (continua em "Ideias para depois"); aqui a importação é de pastas locais.
- Migrar automaticamente a pasta antiga do PainelWave (as ~190 pastas de tarefa). O usuário cria uma pasta nova.

## Anti-objetivos (falhou, mesmo que funcione)

- Um arquivo do Bayeux aparece num PR, num commit ou no `git status` de um repositório do time.
- O Bayeux apaga, move ou reescreve um arquivo que o usuário criou (`CLAUDE.md`, `.claude/rules`, `.claude/agents`, `.claude/skills`, `~/.claude/skills`) sem ele pedir explicitamente.
- A pasta do workspace vira a mesma bagunça de antes: arquivos de tarefa soltos na raiz, worktrees esquecidos.
- O Bayeux vira espectador: as skills fazem tudo e ele só lê o resultado (escolha recusada pelo usuário).
- Um push ou PR sai sem a aprovação do usuário num projeto em que ele não desligou essa trava.
- O agente de uma tarefa do workspace não vê as regras do usuário (o `CLAUDE.md` do workspace) ou o `CLAUDE.md` do repositório em que está mexendo.

## Restrições

- Arquitetura atual: só o daemon mexe em arquivos e roda agentes; a interface fala com ele pela API; todo dado novo tem schema zod em `packages/core`.
- Segurança da D-014 continua: git sem hooks, `.git/config` não troca `sshCommand`/`askPass`/protocolos, token só por `GIT_CONFIG_*`, conteúdo externo é dado. O clone precisa funcionar com os remotos do PainelWave, que usam SSH com o formato de SSO da organização (`org-<id>@github.com:Org/repo.git`), usando as chaves SSH do próprio usuário.
- Projetos de um repositório só (como o próprio Bayeux e o PersonalOrganizer) continuam funcionando como hoje, inclusive os arquivos já gerados.
- Testes não tocam o `~/.bayeux` real nem o GitHub real (GitHub simulado, repositórios `bare` locais como remotos, status de commit do Jenkins simulados).

## Abordagens consideradas (onde fica o que é do Bayeux num workspace)

- **A — Tudo na raiz do workspace, repositórios intocados (escolhida pelo usuário).** A raiz do workspace não é repositório: ali ficam `bayeux-workspace.json`, as instruções, o grafo de cada repositório, a memória e uma pasta por tarefa com os worktrees dentro. Ganha: uma pasta por tarefa, o Claude Code lê o `CLAUDE.md` da raiz naturalmente (os worktrees ficam abaixo dela) e nada do Bayeux entra nos repositórios, nem como arquivo ignorado. Custa: diverge da especificação ("cada repositório mantém seu próprio `.bayeux/`") e da D-014 (worktrees em `~/.bayeux/worktrees`), só para workspaces.
- **B — Como a especificação descreve.** `.bayeux/` dentro de cada repositório, escondido pelo `.git/info/exclude`; worktrees em `~/.bayeux/worktrees`. Muda menos código, mas espalha uma tarefa por cinco lugares e um `git add -A` fora do Bayeux num repositório sem a exclusão vaza o `.bayeux/` para um PR.

O usuário escolheu a A: é a organização que ele pediu e evita o vazamento por construção, não por regra de ignorar.

## O que foi decidido

### Divisão em três versões (proposta do Claude, aceita pelo usuário)

- **v0.12 — Workspaces:** criar workspace (clone e pastas locais), layout A, tarefas multi-repositório, importação de skills e regras, regra de preservação, vizinhos só leitura, issues no workspace.
- **v0.13 — Processo de entrega por projeto:** processo em passos (Bayeux ou agente com skill), montado pelo Bay; trava de aprovação configurável; status do projeto iguais aos do board, em mão dupla. Junta duas ideias anotadas ("Status e fluxo configuráveis por projeto" e "Provas da entrega definidas pelo agente").
- **v0.14 — Ligações entre repositórios e CI ampliado:** contratos frontend → backend, pacotes compartilhados, infra, ligação manual no grafo, telas do React Router, Jenkins pelo GitHub, GitHub Projects da organização com o repositório certo.
- **v1.0** continua como estava (estabilidade, instaladores, CI nas três plataformas, README, licença), agora com o workspace entre os fluxos principais dos testes de ponta a ponta. O "Pronto quando" da v1.0 (duas semanas de uso real) passa a usar o workspace do PainelWave.

### Layout do workspace (escolha do usuário: abordagem A)

```
PainelWave/                          ← raiz do workspace (não é repositório)
├── bayeux-workspace.json            ← nome, repositórios, fonte de tarefas
├── AGENTS.md                        ← instruções do workspace para qualquer IA (fonte)
├── CLAUDE.md                        ← adaptador do Claude Code (importa o AGENTS.md + regras)
├── .claude/                         ← skills, agentes e regras do workspace no formato nativo
├── .bayeux-workspace/
│   ├── repos/<id>/grafo/            ← grafo de cada repositório (o que hoje é o .bayeux/grafo)
│   ├── grafo/                       ← nós e arestas entre repositórios (v0.14)
│   ├── memoria/                     ← decisões que valem para todos
│   ├── skills/ agentes/ regras/     ← fontes das instruções do workspace
│   └── ...                          ← demais fontes que hoje ficam no .bayeux/ de um projeto
├── tarefas/
│   └── T-012-financeiro-stripe/
│       ├── pedido.md  plano.md  ...  ← entregáveis da tarefa (hoje em .bayeux/tarefas/)
│       ├── prova/                    ← prints e evidências
│       ├── wave-backend-next/        ← worktree da tarefa neste repositório
│       └── wave-frontend-next/       ← worktree da tarefa neste repositório
├── wave-backend-next/               ← clone do time, intocado
├── wave-frontend-next/
└── wave-infra-next/
```

- **Repositórios do workspace nunca recebem arquivos do Bayeux.** Nem `.bayeux/`, nem `CLAUDE.md` gerado, nem alteração no `.gitignore` ou no `.git/info/exclude`. O `CLAUDE.md` e o `AGENTS.md` do time são lidos, nunca escritos.
- **O agente vê as regras certas.** Como o worktree fica abaixo da raiz, o Claude Code carrega o `CLAUDE.md` da raiz (regras do usuário) e o do repositório (do time). Skills e agentes do workspace também chegam pela sessão, como já acontece hoje com os gerados (`artefatosDaSessao`).
- **Worktrees de tarefas de workspace** ficam em `tarefas/T-xxx-slug/<id-do-repo>/`, não em `~/.bayeux/worktrees` (divergência da D-014, só para workspaces). Saem quando todos os PRs da tarefa são mergeados ou fechados; a pasta da tarefa (pedido, provas) fica.
- **O observador do grafo** ignora `tarefas/` e `.bayeux-workspace/`, e cada repositório é indexado na sua própria pasta (os 190 diretórios antigos nunca existem na pasta nova; se o usuário abrir uma pasta com coisas soltas, só os repositórios listados no `bayeux-workspace.json` são indexados).
- **Projetos de um repositório só** não mudam: continuam com `.bayeux/` dentro e worktrees em `~/.bayeux/worktrees`. Quem quiser o modo "invisível" para um repositório sozinho cria um workspace de um repositório só (decisão do Claude: evita um terceiro formato).

### Preservação do que já existia (decisão do usuário; vale para todo projeto e workspace)

O Bayeux nunca apaga, move ou reescreve um arquivo que não criou. Muda o comportamento atual da geração de instruções (v0.3), que hoje troca o `CLAUDE.md`, move `.claude/rules` e `.claude/agents` e regrava skills:

- **`CLAUDE.md` existente:** fica como está. O Bayeux acrescenta no fim um trecho entre marcadores (o import do `AGENTS.md` e o necessário do Bayeux) e só atualiza esse trecho depois, como já faz com o `AGENTS.md` existente.
- **`.claude/rules`, `.claude/agents`, `.claude/skills` existentes:** ficam no lugar e intocados. O Bayeux os **lê e copia** para as fontes (para mostrar na tela, usar nas sessões e no AGENTS.md), mas não regera por cima deles. Um item do Bayeux com o mesmo nome de um que já existe não é gravado; o relatório avisa.
- **"Assumir" explícito:** na tela de instruções, cada arquivo de fora tem a ação "Deixar o Bayeux cuidar deste arquivo", com prévia do diff. Só depois disso o Bayeux passa a gerá-lo.
- **Projetos que já passaram pela geração antiga** (o próprio Bayeux, o PersonalOrganizer) mantêm o que têm; os arquivos que o Bayeux já gera continuam gerados.

### Criar e abrir workspace

- **Novo workspace:** nome e pasta (vazia ou nova). Repositórios entram de três jeitos: colar o link do GitHub (o daemon clona), escolher uma pasta local que já é repositório, ou escolher na lista dos repositórios da conta do GitHub conectada.
- O clone usa o git do sistema com as credenciais do usuário (SSH do usuário para remotos SSH, token do cofre só para https no host do GitHub), dentro das regras de segurança da D-014. Progresso do clone ao vivo pelo `/eventos`.
- Cada repositório ganha `id`, `papel` (frontend, backend, infra, outro; sugerido pela stack detectada) e stack, gravados no `bayeux-workspace.json` no formato da especificação.
- **Abrir:** o seletor de projetos mostra workspaces e projetos; abrir a pasta de um workspace abre o workspace.
- **Repositório local que já tem coisas do Bayeux** (`.bayeux/`, `CLAUDE.md` gerado de quando foi aberto sozinho): entra no workspace como está; nada é apagado (regra de preservação) e a tela avisa o que ficou lá dentro. Tarefas antigas desse projeto continuam no projeto antigo; não há migração (decisão do Claude).
- **Acesso ao GitHub da organização:** conferido em 2026-12-14: o login do usuário tem push nos repositórios do PainelWave. A conexão por token da v0.9 basta.
- **Claude Code no terminal:** funciona aberto na raiz do workspace (lá estão o `CLAUDE.md` e o `.claude/`). Dentro de um worktree de tarefa, o `CLAUDE.md` da raiz é lido (pasta acima); se o terminal também enxerga as skills da raiz dali, quem constrói confere e documenta. As sessões do app recebem tudo pela sessão.
- **Repositório de um workspace aberto sozinho:** o app detecta o vínculo (o repositório está listado num workspace conhecido) e oferece abrir o workspace ou carregar os vizinhos só para leitura, como contexto (especificação).

### Importar skills e regras de uma pasta

- **Origem:** uma ou mais pastas ou arquivos escolhidos pelo usuário: `~/.claude/skills`, `~/.claude/agents`, uma pasta `.claude/` qualquer, um `CLAUDE.md` ou `AGENTS.md` solto (ex.: o da pasta antiga do PainelWave).
- **Análise pela IA:** o Bayeux lista os itens (skills com seus arquivos e scripts, agentes, regras) e uma sessão barata analisa cada um e sugere o destino: **workspace** (específico deste projeto, ex.: `wave-*`), **biblioteca global** (geral, ex.: `graphify`) ou **não importar**. Ela também aponta caminhos fixos que vão quebrar (`~/.claude/skills/...`, `/Volumes/...`), referências a arquivos que não vêm junto e o que o filtro de injeção (D-013) achou.
- **Confirmação item a item** antes de copiar. Os scripts e arquivos de apoio vão junto com a skill. Nada roda na importação.
- **Regras de um `CLAUDE.md` importado** vão para as instruções do workspace (o texto vira parte do `CLAUDE.md` gerado na raiz, pelas fontes do workspace).
- **Duplicatas:** se um item importado continua em `~/.claude/skills`, o agente veria dois com o mesmo nome. Depois da importação, o Bayeux pergunta se quer tirar a cópia global; só com confirmação, e movendo para `~/.bayeux/lixeira/`, não apagando (a interface não mexe em arquivos; ver D-023).
- **Correção de caminhos:** a IA sugere a troca (ex.: `~/.claude/skills/wave-entregar/scripts/x.sh` → caminho relativo à skill); o usuário vê o diff e aceita ou não.

### Tarefas que atravessam repositórios

- O seletor "Onde" do formulário mostra os nós de todos os repositórios, agrupados por repositório; a tarefa guarda os repositórios que toca (um ou mais).
- Ao começar, cria a mesma branch em cada repositório tocado, cada uma num worktree dentro da pasta da tarefa.
- O agente roda com o diretório de trabalho no repositório da etapa atual e recebe os outros como `additionalDirectories`.
- **Equipe com vários repositórios (decisão do Claude):** a etapa de implementação se repete uma vez por repositório, na ordem abaixo; revisão e testes são uma etapa só, vendo todos. Quando a revisão reprova, ela diz quais repositórios e a tarefa volta para a implementação deles. No modo agente único, a conversa começa no primeiro repositório da ordem, com os outros como diretórios adicionais.
- **Ordem:** quando a tarefa toca vários repositórios, as etapas de implementação vão por papel: infra → backend → frontend. A ordem fica visível e editável no plano da tarefa. Na v0.14, a mudança de contrato da API detectada no grafo reforça essa ordem.
- **Agentes por repositório:** a equipe escolhe o agente de cada etapa conforme a stack do repositório (revisor-js no frontend, etc.), com as equipes da v0.10.
- **Entrega:** aprovar faz commit, push e PR em cada repositório, como na v0.9; cada PR cita os outros ("Parte de: org/backend#123") e a tarefa mostra todos com o CI de cada um. O commit leva só o código (nada da pasta da tarefa).
- **Issues:** importar issues de todos os repositórios do workspace; uma issue de um repositório vira tarefa nele.

### v0.13 — processo de entrega por projeto (escolha do usuário: abordagem C)

Abordagens consideradas:

- **A — O Bayeux executa tudo, seguindo um processo descrito.** Seguro e organizado, mas o que a skill faz de diferente precisa caber no formato do processo.
- **B — As skills executam e o Bayeux só acompanha.** Liberdade total, mas perde a aprovação antes do push, os worktrees das skills voltam a se espalhar e o Bayeux vira espectador. **Recusada pelo usuário.**
- **C — Misto, passo a passo (escolhida).** O processo é uma lista de passos; cada passo diz quem o faz: o Bayeux, o agente com uma skill, a equipe ou o usuário.

O que entra:

- **Processo de entrega** do projeto ou workspace, num arquivo nas fontes (`.bayeux-workspace/processo.*` ou `.bayeux/processo.*`), editável pela tela. Passos típicos: pegar a issue, branch e worktree, implementar e revisar, portões, aprovação, commit/push/PR, revisão e merge. Cada passo tem: quem faz (Bayeux, agente com skill X, equipe, usuário), parâmetros (padrão de nome de branch e commit, modelo do corpo do PR, PR em rascunho, campos do board) e o status do board que ele põe.
- **O Bay monta o processo.** Ele lê as skills e regras importadas (ou criadas na biblioteca) e propõe o processo; o usuário revisa na tela e aprova. Exemplo do PainelWave: pegar a issue → agente com `wave-pegar-issue`; branch e worktree → Bayeux, no padrão do time, na pasta da tarefa; portões → agente com `wave-entregar`; aprovação → usuário; commit/push/PR → Bayeux, em rascunho, com o corpo no modelo do `wave-entregar`; revisão e merge → agente com `wave-revisao-e-merge`.
- **Skills criadas no Bayeux e importadas de fora valem igual** como passo do processo (pedido do usuário: facilidade para trabalhar com as duas).
- **Worktree e branch:** quando o processo dá esse passo ao Bayeux, a sessão do agente avisa que o worktree já existe e onde, e a importação marca os trechos das skills que criam branch e worktree por conta própria, para o usuário adaptar (é o que gerou os 78 worktrees soltos).
- **Trava de aprovação:** por padrão, nada vai para o GitHub (push, PR, comentário, mudança de status visível ao time) sem o usuário aprovar. O usuário pode desligar a trava por projeto e por passo, com aviso claro na tela. O agente continua sem fazer push por conta própria quando a trava está ligada; quando um passo de skill precisaria de push, ele pede pelo Bayeux.
- **Status iguais aos do board:** ao ligar o projeto a um GitHub Project, os status das tarefas do Bayeux passam a ser as opções do campo Status do board (ex.: X, Y, Z), na mesma ordem. Mudou no Bayeux (pelo usuário ou pelo agente, num passo do processo) → muda no board; mudou no board → muda no Bayeux. Sem webhook até a v2.0: polling do Project, como o CI. Conflito (os dois mudaram entre duas leituras): vale a mudança mais recente e o usuário é avisado. O que o agente faz por dentro (estudando, aguardando você) continua aparecendo na tarefa, sem virar status do board.
- **Tarefas puxadas do projeto:** os itens do Project entram como tarefas no status correspondente, e o Bayeux orquestra a partir daí (quem pega, em que ordem, com que equipe).
- **Provas da entrega** definidas pelo passo de portões (prints, vídeo, saída de testes), no formato pedido pelo processo.
- Projetos sem processo configurado seguem o fluxo atual (v0.9/v0.10), que vira o "processo padrão".

### v0.14 — ligações e CI

- **Contratos de API:** chamadas do frontend (fetch, axios e clientes em `src/api/`) ligadas à rota Nest correspondente no backend, pelo método e caminho; com OpenAPI disponível, a ligação é exata. Chamadas sem par viram nós "externos".
- **Telas do React Router 7 + Vite:** o frontend do PainelWave é React 19 + Vite + React Router 7, e o indexador só reconhece telas do Next.js. Sem isso não há "tela → rota". Entra na v0.14 (decisão do Claude: necessário para o objetivo; a ideia de TanStack Router continua em "Ideias para depois").
- **Pacotes compartilhados:** tipos e bibliotecas internas usados por mais de um repositório.
- **Infra:** Dockerfile, docker-compose, manifestos Kubernetes e Jenkinsfile ligam cada serviço ao lugar onde é construído e implantado. Terraform, como na especificação. Ansible fica de fora (não está na especificação; anotar em "Ideias para depois").
- **Ligação manual** no grafo para o que não for detectado.
- **Jenkins pelo GitHub:** o Jenkins do PainelWave fica atrás de VPN ou SSO, e o usuário acompanhava os builds pelo GitHub. O Jenkins publica o resultado como status do commit, que o CI do Bayeux já lê (`/commits/<sha>/status`). A v0.14 reconhece esses status como Jenkins (nome e link para o build) e os trata como os do GitHub Actions; não há conexão direta com o Jenkins (divergência da especificação, decisão do usuário).
- **GitHub Projects da organização:** importar itens de um Project da organização para o workspace; a label ou um campo `repo` decide o repositório, e o grafo sugere quando estiver vazio. Mão dupla de status como na v0.9.

### "Pronto quando" propostos

- **v0.12:** crio o workspace do PainelWave numa pasta nova a partir dos três links, importo minhas skills e as regras do `CLAUDE.md` antigo, rodo uma tarefa que mexe no backend e no frontend e recebo dois PRs vinculados, sem nenhum arquivo do Bayeux nos PRs nem no `git status` dos repositórios; e o `CLAUDE.md` de um projeto que eu já tinha continua intacto depois de "Gerar instruções".
- **v0.13:** o Bay monta o processo do PainelWave a partir das minhas skills, eu aprovo; uma tarefa puxada do board segue esse processo do começo ao PR; mover a tarefa de status no Bayeux muda no board e mover no board muda no Bayeux; nada vai para o GitHub sem a minha aprovação.
- **v0.14:** no grafo do workspace, uma tela do frontend leva à rota do backend que ela chama e ao serviço de infra onde ela roda; o status do Jenkins aparece na tarefa; importo itens de um Project da organização e cada um cai no repositório certo.

Cada um com testes de ponta a ponta (Playwright, `FakeProvider`, GitHub simulado com Projects e status de commit, repositórios `bare` locais como remotos).

## Documentação a atualizar no início da v0.12

- `docs/ESPECIFICACAO.md`: Roadmap (v0.12, v0.13 e v0.14 antes da v1.0; v1.2 sai e as seguintes são renumeradas: Outros provedores vira v1.2) e a seção Workspaces (layout A, preservação, importação).
- `ROADMAP.md`: seções completas da v0.12 (as da v0.13 e v0.14 ganham seções completas quando chegar a vez, como manda o roadmap); v1.0 citando o workspace nos testes de ponta a ponta; ideias novas (Ansible, migrar pasta antiga).
- `docs/DECISOES.md`: D-022 (layout do workspace e divergências da especificação e da D-014) D-023 (preservação do que já existia) e, na v0.13, a do processo de entrega e da sincronização de status. As duas ideias absorvidas pela v0.13 saem de "Ideias para depois" com a nota de onde entraram.

## Deixado para quem construir

- Formato exato dos novos schemas (workspace, repositório do workspace, tarefa com vários repositórios) e das migrações do SQLite.
- Como o daemon representa um workspace internamente (entidade nova ou projeto com filhos), desde que projetos de um repositório não mudem.
- Os marcadores do trecho do Bayeux no `CLAUDE.md` existente.
- O modelo e o prompt da análise de importação (economia por padrão: modelo pequeno).
- Como ler a lista de repositórios da conta do GitHub e o progresso do clone.
- As heurísticas de detecção de chamadas do frontend e de manifestos de infra.
- Formato do arquivo do processo e da tela que o edita.
- Intervalo do polling do Project e como detectar quem mudou o status por último.
