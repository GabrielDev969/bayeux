# Changelog

Todas as mudanças relevantes do Bayeux. O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [0.1.0] — não publicada (aguardando validação)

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
