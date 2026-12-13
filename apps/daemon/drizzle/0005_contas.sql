CREATE TABLE `contas` (
	`id` text PRIMARY KEY NOT NULL,
	`nome` text NOT NULL,
	`tipo` text NOT NULL,
	`pasta` text,
	`estado` text DEFAULT 'nao-verificada' NOT NULL,
	`email` text,
	`plano` text,
	`organizacao` text,
	`final_chave` text,
	`verificada_em` text,
	`criada_em` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `projetos` ADD `conta_id` text REFERENCES contas(id);--> statement-breakpoint
ALTER TABLE `sessoes` ADD `conta_id` text DEFAULT '00000000-0000-4000-8000-00000000c1a0' NOT NULL;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `conta_id` text REFERENCES contas(id);--> statement-breakpoint
INSERT INTO `contas` (`id`, `nome`, `tipo`, `estado`, `criada_em`) VALUES ('00000000-0000-4000-8000-00000000c1a0', 'Claude Code (padrão)', 'claude-padrao', 'nao-verificada', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
