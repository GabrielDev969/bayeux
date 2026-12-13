import { utilityProcess, type UtilityProcess } from 'electron';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bayeuxHome, entradaDaemon } from './caminhos';

export interface ConexaoDaemon {
  url: string;
  token: string;
}

interface ArquivoDaemon {
  porta: number;
  token: string;
  pid: number;
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Inicia o daemon como processo separado (utilityProcess do Electron, com Node próprio)
 * e espera ele gravar `daemon.json` e responder `GET /saude`.
 */
export class Daemon {
  private processo: UtilityProcess | null = null;
  private conexaoAtual: ConexaoDaemon | null = null;

  get conexao(): ConexaoDaemon | null {
    return this.conexaoAtual;
  }

  /** `envExtra` completa o ambiente do daemon (ex.: o PATH do shell do usuário). */
  async iniciar(envExtra: NodeJS.ProcessEnv = {}, timeoutMs = 20_000): Promise<ConexaoDaemon> {
    const processo = utilityProcess.fork(entradaDaemon(), [], {
      serviceName: 'Bayeux Daemon',
      stdio: 'pipe',
      env: { ...process.env, ...envExtra, BAYEUX_HOME: bayeuxHome(), BAYEUX_PID_PAI: String(process.pid) },
    });
    this.processo = processo;
    processo.stdout?.on('data', (d: Buffer) => process.stdout.write(`[daemon] ${d}`));
    processo.stderr?.on('data', (d: Buffer) => process.stderr.write(`[daemon] ${d}`));

    let saiu: number | null = null;
    processo.once('exit', (codigo) => {
      saiu = codigo;
      this.processo = null;
      this.conexaoAtual = null;
    });

    const pid = await new Promise<number>((resolve, reject) => {
      processo.once('spawn', () => (processo.pid ? resolve(processo.pid) : reject(new Error('daemon sem pid'))));
      processo.once('exit', (c) => reject(new Error(`daemon encerrou ao iniciar (código ${c})`)));
    });

    const limite = Date.now() + timeoutMs;
    while (Date.now() < limite) {
      if (saiu !== null) throw new Error(`daemon encerrou ao iniciar (código ${saiu})`);
      const conexao = await this.lerConexao(pid);
      if (conexao && (await this.saudavel(conexao))) {
        this.conexaoAtual = conexao;
        return conexao;
      }
      await espera(100);
    }
    this.parar();
    throw new Error('o daemon não respondeu a tempo');
  }

  /** Pede para o daemon encerrar (SIGTERM: ele apaga daemon.json e fecha o banco). */
  async parar(timeoutMs = 3000): Promise<void> {
    const processo = this.processo;
    if (!processo) return;
    const saida = new Promise<void>((resolve) => processo.once('exit', () => resolve()));
    processo.kill();
    await Promise.race([saida, espera(timeoutMs)]);
  }

  private async lerConexao(pid: number): Promise<ConexaoDaemon | null> {
    try {
      const dados = JSON.parse(await readFile(join(bayeuxHome(), 'daemon.json'), 'utf8')) as ArquivoDaemon;
      if (dados.pid !== pid) return null; // arquivo de uma execução anterior
      return { url: `http://127.0.0.1:${dados.porta}`, token: dados.token };
    } catch {
      return null;
    }
  }

  private async saudavel(conexao: ConexaoDaemon): Promise<boolean> {
    try {
      const res = await fetch(`${conexao.url}/saude`, { headers: { Authorization: `Bearer ${conexao.token}` } });
      return res.ok;
    } catch {
      return false;
    }
  }
}
