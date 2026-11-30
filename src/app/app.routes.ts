import { Routes } from '@angular/router';
import { Campeonato } from './pages/campeonato/campeonato';

export const routes: Routes = [
  { path: '', component: Campeonato, title: 'Arquibancada · Brasileirão ao vivo' },
  // Carregada só ao abrir a aba, para não pesar na primeira página.
  {
    path: 'times',
    loadComponent: () => import('./pages/times/times').then((m) => m.Times),
    title: 'Times · Arquibancada',
  },
  // Página de um time (escudos e nomes dos times levam a ela). Dentro de /times: a aba Times fica marcada.
  {
    path: 'times/:id',
    loadComponent: () => import('./pages/time/time').then((m) => m.Time),
    title: 'Time · Arquibancada',
  },
  {
    path: 'jogadores',
    loadComponent: () => import('./pages/jogadores/jogadores').then((m) => m.Jogadores),
    title: 'Jogadores · Arquibancada',
  },
  // Página de um jogador (os nomes nas tabelas e quadros levam a ela). Dentro de /jogadores: a aba fica marcada.
  {
    path: 'jogadores/:id',
    loadComponent: () => import('./pages/jogador/jogador').then((m) => m.Jogador),
    title: 'Jogador · Arquibancada',
  },
  // Endereço antigo da aba de jogadores (links salvos e compartilhados).
  { path: 'estatisticas', redirectTo: 'jogadores' },
  {
    path: 'partida/:id',
    loadComponent: () => import('./pages/partida/partida').then((m) => m.Partida),
    title: 'Partida · Arquibancada',
  },
  { path: '**', redirectTo: '' },
];
