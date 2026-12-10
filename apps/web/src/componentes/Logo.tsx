/** Marca do Bayeux: losango com trama, em marinho com acabamento cromado. */
export function Logo({ tamanho = 20 }: { tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="bayeux-cromado" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--cromado-1)" />
          <stop offset="45%" stopColor="var(--cromado-2)" />
          <stop offset="55%" stopColor="var(--cromado-3)" />
          <stop offset="100%" stopColor="var(--cromado-2)" />
        </linearGradient>
      </defs>
      <path d="M12 2 22 12 12 22 2 12Z" fill="var(--marinho)" stroke="url(#bayeux-cromado)" strokeWidth="1.5" />
      <path d="M7 12h10M12 7v10M9.5 9.5l5 5M14.5 9.5l-5 5" stroke="url(#bayeux-cromado)" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}
