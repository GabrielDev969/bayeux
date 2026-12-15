import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  ARQUIVO_MANIFESTO,
  ManifestoBayeux,
  criarManifestoInicial,
  type Stack,
} from '@bayeux/core';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { coletarContexto } from '../instrucoes/contexto';
import type { DadosDoProjeto } from './dados';

/** Lê e grava `.bayeux/bayeux.json` dentro da pasta do projeto. */
@Injectable()
export class ManifestoService {
  caminhoManifesto(dados: DadosDoProjeto): string {
    return join(dados.pasta, ARQUIVO_MANIFESTO);
  }

  /** Lê o manifesto. Devolve `null` se não existir; lança 422 se existir e for inválido. */
  async ler(dados: DadosDoProjeto): Promise<ManifestoBayeux | null> {
    let texto: string;
    try {
      texto = await readFile(this.caminhoManifesto(dados), 'utf8');
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw erro;
    }
    let json: unknown;
    try {
      json = JSON.parse(texto);
    } catch {
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${dados.relativa}/${ARQUIVO_MANIFESTO} não é um JSON válido.`,
      });
    }
    const resultado = ManifestoBayeux.safeParse(json);
    if (!resultado.success) {
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${dados.relativa}/${ARQUIVO_MANIFESTO} não segue o formato esperado.`,
        detalhes: resultado.error.issues,
      });
    }
    return resultado.data;
  }

  /** Lê sem lançar erro: manifesto ausente ou inválido viram `null`. */
  async lerSeValido(dados: DadosDoProjeto): Promise<ManifestoBayeux | null> {
    try {
      return await this.ler(dados);
    } catch {
      return null;
    }
  }

  /** Garante que a pasta tem `.bayeux/bayeux.json`; cria só se faltar, nunca sobrescreve. */
  async garantir(dados: DadosDoProjeto, nome: string, stack: Stack): Promise<ManifestoBayeux> {
    const existente = await this.ler(dados);
    if (existente) return existente;
    const manifesto = criarManifestoInicial(nome, stack);
    await this.gravar(dados, manifesto);
    return manifesto;
  }

  async gravar(dados: DadosDoProjeto, manifesto: ManifestoBayeux): Promise<void> {
    await mkdir(dados.pasta, { recursive: true });
    const destino = this.caminhoManifesto(dados);
    const temporario = `${destino}.${process.pid}.tmp`;
    await writeFile(temporario, `${JSON.stringify(manifesto, null, 2)}\n`, 'utf8');
    await rename(temporario, destino);
  }

  /**
   * Stack detectada pelos `package.json` da raiz, dos workspaces e das subpastas de 1º nível
   * (vazia se não houver nenhum). Projetos como `frontend/` + `backend/` sem pacote na raiz também contam.
   */
  async detectarStack(pasta: string): Promise<Stack> {
    return (await coletarContexto(pasta)).stack;
  }
}
