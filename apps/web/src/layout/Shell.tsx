'use client';

import { useEffect, useState } from 'react';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { DialogoCriarProjeto } from '@/telas/DialogoCriarProjeto';
import { DialogoCriarWorkspace } from '@/workspaces/DialogoCriarWorkspace';
import { useApp } from '@/estado/AppContexto';
import { Abas } from './Abas';
import { BarraLateral } from './BarraLateral';
import { BarraStatus } from './BarraStatus';
import { Conteudo } from './Conteudo';
import { PainelDireito } from './PainelDireito';
import { PaletaComandos } from './PaletaComandos';
import { TelaSemPonte } from './TelaSemPonte';

export function Shell() {
  const { statusDaemon, configuracoes, atualizarConfiguracoes, aviso, mostrarAviso, abas, despacharAbas, novaJanela } = useApp();
  const [painelAberto, setPainelAberto] = useState(true);
  const [criandoProjeto, setCriandoProjeto] = useState(false);
  const [criandoWorkspace, setCriandoWorkspace] = useState(false);
  const [paletaAberta, setPaletaAberta] = useState(false);
  const recolhida = configuracoes.barraLateralRecolhida;

  // Cmd/Ctrl+B abre e fecha a barra lateral; Cmd/Ctrl+K (ou P) abre a paleta; Cmd/Ctrl+Shift+N abre outra janela.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const tecla = e.key.toLowerCase();
      if (e.shiftKey) {
        if (tecla === 'n') {
          e.preventDefault();
          novaJanela();
        } else if (tecla === 't') {
          e.preventDefault();
          despacharAbas({ tipo: 'reabrir' });
        } else if (tecla === 'f') {
          e.preventDefault();
          despacharAbas({ tipo: 'foco' });
        }
        return;
      }
      if (tecla === 'b') {
        e.preventDefault();
        atualizarConfiguracoes({ barraLateralRecolhida: !recolhida }).catch(() => undefined);
      } else if (tecla === 'k' || tecla === 'p') {
        e.preventDefault();
        setPaletaAberta((v) => !v);
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [recolhida, atualizarConfiguracoes, novaJanela, despacharAbas]);

  // Esc sai do modo foco (se nenhum diálogo ou menu estiver aberto: eles tratam o Esc antes).
  useEffect(() => {
    if (!abas.foco) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) {
        despacharAbas({ tipo: 'foco', ligado: false });
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [abas.foco, despacharAbas]);

  // Ativar uma aba de agente abre o painel com a conversa dela.
  useEffect(() => {
    if (abas.ativa) setPainelAberto(true);
  }, [abas.ativa]);

  if (statusDaemon === 'sem-ponte') return <TelaSemPonte />;

  const vertical = configuracoes.posicaoAbas === 'vertical';
  // Modo foco: só as abas e as conversas, sem barra lateral, página central e barra de status.
  const foco = !!abas.foco && abas.abas.length > 0;

  if (foco) {
    return (
      <div className="flex h-screen flex-col bg-fundo text-texto" data-modo-foco="true">
        <div className="cromado h-px shrink-0" aria-hidden="true" />
        <div className={vertical ? 'flex min-h-0 flex-1' : 'flex min-h-0 flex-1 flex-col'}>
          <Abas vertical={vertical} />
          <PainelDireito foco aoFechar={() => despacharAbas({ tipo: 'foco', ligado: false })} />
        </div>
        <PaletaComandos aberta={paletaAberta} aoMudarAberta={setPaletaAberta} />
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-fundo text-texto">
      <div className="cromado h-px shrink-0" aria-hidden="true" />
      <div className="flex min-h-0 flex-1">
        <BarraLateral recolhida={recolhida} aoCriarProjeto={() => setCriandoProjeto(true)} />
        <main className={vertical ? 'relative flex min-w-0 flex-1' : 'relative flex min-w-0 flex-1 flex-col'}>
          {/* As abas são dos agentes: só aparecem quando há alguma aberta. */}
          {abas.abas.length > 0 && <Abas vertical={vertical} />}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-superficie">
            {aviso && (
              <div className="flex items-start gap-2 p-3 pb-0">
                <div className="flex-1">
                  <Aviso>{aviso}</Aviso>
                </div>
                <Botao tamanho="pequeno" variante="fantasma" onClick={() => mostrarAviso(null)}>
                  Dispensar
                </Botao>
              </div>
            )}
            <div className="min-h-0 flex-1">
              <Conteudo aoCriarProjeto={() => setCriandoProjeto(true)} aoCriarWorkspace={() => setCriandoWorkspace(true)} />
            </div>
          </section>
        </main>
        {painelAberto && <PainelDireito aoFechar={() => setPainelAberto(false)} />}
      </div>
      <BarraStatus painelAberto={painelAberto} aoAlternarPainel={() => setPainelAberto((v) => !v)} />
      <DialogoCriarProjeto aberto={criandoProjeto} aoMudarAberto={setCriandoProjeto} />
      <DialogoCriarWorkspace aberto={criandoWorkspace} aoMudarAberto={setCriandoWorkspace} />
      <PaletaComandos aberta={paletaAberta} aoMudarAberta={setPaletaAberta} />
    </div>
  );
}
