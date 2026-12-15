import type { ComandoEscuta, EstadoEscuta, MensagemEscuta, OrigemEscuta } from '@bayeux/core';
import { acharChamado, ehFantasma } from './conversa';
import { JANELA_VAD, type DetectorVoz } from './vad';

const TAXA = 16_000;
const s = (segundos: number) => Math.round(segundos * TAXA);

/** Tempos da escuta (D-021), em segundos. Os testes encurtam. */
export const TEMPOS_ESCUTA = {
  /** Áudio guardado antes de a voz começar (para não perder o começo do "Bay"). */
  antes: 0.3,
  /** Fala de verdade: pelo menos isso de voz no trecho (estalos não contam). */
  falaMinima: 0.25,
  /** Na escuta pelo nome, um silêncio deste tamanho fecha o trecho (o nome costuma vir sozinho). */
  fimTrecho: 0.5,
  /** O trecho é conferido com no máximo isto (o nome vem no começo; o resto entra no pedido). */
  maxTrecho: 4,
  /** No pedido, só este silêncio encerra: uma respiração ou uma pausa para pensar não cortam. */
  fimPedido: 1.5,
  /** Depois do nome sem o pedido junto, espera a pessoa começar a falar. */
  esperaChamado: 6,
  /** Depois do nome com o pedido junto ("Bay, abre o grafo"), espera se ela ainda vai continuar. */
  esperaContinuacao: 1.6,
  esperaClique: 7,
  esperaResposta: 8,
  maxPedido: 120,
};

/** Acima disto é voz; abaixo de `limiarFim`, silêncio; no meio, mantém o que era (histerese). */
const LIMIAR_VOZ = 0.5;
const LIMIAR_FIM = 0.35;

interface Gravacao {
  origem: OrigemEscuta;
  perguntaId: string | null;
  /** O que veio junto com o nome ("Bay, abre o grafo" → "abre o grafo"). */
  prefixo: string;
  /** Áudio do trecho em que o nome foi dito: com mais fala depois, o pedido é transcrito inteiro de novo (sem emendas). */
  inicio: Float32Array | null;
  audio: Float32Array[];
  /** Se cada janela era voz (para reaproveitar o áudio da conferência na escuta pelo nome). */
  vozes: boolean[];
  amostras: number;
  /** Amostras de voz desde o começo da gravação. */
  voz: number;
  /** Amostras desde a última janela com voz. */
  silencio: number;
  espera: number;
}

export interface DependenciasEscuta {
  vad: DetectorVoz;
  /** Transcreve com o Whisper (fila do VozService). */
  transcrever: (audio: Float32Array) => Promise<string>;
  enviar: (m: MensagemEscuta) => void;
  tempos?: Partial<typeof TEMPOS_ESCUTA>;
  /** Diagnóstico em dev (BAYEUX_VOZ_DIAGNOSTICO): o áudio do trecho e o que se entendeu. */
  diagnostico?: (tipo: string, audio: Float32Array, linhas: string[]) => void;
}

/**
 * Escuta do Bay (D-021): recebe o microfone em PCM 16 kHz, separa a voz com o detector (Silero), confere o
 * nome no começo de cada trecho de fala e grava o pedido até a pessoa parar de falar. O Whisper só recebe
 * trechos com voz: teclado e silêncio nunca viram frase.
 */
export class Escuta {
  private readonly t: typeof TEMPOS_ESCUTA;
  private estado: EstadoEscuta = 'parado';
  private atender = false;
  /** Sobra de amostras que ainda não fecha uma janela do VAD. */
  private sobra = new Float32Array(0);
  private ehVoz = false;
  private fila: Promise<void> = Promise.resolve();

  // Escuta pelo nome.
  private antes: Float32Array[] = [];
  private trecho: { audio: Float32Array[]; amostras: number; voz: number; silencio: number } | null = null;
  /** Depois de um trecho longo que não chamou: ignora até o próximo silêncio (o nome vem no começo da frase). */
  private ignorarAteSilencio = false;
  /** Áudio que chega enquanto o trecho é conferido: se chamou, vira o começo do pedido. */
  private enquantoConfere: Gravacao | null = null;

  private gravacao: Gravacao | null = null;

  constructor(private readonly deps: DependenciasEscuta) {
    this.t = { ...TEMPOS_ESCUTA, ...deps.tempos };
  }

  get estadoAtual(): EstadoEscuta {
    return this.estado;
  }

  /** Áudio do microfone (PCM em ponto flutuante, 16 kHz). Processado em ordem. */
  receber(pcm: Float32Array): Promise<void> {
    this.fila = this.fila.then(() => this.processar(pcm)).catch(() => undefined);
    return this.fila;
  }

  comando(c: ComandoEscuta): Promise<void> {
    this.fila = this.fila.then(() => this.aplicar(c)).catch(() => undefined);
    return this.fila;
  }

  private aplicar(c: ComandoEscuta): void {
    switch (c.tipo) {
      case 'atender':
        this.atender = c.ligado;
        if (this.estado === 'atento' || this.estado === 'parado') this.mudar(c.ligado ? 'atento' : 'parado', null);
        if (!c.ligado) this.limparTrecho();
        return;
      case 'ouvir': {
        if (this.estado === 'transcrevendo' || this.estado === 'gravando') return;
        this.limparTrecho();
        const padrao = c.origem === 'clique' ? this.t.esperaClique : this.t.esperaResposta;
        this.gravar({ origem: c.origem, perguntaId: c.perguntaId, prefixo: '', inicio: null, espera: c.esperaMs ? c.esperaMs / 1000 : padrao });
        return;
      }
      case 'cancelar':
        if (this.estado === 'gravando') this.descansar();
        return;
      case 'encerrar':
        if (this.estado === 'gravando') this.finalizar();
        return;
      case 'pausar':
        this.gravacao = null;
        this.limparTrecho();
        this.mudar('pausado', null);
        return;
      case 'retomar':
        if (this.estado === 'pausado') this.descansar();
        return;
    }
  }

  private async processar(pcm: Float32Array): Promise<void> {
    if (this.semEscuta()) {
      this.sobra = new Float32Array(0);
      return;
    }
    const tudo = new Float32Array(this.sobra.length + pcm.length);
    tudo.set(this.sobra);
    tudo.set(pcm, this.sobra.length);
    let i = 0;
    for (; i + JANELA_VAD <= tudo.length; i += JANELA_VAD) {
      const janela = tudo.slice(i, i + JANELA_VAD);
      const p = await this.deps.vad.probabilidade(janela);
      this.ehVoz = p >= LIMIAR_VOZ || (this.ehVoz && p >= LIMIAR_FIM);
      this.janela(janela, this.ehVoz);
      if (this.semEscuta()) {
        this.sobra = new Float32Array(0);
        return;
      }
    }
    this.sobra = tudo.slice(i);
  }

  /** Nesses estados o microfone não conta (parado, o Bay falando, ou já transcrevendo o pedido). */
  private semEscuta(): boolean {
    return this.estado === 'parado' || this.estado === 'pausado' || this.estado === 'transcrevendo';
  }

  private janela(janela: Float32Array, voz: boolean): void {
    if (this.estado === 'gravando' && this.gravacao) return this.janelaGravando(this.gravacao, janela, voz);
    if (this.estado === 'conferindo' && this.enquantoConfere) return this.acumular(this.enquantoConfere, janela, voz);
    if (this.estado === 'atento') this.janelaAtento(janela, voz);
  }

  private janelaAtento(janela: Float32Array, voz: boolean): void {
    if (this.ignorarAteSilencio) {
      if (voz) return;
      this.ignorarAteSilencio = false;
    }
    if (!this.trecho) {
      if (!voz) {
        this.antes.push(janela);
        while (this.antes.length * JANELA_VAD > s(this.t.antes)) this.antes.shift();
        return;
      }
      this.trecho = { audio: [...this.antes, janela], amostras: (this.antes.length + 1) * JANELA_VAD, voz: JANELA_VAD, silencio: 0 };
      this.antes = [];
      return;
    }
    const tr = this.trecho;
    tr.audio.push(janela);
    tr.amostras += JANELA_VAD;
    if (voz) {
      tr.voz += JANELA_VAD;
      tr.silencio = 0;
    } else {
      tr.silencio += JANELA_VAD;
    }
    const fechou = tr.silencio >= s(this.t.fimTrecho);
    const longo = tr.amostras >= s(this.t.maxTrecho);
    if (!fechou && !longo) return;
    this.trecho = null;
    if (tr.voz < s(this.t.falaMinima)) return;
    void this.conferir(juntar(tr.audio, tr.amostras), longo && !fechou);
  }

  /** Confere se o trecho chamou o Bay; enquanto isso, o áudio que chega fica guardado para o pedido. */
  private async conferir(audio: Float32Array, cortadoNoMeio: boolean): Promise<void> {
    this.enquantoConfere = { origem: 'chamado', perguntaId: null, prefixo: '', inicio: null, audio: [], vozes: [], amostras: 0, voz: 0, silencio: 0, espera: this.t.esperaChamado };
    this.mudar('conferindo', null);
    const texto = await this.deps.transcrever(audio).catch(() => '');
    const continua = this.enquantoConfere;
    this.enquantoConfere = null;
    if (this.estado !== 'conferindo') return;
    const limpo = ehFantasma(texto) ? '' : texto.trim();
    const { chamou, resto } = limpo ? acharChamado(limpo) : { chamou: false, resto: '' };
    this.deps.diagnostico?.('trecho', audio, [limpo, `chamou: ${chamou}`]);
    // Chamou: a tela mostra o nome escrito certo ("B." do Whisper vira "Bay"); o diagnóstico guarda o original.
    if (limpo) this.deps.enviar({ tipo: 'ouvido', texto: chamou ? (resto ? `Bay, ${resto}` : 'Bay') : limpo, chamou });
    if (!chamou || !continua) {
      this.descansar();
      // A frase continuava (o trecho foi cortado no máximo): o resto dela não tem o nome no começo.
      this.ignorarAteSilencio = cortadoNoMeio;
      // O que chegou durante a conferência volta para a escuta pelo nome (um "Bay" logo depois não se perde).
      if (continua && this.estadoAtual === 'atento') continua.audio.forEach((j, i) => this.janela(j, continua.vozes[i]!));
      return;
    }
    this.deps.enviar({ tipo: 'chamou' });
    // O pedido continua do ponto em que o trecho fechou: nada do que foi dito durante a conferência se perde.
    this.gravar({ ...continua, prefixo: resto, inicio: audio, espera: resto ? this.t.esperaContinuacao : this.t.esperaChamado });
  }

  private gravar(g: Pick<Gravacao, 'origem' | 'perguntaId' | 'prefixo' | 'inicio' | 'espera'> & Partial<Gravacao>): void {
    this.gravacao = { audio: [], vozes: [], amostras: 0, voz: 0, silencio: 0, ...g };
    this.mudar('gravando', g.origem);
    // O que já tinha chegado (durante a conferência do nome) conta para o fim da fala.
    if (this.gravacao.amostras > 0 && this.terminou(this.gravacao)) this.finalizar();
  }

  private janelaGravando(g: Gravacao, janela: Float32Array, voz: boolean): void {
    this.acumular(g, janela, voz);
    if (this.terminou(g)) this.finalizar();
  }

  private acumular(g: Gravacao, janela: Float32Array, voz: boolean): void {
    g.audio.push(janela);
    g.vozes.push(voz);
    g.amostras += JANELA_VAD;
    if (voz) {
      g.voz += JANELA_VAD;
      g.silencio = 0;
    } else {
      g.silencio += JANELA_VAD;
    }
  }

  private terminou(g: Gravacao): boolean {
    const falou = g.voz >= s(this.t.falaMinima);
    if (falou) return g.silencio >= s(this.t.fimPedido) || g.amostras >= s(this.t.maxPedido);
    return g.amostras >= s(g.espera);
  }

  /** Fim da gravação: transcreve (só se houve voz) e entrega o pedido. */
  private finalizar(): void {
    const g = this.gravacao;
    this.gravacao = null;
    if (!g) return;
    const falou = g.voz >= s(this.t.falaMinima);
    if (!falou) {
      if (g.prefixo) this.deps.enviar({ tipo: 'transcrito', texto: g.prefixo, origem: g.origem, perguntaId: g.perguntaId });
      else this.deps.enviar({ tipo: 'nada', origem: g.origem });
      return this.descansar();
    }
    this.mudar('transcrevendo', g.origem);
    // Depois do nome, o pedido é transcrito junto com o trecho do nome: o corte entre os dois caía no meio de
    // palavras e repetia pedaços. O nome sai do texto depois.
    const audio = g.inicio ? juntar([g.inicio, ...g.audio], g.inicio.length + g.amostras) : juntar(g.audio, g.amostras);
    void (async () => {
      let texto = '';
      try {
        texto = (await this.deps.transcrever(audio)).trim();
      } catch (erro) {
        this.deps.enviar({ tipo: 'erro', mensagem: (erro as Error).message || 'Não foi possível transcrever.' });
      }
      if (ehFantasma(texto)) texto = '';
      this.deps.diagnostico?.(`pedido-${g.origem}`, audio, [texto]);
      const final = g.inicio ? (acharChamado(texto).chamou ? acharChamado(texto).resto : texto) : texto;
      if (this.estado === 'transcrevendo') {
        this.deps.enviar(final ? { tipo: 'transcrito', texto: final, origem: g.origem, perguntaId: g.perguntaId } : { tipo: 'nada', origem: g.origem });
        this.descansar();
      }
    })();
  }

  /** Volta a esperar: atento ao nome (se ligado) ou parado. */
  private descansar(): void {
    this.gravacao = null;
    this.limparTrecho();
    this.deps.vad.reiniciar();
    this.ehVoz = false;
    this.mudar(this.atender ? 'atento' : 'parado', null);
  }

  private limparTrecho(): void {
    this.trecho = null;
    this.antes = [];
    this.ignorarAteSilencio = false;
    this.enquantoConfere = null;
  }

  private mudar(estado: EstadoEscuta, origem: OrigemEscuta | null): void {
    this.estado = estado;
    this.deps.enviar({ tipo: 'estado', estado, origem });
  }
}

function juntar(partes: Float32Array[], total: number): Float32Array {
  const r = new Float32Array(total);
  let i = 0;
  for (const p of partes) {
    r.set(p, i);
    i += p.length;
  }
  return r;
}
