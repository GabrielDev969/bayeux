CREATE TABLE `mensagens` (
	`id` text PRIMARY KEY NOT NULL,
	`sessao_id` text NOT NULL,
	`ordem` integer NOT NULL,
	`papel` text NOT NULL,
	`conteudo` text NOT NULL,
	`em` text NOT NULL,
	FOREIGN KEY (`sessao_id`) REFERENCES `sessoes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mensagens_ordem` ON `mensagens` (`sessao_id`,`ordem`);--> statement-breakpoint
CREATE TABLE `perguntas` (
	`id` text PRIMARY KEY NOT NULL,
	`sessao_id` text NOT NULL,
	`tarefa_id` text NOT NULL,
	`conteudo` text NOT NULL,
	`estado` text NOT NULL,
	`resposta` text,
	`criada_em` text NOT NULL,
	`respondida_em` text,
	FOREIGN KEY (`sessao_id`) REFERENCES `sessoes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `perguntas_sessao` ON `perguntas` (`sessao_id`,`estado`);--> statement-breakpoint
CREATE TABLE `sessoes` (
	`id` text PRIMARY KEY NOT NULL,
	`tarefa_id` text NOT NULL,
	`projeto_id` text NOT NULL,
	`provedor` text NOT NULL,
	`sessao_externa` text NOT NULL,
	`estado` text NOT NULL,
	`regras_permissao` text DEFAULT '[]' NOT NULL,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`tokens_entrada` integer DEFAULT 0 NOT NULL,
	`tokens_saida` integer DEFAULT 0 NOT NULL,
	`criada_em` text NOT NULL,
	`atualizada_em` text NOT NULL,
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessoes_tarefa` ON `sessoes` (`tarefa_id`);--> statement-breakpoint
CREATE INDEX `sessoes_estado` ON `sessoes` (`estado`);