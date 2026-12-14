'use client';

import { NOME_ITEM, type Linguagem } from '@bayeux/core';
import { useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { ChipsLinguagem } from './ChipsLinguagem';

/** Novo perfil de stack: os itens dele valem, no lugar dos globais de mesmo nome, nos projetos dessas linguagens. */
export function DialogoPerfil({
  aberto,
  contaId,
  aoFechar,
  aoCriar,
}: {
  aberto: boolean;
  contaId?: string;
  aoFechar: () => void;
  aoCriar: () => void;
}) {
  const { cliente } = useApp();
  const [nome, setNome] = useState('');
  const [linguagens, setLinguagens] = useState<Linguagem[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function fechar() {
    setNome('');
    setLinguagens([]);
    setErro(null);
    aoFechar();
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente) return;
    const limpo = nome.trim();
    if (!NOME_ITEM.test(limpo))
      return setErro('Use só letras minúsculas, números e hífens (ex.: web-js).');
    if (linguagens.length === 0) return setErro('Escolha pelo menos uma linguagem.');
    setEnviando(true);
    try {
      await cliente.criarPerfilStack({
        nome: limpo,
        linguagens,
        descricao: '',
        ...(contaId ? { contaId } : {}),
      });
      aoCriar();
      fechar();
    } catch (erro) {
      setErro(erro instanceof ErroDaemon ? erro.message : 'Não foi possível criar o perfil.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo open={aberto} onOpenChange={(v) => !v && fechar()}>
      <ConteudoDialogo
        titulo="Novo perfil de stack"
        descricao="Herança: Global → Perfil de stack → Projeto. O item do próprio projeto sempre vale."
      >
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-perfil">Nome</Rotulo>
            <Entrada
              id="nome-perfil"
              autoFocus
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="web-js"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-texto">Linguagens</span>
            <ChipsLinguagem
              rotulo="Linguagens do perfil"
              valor={linguagens}
              aoMudar={setLinguagens}
            />
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={enviando}>
              Criar perfil
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}
