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
