CREATE TABLE `resumos_nos` (
	`projeto_id` text NOT NULL,
	`no_id` text NOT NULL,
	`hash` text NOT NULL,
	`texto` text NOT NULL,
	`modelo` text NOT NULL,
	`conta_id` text,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`em` text NOT NULL,
	PRIMARY KEY(`projeto_id`, `no_id`),
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `projetos` ADD `resumos_automaticos` integer DEFAULT false NOT NULL;