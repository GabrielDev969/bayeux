'use client';

import { NOME_ITEM } from '@bayeux/core';
import { useState, type FormEvent } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';

export type TipoItem = 'agente' | 'skill';

interface Props {
  tipo: TipoItem | null;
  existentes: string[];
  aoFechar: () => void;
  aoCriar: (tipo: TipoItem, nome: string) => Promise<void>;
}

export function DialogoNovoItem({ tipo, existentes, aoFechar, aoCriar }: Props) {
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
    if (existentes.includes(limpo)) return setErro(`Já existe ${tipo === 'agente' ? 'um agente' : 'uma skill'} com esse nome.`);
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

  const titulo = tipo === 'skill' ? 'Nova skill' : 'Novo agente';
  return (
    <Dialogo open={tipo !== null} onOpenChange={(v) => !v && fechar()}>
      <ConteudoDialogo
        titulo={titulo}
        descricao={tipo === 'skill' ? 'Cria .bayeux/skills/<nome>/SKILL.md a partir de um modelo.' : 'Cria .bayeux/agentes/<nome>.md no formato neutro.'}
      >
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-item">Nome</Rotulo>
            <Entrada id="nome-item" autoFocus value={nome} onChange={(e) => setNome(e.target.value)} placeholder={tipo === 'skill' ? 'deploy' : 'revisor-de-api'} />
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
