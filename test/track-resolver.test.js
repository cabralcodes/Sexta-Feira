import { describe, it, expect, vi, afterEach } from 'vitest';
import { splitArtistTitle, normalize, buildVariants, extractTrackId, resolveTrackId } from '../src/track-resolver.js';

const FAKE_ID = '4uLU6hMCjMI75M1A2tKUQC'; // 22 chars (formato válido de id do Spotify)

describe('normalize', () => {
  it('minúsculas, sem acento, sem aspas, espaços colapsados', () => {
    expect(normalize('  AC/DC  —  Back   IN Black! ')).toBe('ac/dc — back in black!');
    expect(normalize('"Numb" – Linkin Park')).toBe('numb – linkin park');
  });
});

describe('splitArtistTitle', () => {
  it('separa "Artista - Título" (hífen, en-dash, em-dash)', () => {
    expect(splitArtistTitle('AC/DC - Back in Black')).toEqual({ artist: 'AC/DC', title: 'Back in Black' });
    expect(splitArtistTitle('AC/DC – Back in Black')).toEqual({ artist: 'AC/DC', title: 'Back in Black' });
    expect(splitArtistTitle('AC/DC — Back in Black')).toEqual({ artist: 'AC/DC', title: 'Back in Black' });
    expect(splitArtistTitle('Linkin Park - Numb')).toEqual({ artist: 'Linkin Park', title: 'Numb' });
  });

  it('separa "Título de Artista" / "Título do Artista" (pt-BR)', () => {
    expect(splitArtistTitle('smoke on the water do deep purple')).toEqual({ artist: 'deep purple', title: 'smoke on the water' });
    expect(splitArtistTitle('the trooper de iron maiden')).toEqual({ artist: 'iron maiden', title: 'the trooper' });
  });

  it('texto livre sem separador → null', () => {
    expect(splitArtistTitle('back in black')).toBeNull();
    expect(splitArtistTitle('números aleatórios 123')).toBeNull();
  });
});

describe('buildVariants', () => {
  it('gera artist-title + full para "Artista - Título"', () => {
    const v = buildVariants('AC/DC - Back in Black');
    expect(v.variants[0]).toMatchObject({ kind: 'artist-title', artist: 'ac/dc', title: 'back in black' });
    expect(v.variants.at(-1)).toMatchObject({ kind: 'full', full: 'ac/dc - back in black' });
  });

  it('só full para texto livre', () => {
    const v = buildVariants('back in black');
    expect(v.variants).toEqual([{ kind: 'full', full: 'back in black' }]);
  });
});

describe('extractTrackId', () => {
  it('encontra id de 22 chars em URLs do open.spotify.com', () => {
    expect(extractTrackId('<a href="https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?utm_source=x">x</a>')).toBe(FAKE_ID);
    expect(extractTrackId('https%3A%2F%2Fopen.spotify.com%2Ftrack%2F4uLU6hMCjMI75M1A2tKUQC')).toBe(FAKE_ID);
    expect(extractTrackId('nada aqui')).toBeNull();
  });
});

describe('resolveTrackId (fetch mockado)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('resolve via MusicBrainz e devolve o id', async () => {
    const mbResponse = {
      recordings: [
        {
          score: 100,
          relations: [{ url: { resource: `https://open.spotify.com/track/${FAKE_ID}` } }],
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => mbResponse, text: async () => '' })));
    const id = await resolveTrackId('AC/DC - Back in Black');
    expect(id).toBe(FAKE_ID);
  });

  it('quando o MusicBrainz falha, cai no Deezer → ISRC → MB', async () => {
    const deezerResponse = {
      data: [
        { title: 'Back in Black', artist: { name: 'AC/DC' }, isrc: 'AUSB60000001' },
      ],
    };
    const mbByIsrc = {
      recordings: [
        { relations: [{ url: { resource: `https://open.spotify.com/track/${FAKE_ID}` } }] },
      ],
    };
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      call += 1;
      if (String(url).includes('musicbrainz.org/ws/2/recording')) return { ok: false, status: 503, text: async () => '' };
      if (String(url).includes('api.deezer.com')) return { ok: true, json: async () => deezerResponse, text: async () => '' };
      if (String(url).includes('musicbrainz.org/ws/2/isrc')) return { ok: true, json: async () => mbByIsrc, text: async () => '' };
      return { ok: false, status: 404, text: async () => '' };
    }));
    const id = await resolveTrackId('acdc back in black tests');
    expect(id).toBe(FAKE_ID);
  });

  it('devolve null quando nada resolve', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })));
    const id = await resolveTrackId('xyzqwe desconhecida inexistente');
    expect(id).toBeNull();
  });
});
