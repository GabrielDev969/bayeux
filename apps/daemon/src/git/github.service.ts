import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  ConexaoGithub,
  OrigemConexaoGithub,
  type ConfigGithub,
  type RepositorioGithub,
} from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes } from '../banco/schema';
import { COFRE, SEGREDO, type Cofre } from '../contas/cofre';
import { EventosService } from '../eventos/eventos.service';
import {
  ClienteGithub,
  enderecosGithub,
  TOKEN_RECUSADO,
  type EnderecosGithub,
} from './github/cliente';
import { ProvedorGithub } from './provedores';

/** Tokens de GitHub App com expiração ligada valem 8 horas, e o Bayeux não tem o client secret para renová-los. */
const TOKENS_EXPIRAM =
  'Os tokens do seu GitHub App expiram em 8 horas. Para não precisar reconectar, no GitHub, abra Settings → Developer settings → GitHub Apps → o seu app → Optional features, desative "User-to-server token expiration" e conecte de novo.';

/** O que fica no banco (chave `github` de `configuracoes`); o token fica no cofre. */
const Guardado = z.object({
  clientId: z.string().nullable().default(null),
  login: z.string().nullable().default(null),
  origem: OrigemConexaoGithub.nullable().default(null),
});
type Guardado = z.infer<typeof Guardado>;

const CHAVE = 'github';

interface LoginPendente {
  clientId: string;
  deviceCode: string;
  codigo: string;
  url: string;
  expiraEm: number;
  intervaloMs: number;
  temporizador: NodeJS.Timeout | null;
}

/**
 * Conexão com o GitHub (v0.9): login pelo navegador com o GitHub App (device flow) ou token colado.
 * O token fica no cofre do sistema e só sai do daemon para a API do GitHub e para o push.
 */
@Injectable()
export class GithubService implements OnModuleDestroy {
  private readonly logger = new Logger('GitHub');
  private readonly enderecos: EnderecosGithub = enderecosGithub();
  private pendente: LoginPendente | null = null;
  private erro: string | null = null;

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(COFRE) private readonly cofre: Cofre,
    private readonly eventos: EventosService,
  ) {}

  onModuleDestroy(): void {
    this.cancelarPendente();
  }

  private lerGuardado(): Guardado {
    const linha = this.banco
      .select()
      .from(configuracoes)
      .where(eq(configuracoes.chave, CHAVE))
      .get();
    let base: Guardado = Guardado.parse({});
    if (linha) {
      try {
        base = Guardado.parse(JSON.parse(linha.valor));
      } catch {
        // valor corrompido: começa do zero
      }
    }
    // `BAYEUX_GITHUB_CLIENT_ID` vale quando o usuário não preencheu o campo.
    return { ...base, clientId: base.clientId ?? process.env.BAYEUX_GITHUB_CLIENT_ID ?? null };
  }

  private gravar(mudanca: Partial<Guardado>): void {
    const linha = this.banco
      .select()
      .from(configuracoes)
      .where(eq(configuracoes.chave, CHAVE))
      .get();
    let atual: Guardado = Guardado.parse({});
    if (linha) {
      try {
        atual = Guardado.parse(JSON.parse(linha.valor));
      } catch {
        // valor corrompido: regrava
      }
    }
    const valor = JSON.stringify({ ...atual, ...mudanca });
    this.banco
      .insert(configuracoes)
      .values({ chave: CHAVE, valor })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
      .run();
  }

  estado(): ConexaoGithub {
    const g = this.lerGuardado();
    return ConexaoGithub.parse({
      conectado: !!g.login,
      login: g.login,
      origem: g.origem,
      clientId: g.clientId,
      loginPendente: this.pendente
        ? {
            codigo: this.pendente.codigo,
            url: this.pendente.url,
            expiraEm: new Date(this.pendente.expiraEm).toISOString(),
          }
        : null,
      erro: this.erro,
    });
  }

  private avisar(): ConexaoGithub {
    const conexao = this.estado();
    this.eventos.emitir({ tipo: 'github.conexao', conexao });
    return conexao;
  }

  salvarConfig(config: ConfigGithub): ConexaoGithub {
    this.gravar({ clientId: config.clientId });
    return this.avisar();
  }

  /** Começa o login pelo navegador: devolve o código que o usuário digita em `github.com/login/device`. */
  async iniciarLogin(): Promise<ConexaoGithub> {
    const { clientId } = this.lerGuardado();
    if (!clientId)
      throw new BadRequestException({
        mensagem: 'Informe o Client ID do GitHub App antes de conectar.',
      });
    this.cancelarPendente();
    this.erro = null;
    let codigo;
    try {
      codigo = await new ClienteGithub(this.enderecos, null).iniciarDispositivo(clientId);
    } catch (erro) {
      throw new BadRequestException({ mensagem: (erro as Error).message });
    }
    this.pendente = {
      clientId,
      deviceCode: codigo.deviceCode,
      codigo: codigo.userCode,
      url: codigo.url,
      expiraEm: Date.now() + codigo.expiraEmSegundos * 1000,
      // `BAYEUX_GITHUB_INTERVALO_MS` encurta a espera nos testes (o GitHub pede 5 s entre consultas).
      intervaloMs:
        Number(process.env.BAYEUX_GITHUB_INTERVALO_MS) || codigo.intervaloSegundos * 1000,
      temporizador: null,
    };
    this.agendar();
    return this.avisar();
  }

  cancelarLogin(): ConexaoGithub {
    this.cancelarPendente();
    return this.avisar();
  }

  private cancelarPendente(): void {
    if (this.pendente?.temporizador) clearTimeout(this.pendente.temporizador);
    this.pendente = null;
  }

  private agendar(): void {
    const p = this.pendente;
    if (!p) return;
    p.temporizador = setTimeout(() => void this.verificarLogin(p), p.intervaloMs);
    p.temporizador.unref();
  }

  private async verificarLogin(p: LoginPendente): Promise<void> {
    if (this.pendente !== p) return;
    if (Date.now() > p.expiraEm) {
      this.pendente = null;
      this.erro = 'O código expirou. Comece o login de novo.';
      this.avisar();
      return;
    }
    const r = await new ClienteGithub(this.enderecos, null).trocarDispositivo(
      p.clientId,
      p.deviceCode,
    );
    if (this.pendente !== p) return;
    switch (r.tipo) {
      case 'pendente':
        return this.agendar();
      case 'devagar':
        p.intervaloMs = r.intervaloSegundos * 1000;
        return this.agendar();
      case 'token':
        this.pendente = null;
        try {
          await this.guardarToken(r.token, 'app');
          if (r.expiraEmSegundos) {
            this.erro = TOKENS_EXPIRAM;
            this.avisar();
          }
        } catch (erro) {
          this.erro = (erro as Error).message;
          this.avisar();
        }
        return;
      default:
        this.pendente = null;
        this.erro =
          r.tipo === 'negado'
            ? 'O acesso foi negado no GitHub.'
            : r.tipo === 'expirado'
              ? 'O código expirou. Comece o login de novo.'
              : `Falha no login: ${r.mensagem}`;
        this.avisar();
    }
  }

  /** Token colado pelo usuário (fine-grained ou clássico). */
  async conectarToken(token: string): Promise<ConexaoGithub> {
    this.cancelarPendente();
    try {
      return await this.guardarToken(token, 'token');
    } catch (erro) {
      throw new BadRequestException({ mensagem: (erro as Error).message });
    }
  }

  private async guardarToken(token: string, origem: OrigemConexaoGithub): Promise<ConexaoGithub> {
    let login: string;
    try {
      ({ login } = await new ClienteGithub(this.enderecos, token).usuario());
    } catch (erro) {
      throw new Error(`O GitHub não aceitou o token: ${(erro as Error).message}`, { cause: erro });
    }
    await this.cofre.guardar(SEGREDO.github, token);
    this.gravar({ login, origem });
    this.erro = null;
    this.logger.log(`Conectado ao GitHub como ${login} (${origem}).`);
    return this.avisar();
  }

  async desconectar(): Promise<ConexaoGithub> {
    this.cancelarPendente();
    await this.cofre.apagar(SEGREDO.github);
    this.gravar({ login: null, origem: null });
    this.erro = null;
    return this.avisar();
  }

  /**
   * O GitHub recusou o token guardado (401): a conexão deixa de aparecer como ativa e a tela explica o que
   * fazer, em vez de seguir "Conectado" com todo pedido falhando.
   */
  private recusado(): void {
    const { login, origem } = this.lerGuardado();
    if (!login) return;
    this.gravar({ login: null, origem: null });
    void this.cofre.apagar(SEGREDO.github).catch(() => undefined);
    this.erro = origem === 'app' ? `${TOKEN_RECUSADO} ${TOKENS_EXPIRAM}` : TOKEN_RECUSADO;
    this.logger.warn('O GitHub recusou o token guardado (401); conexão marcada como desconectada.');
    this.avisar();
  }

  /** Token do cofre (`null` sem conexão). */
  async token(): Promise<string | null> {
    if (!this.lerGuardado().login) return null;
    return this.cofre.ler(SEGREDO.github);
  }

  /** Repositórios da conta conectada (para escolher qual clonar). */
  async repositorios(): Promise<RepositorioGithub[]> {
    const token = await this.token();
    if (!token) throw new BadRequestException({ mensagem: 'Conecte o GitHub nas Configurações.' });
    try {
      return await new ClienteGithub(this.enderecos, token, () =>
        this.recusado(),
      ).listarRepositorios();
    } catch (erro) {
      throw new BadRequestException({ mensagem: (erro as Error).message });
    }
  }

  /** Provedor do GitHub com o token atual; sem conexão, erro claro para a tela. */
  async provedor(): Promise<ProvedorGithub> {
    return new ProvedorGithub(await this.cliente());
  }

  /** Cliente da API do GitHub com o token atual (boards, v0.13); sem conexão, erro claro para a tela. */
  async cliente(): Promise<ClienteGithub> {
    const token = await this.token();
    if (!token) throw new BadRequestException({ mensagem: 'Conecte o GitHub nas Configurações.' });
    return new ClienteGithub(this.enderecos, token, () => this.recusado());
  }
}
