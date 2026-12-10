CREATE TABLE `arestas` (
	`projeto_id` text NOT NULL,
	`origem` text NOT NULL,
	`destino` text NOT NULL,
	`tipo` text NOT NULL,
	`evidencia_arquivo` text NOT NULL,
	`evidencia_linha` integer NOT NULL,
	PRIMARY KEY(`projeto_id`, `origem`, `destino`, `tipo`),
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `arestas_destino` ON `arestas` (`projeto_id`,`destino`);--> statement-breakpoint
CREATE TABLE `arquivos_indexados` (
	`projeto_id` text NOT NULL,
	`caminho` text NOT NULL,
	`hash` text NOT NULL,
	`tamanho` integer NOT NULL,
	`mtime_ms` real NOT NULL,
	`dados` text NOT NULL,
	PRIMARY KEY(`projeto_id`, `caminho`),
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `estado_grafo` (
	`projeto_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`iniciado_em` text,
	`concluido_em` text,
	`duracao_ms` integer,
	`total_arquivos` integer DEFAULT 0 NOT NULL,
	`total_nos` integer DEFAULT 0 NOT NULL,
	`total_arestas` integer DEFAULT 0 NOT NULL,
	`erro` text,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `nos` (
	`projeto_id` text NOT NULL,
	`id` text NOT NULL,
	`tipo` text NOT NULL,
	`nome` text NOT NULL,
	`arquivos` text NOT NULL,
	`simbolos` text NOT NULL,
	`hash` text NOT NULL,
	`desatualizado` integer DEFAULT false NOT NULL,
	`atualizado` text NOT NULL,
	`atualizado_em` text NOT NULL,
	PRIMARY KEY(`projeto_id`, `id`),
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
