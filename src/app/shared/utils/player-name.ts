// Partículas que ficam junto do sobrenome ("P. de Paula") e sufixos que não são sobrenome sozinhos.
const PARTICLES = new Set(['de', 'da', 'do', 'dos', 'das', 'del', 'di', 'van', 'von', 'la', 'le']);
const SUFFIXES = new Set(['júnior', 'junior', 'jr', 'jr.', 'filho', 'neto', 'sobrinho']);

const ENTITIES: Record<string, string> = { '&apos;': "'", '&#39;': "'", '&quot;': '"', '&amp;': '&' };

/**
 * Nome do jogador no mesmo formato em todo o site: inicial do primeiro nome e o sobrenome, como a API já
 * manda os estrangeiros ("Matheus Pereira" vira "M. Pereira"; "Gustavo Henrique Pereira", "G. Pereira").
 * Fica como está: nome único ("Pedro"), já abreviado ("G. de Arrascaeta", "PH Ganso"), apelido com "Zé"
 * e nome repetido ("Tchê Tchê"). Corrige de passagem o que a API manda quebrado (`&apos;`, "JoÃ£o").
 */
export function playerName(name: string): string;
export function playerName(name: string | null): string | null;
export function playerName(name: string | null): string | null {
  if (!name) return name;
  const clean = fixEncoding(name.replace(/&(apos|#39|quot|amp);/g, (e) => ENTITIES[e]))
    .replace(/\s+/g, ' ')
    .trim();
  const words = clean.split(' ');
  if (words.length < 2) return clean;
  const [first] = words;
  const abbreviated = /^\p{L}\.$/u.test(first) || /^\p{Lu}{2,3}$/u.test(first);
  if (abbreviated || first === 'Zé' || words.every((w) => w === first)) return clean;

  // Sobrenome: a última palavra, com a anterior quando a última é sufixo ("Silva Júnior") e com a
  // partícula antes dele ("da Costa").
  let start = words.length - 1;
  if (start > 1 && SUFFIXES.has(words[start].toLowerCase())) start--;
  if (start > 1 && PARTICLES.has(words[start - 1].toLowerCase())) start--;
  return `${first[0].toUpperCase()}. ${words.slice(start).join(' ')}`;
}

/** Texto UTF-8 lido como Latin-1 ("JoÃ£o"): volta para "João". Se não for o caso, fica como está. */
function fixEncoding(text: string): string {
  if (!/[ÃÂ]/.test(text) || [...text].some((c) => c.charCodeAt(0) > 255)) return text;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
  } catch {
    return text;
  }
}
