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
