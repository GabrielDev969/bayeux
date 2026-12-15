CREATE TABLE `conversas_bay` (
	`id` text PRIMARY KEY NOT NULL,
	`conta_id` text,
	`corpo` text NOT NULL,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`criada_em` text NOT NULL,
	`atualizada_em` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `conversas_bay_atualizada` ON `conversas_bay` (`atualizada_em`);