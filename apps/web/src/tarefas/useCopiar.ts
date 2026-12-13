'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '@/estado/AppContexto';

/** Copia para a área de transferência e mostra "Copiado" por um instante. */
export function useCopiar(): { copiado: boolean; copiar: (texto: string) => Promise<void> } {
  const { mostrarAviso } = useApp();
  const [copiado, setCopiado] = useState(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (temporizador.current) clearTimeout(temporizador.current);
  }, []);

  const copiar = useCallback(
    async (texto: string) => {
      try {
        await navigator.clipboard.writeText(texto);
        setCopiado(true);
        if (temporizador.current) clearTimeout(temporizador.current);
        temporizador.current = setTimeout(() => setCopiado(false), 1500);
      } catch {
        mostrarAviso('Não foi possível copiar. Selecione o texto e copie com Cmd/Ctrl+C.');
      }
    },
    [mostrarAviso],
  );

  return { copiado, copiar };
}
