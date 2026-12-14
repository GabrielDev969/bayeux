CREATE TABLE `pacotes_docs` (
	`ref` text PRIMARY KEY NOT NULL,
	`pacote_id` text NOT NULL,
	`versao` text NOT NULL,
	`faixa` text NOT NULL,
	`dependencias` text DEFAULT '[]' NOT NULL,
	`verificado` integer DEFAULT false NOT NULL,
	`autor` text,
	`fontes` text DEFAULT '[]' NOT NULL,
	`sha256` text,
	`checksum_ok` integer DEFAULT false NOT NULL,
	`achados` integer DEFAULT 0 NOT NULL,
	`atualizado_em` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pedidos_docs` (
	`projeto_id` text NOT NULL,
	`lib` text NOT NULL,
	`versao` text,
	`link` text,
	`pedido_em` text NOT NULL,
	PRIMARY KEY(`projeto_id`, `lib`),
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Busca nos trechos dos pacotes (FTS5 + BM25). Escrita à mão: o drizzle-kit não gera tabelas virtuais.
CREATE VIRTUAL TABLE `docs_trechos` USING fts5(`pacote` UNINDEXED, `arquivo` UNINDEXED, `titulo`, `texto`, tokenize = 'unicode61 remove_diacritics 2');
