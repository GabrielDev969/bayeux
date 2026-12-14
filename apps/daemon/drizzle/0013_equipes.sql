CREATE TABLE `mensagens_quadro` (
	`id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`tarefa_id` text NOT NULL,
	`de` text NOT NULL,
	`para` text NOT NULL,
	`texto` text NOT NULL,
	`resposta` text,
	`custo_usd` real DEFAULT 0 NOT NULL,
	`em` text NOT NULL,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mensagens_quadro_projeto` ON `mensagens_quadro` (`projeto_id`,`em`);--> statement-breakpoint
CREATE TABLE `orquestracoes` (
	`tarefa_id` text PRIMARY KEY NOT NULL,
	`projeto_id` text NOT NULL,
	`equipe` text NOT NULL,
	`estado` text NOT NULL,
	`etapa` text,
	`agente` text,
	`rodada` integer DEFAULT 0 NOT NULL,
	`retornos` integer DEFAULT 0 NOT NULL,
	`falhas` text DEFAULT '{}' NOT NULL,
	`motivo_retorno` text,
	`bloqueada_por` text,
	`fila_desde` text,
	`retomar_em` text,
	`aviso` text,
	`sessao_id` text,
	`testes_verificados` integer DEFAULT 0 NOT NULL,
	`modo` text DEFAULT 'aceitar-edicoes' NOT NULL,
	`conta_id` text,
	`criada_em` text NOT NULL,
	`atualizada_em` text NOT NULL,
	FOREIGN KEY (`tarefa_id`) REFERENCES `tarefas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`projeto_id`) REFERENCES `projetos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `orquestracoes_estado` ON `orquestracoes` (`estado`);--> statement-breakpoint
DROP INDEX `sessoes_tarefa`;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `etapa` text;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `agente` text;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `rodada` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `degrau` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `resultado` text;--> statement-breakpoint
ALTER TABLE `sessoes` ADD `motivo` text;--> statement-breakpoint
CREATE INDEX `sessoes_tarefa` ON `sessoes` (`tarefa_id`,`criada_em`);--> statement-breakpoint
ALTER TABLE `etapas` ADD `resultado` text;--> statement-breakpoint
ALTER TABLE `etapas` ADD `motivo` text;--> statement-breakpoint
ALTER TABLE `projetos` ADD `verificacao` text;--> statement-breakpoint
ALTER TABLE `projetos` ADD `verificacao_confirmada_em` text;--> statement-breakpoint
ALTER TABLE `registros_uso` ADD `agente` text;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `equipe` text;--> statement-breakpoint
ALTER TABLE `tarefas` ADD `urgente` integer DEFAULT 0 NOT NULL;