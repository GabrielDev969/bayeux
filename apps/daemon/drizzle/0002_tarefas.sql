CREATE TABLE `etapas` (
	`tarefa_id` text NOT NULL,
	`etapa` text NOT NULL,
	`arquivo` text NOT NULL,
	`status` text NOT NULL,
	`atualizada_em` text NOT NULL,
	PRIMARY KEY(`tarefa_id`, `etapa`),
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tarefas` (
	`id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`numero` integer NOT NULL,
	`titulo` text NOT NULL,
	`tipo` text NOT NULL,
	`status` text NOT NULL,
	`complexidade` text NOT NULL,
	`complexidade_sugerida` text NOT NULL,
	`locais` text NOT NULL,
	`detalhes` text NOT NULL,
	`prompt` text NOT NULL,
	`pasta` text NOT NULL,
	`historico` text NOT NULL,
	`criada_em` text NOT NULL,
	`atualizada_em` text NOT NULL,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tarefas_numero` ON `tarefas` (`projeto_id`,`numero`);