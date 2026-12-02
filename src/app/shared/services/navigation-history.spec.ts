import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { NavigationHistory } from './navigation-history';

@Component({ template: '' })
class Empty {}

describe('Caminho pelo site (Voltar)', () => {
  let router: Router;
  let history: NavigationHistory;
  let title: Title;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', component: Empty },
          { path: 'times', component: Empty },
          { path: 'times/:id', component: Empty },
          { path: 'jogadores', component: Empty },
          { path: 'jogadores/:id', component: Empty },
          { path: 'partida/:id', component: Empty },
        ]),
        provideLocationMocks(),
      ],
    });
    router = TestBed.inject(Router);
    history = TestBed.inject(NavigationHistory);
    title = TestBed.inject(Title);
  });

  it('entrou direto: sem página anterior', async () => {
    await router.navigateByUrl('/times/127');
    expect(history.previous()).toBeNull();
  });

  it('a anterior é a página de onde veio, com o nome da lista ou o do título (time, jogador, partida)', async () => {
    await router.navigateByUrl('/jogadores');
    await router.navigateByUrl('/times/127');
    expect(history.previous()).toMatchObject({ url: '/jogadores', label: 'Jogadores' });
    title.setTitle('Flamengo · Arquibancada');
    await router.navigateByUrl('/jogadores/10321');
    expect(history.previous()).toMatchObject({ url: '/times/127', label: 'Flamengo' });
    // Título ainda o da rota (página não carregou): o nome genérico.
    title.setTitle('Jogador · Arquibancada');
    await router.navigateByUrl('/partida/1');
    expect(history.previous()).toMatchObject({ url: '/jogadores/10321', label: 'Jogador' });
  });

  it('o voltar do navegador desempilha: a anterior passa a ser a de antes', async () => {
    // Como no site: a navegação inicial liga o roteador ao voltar do navegador.
    router.initialNavigation();
    await new Promise((r) => setTimeout(r));
    await router.navigateByUrl('/times');
    title.setTitle('Flamengo · Arquibancada');
    await router.navigateByUrl('/times/127');
    await router.navigateByUrl('/jogadores/10321');
    expect(history.previous()?.label).toBe('Flamengo');
    TestBed.inject(Location).back();
    await new Promise((r) => setTimeout(r));
    expect(router.url).toBe('/times/127');
    expect(history.previous()).toMatchObject({ url: '/times', label: 'Times' });
  });
});
