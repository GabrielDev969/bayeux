ALTER TABLE `tarefas_git` ADD `pr_decisao` text;--> statement-breakpoint
ALTER TABLE `tarefas_git` ADD `pr_vistos` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas_git` ADD `pr_a_responder` text DEFAULT '[]' NOT NULL;