import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_URL } from './api-football';
import { BUILDING_RETRY_MS, retryTransientErrors, retryWhileBuilding, shareInFlightRequests } from './retry';

describe('Nova tentativa em falha passageira', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([retryTransientErrors])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => vi.useRealTimers());

  it('limite da API (429) ou erro do Worker (502): tenta de novo e entrega a resposta que deu certo', () => {
    let body: unknown;
    http.get(`${API_URL}/fixtures?ids=1`).subscribe((b) => (body = b));
    backend.expectOne(`${API_URL}/fixtures?ids=1`).flush({}, { status: 429, statusText: 'Too Many Requests' });
    vi.advanceTimersByTime(800);
    backend.expectOne(`${API_URL}/fixtures?ids=1`).flush({}, { status: 502, statusText: 'Bad Gateway' });
    vi.advanceTimersByTime(2000);
    backend.expectOne(`${API_URL}/fixtures?ids=1`).flush({ response: [] });
    expect(body).toEqual({ response: [] });
  });

  it('erro que não passa sozinho (404) vira erro na hora, sem nova tentativa', () => {
    let status = 0;
    http.get(`${API_URL}/nada`).subscribe({ error: (e) => (status = e.status) });
    backend.expectOne(`${API_URL}/nada`).flush({}, { status: 404, statusText: 'Not Found' });
    vi.advanceTimersByTime(5000);
    backend.expectNone(`${API_URL}/nada`);
    expect(status).toBe(404);
  });
});

describe('Pedidos iguais ao mesmo tempo', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([shareInFlightRequests, retryTransientErrors])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  it('viram um só pedido ao Worker, com a mesma resposta para todos; depois de voltar, um novo pedido sai', () => {
    const got: unknown[] = [];
    http.get(`${API_URL}/players/stats`).subscribe((b) => got.push(b));
    http.get(`${API_URL}/players/stats`).subscribe((b) => got.push(b));
    backend.expectOne(`${API_URL}/players/stats`).flush({ players: [] });
    expect(got).toEqual([{ players: [] }, { players: [] }]);
    http.get(`${API_URL}/players/stats`).subscribe();
    backend.expectOne(`${API_URL}/players/stats`);
  });

  it('parâmetros diferentes são pedidos diferentes; quem desiste não cancela o pedido dos outros', () => {
    let body: unknown;
    const first = http.get(`${API_URL}/fixtures`, { params: { ids: 1 } }).subscribe();
    http.get(`${API_URL}/fixtures`, { params: { ids: 1 } }).subscribe((b) => (body = b));
    http.get(`${API_URL}/fixtures`, { params: { ids: 2 } }).subscribe();
    first.unsubscribe();
    backend.expectOne(`${API_URL}/fixtures?ids=2`).flush({});
    const shared = backend.expectOne(`${API_URL}/fixtures?ids=1`);
    expect(shared.cancelled).toBe(false);
    shared.flush({ response: [1] });
    expect(body).toEqual({ response: [1] });
  });
});

describe('Resposta sendo montada no Worker (503)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('avisa e tenta de novo a cada minuto até chegar; outro erro segue na hora', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);
    let waits = 0;
    let body: unknown;
    http.get(`${API_URL}/players/stats`).pipe(retryWhileBuilding(() => waits++)).subscribe((b) => (body = b));
    backend.expectOne(`${API_URL}/players/stats`).flush({}, { status: 503, statusText: 'Service Unavailable' });
    expect(waits).toBe(1);
    vi.advanceTimersByTime(BUILDING_RETRY_MS - 1);
    backend.expectNone(`${API_URL}/players/stats`);
    vi.advanceTimersByTime(1);
    backend.expectOne(`${API_URL}/players/stats`).flush({ players: [] });
    expect(body).toEqual({ players: [] });

    let status = 0;
    http.get(`${API_URL}/players/stats`).pipe(retryWhileBuilding(() => waits++)).subscribe({ error: (e) => (status = e.status) });
    backend.expectOne(`${API_URL}/players/stats`).flush({}, { status: 404, statusText: 'Not Found' });
    expect(status).toBe(404);
    expect(waits).toBe(1);
  });
});
