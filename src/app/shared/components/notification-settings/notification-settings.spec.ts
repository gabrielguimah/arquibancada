import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer } from '@angular/platform-browser';
import { of } from 'rxjs';
import { ApiFootball, Standing } from '../../../api/api-football';
import { NotificationPrefs } from '../../services/notification-prefs';
import { NotificationSettings } from './notification-settings';

const team = (id: number, name: string) => ({ team: { id, name, logo: '' } }) as unknown as Standing;

function render() {
  localStorage.clear();
  TestBed.configureTestingModule({
    imports: [NotificationSettings],
    providers: [
      { provide: ApiFootball, useValue: { standings: () => of([team(127, 'Flamengo'), team(121, 'Palmeiras'), team(130, 'Grêmio')]) } },
      { provide: MatDialogRef, useValue: { close: () => undefined } },
    ],
  });
  TestBed.inject(MatIconRegistry).addSvgIconLiteral('chuteira', TestBed.inject(DomSanitizer).bypassSecurityTrustHtml('<svg></svg>'));
  const fixture = TestBed.createComponent(NotificationSettings);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const click = (el: Element | undefined) => {
    (el as HTMLElement).click();
    fixture.detectChanges();
  };
  return { fixture, el, click, prefs: TestBed.inject(NotificationPrefs) };
}

describe('Tela das notificações', () => {
  it('padrão: todos os times e só gols; o exemplo mostra o aviso do gol', () => {
    const { el, prefs } = render();
    expect(prefs.filter()).toEqual({ teams: null, events: ['goal'] });
    expect(el.querySelector('.option[aria-checked="true"]')?.textContent).toContain('Todos os times');
    const on = [...el.querySelectorAll('.events .row[aria-checked="true"]')].map((r) => r.querySelector('strong')?.textContent?.trim());
    expect(on).toEqual(['Gol']);
    expect(el.querySelector('.preview strong')?.textContent).toContain('⚽');
  });

  it('escolher times: a lista em ordem alfabética, marcar um muda o filtro; atalho "Tudo" liga todos os lances', () => {
    const { el, click, prefs } = render();
    click([...el.querySelectorAll('.option')][2]);
    const chips = [...el.querySelectorAll('.teams .chip')];
    expect(chips.map((c) => c.querySelector('.name')?.textContent?.trim())).toEqual(['Flamengo', 'Grêmio', 'Palmeiras']);
    click(chips[1]);
    expect(prefs.filter().teams).toEqual([130]);
    click([...el.querySelectorAll('.preset')].find((b) => b.textContent?.trim() === 'Tudo'));
    expect(prefs.filter().events.length).toBe(8);
    expect(prefs.summary()).toBe('Todos os lances, de 1 time');
  });

  it('só o time do coração sem time escolhido: oferece escolher, e o filtro fica sem times', () => {
    const { el, click, prefs } = render();
    click([...el.querySelectorAll('.option')][1]);
    expect(prefs.filter().teams).toEqual([]);
    expect([...el.querySelectorAll('.link')].some((b) => /Escolher time do coração/.test(b.textContent ?? ''))).toBe(true);
  });
});
