'use client';

import type { AnexoBay, CampoBay as DadosCampo, ConversaBay, MensagemBay } from '@bayeux/core';
import { FileText, Folder, Send } from 'lucide-react';
import { useId, useState } from 'react';
import { obterPonte, type PonteBayeux } from '@/api/ponte';
import { Botao } from '@/componentes/ui/botao';

/** Texto da mensagem que acompanha o anexo (o valor vai só no anexo, conferido pelo daemon). */
const TEXTO_DO_CAMPO: Record<DadosCampo['tipo'], string> = {
  link: '(link colado)',
  pasta: '(pasta escolhida)',
  arquivo: '(arquivo escolhido)',
};

type Enviar = (texto: string, anexo: AnexoBay) => Promise<boolean>;

/**
 * O campo aparece só na última mensagem da conversa, se ela é do Bay (ou o erro de um valor recusado, que
 * traz o mesmo campo para corrigir): depois de enviado, some.
 */
export function campoDaMensagem(conversa: Pick<ConversaBay, 'mensagens'>, i: number): DadosCampo | null {
  const m = conversa.mensagens[i];
  return m && i === conversa.mensagens.length - 1 && m.papel !== 'usuario' ? m.campo : null;
}

/** Texto da bolha: o link, a pasta ou o arquivo enviado pelo campo, no lugar de "(link colado)". */
export function textoDaBolha(m: Pick<MensagemBay, 'texto' | 'anexo'>): string {
  return m.anexo?.valor ?? m.texto;
}

/** Seletor nativo do app para o tipo, se houver (pasta e arquivo no Electron). */
function seletor(tipo: DadosCampo['tipo'], ponte: PonteBayeux | null): ((titulo?: string) => Promise<string | null>) | null {
  if (!ponte || tipo === 'link') return null;
  return tipo === 'pasta' ? ponte.escolherPasta.bind(ponte) : (ponte.escolherArquivo?.bind(ponte) ?? null);
}

/**
 * Envia o que o usuário preencheu: com `valor` nulo, abre o seletor do app. Devolve `false` se nada foi
 * enviado (cancelou, vazio ou o daemon recusou).
 */
export async function enviarCampo(campo: DadosCampo, valor: string | null, ponte: PonteBayeux | null, enviar: Enviar): Promise<boolean> {
  const escolher = seletor(campo.tipo, ponte);
  const v = (valor ?? (escolher ? await escolher(campo.rotulo) : null))?.trim();
  if (!v) return false;
  return enviar(TEXTO_DO_CAMPO[campo.tipo], { tipo: campo.tipo, valor: v });
}

/**
 * Campo que o Bay pede no chat (v0.15): link numa caixa de texto com "Enviar"; pasta e arquivo pelo
 * seletor do app ("Escolher…"). Fora do Electron, tudo vira caixa de texto. Nunca senha nem token.
 */
export function CampoBay({
  campo,
  enviar,
  desabilitado,
  ponte = obterPonte(),
}: {
  campo: DadosCampo;
  enviar: Enviar;
  desabilitado: boolean;
  ponte?: PonteBayeux | null;
}) {
  const [valor, setValor] = useState('');
  const [enviado, setEnviado] = useState(false);
  const id = useId();
  const idRotulo = useId();
  if (enviado) return null;
  const escolher = seletor(campo.tipo, ponte);

  async function mandar(v: string | null) {
    setEnviado(true);
    if (!(await enviarCampo(campo, v, ponte, enviar))) setEnviado(false);
  }

  if (escolher) {
    const Icone = campo.tipo === 'pasta' ? Folder : FileText;
    return (
      <div className="flex flex-col gap-1 self-stretch">
        <span id={idRotulo} className="text-[12px] text-texto-2">
          {campo.rotulo}
        </span>
        <Botao
          tamanho="pequeno"
          variante="secundaria"
          className="self-start"
          aria-describedby={idRotulo}
          disabled={desabilitado}
          onClick={() => void mandar(null)}
        >
          <Icone size={14} strokeWidth={1.5} /> Escolher…
        </Botao>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-1 self-stretch"
      onSubmit={(e) => {
        e.preventDefault();
        if (valor.trim()) void mandar(valor);
      }}
    >
      <label htmlFor={id} className="text-[12px] text-texto-2">
        {campo.rotulo}
      </label>
      <div className="flex gap-1.5">
        <input
          id={id}
          value={valor}
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          placeholder={campo.tipo === 'link' ? 'https://…' : campo.tipo === 'pasta' ? '/caminho/da/pasta' : '/caminho/do/arquivo'}
          onChange={(e) => setValor(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-borda bg-fundo px-2 text-texto placeholder:text-texto-2 focus-visible:outline-2 focus-visible:outline-primaria"
        />
        <Botao tamanho="pequeno" variante="primaria" type="submit" disabled={desabilitado || !valor.trim()}>
          <Send size={14} strokeWidth={1.5} /> Enviar
        </Botao>
      </div>
    </form>
  );
}
