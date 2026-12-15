PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_tarefas_git` (
	`tarefa_id` text NOT NULL,
	`repo_id` text DEFAULT '' NOT NULL,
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
	`pr_decisao` text,
	`pr_vistos` text DEFAULT '[]' NOT NULL,
	`pr_a_responder` text DEFAULT '[]' NOT NULL,
	`criado_em` text NOT NULL,
	PRIMARY KEY(`tarefa_id`, `repo_id`),
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_tarefas_git`("tarefa_id", "repo_id", "projeto_id", "branch", "base", "worktree", "repo", "pr_numero", "pr_url", "pr_estado", "sha", "ci_estado", "ci_checks", "ci_verificado_em", "ci_voltas_sem_check", "ci_resumo", "erro_publicacao", "pr_decisao", "pr_vistos", "pr_a_responder", "criado_em") SELECT "tarefa_id", '', "projeto_id", "branch", "base", "worktree", "repo", "pr_numero", "pr_url", "pr_estado", "sha", "ci_estado", "ci_checks", "ci_verificado_em", "ci_voltas_sem_check", "ci_resumo", "erro_publicacao", "pr_decisao", "pr_vistos", "pr_a_responder", "criado_em" FROM `tarefas_git`;--> statement-breakpoint
DROP TABLE `tarefas_git`;--> statement-breakpoint
ALTER TABLE `__new_tarefas_git` RENAME TO `tarefas_git`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `tarefas_git_projeto` ON `tarefas_git` (`projeto_id`);--> statement-breakpoint
CREATE INDEX `tarefas_git_ci` ON `tarefas_git` (`ci_estado`);--> statement-breakpoint
ALTER TABLE `tarefas` ADD `repositorios` text DEFAULT '[]' NOT NULL;