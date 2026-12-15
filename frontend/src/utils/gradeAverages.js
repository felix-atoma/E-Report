import gradeAverages from '../../../shared/grade-averages.cjs';

const { calculerMoyenneClasse, calculerMoyenneMatiere } = gradeAverages;

const interrogationsOf = (row) => [row.noteInterro1, row.noteInterro2, row.noteInterro3, row.noteInterro4];

export function calculateClassAverage(row) {
  return calculerMoyenneClasse(interrogationsOf(row), row.noteDevoir);
}

export function calculateSubjectAverage(row, maxScore = 20) {
  if (!Number.isFinite(Number(maxScore)) || Number(maxScore) <= 0) return null;
  const classAverage = calculateClassAverage(row);
  const rawAverage = calculerMoyenneMatiere(classAverage, row.noteComposition);
  return rawAverage === null ? null : rawAverage * 20 / Number(maxScore);
}

export function calculateInterrogationAverage(row) {
  return calculerMoyenneClasse(interrogationsOf(row), null);
}
