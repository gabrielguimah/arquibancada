// Decisões do VAR como a API escreve (em minúsculas) e em português: o lance a lance da partida e as
// notificações usam as mesmas. As que não estão aqui ficam como vieram.
export const VAR_DECISIONS: Record<string, string> = {
  'goal cancelled': 'Gol anulado',
  'goal disallowed - offside': 'Gol anulado: impedimento',
  'goal disallowed - handball': 'Gol anulado: mão na bola',
  'goal disallowed - foul': 'Gol anulado: falta',
  'goal confirmed': 'Gol confirmado',
  'penalty confirmed': 'Pênalti confirmado',
  'penalty cancelled': 'Pênalti cancelado',
  'card upgrade confirmed': 'Cartão modificado',
  'card upgrade': 'Cartão modificado',
  'red card cancelled': 'Vermelho cancelado',
  'card reviewed': 'Cartão revisado',
};
