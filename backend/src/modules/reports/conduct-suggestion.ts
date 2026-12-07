/**
 * Conduite proposée au titulaire pour un trimestre, à partir de ce que l'école a déjà enregistré :
 * absences non justifiées, retards et dossier disciplinaire de la période. Le titulaire la confirme
 * ou la modifie ; rien n'est imposé.
 *
 *   Mauvaise    : 10 retards ou 5 absences non justifiées ou plus
 *   Médiocre    : 7 à 9 retards ou 3 à 4 absences non justifiées
 *   Passable    : 5 à 6 retards ou 2 absences non justifiées
 *   Assez bien  : 3 à 4 retards ou 1 absence non justifiée
 *   Bien        : 1 à 2 retards, sans absence non justifiée
 *   Très bien   : aucun retard ni absence non justifiée
 */
export type ConductRatingValue = 'TRES_BIEN' | 'BIEN' | 'ASSEZ_BIEN' | 'PASSABLE' | 'MEDIOCRE' | 'MAUVAISE';

export interface ConductSuggestion {
  rating: ConductRatingValue;
  reason: string;
}

const CONDUCT_LEVELS: ConductRatingValue[] = [
  'TRES_BIEN', 'BIEN', 'ASSEZ_BIEN', 'PASSABLE', 'MEDIOCRE', 'MAUVAISE',
];

export function suggestConduct(input: {
  absentDays?: number | null;
  lateCount?: number | null;
  warnings?: number | null;
  discipline?: { type: string }[];
}): ConductSuggestion {
  const absent = input.absentDays ?? 0;
  const late = input.lateCount ?? 0;
  const records = input.discipline ?? [];
  const count = (t: string) => records.filter((r) => r.type === t).length;
  const serious = count('EXCLUSION') + count('SUSPENSION');
  const warningsTotal = count('WARNING') + (input.warnings ?? 0);
  const minor = count('NOTE') + count('OTHER');

  const facts: string[] = [];
  if (absent) facts.push(`${absent} j d'absence non justifiée`);
  if (late) facts.push(`${late} retard(s)`);
  if (serious) facts.push(`${serious} exclusion(s) / suspension(s)`);
  if (warningsTotal) facts.push(`${warningsTotal} avertissement(s)`);
  if (minor) facts.push(`${minor} remarque(s) disciplinaire(s)`);
  const reason = facts.length ? facts.join(' · ') : 'Rien à signaler sur la période';

  let level = 0;
  const raiseTo = (rating: ConductRatingValue) => {
    level = Math.max(level, CONDUCT_LEVELS.indexOf(rating));
  };

  if (late >= 10) raiseTo('MAUVAISE');
  else if (late >= 7) raiseTo('MEDIOCRE');
  else if (late >= 5) raiseTo('PASSABLE');
  else if (late >= 3) raiseTo('ASSEZ_BIEN');
  else if (late >= 1) raiseTo('BIEN');

  if (absent >= 5) raiseTo('MAUVAISE');
  else if (absent >= 3) raiseTo('MEDIOCRE');
  else if (absent >= 2) raiseTo('PASSABLE');
  else if (absent >= 1) raiseTo('ASSEZ_BIEN');

  if (serious > 0) raiseTo('MEDIOCRE');
  if (warningsTotal > 0) raiseTo('PASSABLE');
  if (minor > 0) raiseTo('BIEN');
  return { rating: CONDUCT_LEVELS[level], reason };
}
