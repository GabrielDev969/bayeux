CREATE TABLE `tarefas_git` (
	`tarefa_id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`branch` text NOT NULL,
	`base` text NOT NULL,
	`worktree` text,
	`repo` text,
	`pr_numero` integer,
	`pr_url` text,
	`pr_estado` text,
	`sha` text,
	`ci_estado` text,
	`ci_checks` text DEFAULT '[]' NOT NULL,
	`ci_verificado_em` text,
	`ci_voltas_sem_check` integer DEFAULT 0 NOT NULL,
	`ci_resumo` text,
	`erro_publicacao` text,
	`criado_em` text NOT NULL,
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tarefas_git_projeto` ON `tarefas_git` (`projeto_id`);--> statement-breakpoint
CREATE INDEX `tarefas_git_ci` ON `tarefas_git` (`ci_estado`);--> statement-breakpoint
ALTER TABLE `projetos` ADD `usar_worktree` integer;--> statement-breakpoint
ALTER TABLE `projetos` ADD `status_na_issue` text DEFAULT 'label' NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `origem` text;