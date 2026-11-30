import { playerName } from './player-name';

describe('playerName', () => {
  it('inicial do primeiro nome e o sobrenome', () => {
    expect(playerName('Matheus Pereira')).toBe('M. Pereira');
    expect(playerName('Gustavo Henrique Pereira')).toBe('G. Pereira');
    expect(playerName('Ávila Santos')).toBe('Á. Santos');
  });

  it('partícula e sufixo ficam com o sobrenome', () => {
    expect(playerName('Patrick de Paula')).toBe('P. de Paula');
    expect(playerName('Francisco da Costa')).toBe('F. da Costa');
    expect(playerName('Carlos Silva Júnior')).toBe('C. Silva Júnior');
    expect(playerName('Vinícius Júnior')).toBe('V. Júnior');
  });

  it('fica como está: nome único, já abreviado, Zé e nome repetido', () => {
    for (const n of ['Pedro', 'M. Pereira', 'G. de Arrascaeta', 'L. F. de Morais Francisco', 'PH Ganso', 'JV Fonseca', 'Zé Rafael', 'Tchê Tchê']) {
      expect(playerName(n)).toBe(n);
    }
  });

  it('corrige entidades e acentos quebrados da API', () => {
    expect(playerName('A. Sant&apos;Anna')).toBe("A. Sant'Anna");
    expect(playerName('JoÃ£o Pedro Chermont')).toBe('J. Chermont');
  });

  it('nulo e vazio passam direto', () => {
    expect(playerName(null)).toBeNull();
    expect(playerName('')).toBe('');
  });
});
