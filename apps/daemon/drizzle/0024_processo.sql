CREATE TABLE `issues_vistas` (
	`quadro_id` text NOT NULL,
	`repo` text NOT NULL,
	`numero` integer NOT NULL,
	`estado` text NOT NULL,
	PRIMARY KEY(`quadro_id`, `repo`, `numero`),
	FOREIGN KEY (`quadro_id`) REFERENCES `quadros`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tarefas_processo` (
	`tarefa_id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`processo` text NOT NULL,
	`padrao` integer NOT NULL,
	`passo_atual` text,
	`passos` text NOT NULL,
	`aprovacao` text,
	`criado_em` text NOT NULL,
	`atualizado_em` text NOT NULL,
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade
);
