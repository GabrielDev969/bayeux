import { join } from 'node:path';

/** Silero VAD v6.3 (MIT), embutido no instalador (D-021). */
export const PASTA_MODELOS_EMBUTIDOS = join(__dirname, '..', '..', 'modelos');
export const MODELO_VAD = join(PASTA_MODELOS_EMBUTIDOS, 'silero_vad.onnx');

/** O Silero trabalha em janelas de 512 amostras a 16 kHz (32 ms). */
export const JANELA_VAD = 512;
const CONTEXTO = 64;

/** Quem diz se uma janela de áudio é voz: o Silero de verdade, ou um falso por volume nos testes. */
export interface DetectorVoz {
  /** Probabilidade (0 a 1) de a janela de 512 amostras ser voz. As janelas vêm em ordem. */
  probabilidade(janela: Float32Array): Promise<number>;
  /** Esquece o estado (o áudio anterior não conta mais). */
  reiniciar(): void;
}

type Ort = typeof import('onnxruntime-node');
type Sessao = Awaited<ReturnType<Ort['InferenceSession']['create']>>;

/**
 * Silero VAD pelo onnxruntime-node (o mesmo runtime do Whisper): ~0,4 ms por janela no Mac. Separa voz de
 * ruído, teclado e silêncio, que o Whisper transformava em frases inventadas.
 */
export class DetectorSilero implements DetectorVoz {
  private estado!: InstanceType<Ort['Tensor']>;
  private contexto = new Float32Array(CONTEXTO);

  private constructor(
    private readonly ort: Ort,
    private readonly sessao: Sessao,
    private readonly taxa: InstanceType<Ort['Tensor']>,
  ) {
    this.reiniciar();
  }

  static async criar(caminho = MODELO_VAD): Promise<DetectorSilero> {
    const ort = await import('onnxruntime-node');
    const sessao = await ort.InferenceSession.create(caminho, { intraOpNumThreads: 1, interOpNumThreads: 1 });
    return new DetectorSilero(ort, sessao, new ort.Tensor('int64', BigInt64Array.from([16_000n]), []));
  }

  reiniciar(): void {
    this.estado = new this.ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
    this.contexto = new Float32Array(CONTEXTO);
  }

  async probabilidade(janela: Float32Array): Promise<number> {
    const x = new Float32Array(CONTEXTO + JANELA_VAD);
    x.set(this.contexto);
    x.set(janela.subarray(0, JANELA_VAD), CONTEXTO);
    this.contexto = x.slice(x.length - CONTEXTO);
    const r = await this.sessao.run({ input: new this.ort.Tensor('float32', x, [1, x.length]), state: this.estado, sr: this.taxa });
    this.estado = r.stateN as InstanceType<Ort['Tensor']>;
    return Number((r.output as InstanceType<Ort['Tensor']>).data[0]);
  }
}

/** Testes (`BAYEUX_VOZ=fake`): voz é a janela com volume acima de 0,05; o resto é silêncio. */
export class DetectorFalso implements DetectorVoz {
  probabilidade(janela: Float32Array): Promise<number> {
    let soma = 0;
    for (const x of janela) soma += x * x;
    return Promise.resolve(Math.sqrt(soma / Math.max(1, janela.length)) > 0.05 ? 1 : 0);
  }
  reiniciar(): void {}
}
