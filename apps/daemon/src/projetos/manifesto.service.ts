import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  ARQUIVO_MANIFESTO,
  ManifestoBayeux,
  PASTA_BAYEUX,
  criarManifestoInicial,
  detectarStack,
  type Stack,
} from '@bayeux/core';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Lê e grava `.bayeux/bayeux.json` dentro da pasta do projeto. */
@Injectable()
export class ManifestoService {
  caminhoManifesto(pasta: string): string {
    return join(pasta, PASTA_BAYEUX, ARQUIVO_MANIFESTO);
  }

  /** Lê o manifesto. Devolve `null` se não existir; lança 422 se existir e for inválido. */
  async ler(pasta: string): Promise<ManifestoBayeux | null> {
    let texto: string;
    try {
      texto = await readFile(this.caminhoManifesto(pasta), 'utf8');
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw erro;
    }
    let json: unknown;
    try {
      json = JSON.parse(texto);
    } catch {
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${PASTA_BAYEUX}/${ARQUIVO_MANIFESTO} não é um JSON válido.`,
      });
    }
    const resultado = ManifestoBayeux.safeParse(json);
    if (!resultado.success) {
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${PASTA_BAYEUX}/${ARQUIVO_MANIFESTO} não segue o formato esperado.`,
        detalhes: resultado.error.issues,
      });
    }
    return resultado.data;
  }

  /** Lê sem lançar erro: manifesto ausente ou inválido viram `null`. */
  async lerSeValido(pasta: string): Promise<ManifestoBayeux | null> {
    try {
      return await this.ler(pasta);
    } catch {
      return null;
    }
  }

  /** Garante que a pasta tem `.bayeux/bayeux.json`; cria só se faltar, nunca sobrescreve. */
  async garantir(pasta: string, stack: Stack): Promise<ManifestoBayeux> {
    const existente = await this.ler(pasta);
    if (existente) return existente;
    const manifesto = criarManifestoInicial(basename(pasta), stack);
    await this.gravar(pasta, manifesto);
    return manifesto;
  }

  async gravar(pasta: string, manifesto: ManifestoBayeux): Promise<void> {
    await mkdir(join(pasta, PASTA_BAYEUX), { recursive: true });
    const destino = this.caminhoManifesto(pasta);
    const temporario = `${destino}.${process.pid}.tmp`;
    await writeFile(temporario, `${JSON.stringify(manifesto, null, 2)}\n`, 'utf8');
    await rename(temporario, destino);
  }

  /** Stack detectada pelo `package.json` da pasta (vazia se não houver ou for inválido). */
  async detectarStack(pasta: string): Promise<Stack> {
    try {
      return detectarStack(JSON.parse(await readFile(join(pasta, 'package.json'), 'utf8')));
    } catch {
      return {};
    }
  }
}
