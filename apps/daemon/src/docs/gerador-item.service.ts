import type { GerarItemBiblioteca, ItemGerado } from '@bayeux/core';
import { coletarLink, extrairPdf, lerItem, promptItem, verificarInjecao, verificarTexto, type Pagina } from '@bayeux/docs';
import type { AIProvider, UsoModelo } from '@bayeux/providers';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { lstat, readFile } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { PROVEDOR } from '../agentes/provedor';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { ContasService } from '../contas/contas.service';
import { UsoService } from '../uso/uso.service';

/** Modelo médio, como o pesquisador dos pacotes de docs. */
const MODELO_ITEM = 'sonnet';

/**
 * Criar item da biblioteca com IA (ajuste da v0.9): coleta a fonte com as mesmas proteções do
 * pesquisador (SSRF, robots, limite de páginas), passa no filtro de injeção, pede o item ao modelo
 * sem ferramentas e devolve o rascunho para o usuário revisar. Nada é gravado aqui.
 */
@Injectable()
export class GeradorItemService {
  constructor(
    @Inject(PROVEDOR) private readonly provedor: AIProvider,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly contas: ContasService,
    private readonly uso: UsoService,
  ) {}

  async gerar(corpo: GerarItemBiblioteca): Promise<ItemGerado> {
    const { paginas, origem } = await this.coletar(corpo);
    if (!paginas.length || !paginas.some((p) => p.texto.trim())) throw new BadRequestException({ mensagem: 'A fonte não tem texto para ler.' });
    const achadosFonte = verificarInjecao(paginas.map((p) => ({ caminho: p.url, conteudo: p.texto })));

    const contaId = this.contas.resolver(corpo.contaId ?? null, null, null);
    const ambiente = await this.contas.ambiente(contaId);
    const r = await this.provedor.resumir({ ...promptItem(corpo.tipo, corpo.pedido, origem, paginas), modelo: MODELO_ITEM, cwd: this.opcoes.dirBase, ambiente });
    const uso: UsoModelo[] = r.uso?.length
      ? r.uso
      : [{ modelo: MODELO_ITEM, tokensEntrada: 0, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: r.usd, estimado: true }];
    this.uso.registrarAvulso({ contaId }, 'item-biblioteca', uso);

    let item: ReturnType<typeof lerItem>;
    try {
      item = lerItem(r.texto);
    } catch (erro) {
      throw new BadRequestException({ mensagem: (erro as Error).message });
    }
    return {
      tipo: corpo.tipo,
      ...item,
      origem,
      paginas: paginas.length,
      achadosFonte,
      achados: verificarTexto('item', item.conteudo),
      custoUsd: r.usd,
    };
  }

  private async coletar(corpo: GerarItemBiblioteca): Promise<{ paginas: Pagina[]; origem: string }> {
    const { fonte } = corpo;
    if (fonte.tipo === 'texto') return { paginas: [{ url: 'texto colado', titulo: 'Texto colado', texto: fonte.texto }], origem: 'texto colado' };
    if (fonte.tipo === 'link') {
      try {
        const r = await coletarLink(fonte.url, { limitePaginas: corpo.limitePaginas, permitirRedeLocal: this.opcoes.permitirRedeLocal ?? false });
        return { paginas: r.paginas, origem: fonte.url };
      } catch (erro) {
        throw new BadRequestException({ mensagem: `Não foi possível ler o link: ${(erro as Error).message}` });
      }
    }
    if (!isAbsolute(fonte.caminho) || !/\.pdf$/i.test(fonte.caminho)) throw new BadRequestException({ mensagem: 'Escolha um arquivo PDF.' });
    const info = await lstat(fonte.caminho).catch(() => null);
    if (!info || !info.isFile() || info.isSymbolicLink()) throw new BadRequestException({ mensagem: 'O PDF não existe ou é um link simbólico.' });
    return { paginas: await extrairPdf(await readFile(fonte.caminho), basename(fonte.caminho)), origem: basename(fonte.caminho) };
  }
}
