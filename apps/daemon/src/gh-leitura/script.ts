import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * `gh` do Bayeux (v0.15), primeiro no PATH da sessão do agente: repassa o argv e a pasta atual ao daemon
 * (`$BAYEUX_GH_URL/agente/gh`, com o token da sessão em `$BAYEUX_GH_SESSAO`), escreve a saída e o erro e sai com o
 * código. Não tem credencial nenhuma: quem roda o gh de verdade é o daemon, e só o que é leitura. Sem `require` nem
 * `import`, roda como CommonJS ou ESM.
 */
export const SCRIPT_GH = `#!/usr/bin/env node
// gh do Bayeux: o agente só lê PRs e issues, pela conexão do Bayeux. Gerado pelo daemon; não edite.
'use strict';
const url = process.env.BAYEUX_GH_URL;
const token = process.env.BAYEUX_GH_SESSAO;
const falhar = (texto) => {
  process.stderr.write(texto + '\\n');
  process.exitCode = 1;
};
if (!url || !token) {
  falhar('O gh do agente só funciona dentro de uma sessão do Bayeux.');
} else {
  fetch(url.replace(/\\/+$/, '') + '/agente/gh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }),
  })
    .then(async (r) => {
      const corpo = await r.json().catch(() => null);
      if (r.status === 401) return falhar('A sessão do gh do Bayeux acabou (a conversa foi interrompida ou encerrada).');
      if (!r.ok || !corpo || typeof corpo.codigo !== 'number') return falhar((corpo && corpo.mensagem) || 'O Bayeux recusou o gh (' + r.status + ').');
      process.stdout.write(String(corpo.saida ?? ''));
      process.stderr.write(String(corpo.erro ?? ''));
      process.exitCode = corpo.codigo;
    })
    .catch(() => falhar('O Bayeux não respondeu: abra o app e tente de novo.'));
}
`;

/** No Windows, o `gh.cmd` chama o mesmo script com o node. */
const SCRIPT_CMD = '@node "%~dp0gh" %*\r\n';

/** Grava `<dirBase>/bin/gh` (0755) e, no Windows, `gh.cmd`. Devolve o caminho do `gh`. */
export async function instalarScriptGh(dirBase: string): Promise<string> {
  const pasta = join(dirBase, 'bin');
  await mkdir(pasta, { recursive: true });
  const bin = join(pasta, 'gh');
  await writeFile(bin, SCRIPT_GH, { mode: 0o755 });
  await chmod(bin, 0o755);
  if (process.platform === 'win32') await writeFile(join(pasta, 'gh.cmd'), SCRIPT_CMD);
  return bin;
}
