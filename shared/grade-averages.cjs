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
  // Keep the subject on its configured scale. Never round the CA or rescale /10
  // primary marks to /20; only round the final subject average and points.
  const moyenneMatiere = arrondir2(moyenneBrute);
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

// Primary totals use rounded printed subject points, and exclude English.
function calculerBulletinPrimaire(grades) {
  const subjects = (Array.isArray(grades) ? grades : []).map((grade) => {
    const maxScore = finiteScore(grade.maxScore) ?? 20;
    const english = grade.english === true;
    const coefficient = english ? 1 : (maxScore <= 10 ? 1 : 2);
    const hasRawMarks = [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4,
      grade.noteDevoir, grade.noteComposition].some((mark) => mark !== null && mark !== undefined && mark !== '');
    const raw = hasRawMarks
      ? calculerMoyenneBulletin(
        [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4],
        grade.noteDevoir, grade.noteComposition, coefficient, maxScore,
      )
      : { moyenneClasse: null, moyenneMatiere: finiteScore(grade.moyenneMatiere ?? grade.score) == null
        ? null : arrondir2(finiteScore(grade.moyenneMatiere ?? grade.score)) };
    const points = raw.moyenneMatiere === null || english ? null : arrondir2(raw.moyenneMatiere);
    return { ...raw, coefficient, maxScore, points, weightedScore: points, moyenneMatiere: raw.moyenneMatiere };
  });
  const usable = subjects.filter((subject) => subject.points !== null);
  const totalPoints = arrondir2(usable.reduce((sum, subject) => sum + subject.points, 0));
  const totalMaximum = usable.reduce((sum, subject) => sum + subject.maxScore, 0);
  const totalCoefficient = usable.reduce((sum, subject) => sum + subject.coefficient, 0);
  return {
    subjects, totalPoints, totalMaximum, totalCoefficient,
    overallAverage: totalMaximum > 0 ? arrondir2(totalPoints / totalMaximum * 10) : null,
  };
}

function assertPrimaryBulletinConsistent(grades, result) {
  const fail = (message) => { throw new Error(`Primary bulletin inconsistency: ${message}`); };
  let total = 0;
  let maximum = 0;
  (grades ?? []).forEach((grade, index) => {
    const subject = result.subjects[index];
    const english = grade.english === true;
    const expectedCoefficient = english ? 1 : (subject.maxScore <= 10 ? 1 : 2);
    if (subject.coefficient !== expectedCoefficient) fail(`subject ${index} coefficient ${subject.coefficient} != ${expectedCoefficient}`);
    if (subject.points !== null && !english) {
      // A /20 subject has coefficient 2 but its earned points are still its average once.
      const expectedPoints = arrondir2(subject.moyenneMatiere);
      if (subject.points !== expectedPoints) fail(`subject ${index} points ${subject.points} != ${expectedPoints}`);
      total += subject.points;
      maximum += subject.maxScore;
    }
    const hasRawMarks = [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4,
      grade.noteDevoir, grade.noteComposition].some((mark) => mark !== null && mark !== undefined && mark !== '');
    if (!hasRawMarks && subject.moyenneMatiere !== null) fail(`subject ${index} has an average but no raw marks`);
    if (hasRawMarks) {
      const expectedAverage = calculerMoyenneBulletin(
        [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4],
        grade.noteDevoir, grade.noteComposition, expectedCoefficient, subject.maxScore,
      ).moyenneMatiere;
      if (subject.moyenneMatiere !== expectedAverage) fail(`subject ${index} average ${subject.moyenneMatiere} != raw-mark result ${expectedAverage}`);
    }
  });
  total = arrondir2(total);
  if (result.totalPoints !== total) fail(`total ${result.totalPoints} != row sum ${total}`);
  const average = maximum > 0 ? arrondir2(total / maximum * 10) : null;
  if (result.overallAverage !== average) fail(`average ${result.overallAverage} != ${average}`);
  return true;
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

module.exports = { calculerMoyenneClasse, calculerMoyenneMatiere, calculerMoyenneBulletin, calculerBulletin, calculerBulletinPrimaire, assertPrimaryBulletinConsistent, classStatistics, arrondir2 };
