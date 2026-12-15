DROP INDEX `projetos_caminho_unique`;--> statement-breakpoint
ALTER TABLE `projetos` ADD `tipo` text DEFAULT 'projeto' NOT NULL;--> statement-breakpoint
ALTER TABLE `projetos` ADD `workspace_id` text REFERENCES projetos(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `projetos` ADD `repo_id` text;--> statement-breakpoint
ALTER TABLE `projetos` ADD `papel` text;--> statement-breakpoint
ALTER TABLE `projetos` ADD `ordem` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `projetos_repositorio_unico` ON `projetos` (`workspace_id`,`repo_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `projetos_caminho_unique` ON `projetos` (`caminho`) WHERE "tipo" <> 'repositorio';