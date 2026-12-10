'use client';

import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { TelaGrafo } from '@/grafo/TelaGrafo';
import { TelaInstrucoes } from '@/instrucoes/TelaInstrucoes';
import { TelaConfiguracoes } from '@/telas/TelaConfiguracoes';
import { TelaProjeto } from '@/telas/TelaProjeto';
import { TelaProjetos } from '@/telas/TelaProjetos';

export function ConteudoAba({ aoCriarProjeto }: { aoCriarProjeto: () => void }) {
  const { abas, abrirDestino } = useApp();
  const aba = abas.abas.find((a) => a.id === abas.ativa);

  if (!aba) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <p className="text-texto-2">Nenhuma aba aberta.</p>
        <Botao onClick={() => abrirDestino({ tipo: 'projetos' }, 'Projetos')}>Ver projetos</Botao>
      </div>
    );
  }

  switch (aba.destino.tipo) {
    case 'projetos':
      return <TelaProjetos aoCriarProjeto={aoCriarProjeto} />;
    case 'configuracoes':
      return <TelaConfiguracoes />;
    case 'projeto':
      return <TelaProjeto key={aba.destino.projetoId} id={aba.destino.projetoId} />;
    case 'grafo':
      return <TelaGrafo key={aba.destino.projetoId} projetoId={aba.destino.projetoId} />;
    case 'instrucoes':
      return <TelaInstrucoes key={aba.destino.projetoId} projetoId={aba.destino.projetoId} />;
  }
}
