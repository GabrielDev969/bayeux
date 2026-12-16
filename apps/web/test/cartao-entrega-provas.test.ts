import { describe, expect, it, vi } from 'vitest';
import { textoDaProva, urlBlobDaProva } from '../src/chat/provas';

describe('provas do cartão de entrega', () => {
  it('decodifica a saída de testes em UTF-8', () => {
    const base64 = Buffer.from('✓ 12 testes passaram\n', 'utf8').toString('base64');
    expect(textoDaProva(base64)).toBe('✓ 12 testes passaram\n');
  });

  it('o vídeo vira um blob: (a CSP do desktop não aceita data: em media-src)', async () => {
    const criar = vi.fn((_: Blob) => 'blob:http://app/abc');
    vi.stubGlobal('URL', { createObjectURL: criar, revokeObjectURL: vi.fn() });
    const url = urlBlobDaProva(Buffer.from([0, 1, 2, 3]).toString('base64'), 'video/mp4');
    expect(url.startsWith('blob:')).toBe(true);
    const blob = criar.mock.calls[0]![0];
    expect(blob.type).toBe('video/mp4');
    expect(blob.size).toBe(4);
    vi.unstubAllGlobals();
  });
});
