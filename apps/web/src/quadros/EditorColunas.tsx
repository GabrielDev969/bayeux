'use client';

import {
  COR_DO_PAPEL,
  PAPEIS_COLUNA,
  ROTULO_PAPEL_COLUNA,
  ROTULO_STATUS_TAREFA,
  STATUS_TAREFA,
  type Coluna,
  type PapelColuna,
  type QuadroBoard,
  type StatusTarefa,
} from '@bayeux/core';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { trocarOrdem } from './proposta';
import { avisarQuadros } from './useQuadros';

const seletor = 'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto';

const COR_BG: Record<StatusTarefa, string> = {
  'na-fila': 'bg-status-na-fila',
  estudando: 'bg-status-estudando',
  trabalhando: 'bg-status-trabalhando',
  revisando: 'bg-status-revisando',
  testando: 'bg-status-testando',
  'para-revisar': 'bg-status-para-revisar',
  pronto: 'bg-status-pronto',
  aguardando: 'bg-status-aguardando',
  bloqueado: 'bg-status-bloqueado',
  falhou: 'bg-status-falhou',
};

function Linha({
  projetoId,
  coluna,
  outras,
  primeira,
  ultima,
  aoMudar,
  aoErro,
  aoSubirDescer,
  movendo,
}: {
  projetoId: string;
  coluna: Coluna;
  outras: Coluna[];
  primeira: boolean;
  ultima: boolean;
  aoMudar: () => void;
  aoErro: (m: string | null) => void;
  aoSubirDescer: (sentido: -1 | 1) => void;
  movendo: boolean;
}) {
  const { cliente } = useApp();
  const [nome, setNome] = useState(coluna.nome);
  const [tirando, setTirando] = useState<string | null>(null);
  const [tirandoAgora, setTirandoAgora] = useState(false);

  useEffect(() => setNome(coluna.nome), [coluna.nome]);
  const [escolhido, setDestino] = useState('');
  const destino = outras.some((o) => o.id === escolhido) ? escolhido : (outras[0]?.id ?? '');

  async function editar(mudanca: Parameters<NonNullable<typeof cliente>['editarColuna']>[2]) {
    if (!cliente) return;
    try {
      await cliente.editarColuna(projetoId, coluna.id, mudanca);
      aoErro(null);
      aoMudar();
    } catch (e) {
      aoErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar a coluna.');
    }
  }

  async function tirar(moverPara?: string) {
    if (!cliente || tirandoAgora) return;
    setTirandoAgora(true);
    try {
      await cliente.tirarColuna(projetoId, coluna.id, moverPara ? { moverPara } : {});
      aoErro(null);
      setTirando(null);
      aoMudar();
    } catch (e) {
      if (e instanceof ErroDaemon && e.statusCode === 409) {
        setTirando(e.message);
        return;
      }
      aoErro(e instanceof ErroDaemon ? e.message : 'Não foi possível tirar a coluna.');
    } finally {
      setTirandoAgora(false);
    }
  }

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-borda bg-superficie-2 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className={`size-3 shrink-0 rounded-full ${COR_BG[coluna.cor]}`} />
        <Entrada
          aria-label={`Nome da coluna ${coluna.nome}`}
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          onBlur={() =>
            nome.trim() && nome.trim() !== coluna.nome && void editar({ nome: nome.trim() })
          }
          className="h-8 w-44 text-[13px]"
        />
        <select
          aria-label={`Papel da coluna ${coluna.nome}`}
          className={seletor}
          value={coluna.papel}
          onChange={(e) => void editar({ papel: e.target.value as PapelColuna })}
        >
          {PAPEIS_COLUNA.map((p) => (
            <option key={p} value={p}>
              {ROTULO_PAPEL_COLUNA[p]}
            </option>
          ))}
        </select>
        <select
          aria-label={`Cor da coluna ${coluna.nome}`}
          className={seletor}
          value={coluna.cor}
          onChange={(e) => void editar({ cor: e.target.value as StatusTarefa })}
        >
          {STATUS_TAREFA.map((c) => (
            <option key={c} value={c}>
              {ROTULO_STATUS_TAREFA[c]}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-1">
          <Botao
            variante="fantasma"
            tamanho="icone"
            aria-label={`Subir ${coluna.nome}`}
            disabled={primeira || movendo}
            onClick={() => aoSubirDescer(-1)}
          >
            <ArrowUp strokeWidth={1.5} />
          </Botao>
          <Botao
            variante="fantasma"
            tamanho="icone"
            aria-label={`Descer ${coluna.nome}`}
            disabled={ultima || movendo}
            onClick={() => aoSubirDescer(1)}
          >
            <ArrowDown strokeWidth={1.5} />
          </Botao>
          <Botao
            variante="fantasma"
            tamanho="icone"
            aria-label={`Tirar ${coluna.nome}`}
            carregando={tirandoAgora && tirando === null}
            disabled={tirandoAgora}
            onClick={() => void tirar()}
          >
            <Trash2 strokeWidth={1.5} />
          </Botao>
        </div>
      </div>
      {tirando !== null && (
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-texto">
          <span>{tirando}</span>
          {outras.length === 0 ? (
            <span>Não há outra coluna para receber as tarefas: crie uma antes de tirar esta.</span>
          ) : (
            <>
              <span>Para onde elas vão?</span>
              <select
                aria-label="Mover as tarefas para"
                className={seletor}
                value={destino}
                onChange={(e) => setDestino(e.target.value)}
              >
                {outras.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nome}
                  </option>
                ))}
              </select>
              <Botao
                tamanho="pequeno"
                variante="perigo"
                disabled={!destino}
                carregando={tirandoAgora}
                onClick={() => void tirar(destino)}
              >
                {tirandoAgora ? 'Tirando…' : 'Tirar a coluna'}
              </Botao>
            </>
          )}
          <Botao tamanho="pequeno" variante="fantasma" onClick={() => setTirando(null)}>
            Cancelar
          </Botao>
        </div>
      )}
    </li>
  );
}

/** Colunas do quadro local "Só no Bayeux": nome, papel, cor, ordem e quais tirar. */
export function EditorColunas({ projetoId, quadro }: { projetoId: string; quadro: QuadroBoard }) {
  const { cliente } = useApp();
  const [erro, setErro] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [papel, setPapel] = useState<PapelColuna>('esperando');
  const [criando, setCriando] = useState(false);
  const [movendo, setMovendo] = useState(false);
  const colunas = [...quadro.colunas].sort((a, b) => a.ordem - b.ordem);

  async function criar() {
    if (!cliente || !nome.trim() || criando) return;
    setCriando(true);
    try {
      await cliente.criarColuna(projetoId, quadro.id, {
        nome: nome.trim(),
        papel,
        cor: COR_DO_PAPEL[papel],
      });
      setNome('');
      setErro(null);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível criar a coluna.');
    } finally {
      setCriando(false);
    }
  }

  async function mover(id: string, sentido: -1 | 1) {
    const troca = trocarOrdem(colunas, id, sentido);
    if (!troca || !cliente || movendo) return;
    setMovendo(true);
    try {
      await Promise.all(
        troca.map((t) => cliente.editarColuna(projetoId, t.id, { ordem: t.ordem })),
      );
      setErro(null);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mudar a ordem.');
    } finally {
      setMovendo(false);
    }
  }

  return (
    <div className="flex flex-col gap-2" aria-label="Colunas do Bayeux">
      <h3 className="text-[12px] font-medium text-texto-2">Colunas do Bayeux</h3>
      <ul className="flex flex-col gap-1.5">
        {colunas.map((c, i) => (
          <Linha
            key={c.id}
            projetoId={projetoId}
            coluna={c}
            outras={colunas.filter((o) => o.id !== c.id)}
            primeira={i === 0}
            ultima={i === colunas.length - 1}
            aoMudar={avisarQuadros}
            aoErro={setErro}
            aoSubirDescer={(s) => void mover(c.id, s)}
            movendo={movendo}
          />
        ))}
      </ul>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void criar();
        }}
      >
        <Entrada
          aria-label="Nome da nova coluna"
          placeholder="Nome da coluna"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          className="h-8 w-44 text-[13px]"
        />
        <select
          aria-label="Papel da nova coluna"
          className={seletor}
          value={papel}
          onChange={(e) => setPapel(e.target.value as PapelColuna)}
        >
          {PAPEIS_COLUNA.map((p) => (
            <option key={p} value={p}>
              {ROTULO_PAPEL_COLUNA[p]}
            </option>
          ))}
        </select>
        <Botao type="submit" tamanho="pequeno" carregando={criando} disabled={!nome.trim()}>
          <Plus strokeWidth={1.5} />
          {criando ? 'Criando…' : 'Nova coluna'}
        </Botao>
      </form>
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  );
}
