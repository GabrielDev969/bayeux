CREATE TABLE `configuracoes` (
	`chave` text PRIMARY KEY NOT NULL,
	`valor` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `projetos` (
	`id` text PRIMARY KEY NOT NULL,
	`caminho` text NOT NULL,
	`nome` text NOT NULL,
	`stack` text DEFAULT '{}' NOT NULL,
	`criado_em` text NOT NULL,
	`ultima_abertura` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projetos_caminho_unique` ON `projetos` (`caminho`);