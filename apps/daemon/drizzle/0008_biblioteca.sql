CREATE TABLE `itens_biblioteca` (
	`raiz` text NOT NULL,
	`tipo` text NOT NULL,
	`item_id` text NOT NULL,
	`perfil` text DEFAULT '' NOT NULL,
	`versao` text NOT NULL,
	`papel` text,
	`descricao` text DEFAULT '' NOT NULL,
	`linguagens` text DEFAULT '[]' NOT NULL,
	`frameworks` text DEFAULT '[]' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`autor` text,
	`no_perfil` integer DEFAULT false NOT NULL,
	`hash` text NOT NULL,
	`atualizado_em` text NOT NULL,
	PRIMARY KEY(`raiz`, `perfil`, `tipo`, `item_id`)
);
