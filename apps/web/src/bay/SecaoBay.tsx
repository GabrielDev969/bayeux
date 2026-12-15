'use client';

import { CATEGORIAS_AVISO_BAY, ROTULO_CATEGORIA_AVISO_BAY, type ConfiguracoesPatch, type EstadoFala } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { CartaoFala } from './Bay';
import { falar } from './fala';

const campo =
  'h-8 rounded-md border border-borda bg-fundo px-2 text-[13px] text-texto focus-visible:outline-2 focus-visible:outline-primaria';

/** Configurações do Bay (v0.11): como ele te chama e os avisos falados. */
export function SecaoBay() {
  const { configuracoes: c, atualizarConfiguracoes, mostrarAviso, cliente, ouvirEventos } = useApp();
  const [fala, setFala] = useState<EstadoFala | null>(null);
  const [tocando, setTocando] = useState(false);
  useEffect(() => {
    cliente?.estadoFala().then(setFala, () => undefined);
  }, [cliente]);
  useEffect(() => ouvirEventos((e) => e.tipo === 'bay.fala' && setFala(e.fala)), [ouvirEventos]);
  const salvar = (patch: ConfiguracoesPatch) =>
    atualizarConfiguracoes(patch).catch((e: unknown) => mostrarAviso(e instanceof Error ? e.message : 'Não foi possível salvar.'));
  const [nome, setNome] = useState(c.bayNome);
  useEffect(() => setNome(c.bayNome), [c.bayNome]);
  const silencio = c.baySilencio;

  return (
    <section className="flex flex-col gap-3 py-4" aria-labelledby="titulo-secao-bay" data-testid="secao-bay">
      <div>
        <h2 id="titulo-secao-bay" className="font-medium text-texto">
          Bay
        </h2>
        <p className="mt-0.5 text-[13px] text-texto-2">
          O Bay avisa falando quando um agente termina, espera você, falha ou mexe no PR. A notificação do sistema continua saindo.
        </p>
      </div>
      <div className="flex flex-col gap-2 text-[13px]">
        <div className="flex items-center justify-between gap-6">
          <span className="text-texto">Voz do Bay</span>
          <div className="flex items-center gap-2">
            {fala?.modelo === 'pronto' && c.bayVoz === 'faber' && (
              <Botao
                tamanho="pequeno"
                variante="fantasma"
                disabled={tocando}
                onClick={() => {
                  setTocando(true);
                  falar(
                    `Oi${c.bayNome ? `, ${c.bayNome}` : ''}! Eu sou o Bay. Quando um agente terminar ou precisar de você, eu aviso.`,
                    () => undefined,
                    () => setTocando(false),
                  );
                }}
              >
                {tocando ? 'Falando…' : 'Ouvir amostra'}
              </Botao>
            )}
            <Segmentado<'faber' | 'sistema'>
              rotulo="Voz do Bay"
              valor={c.bayVoz}
              aoMudar={(bayVoz) => void salvar({ bayVoz })}
              opcoes={[
                { valor: 'faber', rotulo: 'Faber' },
                { valor: 'sistema', rotulo: 'Voz do sistema' },
              ]}
            />
          </div>
        </div>
        {fala && fala.modelo !== 'pronto' && c.bayVoz === 'faber' && (
          <CartaoFala
            fala={fala}
            baixar={() =>
              void cliente
                ?.baixarFala()
                .then(setFala, (e: unknown) => mostrarAviso(e instanceof Error ? e.message : 'Não foi possível baixar a voz.'))
            }
          />
        )}
      </div>
      <label className="flex items-center justify-between gap-6 text-[13px]">
        <span className="text-texto">Como o Bay te chama</span>
        <input
          className={`${campo} w-48`}
          value={nome}
          maxLength={40}
          placeholder="Seu nome"
          onChange={(e) => setNome(e.target.value)}
          onBlur={() => nome.trim() !== c.bayNome && void salvar({ bayNome: nome.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="flex items-center justify-between gap-6 text-[13px]">
        <span className="text-texto">Avisos falados</span>
        <Segmentado<'sim' | 'nao'>
          rotulo="Avisos falados"
          valor={c.bayAvisosFalados ? 'sim' : 'nao'}
          aoMudar={(v) => void salvar({ bayAvisosFalados: v === 'sim' })}
          opcoes={[
            { valor: 'sim', rotulo: 'Ligados' },
            { valor: 'nao', rotulo: 'Desligados' },
          ]}
        />
      </div>
      <fieldset className="flex flex-col gap-1.5 text-[13px]">
        <legend className="mb-1 text-texto">O que o Bay avisa</legend>
        {CATEGORIAS_AVISO_BAY.map((cat) => (
          <label key={cat} className="flex items-center gap-2 text-texto-2">
            <input
              type="checkbox"
              className="accent-primaria"
              checked={c.bayAvisos.includes(cat)}
              onChange={(e) =>
                void salvar({ bayAvisos: e.target.checked ? [...c.bayAvisos, cat] : c.bayAvisos.filter((x) => x !== cat) })
              }
            />
            {ROTULO_CATEGORIA_AVISO_BAY[cat]}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <span className="text-texto">Horário de silêncio</span>
        <div className="flex items-center gap-2">
          {silencio && (
            <>
              <input
                type="time"
                aria-label="Silêncio começa"
                className={campo}
                value={silencio.inicio}
                onChange={(e) => e.target.value && void salvar({ baySilencio: { ...silencio, inicio: e.target.value } })}
              />
              <span className="text-texto-2">até</span>
              <input
                type="time"
                aria-label="Silêncio termina"
                className={campo}
                value={silencio.fim}
                onChange={(e) => e.target.value && void salvar({ baySilencio: { ...silencio, fim: e.target.value } })}
              />
            </>
          )}
          <Segmentado<'sim' | 'nao'>
            rotulo="Horário de silêncio"
            valor={silencio ? 'sim' : 'nao'}
            aoMudar={(v) => void salvar({ baySilencio: v === 'sim' ? { inicio: '22:00', fim: '08:00' } : null })}
            opcoes={[
              { valor: 'sim', rotulo: 'Ligado' },
              { valor: 'nao', rotulo: 'Desligado' },
            ]}
          />
        </div>
      </div>
    </section>
  );
}
