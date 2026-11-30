import { HttpErrorResponse, HttpEvent, HttpInterceptorFn } from '@angular/common/http';
import { MonoTypeOperatorFunction, Observable, finalize, retry, share, throwError, timer } from 'rxjs';
import { API_URL } from './api-football';

// Pausas antes de cada nova tentativa (duas a mais, depois da primeira falha).
const RETRY_DELAYS_MS = [800, 2000];
// Falhas passageiras: sem rede/conexão caiu (0), limite por minuto da API (429), erro do Worker ou da API
// (500, 502, 504). 503 (cota do dia esgotada, ranking sendo montado) não melhora em segundos.
const TRANSIENT = new Set([0, 429, 500, 502, 504]);

/**
 * Buscas ao Worker que falham por motivo passageiro são repetidas duas vezes, com uma pausa curta, antes
 * de virar erro na tela. A API-Football às vezes recusa uma chamada (limite nos endereços compartilhados
 * da Cloudflare) e a seguinte passa: sem isto, a página mostrava "não foi possível carregar".
 */
export const retryTransientErrors: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET' || !req.url.startsWith(API_URL)) return next(req);
  return next(req).pipe(
    retry({
      count: RETRY_DELAYS_MS.length,
      delay: (err: unknown, attempt) =>
        err instanceof HttpErrorResponse && TRANSIENT.has(err.status) ? timer(RETRY_DELAYS_MS[attempt - 1]) : throwError(() => err),
    }),
  );
};

// Pedidos ao Worker em andamento, pelo endereço completo (com os parâmetros).
const inFlight = new Map<string, Observable<HttpEvent<unknown>>>();

/**
 * O mesmo pedido ao Worker feito de novo enquanto o primeiro não voltou vira um só: na página inicial, o
 * card de jogos e o acompanhamento ao vivo pediam os jogos do dia juntos; na página do time, ela e a tabela
 * do elenco pediam a tabela de jogadores (a maior resposta, ~470 kB) juntas. Depois que a resposta chega,
 * quem pedir de novo vai ao navegador (que guarda pelo tempo que o Worker mandar) como antes.
 */
export const shareInFlightRequests: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET' || !req.url.startsWith(API_URL)) return next(req);
  const key = `${req.responseType} ${req.urlWithParams}`;
  const running = inFlight.get(key);
  if (running) return running;
  const request = next(req).pipe(
    finalize(() => inFlight.delete(key)),
    share(),
  );
  inFlight.set(key, request);
  return request;
};

// Resposta que o Worker monta em segundo plano (tabela de jogadores, ranking de notas): tenta de novo neste
// intervalo enquanto ela não fica pronta.
export const BUILDING_RETRY_MS = 60_000;

/**
 * Enquanto o Worker responde 503 (resposta ainda sendo montada), avisa `onWait` (para a tela mostrar "sendo
 * montada…") e tenta de novo a cada minuto, sem limite. Outro erro segue adiante na hora.
 */
export function retryWhileBuilding<T>(onWait: () => void): MonoTypeOperatorFunction<T> {
  return retry({
    delay: (err: unknown) => {
      if (!(err instanceof HttpErrorResponse && err.status === 503)) return throwError(() => err);
      onWait();
      return timer(BUILDING_RETRY_MS);
    },
  });
}
