CREATE TABLE `colunas` (
	`id` text PRIMARY KEY NOT NULL,
	`quadro_id` text NOT NULL,
	`nome` text NOT NULL,
	`cor` text NOT NULL,
	`ordem` integer NOT NULL,
	`papel` text NOT NULL,
	`opcao_id` text,
	FOREIGN KEY (`quadro_id`) REFERENCES `quadros`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `quadros` (
	`id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`tipo` text NOT NULL,
	`nome` text NOT NULL,
	`ordem` integer DEFAULT 0 NOT NULL,
	`project` text,
	`url` text,
	`project_node_id` text,
	`campo_status_id` text,
	`configurado` integer DEFAULT false NOT NULL,
	`destinos` text DEFAULT '{}' NOT NULL,
	`reserva` text,
	`correspondencia` text DEFAULT '{}' NOT NULL,
	`campos` text DEFAULT '[]' NOT NULL,
	`visoes` text DEFAULT '[]' NOT NULL,
	`padrao` text,
	`permissoes` text,
	`lido_em` text,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tarefas_colunas` (
	`tarefa_id` text NOT NULL,
	`quadro_id` text NOT NULL,
	`coluna_id` text NOT NULL,
	`mudada_em` text NOT NULL,
	`origem` text NOT NULL,
	PRIMARY KEY(`tarefa_id`, `quadro_id`),
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`quadro_id`) REFERENCES `quadros`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tarefas_issues` (
	`tarefa_id` text NOT NULL,
	`projeto_id` text NOT NULL,
	`repo` text NOT NULL,
	`numero` integer NOT NULL,
	`repo_id` text NOT NULL,
	`url` text NOT NULL,
	`issue_id` text NOT NULL,
	`item_id` text,
	`quadro_id` text,
	`pontos` real,
	`papel` text NOT NULL,
	`coluna_id` text,
	`valores` text DEFAULT '{}' NOT NULL,
	`sincronizada_em` text,
	PRIMARY KEY(`tarefa_id`, `repo`, `numero`),
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`quadro_id`) REFERENCES `quadros`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tarefas_issues_unica` ON `tarefas_issues` (`projeto_id`,`repo`,`numero`);--> statement-breakpoint
ALTER TABLE `tarefas` ADD `campos` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `campos_do_board` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `aviso_board` text;