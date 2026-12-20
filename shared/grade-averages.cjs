function finiteScore(value) {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  const score = Number(value);
  return Number.isFinite(score) ? score : null;
}

function calculerMoyenneClasse(interrogations, devoir) {
  const notes = (Array.isArray(interrogations) ? interrogations : [])
    .map(finiteScore)
    .filter((score) => score !== null);
  const noteDevoir = finiteScore(devoir);
  if (notes.length === 0 && noteDevoir === null) return null;
  const somme = notes.reduce((total, note) => total + note, 0) + (noteDevoir ?? 0);
  const nombre = notes.length + (noteDevoir === null ? 0 : 1);
  return nombre > 0 ? somme / nombre : null;
}

function calculerMoyenneMatiere(moyenneClasse, composition) {
  const notes = [finiteScore(moyenneClasse), finiteScore(composition)].filter((score) => score !== null);
  if (notes.length === 0) return null;
  return notes.reduce((total, note) => total + note, 0) / notes.length;
}

function arrondir2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function calculerMoyenneBulletin(interrogations, devoir, composition, coefficient = 1, maxScore = 20) {
  const moyenneClasse = calculerMoyenneClasse(interrogations, devoir);
  const moyenneBrute = calculerMoyenneMatiere(moyenneClasse, composition);
  if (moyenneBrute === null || !Number.isFinite(maxScore) || maxScore <= 0) {
    return { moyenneClasse, moyenneMatiere: null, weightedScore: null };
  }
  // Secondary report cards use raw marks on /20. Keep every intermediate exact;
  // only round the final subject average, then its points.
  const moyenneMatiere = arrondir2(moyenneBrute * 20 / maxScore);
  return { moyenneClasse, moyenneMatiere, weightedScore: arrondir2(moyenneMatiere * coefficient) };
}

function calculerBulletin(grades) {
  const subjects = (Array.isArray(grades) ? grades : []).map((grade) => {
    const coefficient = finiteScore(grade.coefficient) ?? 1;
    const result = calculerMoyenneBulletin(
      [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4],
      grade.noteDevoir, grade.noteComposition, coefficient, 20,
    );
    return { ...result, coefficient };
  });
  const usable = subjects.filter((subject) => subject.moyenneMatiere !== null);
  const totalPoints = arrondir2(usable.reduce((sum, subject) => sum + subject.weightedScore, 0));
  const totalCoefficient = usable.reduce((sum, subject) => sum + subject.coefficient, 0);
  return {
    subjects,
    totalPoints,
    totalCoefficient,
    overallAverage: totalCoefficient > 0 ? arrondir2(totalPoints / totalCoefficient) : null,
  };
}

// Primary report cards keep subject marks normalized to /20, then convert them
// back to each subject's configured scale for points and the /10 general mark.
function calculerBulletinPrimaire(grades) {
  const subjects = (Array.isArray(grades) ? grades : []).map((grade) => {
    const coefficient = finiteScore(grade.coefficient) ?? 1;
    const maxScore = finiteScore(grade.maxScore) ?? 20;
    const raw = calculerMoyenneBulletin(
      [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4],
      grade.noteDevoir, grade.noteComposition, coefficient, maxScore,
    );
    const english = grade.english === true;
    const points = raw.moyenneMatiere === null || english ? null : arrondir2(raw.moyenneMatiere * maxScore / 20);
    return { ...raw, coefficient, maxScore, points, moyenneMatiere: raw.moyenneMatiere };
  });
  const usable = subjects.filter((subject) => subject.points !== null);
  const totalPoints = arrondir2(usable.reduce((sum, subject) => sum + subject.points, 0));
  const totalCoefficient = usable.reduce((sum, subject) => sum + subject.coefficient, 0);
  return {
    subjects, totalPoints, totalCoefficient,
    overallAverage: totalCoefficient > 0 ? Math.floor((totalPoints / totalCoefficient) * 100) / 100 : null,
  };
}

function classStatistics(students) {
  const usable = (Array.isArray(students) ? students : []).filter((student) => student.average != null);
  const values = usable.map((student) => Number(student.average));
  const sorted = [...usable].sort((a, b) => b.average - a.average);
  const ranks = new Map();
  sorted.forEach((student, index) => {
    if (index === 0 || student.average !== sorted[index - 1].average) ranks.set(student.id, index + 1);
    else ranks.set(student.id, ranks.get(sorted[index - 1].id));
  });
  return {
    ranks,
    classSize: Array.isArray(students) ? students.length : 0,
    classAverage: usable.length ? arrondir2(values.reduce((sum, value) => sum + value, 0) / usable.length) : null,
    classHighest: usable.length ? Math.max(...values) : null,
    classLowest: usable.length ? Math.min(...values) : null,
  };
}

module.exports = { calculerMoyenneClasse, calculerMoyenneMatiere, calculerMoyenneBulletin, calculerBulletin, calculerBulletinPrimaire, classStatistics, arrondir2 };
