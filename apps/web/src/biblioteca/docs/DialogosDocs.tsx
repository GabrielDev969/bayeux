'use client';

import type { CriacaoDocs, PacoteDocs, PreviaImportacao } from '@bayeux/core';
import { FileText, FolderOpen, Link2 } from 'lucide-react';
import { useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import type { PedidoNovoPacote } from '@/estado/navegacao';
import { ListaAchados } from './Comuns';
import { faixaSugerida, lerDependencias } from './modelos';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * "Criar pacote": nome, versão, faixa, dependências e a fonte (link ou PDF). O pesquisador roda no daemon,
 * gasta tokens da conta (do projeto do pedido, ou a padrão) e termina numa prévia para revisar.
 */
export function DialogoCriarPacote({
  aberto,
  inicial,
  aoFechar,
  aoCriar,
}: {
  aberto: boolean;
  inicial?: PedidoNovoPacote;
  aoFechar: () => void;
  aoCriar: (c: CriacaoDocs) => void;
}) {
  const { cliente } = useApp();
  const [id, setId] = useState(inicial?.id ?? '');
  const [versao, setVersao] = useState(inicial?.versao ?? '');
  const [faixa, setFaixa] = useState('');
  const [dependencias, setDependencias] = useState((inicial?.dependencias ?? []).join(', '));
  const [tipo, setTipo] = useState<'link' | 'pdf'>('link');
  const [url, setUrl] = useState(inicial?.link ?? '');
  const [pdf, setPdf] = useState<string | null>(null);
  const [limite, setLimite] = useState(40);
  const [licenca, setLicenca] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ponte = obterPonte();

  async function escolherPdf() {
    const caminho = await ponte?.escolherPdf?.('PDF da documentação');
    if (caminho) setPdf(caminho);
  }

  async function criar() {
    if (!cliente) return;
    setEnviando(true);
    setErro(null);
    try {
      const c = await cliente.criarPacote({
        id: id.trim(),
        versao: versao.trim(),
        ...(faixa.trim() ? { faixa: faixa.trim() } : {}),
        dependencias: lerDependencias(dependencias),
        descricao: '',
        ...(licenca.trim() ? { licenca: licenca.trim() } : {}),
        fonte: tipo === 'link' ? { tipo: 'link', url: url.trim() } : { tipo: 'pdf', caminho: pdf ?? '' },
        limitePaginas: limite,
        ...(inicial?.projetoId ? { projetoId: inicial.projetoId } : {}),
      });
      aoCriar(c);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível começar a criação.'));
    } finally {
      setEnviando(false);
    }
  }

  const pronto = id.trim() && versao.trim() && (tipo === 'link' ? /^https?:\/\/\S+$/.test(url.trim()) : !!pdf);

  return (
    <Dialogo open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <ConteudoDialogo
        titulo="Criar pacote de documentação"
        descricao="O Bayeux lê a documentação (primeiro o llms.txt do site), passa um filtro contra prompt injection e pede ao modelo médio um pacote enxuto. Você revisa antes de salvar."
        className="w-[min(560px,calc(100vw-2rem))]"
      >
        <form
          className="flex flex-col gap-3 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            void criar();
          }}
        >
          {erro && <Aviso>{erro}</Aviso>}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Rotulo htmlFor="docs-id">Nome do pacote</Rotulo>
              <Entrada id="docs-id" placeholder="stripe-node" value={id} onChange={(e) => setId(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1">
              <Rotulo htmlFor="docs-versao">Versão</Rotulo>
              <Entrada id="docs-versao" placeholder="17" value={versao} onChange={(e) => setVersao(e.target.value)} required />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="docs-faixa">Faixa compatível</Rotulo>
            <Entrada id="docs-faixa" placeholder={faixaSugerida(versao) || '>=17.0.0 <18.0.0'} value={faixa} onChange={(e) => setFaixa(e.target.value)} />
            <span className="text-[12px] text-texto-2">Vazio: {faixaSugerida(versao) || 'a mesma versão maior'}.</span>
          </div>
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="docs-deps">Nome nas dependências do projeto</Rotulo>
            <Entrada id="docs-deps" placeholder="stripe" value={dependencias} onChange={(e) => setDependencias(e.target.value)} />
            <span className="text-[12px] text-texto-2">Como aparece no package.json, pom.xml ou requirements.txt. Serve para sugerir o pacote e achar a versão do projeto.</span>
          </div>

          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="docs-licenca">Licença da documentação</Rotulo>
            <Entrada id="docs-licenca" placeholder="Ex.: CC BY 4.0, MIT, uso interno" value={licenca} onChange={(e) => setLicenca(e.target.value)} />
            <span className="text-[12px] text-texto-2">Fica no manifesto com as fontes. Se não permitir redistribuir, o pacote leva só resumos e exemplos próprios.</span>
          </div>

          <div className="flex flex-col gap-2">
            <Segmentado
              rotulo="Fonte"
              valor={tipo}
              aoMudar={setTipo}
              opcoes={[
                { valor: 'link', rotulo: 'Link' },
                { valor: 'pdf', rotulo: 'PDF' },
              ]}
            />
            {tipo === 'link' ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Link2 size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                  <Entrada aria-label="Link da documentação" placeholder="https://docs.stripe.com" value={url} onChange={(e) => setUrl(e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-texto-2">
                  Até
                  <Entrada
                    aria-label="Máximo de páginas"
                    type="number"
                    min={1}
                    max={200}
                    value={limite}
                    onChange={(e) => setLimite(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                    className="h-8 w-20"
                  />
                  páginas do site
                </label>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Botao tamanho="pequeno" onClick={() => void escolherPdf()} disabled={!ponte?.escolherPdf}>
                  <FileText strokeWidth={1.5} /> Escolher PDF
                </Botao>
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-texto-2">{pdf ?? (ponte?.escolherPdf ? 'Nenhum arquivo' : 'Disponível no app desktop')}</span>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao type="submit" variante="primaria" disabled={!pronto || enviando}>
              Criar pacote
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}

/** "Importar pasta": confere checksum, mostra autor e achados e instala como não verificado. */
export function DialogoImportarPacote({ aberto, aoFechar, aoImportar }: { aberto: boolean; aoFechar: () => void; aoImportar: (p: PacoteDocs) => void }) {
  const { cliente } = useApp();
  const [caminho, setCaminho] = useState<string | null>(null);
  const [previa, setPrevia] = useState<PreviaImportacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ponte = obterPonte();

  function fechar() {
    setCaminho(null);
    setPrevia(null);
    setErro(null);
    aoFechar();
  }

  async function escolher() {
    if (!cliente) return;
    const pasta = await ponte?.escolherPasta('Pasta do pacote (com bayeux.doc.json)');
    if (!pasta) return;
    setCaminho(pasta);
    setPrevia(null);
    setErro(null);
    try {
      setPrevia(await cliente.previaImportacao(pasta));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler essa pasta.'));
    }
  }

  async function importar() {
    if (!cliente || !caminho || !previa) return;
    setEnviando(true);
    setErro(null);
    try {
      aoImportar(await cliente.importarPacote(caminho, { confirmarAchados: previa.achados.length > 0, substituir: previa.jaInstalado }));
      fechar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível importar.'));
    } finally {
      setEnviando(false);
    }
  }

  const m = previa?.manifesto;
  const podeImportar = !!previa && previa.checksumOk && !previa.semChecksum;

  return (
    <Dialogo open={aberto} onOpenChange={(a) => !a && fechar()}>
      <ConteudoDialogo
        titulo="Importar pacote de uma pasta"
        descricao="Pacotes de outras pessoas entram como não verificados. O checksum precisa conferir com o conteúdo."
        className="w-[min(560px,calc(100vw-2rem))]"
      >
        <div className="flex flex-col gap-3 text-[13px]">
          <div className="flex items-center gap-2">
            <Botao tamanho="pequeno" onClick={() => void escolher()} disabled={!ponte}>
              <FolderOpen strokeWidth={1.5} /> Escolher pasta
            </Botao>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-texto-2">{caminho ?? 'Nenhuma pasta'}</span>
          </div>
          {erro && <Aviso>{erro}</Aviso>}
          {previa && m && (
            <section aria-label="Prévia da importação" className="flex flex-col gap-2 rounded-lg border border-borda px-3 py-2">
              <p className="text-texto">
                <span className="font-medium">
                  {m.id}@{m.versao}
                </span>{' '}
                <span className="text-texto-2">
                  · cobre {m.faixa_compativel} · {previa.arquivos.length} arquivos
                </span>
              </p>
              <p className="text-texto-2">
                Autor: {m.autor ?? 'não informado'}
                {m.licenca ? ` · licença ${m.licenca}` : ''}
              </p>
              <p className={previa.checksumOk ? 'text-texto' : 'text-status-falhou'}>
                {previa.semChecksum ? 'Sem checksum no manifesto: não dá para conferir o conteúdo.' : previa.checksumOk ? 'Checksum confere.' : 'O checksum não confere: o conteúdo foi alterado depois de empacotado.'}
              </p>
              {previa.jaInstalado && <p className="text-texto-2">Já existe um pacote com esse nome e versão: ele será substituído.</p>}
              <ListaAchados achados={previa.achados} titulo={`Trechos suspeitos (${previa.achados.length})`} />
            </section>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante={previa?.achados.length ? 'perigo' : 'primaria'} onClick={() => void importar()} disabled={!podeImportar || enviando}>
              {previa?.achados.length ? 'Li os trechos, importar' : 'Importar'}
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
