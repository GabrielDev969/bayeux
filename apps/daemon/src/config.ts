import type { Sintetizador } from './bay/fala.service';
import type { TEMPOS_ESCUTA } from './bay/escuta';
import type { DetectorVoz } from './bay/vad';
import type { Transcritor } from './bay/voz.service';
import type { AIProvider } from '@bayeux/providers';
import type { Cofre } from './contas/cofre';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Versão do daemon, lida do package.json (funciona a partir de `src/` e de `dist/`). */
export const VERSAO: string = (
  JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }
).version;

/** Pasta das migrações SQL geradas pelo drizzle-kit. */
export const PASTA_MIGRACOES = join(__dirname, '..', 'drizzle');

/** Diretório base do Bayeux. `BAYEUX_HOME` permite isolar testes do `~/.bayeux` real. */
export function resolverBayeuxHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.BAYEUX_HOME && env.BAYEUX_HOME.trim() !== '' ? env.BAYEUX_HOME : join(homedir(), '.bayeux');
}

export const OPCOES_DAEMON = Symbol('OPCOES_DAEMON');

export interface OpcoesDaemon {
  /** Diretório base (`~/.bayeux` ou `BAYEUX_HOME`). */
  dirBase: string;
  /** Token exigido em `Authorization: Bearer <token>` e no subprotocolo do WebSocket. */
  token: string;
  /** Origens liberadas no CORS. */
  origens: string[];
  /** Provedor de IA (testes injetam um `FakeProvider`); sem ele, vale `BAYEUX_PROVEDOR`. */
  provedor?: AIProvider;
  /** Cofre das chaves de API (testes injetam um em memória); sem ele, vale `BAYEUX_COFRE` ou o do sistema. */
  cofre?: Cofre;
  /**
   * Deixa a coleta de docs ler endereços internos (127.0.0.1, rede privada). Só testes com um site
   * local (`BAYEUX_DOCS_REDE_LOCAL=1` no e2e); fora disso a coleta recusa esses endereços (SSRF).
   */
  permitirRedeLocal?: boolean;
  /** Transcrição da voz do Bay (testes injetam uma falsa); sem ela, vale `BAYEUX_VOZ=fake` ou o Whisper local. */
  transcritor?: Transcritor;
  /** Detector de voz da escuta (testes injetam um falso); sem ele, vale `BAYEUX_VOZ=fake` ou o Silero. */
  detectorVoz?: () => DetectorVoz;
  /** Tempos da escuta (os testes encurtam). */
  temposEscuta?: Partial<typeof TEMPOS_ESCUTA>;
  /** Voz do Bay (testes injetam uma falsa); sem ela, vale `BAYEUX_VOZ=fake` ou a Piper local (D-020). */
  sintetizador?: Sintetizador;
}

export const ORIGENS_PADRAO = ['app://bayeux', 'http://localhost:3210', 'http://127.0.0.1:3210'];
