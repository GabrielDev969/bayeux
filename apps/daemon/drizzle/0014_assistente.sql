CREATE TABLE `conversas_assistente` (
	`id` text PRIMARY KEY NOT NULL,
	`escopo` text NOT NULL,
	`projeto_id` text,
	`alvo` text,
	`destino` text DEFAULT 'projeto' NOT NULL,
	`conta_id` text,
	`mensagens` text DEFAULT '[]' NOT NULL,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`criada_em` text NOT NULL,
	`atualizada_em` text NOT NULL,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversas_assistente_projeto` ON `conversas_assistente` (`projeto_id`,`atualizada_em`);--> statement-breakpoint
ALTER TABLE `etapas` ADD `nome` text;--> statement-breakpoint
ALTER TABLE `etapas` ADD `tipo` text;--> statement-breakpoint
ALTER TABLE `etapas` ADD `ordem` integer;