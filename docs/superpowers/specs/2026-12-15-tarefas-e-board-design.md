# v0.13 — Tarefas e board (desenho)

Data: 2026-12-15. Versão: v0.13 do `ROADMAP.md`. Especificação: `docs/ESPECIFICACAO.md` → "v0.13 — Tarefas e board".

## Por que

O usuário vai usar o Bayeux no dia a dia no PainelWave, cujo trabalho vive no board **Wave Painel** (GitHub Project 1 da org `GroupWave-Painel-3-0`, ~5.500 itens). Hoje a tarefa do Bayeux e a issue do board são coisas separadas: a importação traz só título, texto, labels, milestone e responsáveis, toda issue vira "Na fila", e nada volta para o board. O usuário quer:

- que a tarefa do Bayeux e a issue do board sejam a mesma coisa em dois lugares, mudando de um lado e do outro (pelo usuário ou pelo agente);
- colocar nas próprias tarefas, inclusive nas criadas no Bayeux, labels, data de início, data de entrega, prioridade, tamanho, pontos e o repositório;
- enviar uma tarefa criada no Bayeux para o GitHub e, ao importar, recebê-la igual, sem duplicar;
- status do jeito de cada projeto, sem ficar preso aos do Bayeux ("isso é algo que vamos organizando e pode ser alterado para se moldar a cada projeto");
- buscar no board colando o link e escolhendo os filtros em listas, não digitando.

O board mede o usuário (Devlytics): issue sem Target, sem pontos ou parada conta contra. Por isso os campos têm de chegar e voltar certos.

## Metas

1. Colunas por projeto, com papel, por cima do estado interno de hoje.
2. Campos na tarefa e a correspondência com os campos do board.
3. Importar do board com os campos e o status; importar de novo atualiza, não duplica.
4. Enviar tarefa como issue, uma por repositório (com raiz e filhas opcional).
5. Status e campos nos dois sentidos com o board.
6. Filtros da importação lidos do board e do link.
7. O padrão do projeto trazido junto (labels, milestones, valores dos campos, modelos de issue), para criar e editar tarefas e issues no padrão do time.
8. Vários boards no mesmo projeto do Bayeux, com um quadro de tarefas para cada um e troca rápida entre eles.
9. Ao ligar um board, o Bayeux identifica as colunas, os campos e o padrão e propõe a configuração, para fazer na hora ou depois.

## Fora (não-metas)

- Processo de entrega em passos, aprovação configurável, provas da entrega (v0.14).
- O Bay executando estas ações (v0.15). Nesta versão o Bay só conhece as telas novas (regra do `AGENTS.md`: guia e destino "abrir").
- Jira, Linear, GitLab e boards que não sejam GitHub Projects (v2).
- Webhooks: o daemon roda local, sem endereço público; a sincronização é por polling.
- Editar no Bayeux campos do board que ele não conhece (campos livres além dos da lista abaixo): aparecem só para leitura.

## Anti-metas (falharia mesmo funcionando)

- Uma mudança vinda do board iniciar um agente, aprovar uma entrega ou fazer push. Mudanças de fora só movem a coluna e os campos.
- O Bayeux escrever em issues que não estão ligadas a uma tarefa dele.
- Duplicar tarefa ou issue ao importar de novo ou ao enviar de novo.
- Quebrar a orquestração das versões anteriores (equipes, aprovação, PRs).
- Prender o projeto sem board aos status do Bayeux.

## Abordagens

### Status por projeto (decidido pelo usuário: A)

- **A) Colunas do projeto por cima do estado interno.** O estado interno de hoje (`STATUS_TAREFA`, usado em ~40 arquivos pela orquestração) continua igual e invisível como coluna. Cada projeto tem colunas com nome livre, ordem e um papel. Escolhida: liberdade nas colunas sem mexer na orquestração validada.
- B) Trocar o estado interno pelos status do projeto. Reescreve a orquestração inteira; risco alto.
- C) Só ligar os status fixos às colunas do board. Mantém o usuário preso aos status do Bayeux.

### Tarefa em vários repositórios no board (decidido pelo usuário: A)

- **A) Uma issue por repositório**, como o time faz ("Par FE↔BE: uma issue por repo", skill `wave-pegar-issue`). Cada issue com seus pontos; o PR de cada repositório fecha a sua. Status, datas, prioridade e labels iguais nas duas, mantidos pelo Bayeux. Raiz com filhas (B) é uma opção na hora de enviar, para tarefa grande. Escolhida.
- B) Sempre raiz com filhas: uma issue a mais em toda tarefa.
- C) Uma issue só: um PR fecharia a issue do outro repositório; foge do padrão do time.

## Desenho

### 1. Colunas e papéis

**Papéis** (fixos, o que o Bayeux entende):

| Papel | Estados internos que caem nele |
| --- | --- |
| `esperando` (esperando começar) | `na-fila` |
| `trabalhando` (agente trabalhando) | `estudando`, `trabalhando`, `revisando`, `testando` |
| `aguardando` (esperando você) | `aguardando` |
| `revisao` (entregue, para você revisar) | `para-revisar` |
| `pronto` | `pronto` (aprovado e PR aberto) |
| `bloqueado` | `bloqueado` |
| `falhou` | `falhou` |

**Coluna** do projeto: id, nome livre, cor (token CSS), ordem, papel. Várias colunas podem ter o mesmo papel (no PainelWave, Triage, Backlog, Refinement e Ready são todas `esperando`).

**Tarefa** ganha uma coluna por quadro (o quadro local, se o projeto não tem board, ou cada board ligado; seção 9). O Kanban mostra as colunas do projeto; a etapa do agente (estudando, revisando, testando) aparece no cartão, como selo.

**Quando o estado interno muda (orquestração):** se o papel da coluna atual já corresponde ao novo estado, a tarefa fica onde está (ela continua em Refinement se o usuário a pôs lá e ela segue `na-fila`). Senão, vai para a coluna **destino do papel**: cada papel tem uma coluna destino configurada (padrão: a primeira coluna com aquele papel). Um papel sem coluna usa uma coluna de reserva escolhida na configuração (no PainelWave, `falhou` → Blocked, `aguardando` → In progress).

**Quando o usuário arrasta no Kanban do Bayeux:** como hoje, com o estado interno indo para o estado representante do papel da coluna (`esperando` → `na-fila`, `pronto` → `pronto`, `bloqueado` → `bloqueado`...), respeitando as regras que já existem (só o usuário põe Pronto; o agente não começa por arrastar). Arrastar para uma coluna `trabalhando` ou `revisao` muda só a coluna, como hoje mudar para esses status não inicia nem entrega nada.

**Mover para uma coluna é mover no GitHub.** Mover a tarefa para qualquer coluna, pelo usuário no Kanban, pelo Bay ("passa a issue X para Pronto") ou pelo agente (ferramenta MCP nova `mover_coluna`), escreve a mesma coluna no board, inclusive Done. É igual a mover lá. A ferramenta do agente só move coluna: não aprova, não entrega e não faz push.

**Quando a mudança vem do board:** muda só a coluna (e os campos). O estado interno não muda; nada inicia, aprova, entrega ou faz push. Se a coluna nova tem papel diferente do estado interno, o cartão mostra o estado interno como selo ("o agente ainda está trabalhando").

**Projeto sem board:** colunas padrão Na fila (`esperando`), Trabalhando (`trabalhando`), Aguardando você (`aguardando`), Para revisar (`revisao`), Pronto (`pronto`), Bloqueado (`bloqueado`), Falhou (`falhou`). O usuário cria, renomeia, reordena, muda o papel e tira colunas (tirar uma coluna com tarefas pede para onde elas vão). Tarefas existentes recebem a coluna pelo papel do estado atual (migração).

**Projeto com board:** as colunas são as opções do campo Status do board, na ordem do board; criar, renomear e tirar coluna é no GitHub (o Bayeux relê). O usuário escolhe o papel de cada uma; o Bayeux propõe pelo nome (Triage, Backlog, Refinement, Ready, Todo → `esperando`; In progress → `trabalhando`; In review → `revisao`; Done → `pronto`; Blocked → `bloqueado`) e o usuário confirma antes de ligar. Decisão minha: com board, as colunas espelham o board, sem colunas só locais, para nunca haver tarefa numa coluna que não existe lá.

No workspace, as colunas e o board são do workspace (os repositórios filhos usam os dele).

**Momentos da orquestração e o board.** O usuário pediu que mudanças feitas pelo agente também cheguem ao board, então a orquestração escreve no board pelo destino de cada papel. O que cada momento significa no Bayeux: `pronto` = o usuário aprovou e o PR foi aberto (`git.controller`); `para-revisar` = o agente entregou para o usuário revisar, antes de qualquer PR. O destino de cada papel é configurável por projeto, para cada time encaixar o seu processo; para o PainelWave, ver a seção 10. O destino de um momento não precisa ser uma coluna do mesmo papel (no PainelWave, `pronto` vai para In review, e Done é a coluna de papel `pronto` para onde a tarefa vai quando alguém a move).

**Tarefa com várias issues que discordam no board** (decisão minha): a coluna da tarefa é a da mudança mais recente entre as issues ligadas; quando as issues estão em colunas diferentes, o cartão e o detalhe mostram a coluna de cada repositório ("backend: Done · frontend: In progress"). Mover a tarefa no Bayeux move todas as issues ligadas.

### 2. Campos da tarefa

Novos campos na tarefa (todos opcionais, editáveis no formulário e no detalhe da tarefa; os principais no cartão):

- `labels` (lista de nomes)
- `inicio` e `entrega` (datas, sem hora)
- `prioridade` (texto: um dos valores do board ou, sem board, Crítica/Alta/Média/Baixa)
- `tamanho` (texto: um dos valores do board ou, sem board, XS/S/M/L/XL)
- `pontos` por repositório (número; numa tarefa sem issue, um número só)
- `tipoNoBoard` (Item Type do board, quando houver; sugere `tipo` da tarefa: Bug → bug, Feature → feature...)
- só leitura, vindos do board: responsáveis, revisores, milestone, issue raiz, campos que o Bayeux não conhece.

O repositório já existe (`repositorios` da v0.12) e passa a aparecer no cartão.

**Correspondência de campos** (por projeto com board): o Bayeux lê os campos do Project e liga cada campo da tarefa a um campo do board pelo tipo e pelo nome (Priority, Size, Story points/Points/Estimate, Start date, Target date/Due date, Item Type/Type), mostrando a proposta para o usuário confirmar ou trocar. Campo sem correspondência fica só no Bayeux. Labels e milestone vêm da issue, não do Project.

### 3. Ligação tarefa ↔ issues

Tabela nova `tarefas_issues`: tarefa, repositório, número, id do nó da issue, id do item no Project (ou nulo), pontos, papel na tarefa (`filha` ou `raiz`), última sincronização. Uma tarefa tem zero, uma ou várias issues; uma issue liga a no máximo uma tarefa (único por repositório + número). `origem` da v0.9 continua valendo para issues importadas (autor externo e aprovação antes de iniciar).

### 4. Importar

- Mesma tela "Importar do GitHub", agora com o board lido:
  - Ao colar o link do Project (ou ao abrir, se o projeto já tem board configurado), o daemon lê o board e a tela troca os campos de texto por listas: Status (com a contagem de cada coluna), responsável (o usuário conectado no topo), labels e milestones dos repositórios, Priority, Item Type e Size.
  - Link de uma visão salva (`/views/N`) usa o filtro salvo da visão; link com `filterQuery` usa esse filtro. Os filtros lidos preenchem as listas, e o usuário pode mudar.
  - A busca continua no GitHub, paginada (v0.12).
- Cada issue chega com a coluna (pelo Status do board), os campos e o repositório.
- **Já ligada:** issue que já tem tarefa aparece marcada "já no Bayeux (T-012)"; importar atualiza os campos dessa tarefa, não cria outra.
- **Juntar:** duas ou mais issues marcadas podem virar uma tarefa só (botão "Juntar numa tarefa"), uma por repositório. O Bayeux sugere juntar quando as issues têm a mesma raiz ou se citam.
- Issue raiz com filhas: a raiz entra como uma tarefa com as filhas ligadas (uma por repositório) se o usuário marcar a raiz; marcar só filhas importa só elas. **Mudou em 2026-12-15 (decisão do usuário na validação): cada filha vira tarefa própria; a raiz vira tarefa de acompanhamento sem agente.**

### 5. Enviar ao GitHub

Botão "Enviar ao GitHub" na tarefa sem issue (e no Kanban, no menu do cartão). Abre um diálogo com:

- uma issue por repositório da tarefa: título, corpo (gerado do pedido, editável), labels, pontos daquele repositório;
- o Project (o do projeto, já escolhido), a coluna inicial e os campos (prioridade, tamanho, Item Type, datas);
- responsável (padrão: o usuário conectado, porque o board mede issue sem Assignee) e milestone (opcional, das milestones do repositório);
- opção "Criar uma issue raiz com as filhas" (repositório da raiz escolhido; padrão: o primeiro da ordem infra → backend → frontend), ligadas como sub-issues nativas do GitHub (`addSubIssue`), que o board mostra nos campos Parent issue e Sub-issues progress (decisão minha). Na importação, "mesma raiz" é o pai nativo da issue.

O envio é a aprovação: nada sai sem o clique. O daemon cria as issues, adiciona ao Project, preenche os campos e liga as issues à tarefa. Falha no meio: o que foi criado fica ligado e o diálogo mostra o que falta, com "Tentar de novo" (sem recriar o que já existe).

### 6. Dois sentidos

**Bayeux → board:** mudança de coluna (pelo usuário, pela orquestração ou pelo agente) ou de campo numa tarefa ligada escreve no item do Project de cada issue ligada (fila por tarefa, com nova tentativa). Labels escritas na issue. O modo `statusNaIssue` da v0.9 (label `bayeux:*`/comentário) fica desligado quando o projeto tem board (o board é o lugar do status).

**Board → Bayeux:** polling das issues ligadas (só elas), pelos ids dos nós, em lotes, a cada 60 s com o app aberto e ao voltar para a janela (decisão minha; `BAYEUX_BOARD_INTERVALO_MS`, `0` desliga nos testes). Mudou Status ou campo no board → muda a coluna e o campo na tarefa, com o evento `tarefa.board` e registro no histórico ("movida no board por @fulano").

**Conflito:** vale a mudança mais recente (decidido no desenho de 2026-12-14); a tarefa mostra "o board mudou também; ficou X" quando o Bayeux sobrescreve ou é sobrescrito dentro do mesmo intervalo.

**Issue fechada no GitHub:** a coluna segue o Status do board (o time fecha pelo merge); o Bayeux não muda o estado interno.

### 7. Configuração do board no projeto

No projeto (ou workspace), seção "Board": link do Project, papéis das colunas, destino de cada papel e reserva, correspondência dos campos, e "Ler de novo". **Credencial:** no PainelWave o usuário conecta por um token clássico (o GitHub App privado não instala na org). Ler o board pede `read:project`; escrever pede `project`, que o token dele ainda não tem. Com GitHub App, a permissão equivalente é "Organization projects: read & write", com o App instalado na org. A seção Board testa a leitura e a escrita ao ligar e diz qual permissão falta; o guia do Bay também.

**Tarefas importadas antes (v0.9 `origem`)** (decisão minha): ao ligar o board, as tarefas com `origem` de issue entram em `tarefas_issues` e passam a sincronizar, com a coluna lida do board. Labels `bayeux:*` já postas ficam como estão (a ligação nova não as tira; o usuário remove no GitHub se quiser).

**Issue de repositório fora do projeto** (decisão minha): continua como na v0.12, fora da importação com aviso; cair no repositório certo de fora do workspace fica na v0.16.

### 8. O padrão do projeto

Ao ligar o board, e de novo em "Ler de novo", o Bayeux guarda o que o time usa: labels de cada repositório (com cor e descrição), milestones abertas, valores de Priority, Size e Item Type, os modelos de issue dos repositórios (`.github/ISSUE_TEMPLATE/`) e um padrão de título lido das issues recentes (ex.: `[Tema] …`). Isso aparece como listas nos formulários de tarefa, no envio ao GitHub e nos filtros da importação. Labels novas só se criam no GitHub (o Bayeux não inventa label). O corpo da issue enviada parte do modelo do repositório, quando houver.

### 9. Vários boards num projeto

Um projeto (ou workspace) do Bayeux pode ligar mais de um board (ex.: um board só do backend e outro só do frontend). Cada board tem as próprias colunas, papéis, destinos, correspondência de campos e padrão. A tela de Tarefas ganha um seletor de quadro no topo ("Wave Painel", "Backend", "Só no Bayeux") e lembra o último escolhido. Uma tarefa aparece no quadro de cada board onde uma issue ligada dela está; tarefas ainda sem issue aparecem em "Só no Bayeux", com as colunas locais. A orquestração move a tarefa em cada board onde ela está, pelo destino daquele board. No envio, o usuário escolhe em qual board a issue entra (padrão: o quadro aberto).

### 10. Configurar na hora ou depois

Ao ligar um board, o daemon lê colunas, campos e o padrão e monta uma proposta: papel de cada coluna, destino de cada momento da orquestração, correspondência dos campos. A tela mostra a proposta com "Configurar agora" e "Deixar para depois". Deixado para depois, o board já serve para importar e ver as tarefas, sem escrever nada no GitHub até a configuração ser confirmada, e a tela de Tarefas mostra um aviso "Board sem configurar" com o botão. O Bay conhece a configuração (guia e destino "abrir"); montar e mudar a configuração conversando com o Bay é da v0.15 (Bay que faz tudo).

Proposta para o PainelWave (confirmada pelo usuário em 2026-12-15, como exemplo do que a proposta deve chegar): Na fila não mexe (Triage, Backlog, Refinement, Ready ficam com o usuário); agente começa → In progress; agente pergunta → In progress; agente entrega para revisar → In progress; aprovado e PR aberto → In review; falhou ou bloqueado por outra tarefa → In progress; Done quando alguém move para Done (usuário, Bay, agente ou o GitHub pelo merge).

### 11. API, eventos e testes

- Rotas novas em `/projetos/:id/colunas`, `/projetos/:id/board` (ligar, ler, correspondências), `/projetos/:id/tarefas/:tarefaId/github` (enviar, juntar) e a prévia de importação com os filtros do board. Schemas zod em `packages/core`.
- Eventos: `tarefa.board` e o `tarefa.status` existente com a coluna.
- GitHub simulado dos testes ganha Projects com campos, opções, visões, criação de issue, `addProjectV2ItemById` e `updateProjectV2ItemFieldValue`.
- Bay: guia e destinos "abrir" para a configuração do board e o envio (regra do `AGENTS.md`).

## Pronto quando

Da especificação: colo o link do board do PainelWave, escolho "Ready" e meu nome nas listas, importo, e as tarefas chegam com status, prioridade, tamanho, pontos e datas do board; mudo uma de status no Bayeux e ela muda de coluna no board, e o contrário; crio uma tarefa no Bayeux com labels e datas, envio, e ela aparece no board como issue do repositório certo, com os campos; importar de novo não duplica nada.

## O que fica para quem constrói

Nomes de tabelas e colunas do banco, formato exato das rotas, layout das telas dentro do padrão visual existente, a consulta GraphQL e o tamanho dos lotes do polling.
