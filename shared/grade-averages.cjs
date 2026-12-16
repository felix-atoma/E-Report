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
  const moyenneMatiere = arrondir2(moyenneBrute * 20 / maxScore);
  return { moyenneClasse, moyenneMatiere, weightedScore: arrondir2(moyenneMatiere * coefficient) };
}

module.exports = { calculerMoyenneClasse, calculerMoyenneMatiere, calculerMoyenneBulletin };
