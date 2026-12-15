import { obterPonte } from '@/api/ponte';

/** Marca as mensagens de erro de microfone: o painel mostra o botão "Abrir Ajustes". */
export const ERRO_MICROFONE = 'Microfone:';

export const SEM_PERMISSAO = `${ERRO_MICROFONE} o macOS não deixou o Bayeux usar o microfone. Em Ajustes do Sistema → Privacidade e Segurança → Microfone, ligue o Bayeux (rodando pelo pnpm dev, ligue o app de terminal que abriu o Bayeux) e reabra o app.`;

export const SO_SILENCIO = `${ERRO_MICROFONE} só chega silêncio do microfone. Confira em Ajustes do Sistema → Privacidade e Segurança → Microfone se o Bayeux (ou, no pnpm dev, o app de terminal) está ligado, e se o microfone certo está escolhido em Som → Entrada.`;

/** Antes de abrir o microfone: no desktop, pede a permissão do sistema; negada, explica como liberar. */
export async function permitirMicrofone(): Promise<void> {
  const ponte = obterPonte();
  if (!ponte?.microfone) return;
  const estado = await ponte.microfone().catch(() => 'granted');
  if (estado === 'denied' || estado === 'restricted') throw new Error(SEM_PERMISSAO);
}

export function abrirAjustesMicrofone(): void {
  void obterPonte()?.ajustesMicrofone?.();
}
