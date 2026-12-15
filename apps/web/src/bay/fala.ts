import { textoParaFalar } from '@bayeux/core';

const CHAVE = 'bayeux.bay.falar';

/** O Bay responde falando (ligado por padrão; a escolha fica nesta máquina). */
export function falaLigada(): boolean {
  if (typeof localStorage === 'undefined') return true;
  return localStorage.getItem(CHAVE) !== 'nao';
}

export function ligarFala(ligada: boolean): void {
  localStorage.setItem(CHAVE, ligada ? 'sim' : 'nao');
  if (!ligada) pararDeFalar();
}

function vozPtBr(): SpeechSynthesisVoice | null {
  const vozes = speechSynthesis.getVoices();
  return vozes.find((v) => v.lang === 'pt-BR' && /luciana|francisca|thalita|maria/i.test(v.name)) ?? vozes.find((v) => v.lang === 'pt-BR') ?? vozes.find((v) => v.lang.startsWith('pt')) ?? null;
}

/** Busca o áudio na voz do Bay (faber, no daemon); `null`: usa a voz do sistema. */
type VozDoBay = (texto: string, sinal: AbortSignal) => Promise<Blob>;
let vozDoBay: VozDoBay | null = null;
let ouvinteNivel: ((nivel: number) => void) | null = null;
/** A fala em curso com a voz do Bay: para parar no meio (e avisar quem esperava o fim). */
let atual: { parar: () => void } | null = null;

/** O Bay liga a voz faber quando ela está baixada e escolhida nas configurações. */
export function usarVozDoBay(v: VozDoBay | null): void {
  vozDoBay = v;
}

/** Volume da fala (0 a 1) enquanto o Bay fala com a voz faber: anima o boneco. */
export function ouvirNivelDaFala(cb: ((nivel: number) => void) | null): void {
  ouvinteNivel = cb;
}

/**
 * Fala o texto: com a voz do Bay (faber) quando ligada, senão (ou se ela falhar) com a voz pt-BR do sistema.
 * `aoTerminar` roda sempre, também quando a fala é interrompida ou não há voz.
 */
export function falar(texto: string, aoComecar: () => void, aoTerminar: () => void): void {
  pararDeFalar();
  if (vozDoBay) return falarComVozDoBay(vozDoBay, texto, aoComecar, aoTerminar);
  falarComSistema(texto, aoComecar, aoTerminar);
}

function falarComVozDoBay(v: VozDoBay, texto: string, aoComecar: () => void, aoTerminar: () => void): void {
  const sinal = new AbortController();
  let terminou = false;
  let audio: HTMLAudioElement | null = null;
  let url: string | null = null;
  let ctx: AudioContext | null = null;
  let quadro = 0;
  const fim = () => {
    if (terminou) return;
    terminou = true;
    cancelAnimationFrame(quadro);
    ouvinteNivel?.(0);
    if (url) URL.revokeObjectURL(url);
    void ctx?.close().catch(() => undefined);
    if (atual === controle) atual = null;
    aoTerminar();
  };
  const controle = {
    parar: () => {
      sinal.abort();
      audio?.pause();
      fim();
    },
  };
  atual = controle;
  v(texto, sinal.signal)
    .then(async (wav) => {
      if (terminou) return;
      url = URL.createObjectURL(wav);
      audio = new Audio(url);
      audio.onended = fim;
      audio.onerror = fim;
      // O volume da fala anima o boneco (sem o analisador, ele fala do mesmo jeito).
      try {
        ctx = new AudioContext();
        const analisador = ctx.createAnalyser();
        analisador.fftSize = 512;
        ctx.createMediaElementSource(audio).connect(analisador);
        analisador.connect(ctx.destination);
        const dados = new Float32Array(analisador.fftSize);
        const medir = () => {
          analisador.getFloatTimeDomainData(dados);
          let soma = 0;
          for (const x of dados) soma += x * x;
          ouvinteNivel?.(Math.min(1, Math.sqrt(soma / dados.length) * 6));
          quadro = requestAnimationFrame(medir);
        };
        medir();
      } catch {
        ctx = null;
      }
      aoComecar();
      await audio.play();
    })
    .catch(() => {
      if (terminou || sinal.signal.aborted) return;
      // A voz do Bay falhou: a do sistema fala no lugar.
      terminou = true;
      if (atual === controle) atual = null;
      falarComSistema(texto, aoComecar, aoTerminar);
    });
}

function falarComSistema(texto: string, aoComecar: () => void, aoTerminar: () => void): void {
  if (typeof speechSynthesis === 'undefined') return aoTerminar();
  const limpo = textoParaFalar(texto);
  if (!limpo) return aoTerminar();
  const u = new SpeechSynthesisUtterance(limpo);
  u.lang = 'pt-BR';
  const voz = vozPtBr();
  if (voz) u.voice = voz;
  u.rate = 1.05;
  // O Chromium às vezes não avisa o fim de uma fala longa: um prazo pela duração estimada destrava a escuta.
  let terminou = false;
  const fim = () => {
    if (terminou) return;
    terminou = true;
    clearTimeout(prazo);
    aoTerminar();
  };
  const prazo = setTimeout(fim, 3000 + limpo.length * 90);
  u.onstart = aoComecar;
  u.onend = fim;
  u.onerror = fim;
  speechSynthesis.speak(u);
}

export function pararDeFalar(): void {
  atual?.parar();
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}
