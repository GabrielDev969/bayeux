'use client';

import { NOME_ITEM } from '@bayeux/core';
import { useState, type FormEvent } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';

export type TipoItem = 'agente' | 'skill' | 'regra';

const TEXTOS = (pasta: string): Record<TipoItem, { titulo: string; descricao: string; exemplo: string; artigo: string }> => ({
  agente: { titulo: 'Novo agente', descricao: `Cria ${pasta}/agentes/<nome>.md no formato neutro.`, exemplo: 'revisor-de-api', artigo: 'um agente' },
  skill: { titulo: 'Nova skill', descricao: `Cria ${pasta}/skills/<nome>/SKILL.md a partir de um modelo.`, exemplo: 'deploy', artigo: 'uma skill' },
  regra: {
    titulo: 'Nova regra',
    descricao: `Cria ${pasta}/regras/<nome>.md: instruções que só carregam quando a IA mexe nos arquivos que você indicar.`,
    exemplo: 'frontend',
    artigo: 'uma regra',
  },
});

interface Props {
  tipo: TipoItem | null;
  existentes: string[];
  /** Pasta de dados do Bayeux no projeto (`.bayeux` ou `.bayeux-workspace`). */
  pastaDados: string;
  aoFechar: () => void;
  aoCriar: (tipo: TipoItem, nome: string) => Promise<void>;
}

export function DialogoNovoItem({ tipo, existentes, pastaDados, aoFechar, aoCriar }: Props) {
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function fechar() {
    setNome('');
    setErro(null);
    aoFechar();
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!tipo) return;
    const limpo = nome.trim();
    if (!NOME_ITEM.test(limpo)) return setErro('Use só letras minúsculas, números e hífens (ex.: revisor-de-api).');
    if (existentes.includes(limpo)) return setErro(`Já existe ${TEXTOS(pastaDados)[tipo].artigo} com esse nome.`);
    setEnviando(true);
    setErro(null);
    try {
      await aoCriar(tipo, limpo);
      fechar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível criar.');
    } finally {
      setEnviando(false);
    }
  }

  const textos = TEXTOS(pastaDados)[tipo ?? 'agente'];
  return (
    <Dialogo open={tipo !== null} onOpenChange={(v) => !v && fechar()}>
      <ConteudoDialogo
        titulo={textos.titulo}
        descricao={textos.descricao}
      >
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-item">Nome</Rotulo>
            <Entrada id="nome-item" autoFocus value={nome} onChange={(e) => setNome(e.target.value)} placeholder={textos.exemplo} />
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!nome.trim() || enviando}>
              Criar
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}
