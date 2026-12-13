CREATE TABLE `alertas_limites` (
	`conta_id` text NOT NULL,
	`janela` text NOT NULL,
	`renova_em` text NOT NULL,
	`limiar` integer NOT NULL,
	`criado_em` text NOT NULL,
	PRIMARY KEY(`conta_id`, `janela`, `renova_em`, `limiar`)
);
--> statement-breakpoint
CREATE TABLE `amostras_limites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`conta_id` text NOT NULL,
	`janela` text NOT NULL,
	`utilizacao` real NOT NULL,
	`renova_em` text,
	`status` text NOT NULL,
	`origem` text NOT NULL,
	`visto_em` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `amostras_limites_conta` ON `amostras_limites` (`conta_id`,`janela`,`visto_em`);--> statement-breakpoint
CREATE TABLE `registros_uso` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text NOT NULL,
	`projeto_id` text,
	`tarefa_id` text,
	`sessao_id` text,
	`etapa` text NOT NULL,
	`tipo_tarefa` text,
	`complexidade` text,
	`modelo` text NOT NULL,
	`esforco` text,
	`tokens_entrada` integer DEFAULT 0 NOT NULL,
	`tokens_saida` integer DEFAULT 0 NOT NULL,
	`tokens_cache_lido` integer DEFAULT 0 NOT NULL,
	`tokens_cache_criado` integer DEFAULT 0 NOT NULL,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`estimado` integer DEFAULT false NOT NULL,
	`resultado` text,
	`criado_em` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `registros_uso_conta` ON `registros_uso` (`conta_id`,`criado_em`);--> statement-breakpoint
CREATE INDEX `registros_uso_projeto` ON `registros_uso` (`projeto_id`,`criado_em`);--> statement-breakpoint
ALTER TABLE `etapas` ADD `tentativas` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `projetos` ADD `mcps_padrao` text;--> statement-breakpoint
ALTER TABLE `projetos` ADD `mcps_vistos` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `modelo` text;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `esforco` text;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `uso_sdk` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `contexto_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `contexto_janela` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `modelo` text;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `esforco` text;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `mcps` text;--> statement-breakpoint
UPDATE `etapas` SET `tentativas` = 1 WHERE `status` = 'concluida';