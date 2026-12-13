'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { textoAvisoEstimativa } from './textos';

/**
 * Antes de iniciar o agente, confere a estimativa da tarefa. Se o limite restante provavelmente não
 * basta, pergunta se é para iniciar mesmo assim. Sem estimativa (erro, sem dados), segue.
 */
export function useConfirmarInicio(): { confirmar: (projetoId: string, tarefaId: string) => Promise<boolean>; dialogo: ReactNode } {
  const { cliente } = useApp();
  const [aviso, setAviso] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const confirmar = useCallback(
    async (projetoId: string, tarefaId: string) => {
      if (!cliente) return true;
      const estimativa = await cliente.estimativaTarefa(projetoId, tarefaId).catch(() => null);
      if (!estimativa || estimativa.basta !== false) return true;
      setAviso(textoAvisoEstimativa(estimativa));
      return new Promise<boolean>((ok) => {
        resolver.current = ok;
      });
    },
    [cliente],
  );

  const responder = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setAviso(null);
  };

  const dialogo = (
    <Dialogo open={aviso !== null} onOpenChange={(v) => !v && responder(false)}>
      <ConteudoDialogo titulo="Iniciar mesmo assim?" descricao={aviso ?? ''}>
        <div className="flex justify-end gap-2">
          <Botao variante="fantasma" onClick={() => responder(false)}>
            Agora não
          </Botao>
          <Botao variante="primaria" onClick={() => responder(true)}>
            Iniciar mesmo assim
          </Botao>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
  return { confirmar, dialogo };
}
