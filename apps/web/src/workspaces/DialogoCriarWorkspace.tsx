'use client';

import { CriarWorkspace } from '@bayeux/core';
import { useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { useAcoesProjeto } from '@/layout/useAcoesProjeto';

/** "Novo workspace": nome e pasta; os repositórios entram na tela do workspace, logo depois. */
export function DialogoCriarWorkspace({
  aberto,
  aoMudarAberto,
}: {
  aberto: boolean;
  aoMudarAberto: (v: boolean) => void;
}) {
  const { cliente, recarregarProjetos } = useApp();
  const { abrirProjeto } = useAcoesProjeto();
  const [nome, setNome] = useState('');
  const [pasta, setPasta] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function mudarAberto(v: boolean) {
    if (!v) {
      setNome('');
      setPasta(null);
      setErro(null);
    }
    aoMudarAberto(v);
  }

  async function escolher() {
    const escolhida = await obterPonte()?.escolherPasta('Pasta do workspace (vazia ou nova)');
    if (escolhida) setPasta(escolhida);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente || !pasta) return;
    const validacao = CriarWorkspace.safeParse({ pasta, nome: nome.trim() });
    if (!validacao.success) {
      setErro(validacao.error.issues[0]?.message ?? 'Dados inválidos.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const { projeto } = await cliente.criarWorkspace(validacao.data.pasta, validacao.data.nome);
      await recarregarProjetos();
      mudarAberto(false);
      abrirProjeto(projeto.id, 'workspace');
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível criar o workspace.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo
        titulo="Novo workspace"
        descricao="Um workspace junta vários repositórios num só trabalho. Os repositórios não recebem nenhum arquivo do Bayeux."
      >
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Rotulo htmlFor="nome-workspace">Nome</Rotulo>
            <Entrada
              id="nome-workspace"
              autoFocus
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="PainelWave"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Rotulo>Pasta</Rotulo>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-texto-2" title={pasta ?? undefined}>
                {pasta ?? 'Nenhuma pasta escolhida'}
              </span>
              <Botao tamanho="pequeno" onClick={() => void escolher()}>
                Escolher…
              </Botao>
            </div>
            <p className="text-xs text-texto-2">
              Pasta vazia ou nova: nela ficam o bayeux-workspace.json e os dados do Bayeux. Os repositórios são
              adicionados na tela do workspace.
            </p>
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!pasta || !nome.trim() || enviando}>
              {enviando ? 'Criando…' : 'Criar workspace'}
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}
