import 'reflect-metadata';
import type { INestApplication, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Server } from 'node:http';
import { AppModule } from './app.module';
import { VERSAO, type OpcoesDaemon } from './config';
import { EventosService } from './eventos/eventos.service';

export interface OpcoesCriarApp extends OpcoesDaemon {
  logger?: LogLevel[] | false;
}

/** Monta o app NestJS (sem escutar porta). Usado pelo `main.ts` e pelos testes. */
export async function criarApp(opcoes: OpcoesCriarApp): Promise<INestApplication> {
  const { logger = ['warn', 'error'], ...opcoesDaemon } = opcoes;
  const app = await NestFactory.create(AppModule.com(opcoesDaemon), { logger });

  app.enableCors({
    origin: opcoesDaemon.origens,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });

  const documento = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Bayeux — API do daemon')
      .setDescription('API local do daemon do Bayeux. Toda requisição exige Authorization: Bearer <token>.')
      .setVersion(VERSAO)
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('docs', app, documento);

  await app.init();
  app.get(EventosService).anexar(app.getHttpServer() as Server);
  return app;
}
