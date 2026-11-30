// As imagens (escudos e fotos) vêm do servidor de mídia da API, que às vezes derruba a conexão quando
// a página pede dezenas de imagens de uma vez (num teste com 80 fotos em paralelo, 2 nem responderam).
// A imagem que falha fica vazia (escudo) ou vira a silhueta (foto) para sempre. Antes disso, tenta de
// novo com o mesmo endereço (o servidor recusa endereço com parâmetro, então não dá para "furar" o cache).

/** Espera antes de cada nova tentativa. */
const RETRY_DELAYS_MS = [1_500, 5_000];

const tries = new WeakMap<HTMLImageElement, { src: string; count: number }>();

/**
 * Agenda mais uma tentativa da imagem que falhou. `false` quando as tentativas acabaram (quem chamou
 * mostra o substituto, se tiver um).
 */
export function retryImage(img: HTMLImageElement): boolean {
  const src = img.getAttribute('src');
  if (!src) return false;
  const previous = tries.get(img);
  const count = previous?.src === src ? previous.count : 0;
  if (count >= RETRY_DELAYS_MS.length) return false;
  tries.set(img, { src, count: count + 1 });
  setTimeout(() => {
    // Já trocou de imagem (outro jogador na mesma linha): nada a fazer.
    if (img.getAttribute('src') !== src) return;
    // Tirar e pôr o mesmo endereço faz o navegador buscar de novo.
    img.removeAttribute('src');
    img.setAttribute('src', src);
  }, RETRY_DELAYS_MS[count]);
  return true;
}
