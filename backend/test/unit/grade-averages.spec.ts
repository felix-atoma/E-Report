import { calculerMoyenneClasse, calculerMoyenneMatiere, calculerMoyenneBulletin, calculerBulletin } from '../../../shared/grade-averages.cjs';
import { computeMoyenneMatiere } from '../../src/modules/grades/grades.service';
import { isSecondaryLevel } from '../../src/modules/pdf/pdf.service';

describe('grade averages', () => {
  it.each(['6ème', '3eme', 'Seconde', '1ère', 'Terminale', 'Terminale S', 'Terminale série S'])('%s is recognized as secondary', (level) => {
    expect(isSecondaryLevel(level)).toBe(true);
  });

  it('calculates the class average from entered interrogations and the devoir', () => {
    expect(calculerMoyenneClasse([8, 10], 12)).toBe(10);
  });

  it('calculates the subject average from class average and composition', () => {
    expect(calculerMoyenneMatiere(10, 14)).toBe(12);
    expect(computeMoyenneMatiere([8, 10], 12, 14, 20)).toBe(12);
  });

  it('ignores missing interrogation marks and includes the devoir once', () => {
    expect(calculerMoyenneClasse([8, null, undefined, 10], 12)).toBe(10);
    expect(calculerMoyenneClasse([8, null], null)).toBe(8);
    expect(calculerMoyenneClasse([], 12)).toBe(12);
  });

  it('uses the available component when the devoir or composition is missing', () => {
    expect(computeMoyenneMatiere([8, 10], null, 14, 20)).toBe(11.5);
    expect(computeMoyenneMatiere([8, 10], 12, null, 20)).toBe(10);
    expect(computeMoyenneMatiere([], null, 14, 20)).toBe(14);
  });

  it('returns null instead of NaN or Infinity when no valid score or scale exists', () => {
    expect(calculerMoyenneClasse([], null)).toBeNull();
    expect(calculerMoyenneClasse([NaN, Infinity], null)).toBeNull();
    expect(calculerMoyenneMatiere(null, undefined)).toBeNull();
    expect(computeMoyenneMatiere([8], 10, 12, 0)).toBeNull();
  });

  it('rounds the final collège subject average to two decimals', () => {
    const average = computeMoyenneMatiere([8, 10], 11, 12, 20);
    expect(average).toBe(10.83);
  });

  it('matches collège bulletin averages, rounded points, and the weighted average for the supplied marks', () => {
    const rows = [
      { name: 'SVT', coef: 4, marks: [15, 10, 15, 8], expected: 10.67 },
      { name: 'Maths', coef: 3, marks: [16, 8, 7, 12], expected: 11.17 },
      { name: 'PCT', coef: 3, marks: [11, 12, 10, 9], expected: 10 },
      { name: 'Hist-Géo', coef: 2, marks: [13, 19, 6, 4], expected: 8.33 },
      { name: 'Anglais', coef: 2, marks: [19, 17, 17, 14], expected: 15.83 },
      { name: 'Français', coef: 2, marks: [12, 12, 15, 13], expected: 13 },
      { name: 'Philo', coef: 2, marks: [13, 9, 13, 10], expected: 10.83 },
      { name: 'EPS', coef: 1, marks: [15, 11, 10, 20], expected: 16 },
    ];
    const results = rows.map(({ coef, marks }) => calculerMoyenneBulletin(marks.slice(0, 2), marks[2], marks[3], coef));
    expect(results.map((r) => r.moyenneMatiere)).toEqual(rows.map((r) => r.expected));
    expect(results.reduce((sum, r) => sum + (r.weightedScore ?? 0), 0)).toBe(218.17);
    expect(Math.round((218.17 / 19) * 100) / 100).toBe(11.48);
  });

  it('calculates the supplied Terminale S student from raw marks', () => {
    const rows = [
      { name: 'Maths', coef: 3, marks: [16, 8, 7, 12], expected: 11.17 },
      { name: 'SVT', coef: 4, marks: [15, 10, 15, 8], expected: 10.67 },
      { name: 'PCT', coef: 3, marks: [11, 12, 10, 9], expected: 10 },
      { name: 'Hist-Géo', coef: 2, marks: [13, 19, 6, 4], expected: 8.33 },
      { name: 'Anglais', coef: 2, marks: [19, 17, 17, 14], expected: 15.83 },
      { name: 'Français', coef: 2, marks: [12, 12, 15, 13], expected: 13 },
      { name: 'Philo', coef: 2, marks: [13, 9, 13, 10], expected: 10.83 },
      { name: 'EPS', coef: 1, marks: [15, 11, 10, 20], expected: 16 },
    ];
    const results = rows.map(({ coef, marks }) => calculerMoyenneBulletin(marks.slice(0, 2), marks[2], marks[3], coef));
    expect(results.map((result) => result.moyenneMatiere)).toEqual(rows.map((row) => row.expected));
    const total = results.reduce((sum, result) => sum + (result.weightedScore ?? 0), 0);
    expect(total).toBe(218.17);
    expect(Math.round((total / 19) * 100) / 100).toBe(11.48);
  });

  it.each([
    { total: 218.29, coefficient: 19, parts: [[1, 11.29], [18, 11.5]], average: 11.49 },
    { total: 309, coefficient: 21, parts: [[1, 12], [20, 14.85]], average: 14.71 },
    { total: 286.17, coefficient: 21, parts: [[1, 10.17], [20, 13.8]], average: 13.63 },
  ])('keeps secondary weighted totals at $total / $coefficient', ({ total, coefficient, parts, average }) => {
    const result = calculerBulletin(parts.map(([coef, mark]) => ({ coefficient: coef, noteComposition: mark })));
    expect(result.totalCoefficient).toBe(coefficient);
    expect(result.totalPoints).toBe(total);
    expect(result.overallAverage).toBe(average);
  });

  it('keeps absent components out of the subject average and returns null when all marks are absent', () => {
    expect(calculerMoyenneBulletin([16, null, undefined], 8, 12, 3)).toEqual({
      moyenneClasse: 12, moyenneMatiere: 12, weightedScore: 36,
    });
    expect(calculerMoyenneBulletin([], null, null, 3)).toEqual({
      moyenneClasse: null, moyenneMatiere: null, weightedScore: null,
    });
  });

  it('uses all three entered interrogations', () => {
    expect(calculerMoyenneBulletin([12, 15, 18], 9, 16.5, 2)).toEqual({
      moyenneClasse: 13.5, moyenneMatiere: 15, weightedScore: 30,
    });
  });

  it('uses the available class average when composition is missing', () => {
    expect(calculerMoyenneBulletin([12, 18, 15], 9, null, 2)).toEqual({
      moyenneClasse: 13.5, moyenneMatiere: 13.5, weightedScore: 27,
    });
  });

  it('uses the entered interrogations when devoir is missing', () => {
    expect(calculerMoyenneBulletin([12, 18, 15], null, 16.5, 2)).toEqual({
      moyenneClasse: 15, moyenneMatiere: 15.75, weightedScore: 31.5,
    });
  });

  it('rounds half-cent boundaries upward to two decimals', () => {
    expect(calculerMoyenneBulletin([10, 10], 10, 10.25, 1).moyenneMatiere).toBe(10.13);
    expect(calculerMoyenneBulletin([10, 10], 10, 10.249, 1).moyenneMatiere).toBe(10.12);
  });
  it.each([
    { rows: [['SVT',4,[19,17,18,15]],['Maths',3,[12,6,15,12]],['PCT',3,[11,15,18,16]],['Anglais',2,[14,16,15,20]],['Philo',2,[17,12,15,13]],['ECM',2,[16,16,18,16]],['Français',2,[15,17,13,13]],['Hist-Géo',2,[17,7,12,13]],['EPS',1,[15,14,20,15]]], expected: [16.5,11.5,15.33,17.5,13.83,16.33,14,12.5,15.67], total: 310.48, average: 14.78 },
    { rows: [['Philo',4,[11,13,14,16]],['Français',3,[14,17,17,15]],['Anglais',3,[20,20,17,19]],['Hist-Géo',3,[15,15,11,5]],['Allemand',2,[7,9,5,12]],['EPS',1,[12,10,10,19]],['Maths',1,[3,3,6,5]],['PCT',1,[6,7,10,9]],['SVT',1,[16,14,9,9]]], expected: [14.33,15.5,19,9.33,9.5,14.83,4.5,8.33,11], total: 246.47, average: 12.97 },
  ])('checks provided totals and consistency identities', ({ rows, expected, total, average }) => {
    const result = calculerBulletin((rows as any[]).map((row) => ({ subject: row[0], coefficient: row[1], noteInterro1: row[2][0], noteInterro2: row[2][1], noteDevoir: row[2][2], noteComposition: row[2][3] })));
    expect(result.subjects.map((s) => s.moyenneMatiere)).toEqual(expected);
    expect(result.totalPoints).toBe(total);
    expect(result.overallAverage).toBe(average);
    result.subjects.forEach((s) => { if (s.moyenneMatiere !== null) expect(s.weightedScore).toBe(Math.round(s.moyenneMatiere * s.coefficient * 100) / 100); });
    expect(Math.round(result.subjects.reduce((sum, s) => sum + (s.weightedScore ?? 0), 0) * 100) / 100).toBe(result.totalPoints);
    expect(result.overallAverage).toBe(Math.round((result.totalPoints / result.totalCoefficient) * 100) / 100);
  });
});
