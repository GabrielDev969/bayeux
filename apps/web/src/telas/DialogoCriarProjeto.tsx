'use client';

import { CriarProjeto } from '@bayeux/core';
import { useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { useAcoesProjeto } from '@/layout/useAcoesProjeto';

export function DialogoCriarProjeto({
  aberto,
  aoMudarAberto,
}: {
  aberto: boolean;
  aoMudarAberto: (v: boolean) => void;
}) {
  const { cliente } = useApp();
  const { abrirProjeto } = useAcoesProjeto();
  const [nome, setNome] = useState('');
  const [pai, setPai] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function mudarAberto(v: boolean) {
    if (!v) {
      setNome('');
      setPai(null);
      setErro(null);
    }
    aoMudarAberto(v);
  }

  async function escolherPai() {
    const pasta = await obterPonte()?.escolherPasta('Onde criar o projeto');
    if (pasta) setPai(pasta);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente || !pai) return;
    const validacao = CriarProjeto.safeParse({ caminho: pai, nome });
    if (!validacao.success) {
      setErro(validacao.error.issues[0]?.message ?? 'Dados inválidos.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const { projeto } = await cliente.criarProjeto(validacao.data.caminho, validacao.data.nome);
      mudarAberto(false);
      abrirProjeto(projeto.id);
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível criar o projeto.');
    } finally {
      setEnviando(false);
    }
  }

  const separador = pai?.includes('\\') ? '\\' : '/';

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo
        titulo="Criar projeto"
        descricao="Cria uma pasta nova já com .bayeux/bayeux.json."
      >
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-projeto">Nome</Rotulo>
            <Entrada
              id="nome-projeto"
              autoFocus
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="meu-projeto"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Rotulo>Local</Rotulo>
            <div className="flex items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs text-texto-2"
                title={pai ?? undefined}
              >
                {pai ?? 'Nenhuma pasta escolhida'}
              </span>
              <Botao tamanho="pequeno" onClick={() => void escolherPai()}>
                Escolher…
              </Botao>
            </div>
            {pai && nome.trim() && (
              <p className="truncate text-xs text-texto-2">
                Será criada em{' '}
                <span className="font-mono">{`${pai}${separador}${nome.trim()}`}</span>
              </p>
            )}
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!pai || !nome.trim() || enviando}>
              {enviando ? 'Criando…' : 'Criar projeto'}
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}
