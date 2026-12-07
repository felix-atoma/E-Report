import { suggestConduct } from '../../src/modules/reports/conduct-suggestion';

describe('conduct suggestion by term', () => {
  it.each([
    [0, 0, 'TRES_BIEN'],
    [1, 0, 'BIEN'],
    [2, 0, 'BIEN'],
    [3, 0, 'ASSEZ_BIEN'],
    [4, 0, 'ASSEZ_BIEN'],
    [0, 1, 'ASSEZ_BIEN'],
    [5, 0, 'PASSABLE'],
    [6, 0, 'PASSABLE'],
    [0, 2, 'PASSABLE'],
    [7, 0, 'MEDIOCRE'],
    [9, 0, 'MEDIOCRE'],
    [0, 4, 'MEDIOCRE'],
    [10, 0, 'MAUVAISE'],
    [12, 0, 'MAUVAISE'],
    [0, 5, 'MAUVAISE'],
  ])('%s latenesses and %s unjustified absences → %s', (lateCount, absentDays, rating) => {
    expect(suggestConduct({ lateCount, absentDays }).rating).toBe(rating);
  });

  it('uses the more severe category when both attendance thresholds apply', () => {
    expect(suggestConduct({ lateCount: 1, absentDays: 3 }).rating).toBe('MEDIOCRE');
  });

  it('continues to account for disciplinary records', () => {
    expect(suggestConduct({ discipline: [{ type: 'WARNING' }] }).rating).toBe('PASSABLE');
    expect(suggestConduct({ discipline: [{ type: 'EXCLUSION' }] }).rating).toBe('MEDIOCRE');
  });
});
