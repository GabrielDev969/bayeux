'use client';

import { descreverRegra, type ItemEscolha, type Pergunta, type RespostaPergunta } from '@bayeux/core';
import { Check, CircleHelp, GitBranch, ListChecks, PackageCheck, ShieldQuestion, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada } from '@/componentes/ui/campo';
import { cn } from '@/lib/utils';
import { Entrega } from './CartaoEntrega';
import { CartaoGithub } from './CartaoGithub';

export type Responder = (resposta: RespostaPergunta) => Promise<void>;

function Resumo({ pergunta }: { pergunta: Pergunta }) {
  const r = pergunta.resposta;
  if (!r) return null;
  let texto: string;
  if (r.tipo === 'permissao' && pergunta.conteudo.tipo === 'entrega') {
    texto = r.decisao === 'negar' ? `Ajustes pedidos${r.motivo ? `: ${r.motivo}` : ''}` : 'Entrega aprovada';
  } else if (r.tipo === 'permissao' && pergunta.conteudo.tipo === 'github') {
    texto = r.decisao === 'negar' ? 'Negado: nada foi enviado ao GitHub' : 'Permitido: enviado ao GitHub';
  } else if (r.tipo === 'permissao' && pergunta.conteudo.tipo === 'plano') {
    texto = r.decisao === 'negar' ? `Continuar planejando${r.motivo ? `: ${r.motivo}` : ''}` : 'Plano aprovado';
  } else if (r.tipo === 'permissao') {
    texto =
      r.decisao === 'negar' ? `Negado${r.motivo ? `: ${r.motivo}` : ''}` : r.decisao === 'permitir-sempre' ? 'Permitido sempre nesta tarefa' : 'Permitido';
  } else if (r.tipo === 'escolha') {
    texto = Object.values(r.respostas).join(' · ');
  } else {
    texto = r.texto;
  }
  return (
    <p className="flex items-start gap-1.5 text-[12px] text-texto-2">
      {r.tipo === 'permissao' && r.decisao === 'negar' ? (
        <X size={14} strokeWidth={1.5} className="mt-px shrink-0" />
      ) : (
        <Check size={14} strokeWidth={1.5} className="mt-px shrink-0" />
      )}
      <span className="min-w-0 break-words">Você respondeu: {texto}</span>
    </p>
  );
}

function Permissao({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [motivo, setMotivo] = useState('');
  const [negando, setNegando] = useState(false);
  if (c.tipo !== 'permissao') return null;
  return (
    <>
      <p className="text-[13px] text-texto">
        O agente quer usar <strong className="font-medium">{c.ferramenta}</strong>:
      </p>
      <pre className="overflow-x-auto rounded-md bg-superficie-2 px-2 py-1.5 font-mono text-[12px] whitespace-pre-wrap break-all text-texto">{c.resumo}</pre>
      {c.motivo && <p className="text-[12px] text-texto-2">{c.motivo}</p>}
      {aberta &&
        (negando ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void responder({ tipo: 'permissao', decisao: 'negar', motivo: motivo.trim() });
            }}
          >
            <Entrada
              autoFocus
              aria-label="Motivo (opcional)"
              placeholder="Motivo para o agente (opcional)"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="h-8 text-[13px]"
            />
            <div className="flex gap-2">
              <Botao type="submit" tamanho="pequeno" variante="perigo">
                Negar
              </Botao>
              <Botao tamanho="pequeno" variante="fantasma" onClick={() => setNegando(false)}>
                Voltar
              </Botao>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex gap-2">
              <Botao
                tamanho="pequeno"
                variante="primaria"
                className="flex-1"
                onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir', motivo: '' })}
              >
                Permitir
              </Botao>
              <Botao tamanho="pequeno" className="flex-1" onClick={() => setNegando(true)}>
                Negar
              </Botao>
            </div>
            {c.podeLembrar && c.regra && (
              <Botao
                tamanho="pequeno"
                variante="fantasma"
                title={`Não pergunta de novo nesta tarefa para: ${descreverRegra(c.regra)}`}
                onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' })}
              >
                Permitir sempre nesta tarefa
              </Botao>
            )}
          </div>
        ))}
      {aberta && c.podeLembrar && c.regra && (
        <p className="line-clamp-2 text-[11px] break-all text-texto-2">
          “Sempre” vale para <code className="font-mono">{descreverRegra(c.regra)}</code>.
        </p>
      )}
    </>
  );
}

const SEM_LINKS_NEM_IMAGENS = {
  a: ({ children }: { children?: ReactNode }) => <span className="underline">{children}</span>,
  img: ({ alt }: { alt?: string }) => <span>[imagem{alt ? `: ${alt}` : ''}]</span>,
};

function Plano({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [ajustando, setAjustando] = useState(false);
  const [ajuste, setAjuste] = useState('');
  if (c.tipo !== 'plano') return null;
  return (
    <>
      <div className="nota-markdown max-h-72 overflow-y-auto rounded-md bg-superficie-2 px-2.5 py-1.5 text-[13px] break-words text-texto">
        <Markdown urlTransform={() => ''} components={SEM_LINKS_NEM_IMAGENS}>
          {c.plano || '(plano vazio)'}
        </Markdown>
      </div>
      {aberta &&
        (ajustando ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void responder({ tipo: 'permissao', decisao: 'negar', motivo: ajuste.trim() });
            }}
          >
            <AreaTexto
              autoFocus
              aria-label="O que ajustar no plano"
              placeholder="O que ajustar no plano (opcional)"
              rows={2}
              value={ajuste}
              onChange={(e) => setAjuste(e.target.value)}
              className="text-[13px]"
            />
            <div className="flex gap-2">
              <Botao type="submit" tamanho="pequeno">
                Continuar planejando
              </Botao>
              <Botao tamanho="pequeno" variante="fantasma" onClick={() => setAjustando(false)}>
                Voltar
              </Botao>
            </div>
          </form>
        ) : (
          <>
            <div className="flex gap-2">
              <Botao
                tamanho="pequeno"
                variante="primaria"
                className="flex-1"
                onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir', motivo: '' })}
              >
                Aprovar e executar
              </Botao>
              <Botao tamanho="pequeno" className="flex-1" onClick={() => setAjustando(true)}>
                Ajustar
              </Botao>
            </div>
            <p className="text-[11px] text-texto-2">Aprovar passa o agente para “Aceitar edições”.</p>
          </>
        ))}
    </>
  );
}

function ItemDeEscolha({ item, valor, aoMudar }: { item: ItemEscolha; valor: string[]; aoMudar: (v: string[]) => void }) {
  const nome = useId();
  const [outra, setOutra] = useState('');
  const alternar = (rotulo: string) => {
    if (!item.multipla) return aoMudar([rotulo]);
    aoMudar(valor.includes(rotulo) ? valor.filter((v) => v !== rotulo) : [...valor, rotulo]);
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-[13px] text-texto">
        {item.titulo && <span className="mr-1.5 rounded bg-superficie-2 px-1.5 py-0.5 text-[11px] text-texto-2">{item.titulo}</span>}
        {item.pergunta}
      </legend>
      {item.opcoes.map((o) => (
        <label key={o.rotulo} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 text-[13px] hover:bg-superficie-2">
          <input
            type={item.multipla ? 'checkbox' : 'radio'}
            name={nome}
            checked={valor.includes(o.rotulo)}
            onChange={() => alternar(o.rotulo)}
            className="mt-1 accent-[var(--primaria)]"
          />
          <span>
            <span className="text-texto">{o.rotulo}</span>
            {o.descricao && <span className="block text-[12px] text-texto-2">{o.descricao}</span>}
          </span>
        </label>
      ))}
      <Entrada
        aria-label={`Outra resposta para: ${item.pergunta}`}
        placeholder="Outra resposta…"
        value={outra}
        onChange={(e) => {
          setOutra(e.target.value);
          aoMudar(e.target.value.trim() ? [e.target.value.trim()] : []);
        }}
        className="h-8 text-[13px]"
      />
    </fieldset>
  );
}

function Escolha({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [valores, setValores] = useState<Record<string, string[]>>({});
  if (c.tipo !== 'escolha') return null;
  if (!aberta) {
    return (
      <ul className="flex flex-col gap-0.5 text-[13px] text-texto">
        {c.itens.map((i) => (
          <li key={i.pergunta}>{i.pergunta}</li>
        ))}
      </ul>
    );
  }
  const completo = c.itens.every((i) => (valores[i.pergunta] ?? []).length > 0);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!completo) return;
        const respostas = Object.fromEntries(c.itens.map((i) => [i.pergunta, (valores[i.pergunta] ?? []).join(', ')]));
        void responder({ tipo: 'escolha', respostas });
      }}
    >
      {c.itens.map((item) => (
        <ItemDeEscolha
          key={item.pergunta}
          item={item}
          valor={valores[item.pergunta] ?? []}
          aoMudar={(v) => setValores((atual) => ({ ...atual, [item.pergunta]: v }))}
        />
      ))}
      <div>
        <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={!completo}>
          Responder
        </Botao>
      </div>
    </form>
  );
}

function Ajuda({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [texto, setTexto] = useState('');
  const [marcadas, setMarcadas] = useState<string[]>([]);
  if (c.tipo !== 'ajuda') return null;
  if (c.opcoes.length > 0) {
    const item: ItemEscolha = { pergunta: c.texto, titulo: '', opcoes: c.opcoes, multipla: c.multipla };
    if (!aberta) return <p className="text-[13px] whitespace-pre-wrap text-texto">{c.texto}</p>;
    return (
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (marcadas.length) void responder({ tipo: 'ajuda', texto: marcadas.join(', ') });
        }}
      >
        <div className="text-[13px] whitespace-pre-wrap">
          <ItemDeEscolha item={item} valor={marcadas} aoMudar={setMarcadas} />
        </div>
        <div>
          <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={marcadas.length === 0}>
            Responder
          </Botao>
        </div>
      </form>
    );
  }
  return (
    <>
      <p className="text-[13px] whitespace-pre-wrap text-texto">{c.texto}</p>
      {aberta && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (texto.trim()) void responder({ tipo: 'ajuda', texto: texto.trim() });
          }}
        >
          <AreaTexto
            aria-label="Sua resposta"
            placeholder="Sua resposta…"
            rows={2}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && texto.trim()) {
                e.preventDefault();
                void responder({ tipo: 'ajuda', texto: texto.trim() });
              }
            }}
            className="text-[13px]"
          />
          <div>
            <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={!texto.trim()}>
              Responder
            </Botao>
          </div>
        </form>
      )}
    </>
  );
}

/** Cartão de pergunta ou pedido de permissão do agente, com a resposta pelo app. */
export function CartaoPergunta({ pergunta, projetoId, responder }: { pergunta: Pergunta; projetoId: string; responder: Responder }) {
  const [enviando, setEnviando] = useState(false);
  const aberta = pergunta.estado !== 'respondida' && !enviando;
  const pendente = pergunta.estado === 'pendente';
  const enviar: Responder = async (r) => {
    setEnviando(true);
    try {
      await responder(r);
    } finally {
      setEnviando(false);
    }
  };
  const tipo = pergunta.conteudo.tipo;
  const Icone = tipo === 'permissao' ? ShieldQuestion : tipo === 'plano' ? ListChecks : tipo === 'entrega' ? PackageCheck : tipo === 'github' ? GitBranch : CircleHelp;
  const titulo =
    tipo === 'permissao' ? 'Pedido de permissão' : tipo === 'plano' ? 'Plano do agente' : tipo === 'entrega' ? 'Entrega para revisão' : tipo === 'github' ? 'Escrita no GitHub' : 'Pergunta do agente';
  const cor = tipo === 'entrega' ? 'border-status-para-revisar bg-status-para-revisar/10' : 'border-status-aguardando bg-status-aguardando/10';
  return (
    <section
      aria-label={titulo}
      className={cn('flex flex-col gap-2 rounded-lg border p-3', pendente ? cor : 'border-borda bg-superficie')}
    >
      <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-texto">
        <Icone size={14} strokeWidth={1.5} className={pendente ? 'text-status-aguardando' : 'text-texto-2'} />
        {titulo}
        {pendente && <span className="ml-auto text-[11px] font-normal text-texto-2">Aguardando você</span>}
      </h3>
      {pergunta.conteudo.tipo === 'permissao' && <Permissao pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'escolha' && <Escolha pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'ajuda' && <Ajuda pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'plano' && <Plano pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'github' && <CartaoGithub pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'entrega' && (
        <Entrega pergunta={pergunta} projetoId={projetoId} aberta={pendente && !enviando} responder={enviar} />
      )}
      {pergunta.estado === 'expirada' && pergunta.conteudo.tipo !== 'entrega' && pergunta.conteudo.tipo !== 'github' && (
        <p className="text-[12px] text-texto-2">O agente parou antes da resposta. Responder agora retoma a conversa com ela.</p>
      )}
      <Resumo pergunta={pergunta} />
    </section>
  );
}
