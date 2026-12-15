/**
 * Fonemas da voz do Bay (D-020) numa thread à parte: o `piper_phonemize` (espeak-ng em WebAssembly,
 * Emscripten) mexe em globais e em `process`, e pode encerrar o processo num erro. Aqui ele encerra só esta
 * thread. Recebe `{ id, texto, voz }` e devolve `{ id, ids }` (os ids de fonema da Piper) ou `{ id, erro }`.
 */
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

interface ModuloPhonemize {
  callMain(args: string[]): void;
}
type Criar = (opcoes: { print: (linha: string) => void; printErr: (linha: string) => void; locateFile: (f: string) => string }) => Promise<ModuloPhonemize>;

const dir = (workerData as { dir: string }).dir;
// Caminho fixo, dentro da pasta baixada e conferida por hash; nunca vem do usuário.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const criar = require(join(dir, 'piper_phonemize.js')) as Criar;

parentPort!.on('message', (m: { id: number; texto: string; voz: string }) => {
  let respondeu = false;
  const responder = (r: { ids?: number[]; erro?: string }) => {
    if (respondeu) return;
    respondeu = true;
    parentPort!.postMessage({ id: m.id, ...r });
  };
  // Um módulo por pedido, como a Piper web: o espeak guarda estado entre chamadas.
  criar({
    print: (linha) => {
      try {
        responder({ ids: (JSON.parse(linha) as { phoneme_ids: number[] }).phoneme_ids });
      } catch {
        responder({ erro: 'Resposta inesperada do espeak-ng.' });
      }
    },
    printErr: () => undefined,
    locateFile: (f) => join(dir, f),
  })
    .then((mod) => {
      mod.callMain(['-l', m.voz, '--input', JSON.stringify([{ text: m.texto }]), '--espeak_data', '/espeak-ng-data']);
      // Texto sem nada para falar: o espeak não imprime.
      setTimeout(() => responder({ ids: [] }), 2000);
    })
    .catch((e: Error) => responder({ erro: e.message }));
});
