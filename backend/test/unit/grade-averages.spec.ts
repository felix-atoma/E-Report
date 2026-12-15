import { calculerMoyenneClasse, calculerMoyenneMatiere } from '../../../shared/grade-averages.cjs';
import { computeMoyenneMatiere } from '../../src/modules/grades/grades.service';

describe('grade averages', () => {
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

  it('does not round intermediate values', () => {
    const average = computeMoyenneMatiere([8, 10], 11, 12, 20);
    expect(average).toBeCloseTo(10.833333333333333, 12);
    expect(average).not.toBe(10.83);
  });
});
