import type { TEMPOS_ESCUTA } from '../src/bay/escuta';
import { DetectorFalso, type DetectorVoz } from '../src/bay/vad';
import { SintetizadorFalso, type Sintetizador } from '../src/bay/fala.service';
import { TranscritorFalso, type Transcritor } from '../src/bay/voz.service';
import type { INestApplication } from '@nestjs/common';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIProvider } from '@bayeux/providers';
import { criarApp } from '../src/app';
import { gerarToken } from '../src/auth/token';
import { CofreEmMemoria } from '../src/contas/cofre';

export interface Ambiente {
  app: INestApplication;
  token: string;
  dirBase: string;
  /** Pasta temporária para criar projetos de teste. */
  dirProjetos: string;
  auth: { Authorization: string };
  /** Cofre em memória (os testes nunca tocam o cofre do sistema). */
  cofre: CofreEmMemoria;
  /** Fecha o app sem apagar as pastas (para reabrir no mesmo `BAYEUX_HOME`). */
  fecharApp: () => Promise<void>;
  fechar: () => Promise<void>;
}

export interface OpcoesAmbiente {
  escutar?: boolean;
  provedor?: AIProvider;
  /** Reabre um ambiente anterior (mesmas pastas e banco), como depois de reiniciar o daemon. */
  anterior?: Pick<Ambiente, 'dirBase' | 'dirProjetos'>;
  cofre?: CofreEmMemoria;
  /** Coleta de docs liberada para sites em 127.0.0.1 (padrão: ligada nos testes). */
  permitirRedeLocal?: boolean;
  /** Transcrição falsa da voz do Bay (v0.11). */
  transcritor?: Transcritor;
  /** Voz falsa do Bay (v0.11, D-020). */
  sintetizador?: Sintetizador;
  /** Escuta do Bay (D-021): detector de voz e tempos (os testes usam o falso, por volume, e tempos curtos). */
  detectorVoz?: () => DetectorVoz;
  temposEscuta?: Partial<typeof TEMPOS_ESCUTA>;
}

/** App do daemon com `BAYEUX_HOME` e pastas temporárias (nunca toca o `~/.bayeux` real). */
export async function criarAmbiente(opcoes: OpcoesAmbiente = {}): Promise<Ambiente> {
  const raiz = opcoes.anterior ? join(opcoes.anterior.dirBase, '..') : await mkdtemp(join(tmpdir(), 'bayeux-teste-'));
  const dirBase = join(raiz, 'home');
  const dirProjetos = join(raiz, 'projetos');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dirBase, { recursive: true });
  await mkdir(dirProjetos, { recursive: true });

  const token = gerarToken();
  const cofre = opcoes.cofre ?? new CofreEmMemoria();
  const app = await criarApp({
    cofre,
    dirBase,
    token,
    origens: ['app://bayeux'],
    logger: false,
    permitirRedeLocal: opcoes.permitirRedeLocal ?? true,
    ...(opcoes.provedor ? { provedor: opcoes.provedor } : {}),
    // Nunca o Whisper real nos testes: sem download nem modelo.
    transcritor: opcoes.transcritor ?? new TranscritorFalso(),
    // Nem a Piper real: sem download nem espeak-ng.
    sintetizador: opcoes.sintetizador ?? new SintetizadorFalso(),
    // Nem o Silero real: voz é volume alto (o detector falso).
    detectorVoz: opcoes.detectorVoz ?? (() => new DetectorFalso()),
    ...(opcoes.temposEscuta ? { temposEscuta: opcoes.temposEscuta } : {}),
  });
  if (opcoes.escutar) await app.listen(0, '127.0.0.1');
  let fechado = false;

  return {
    app,
    token,
    dirBase,
    dirProjetos,
    auth: { Authorization: `Bearer ${token}` },
    cofre,
    fecharApp: async () => {
      if (!fechado) await app.close();
      fechado = true;
    },
    fechar: async () => {
      if (!fechado) await app.close();
      fechado = true;
      await rm(raiz, { recursive: true, force: true });
    },
  };
}
