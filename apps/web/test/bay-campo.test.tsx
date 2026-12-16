import type { CampoBay as DadosCampo, ConversaBay, MensagemBay } from '@bayeux/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PonteBayeux } from '@/api/ponte';
import { CampoBay, campoDaMensagem, enviarCampo, textoDaBolha } from '@/bay/CampoBay';

const campo = (tipo: DadosCampo['tipo']): DadosCampo => ({ tipo, para: 'importar_issues', rotulo: 'Link do board' });
const ponte = (pasta: string | null = '/Users/x/app', arquivo: string | null = '/Users/x/notas.md') =>
  ({
    conexao: vi.fn(),
    novaJanela: vi.fn(),
    escolherPasta: vi.fn(async () => pasta),
    escolherArquivo: vi.fn(async () => arquivo),
  }) as unknown as PonteBayeux & { escolherPasta: ReturnType<typeof vi.fn>; escolherArquivo: ReturnType<typeof vi.fn> };

describe('CampoBay: envio', () => {
  it('o de link envia o texto fixo e o anexo com o valor colado', async () => {
    const enviar = vi.fn(async () => true);
    expect(await enviarCampo(campo('link'), '  https://github.com/orgs/o/projects/1  ', null, enviar)).toBe(true);
    expect(enviar).toHaveBeenCalledWith('(link colado)', { tipo: 'link', valor: 'https://github.com/orgs/o/projects/1' });
  });

  it('o de pasta chama o seletor de pasta do app e envia a pasta escolhida', async () => {
    const p = ponte();
    const enviar = vi.fn(async () => true);
    expect(await enviarCampo(campo('pasta'), null, p, enviar)).toBe(true);
    expect(p.escolherPasta).toHaveBeenCalledWith('Link do board');
    expect(enviar).toHaveBeenCalledWith('(pasta escolhida)', { tipo: 'pasta', valor: '/Users/x/app' });
  });

  it('o de arquivo chama o seletor de arquivo; cancelar não envia nada', async () => {
    const p = ponte('/x', null);
    const enviar = vi.fn(async () => true);
    expect(await enviarCampo(campo('arquivo'), null, p, enviar)).toBe(false);
    expect(p.escolherArquivo).toHaveBeenCalled();
    expect(enviar).not.toHaveBeenCalled();
  });

  it('valor vazio não envia', async () => {
    const enviar = vi.fn(async () => true);
    expect(await enviarCampo(campo('link'), '   ', null, enviar)).toBe(false);
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('CampoBay: tela', () => {
  it('link: caixa de texto com Enviar', () => {
    const html = renderToStaticMarkup(<CampoBay campo={campo('link')} enviar={async () => true} desabilitado={false} ponte={ponte()} />);
    expect(html).toContain('<input');
    expect(html).toContain('Enviar');
    expect(html).toContain('Link do board');
  });

  it('pasta no app: botão Escolher…, sem caixa de texto', () => {
    const html = renderToStaticMarkup(<CampoBay campo={campo('pasta')} enviar={async () => true} desabilitado={false} ponte={ponte()} />);
    expect(html).toContain('Escolher…');
    expect(html).not.toContain('<input');
    // O botão é descrito pelo rótulo do campo.
    const id = /<span id="([^"]+)"[^>]*>Link do board<\/span>/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`aria-describedby="${id}"`);
  });

  it('pasta fora do Electron (sem a ponte): caixa de texto', () => {
    const html = renderToStaticMarkup(<CampoBay campo={campo('pasta')} enviar={async () => true} desabilitado={false} ponte={null} />);
    expect(html).toContain('<input');
    expect(html).not.toContain('Escolher…');
  });
});

describe('CampoBay: só na última mensagem do Bay, e some depois de enviado', () => {
  const msg = (papel: MensagemBay['papel'], c: DadosCampo | null): MensagemBay => ({
    papel,
    texto: 'x',
    acoes: [],
    pergunta: [],
    porVoz: false,
    campo: c,
    aviso: null,
    em: '2026-12-16T12:00:00.000Z',
  });
  const conversa = (mensagens: MensagemBay[]) => ({ mensagens }) as Pick<ConversaBay, 'mensagens'>;

  it('aparece na última mensagem do Bay com campo', () => {
    const c = conversa([msg('usuario', null), msg('bay', campo('link'))]);
    expect(campoDaMensagem(c, 1)).toEqual(campo('link'));
  });

  it('some quando a mensagem do usuário chega (enviado) e não aparece em mensagens antigas', () => {
    const c = conversa([msg('bay', campo('link')), msg('usuario', null)]);
    expect(campoDaMensagem(c, 0)).toBeNull();
    expect(campoDaMensagem(c, 1)).toBeNull();
  });

  it('depois de um valor recusado, o erro traz o campo de volta', () => {
    const c = conversa([msg('bay', campo('pasta')), msg('usuario', null), msg('erro', campo('pasta'))]);
    expect(campoDaMensagem(c, 2)).toEqual(campo('pasta'));
    expect(campoDaMensagem(c, 0)).toBeNull();
  });
});

describe('bolha do usuário', () => {
  it('mostra o valor enviado pelo campo no lugar do texto fixo', () => {
    expect(textoDaBolha({ texto: '(link colado)', anexo: { tipo: 'link', valor: 'https://github.com/o/r' } })).toBe('https://github.com/o/r');
    expect(textoDaBolha({ texto: 'oi' })).toBe('oi');
  });
});
