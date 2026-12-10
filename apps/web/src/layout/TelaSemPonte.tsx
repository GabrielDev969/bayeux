import { Logo } from '@/componentes/Logo';

/** Mostrada quando a interface é aberta fora do app desktop (sem a ponte do Electron). */
export function TelaSemPonte() {
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 bg-fundo p-8 text-center">
      <Logo tamanho={36} />
      <h1 className="text-lg font-semibold">Abra o Bayeux pelo app desktop</h1>
      <p className="max-w-sm text-texto-2">
        Esta interface fala com o daemon local pelo app desktop. Rode <code className="font-mono">pnpm dev</code> na
        raiz do repositório ou abra o app instalado.
      </p>
    </div>
  );
}
