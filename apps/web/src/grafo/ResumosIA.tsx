'use client';

import type { EstadoResumos, Evento } from '@bayeux/core';
import { Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { nomeDaConta } from '@/estado/contas';

/** Dólares com centavos (ou "menos de US$ 0,01"). */
export function formatarDolar(valor: number): string {
  if (valor > 0 && valor < 0.01) return 'menos de US$ 0,01';
  return `US$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * "Resumir com IA" no grafo: mostra quantos nós faltam, a conta e o custo estimado antes de gastar;
 * depois, o progresso com cancelar, e a opção de resumir sozinho o que mudar.
 */
export function ResumosIA({ projetoId }: { projetoId: string }) {
  const { cliente, contas, ouvirEventos } = useApp();
  const [estado, setEstado] = useState<EstadoResumos | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setEstado(await cliente.estadoResumos(projetoId));
    } catch {
      setEstado(null);
    }
  }, [cliente, projetoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (!('projetoId' in evento) || evento.projetoId !== projetoId) return;
        if (evento.tipo === 'grafo.resumos.atualizados') setEstado(evento.estado);
        else if (evento.tipo === 'grafo.indexacao.concluida') void carregar();
      }),
    [ouvirEventos, projetoId, carregar],
  );

  async function acao(fazer: () => Promise<EstadoResumos>) {
    setErro(null);
    try {
      setEstado(await fazer());
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível falar com o daemon.');
    }
  }

  if (!estado || !cliente) return null;
  const conta = nomeDaConta(estado.contaId, contas);

  if (estado.rodando) {
    return (
      <span className="flex items-center gap-1.5 text-[12px] text-texto-2" aria-live="polite">
        <Sparkles size={14} strokeWidth={1.5} className="animate-pulse" />
        Resumindo {estado.feitos}/{estado.total} · {formatarDolar(estado.custoUsd)}
        <Botao variante="fantasma" tamanho="pequeno" onClick={() => void acao(() => cliente.cancelarResumos(projetoId))}>
          <X strokeWidth={1.5} />
          Cancelar
        </Botao>
      </span>
    );
  }

  return (
    <Dialogo open={aberto} onOpenChange={setAberto}>
      <Botao tamanho="pequeno" onClick={() => setAberto(true)} disabled={estado.pendentes === 0 && estado.resumidos === 0}>
        <Sparkles strokeWidth={1.5} />
        {estado.pendentes > 0 ? `Resumir com IA (${estado.pendentes})` : 'Resumos com IA'}
      </Botao>
      <ConteudoDialogo
        titulo="Resumos escritos por IA"
        descricao="Cada nó ganha um resumo feito só a partir do código dele; as features e a visão geral, a partir desses resumos."
        className="w-[min(520px,calc(100vw-2rem))]"
      >
        <div className="flex flex-col gap-3 text-[13px] text-texto">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-texto-2">Faltam</dt>
            <dd>
              {estado.pendentes} de {estado.pendentes + estado.resumidos} nós
            </dd>
            <dt className="text-texto-2">Conta</dt>
            <dd>{conta}</dd>
            <dt className="text-texto-2">Custo estimado</dt>
            <dd>{formatarDolar(estado.estimativaUsd)} (Haiku nos nós, Sonnet nas features e na visão geral)</dd>
            {estado.concluidoEm && (
              <>
                <dt className="text-texto-2">Última rodada</dt>
                <dd>
                  {estado.feitos}/{estado.total} · {formatarDolar(estado.custoUsd)}
                  {estado.erro ? ` · ${estado.erro}` : ''}
                </dd>
              </>
            )}
          </dl>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={estado.automaticos}
              onChange={(e) => void acao(() => cliente.mudarResumosAutomaticos(projetoId, e.target.checked))}
              className="mt-0.5"
            />
            <span>
              Resumir sozinho os nós que mudarem
              <span className="block text-[12px] text-texto-2">Liga depois do primeiro resumo. Gasta a conta do projeto a cada mudança.</span>
            </span>
          </label>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Fechar</Botao>
            </FecharDialogo>
            <Botao
              variante="primaria"
              disabled={estado.pendentes === 0}
              onClick={() => {
                setAberto(false);
                void acao(() => cliente.resumirGrafo(projetoId));
              }}
            >
              Resumir {estado.pendentes} nós
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
