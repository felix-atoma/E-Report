import { appreciationOn20, appreciationColor } from '../../../utils/appreciation';
import { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { mockExamsService } from '../../../services/mockExamsService';
import { useAuth } from '../../../context/AuthContext';
import AppShell from '../../../components/layout/AppShell/AppShell';
import Loading from '../../../components/common/Loading/Loading';
import { examScale, isCaType, isPrimaryLevel } from '../../../utils/examKinds';
import './MockExamGradePage.css';

// Devoir surveillé : le serveur indique si les notes ont été reportées sur la fiche du trimestre
function showFicheSync(message) {
  if (!message || !message.includes('« Devoir »')) return;
  const text = message.replace(/^Notes sauvegardées[^.]*\.\s*/, '');
  if (/laissée|non reportée|échoué/.test(text)) toast(text, { icon: 'ℹ️', duration: 8000 });
  else toast.success(text, { duration: 6000 });
}



/** Appréciation d'une note sur `scale` (seuils définis sur 20). */
function apprec(score, scale = 20) {
  if (score == null || score === '') return '';
  const raw = parseFloat(score);
  if (isNaN(raw)) return '';
  return appreciationOn20((raw * 20) / scale, 'fr');
}

// Points obtenus ÷ points possibles, ramenés au barème de la session : chaque matière a son propre
// barème aux compositions mensuelles (/10 ou /20) — même calcul que le serveur.
function computeAvg(gradesRow, subjects, scale = 20, isMonthly = false) {
  let totalPts = 0, totalMax = 0;
  let totalCoeff = 0;
  subjects.forEach((subj) => {
    const raw = gradesRow[subj.id];
    if (raw == null || raw === '') return;
    const v = parseFloat(raw);
    if (!isNaN(v)) {
      totalPts += v * (isMonthly ? 1 : subj.coefficient);
      totalMax += isMonthly ? 10 * subj.coefficient : (subj.maxScore ?? scale) * subj.coefficient;
      totalCoeff += subj.coefficient;
    }
  });
  if (totalMax === 0) return null;
  return isMonthly
    ? Math.floor((totalPts / totalCoeff) * 100) / 100
    : Math.round((totalPts / totalMax) * scale * 100) / 100;
}

function MockExamGradePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isAdmin = user?.role === 'ADMIN';
  const base = isAdmin ? '/admin' : '/teacher';

  const { data, isLoading, isError } = useQuery({
    queryKey: ['mock-exam-sheet', id],
    queryFn: () => mockExamsService.getGradeSheet(id).then((r) => r.data),
  });

  // grades[studentId][subjectId] = score string
  const [grades, setGrades] = useState({});
  // coeffs[subjectId] = coefficient saisi (texte) — modifiable dans l'en-tête de chaque colonne
  const [coeffs, setCoeffs] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Seed state from fetched data
  useEffect(() => {
    if (!data) return;
    const init = {};
    data.students.forEach((s) => {
      init[s.studentId] = {};
      s.grades.forEach((g) => {
        init[s.studentId][g.subjectId] = g.score != null ? String(g.score) : '';
      });
    });
    setGrades(init);
    setCoeffs(Object.fromEntries(data.subjects.map((s) => [s.id, String(s.coefficient)])));
    setDirty(false);
  }, [data]);

  const setCoeff = (subjectId, val) => {
    setCoeffs((prev) => ({ ...prev, [subjectId]: val.replace(/[^0-9]/g, '').slice(0, 2) }));
    setDirty(true);
    setSaved(false);
  };
  const coeffOk = (v) => { const n = parseInt(v, 10); return n >= 1 && n <= 20; };
  const isMonthly = data?.exam?.examType === 'COMPOSITION_MENSUELLE'
    || (isPrimaryLevel(data?.exam?.class?.level) && ['BLANC', 'CEPE'].includes(data?.exam?.examType));
  // Matières avec le coefficient en cours de saisie (pour moyennes, rangs et enregistrement)
  const liveSubjects = useMemo(() => (data?.subjects ?? []).map((s) => (
    isMonthly ? s
      : coeffOk(coeffs[s.id]) ? { ...s, coefficient: parseInt(coeffs[s.id], 10) } : s
  )), [data, coeffs, isMonthly]);

  const setScore = (studentId, subjectId, val) => {
    setGrades((prev) => ({
      ...prev,
      [studentId]: { ...prev[studentId], [subjectId]: val },
    }));
    setDirty(true);
    setSaved(false);
  };

  // Build ranks on-the-fly
  const ranks = useMemo(() => {
    if (!data) return {};
    const avgs = data.students.map((s) => ({
      id: s.studentId,
      avg: computeAvg(grades[s.studentId] ?? {}, liveSubjects, data.exam.scale ?? examScale(data.exam.examType), isMonthly),
    }));
    const sorted = avgs.filter((a) => a.avg != null).sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0));
    const map = {};
    sorted.forEach((a, i) => { map[a.id] = i + 1; });
    return map;
  }, [grades, data, liveSubjects]);

  const handleSave = async () => {
    if (!data) return;
    const subjsToSave = editableSubjectIds
      ? liveSubjects.filter((subj) => editableSubjectIds.includes(subj.id))
      : liveSubjects;
    const bad = subjsToSave.find((subj) => !coeffOk(coeffs[subj.id]));
    if (bad) { alert(`Coefficient de « ${bad.nameFr} » : un nombre entier de 1 à 20.`); return; }
    setSaving(true);
    const payload = [];
    data.students.forEach((s) => {
      subjsToSave.forEach((subj) => {
        const raw = grades[s.studentId]?.[subj.id];
        const score = raw !== '' && raw != null ? parseFloat(raw) : null;
        payload.push({
          studentId: s.studentId,
          subjectId: subj.id,
          score: isNaN(score) ? null : score,
          coefficient: subj.coefficient,
        });
      });
    });
    try {
      const res = await mockExamsService.saveGrades(id, payload);
      showFicheSync(res?.data?.message);
      await qc.invalidateQueries({ queryKey: ['mock-exam-sheet', id] });
      setDirty(false);
      setSaved(true);
    } catch {
      alert(t('mockExamGrade.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!confirm(t('mockExamGrade.confirmPublish'))) return;
    await mockExamsService.publish(id);
    qc.invalidateQueries({ queryKey: ['mock-exam-sheet', id] });
    navigate(`/mock-exams/${id}/releve`);
  };

  // Publiée par erreur ou à corriger : la session repasse en brouillon (relevés retirés, notes modifiables)
  const handleUnpublish = async () => {
    if (!confirm(t('mockExamGrade.confirmUnpublish'))) return;
    try {
      await mockExamsService.unpublish(id);
      qc.invalidateQueries({ queryKey: ['mock-exam-sheet', id] });
      qc.invalidateQueries({ queryKey: ['mock-exams'] });
    } catch {
      alert(t('mockExamGrade.saveError'));
    }
  };

  if (isLoading) return <AppShell title={t('mockExamGrade.title')}><Loading /></AppShell>;
  if (isError || !data) return (
    <AppShell title={t('mockExamGrade.title')}>
      <div className="meg-error">{t('mockExamGrade.loadError')}</div>
    </AppShell>
  );

  const { exam, students, editableSubjectIds } = data;
  const subjects = liveSubjects;
  const isPublished = exam.status === 'PUBLISHED';
  const scale = exam.scale ?? examScale(exam.examType);
  // null = admin (all editable); array = teacher (only assigned subjects)
  const canEditSubject = (subjId) =>
    !isPublished && (editableSubjectIds === null || editableSubjectIds.includes(subjId));

  return (
    <AppShell title={`${t('mockExamGrade.title')} — ${exam.label}`}>
      <div className="meg-page">

        <div className="meg-header">
          <div className="meg-header__left">
            <Link to={`${base}/mock-exams`} className="meg-back">{t('mockExamGrade.back')}</Link>
            <h1 className="meg-title">{exam.label}</h1>
            <div className="meg-meta">
              <span>🏫 {exam.class?.name}</span>
              <span>📅 {exam.examDate ? new Date(exam.examDate).toLocaleDateString('fr-FR') : '—'}</span>
              <span className={`meg-status meg-status--${isPublished ? 'pub' : 'draft'}`}>
                {isPublished ? t('mockExamGrade.statusPublished') : t('mockExamGrade.statusDraft')}
              </span>
            </div>
          </div>

          {!isPublished && (
            <div className="meg-header__actions">
              {dirty && (
                <button className="meg-btn meg-btn--save" onClick={handleSave} disabled={saving}>
                  {saving ? t('mockExamGrade.actions.saving') : '💾 ' + t('action.save')}
                </button>
              )}
              {saved && !dirty && (
                <span className="meg-saved-hint">{t('mockExamGrade.actions.saved')}</span>
              )}
              <button className="meg-btn meg-btn--publish" onClick={handlePublish}>
                {t('mockExamGrade.actions.publish')}
              </button>
            </div>
          )}

          {isPublished && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <Link to={`/mock-exams/${id}/palmares`} className="meg-btn meg-btn--palmares">
                {t('mockExamGrade.actions.palmares')}
              </Link>
              <Link to={`/mock-exams/${id}/releve`} className="meg-btn meg-btn--releve">
                {t('mockExamGrade.actions.releve')}
              </Link>
              {isAdmin && (
                <button type="button" className="meg-btn meg-btn--unpublish" onClick={handleUnpublish}>
                  {t('mockExamGrade.actions.unpublish')}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="meg-stats">
          <div className="meg-stat">
            <span className="meg-stat__val">{students.length}</span>
            <span className="meg-stat__lbl">{t('mockExamGrade.stats.students')}</span>
          </div>
          <div className="meg-stat">
            <span className="meg-stat__val">{subjects.length}</span>
            <span className="meg-stat__lbl">{t('mockExamGrade.stats.subjects')}</span>
          </div>
          <div className="meg-stat">
            <span className="meg-stat__val">
              {subjects.reduce((s, subj) => s + subj.coefficient, 0)}
            </span>
            <span className="meg-stat__lbl">{t('mockExamGrade.stats.totalCoeff')}</span>
          </div>
        </div>

        <div className="meg-table-wrap">
          <table className="meg-table">
            <thead>
              <tr>
                <th className="meg-th meg-th--student" rowSpan={2}>{t('mockExamGrade.columns.student')}</th>
                {subjects.map((subj) => (
                  <th key={subj.id} className="meg-th meg-th--subject">
                    <div className="meg-subject-name">{subj.nameFr}</div>
                    <div className="meg-subject-coeff">
                      {t('mockExamGrade.columns.coeff')}{' '}
                      {canEditSubject(subj.id) && !isMonthly ? (
                        <input
                          type="text" inputMode="numeric"
                          className={`meg-coeff-input${coeffOk(coeffs[subj.id]) ? '' : ' meg-coeff-input--error'}`}
                          value={coeffs[subj.id] ?? ''}
                          onChange={(e) => setCoeff(subj.id, e.target.value)}
                          onFocus={(e) => e.target.select()}
                          aria-label={`Coefficient ${subj.nameFr}`}
                          title="Coefficient (1 à 20)"
                        />
                      ) : subj.coefficient}
                    </div>
                  </th>
                ))}
                <th className="meg-th meg-th--avg" rowSpan={2}>{t('mockExamGrade.columns.average')}</th>
                <th className="meg-th meg-th--rank" rowSpan={2}>{t('mockExamGrade.columns.rank')}</th>
              </tr>
              <tr>
                {subjects.map((subj) => (
                  <th key={`max-${subj.id}`} className="meg-th meg-th--max">/{subj.maxScore ?? scale}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map((student) => {
                const avg = computeAvg(grades[student.studentId] ?? {}, subjects, scale, isMonthly);
                const rank = ranks[student.studentId];
                const app = apprec(avg, scale);

                return (
                  <tr key={student.studentId} className="meg-row">
                    <td className="meg-cell meg-cell--student">
                      <div className="meg-student-name">{student.studentName}</div>
                      <div className="meg-student-num">{student.admissionNumber}</div>
                    </td>

                    {subjects.map((subj) => {
                      const val = grades[student.studentId]?.[subj.id] ?? '';
                      const numVal = val !== '' ? parseFloat(val) : null;
                      const isErr = numVal != null && (numVal < 0 || numVal > (subj.maxScore ?? scale));
                      return (
                        <td key={subj.id} className="meg-cell meg-cell--score">
                          {canEditSubject(subj.id) ? (
                            <input
                              type="number"
                              className={`meg-input${isErr ? ' meg-input--err' : ''}`}
                              min="0" max={subj.maxScore ?? scale} step="0.25"
                              value={val}
                              onChange={(e) => setScore(student.studentId, subj.id, e.target.value)}
                              placeholder="—"
                            />
                          ) : (
                            <span className="meg-score-readonly">
                              {val !== '' ? parseFloat(val).toFixed(2).replace(/\.?0+$/, '').replace('.', ',') : '—'}
                            </span>
                          )}
                        </td>
                      );
                    })}

                    <td className="meg-cell meg-cell--avg">
                      {avg != null ? (
                        <>
                          <span className="meg-avg">{avg.toFixed(2).replace('.', ',')}{isCaType(exam.examType) ? ' %' : ''}</span>
                          <span className="meg-appre" style={{ color: appreciationColor(avg, scale) }}>{app}</span>
                        </>
                      ) : '—'}
                    </td>

                    <td className="meg-cell meg-cell--rank">
                      {rank != null ? (
                        <span className={`meg-rank${rank === 1 ? ' meg-rank--first' : ''}`}>
                          {rank}
                        </span>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!isPublished && (
          <div className="meg-footer">
            <button className="meg-btn meg-btn--save" onClick={handleSave} disabled={saving || !dirty}>
              {saving ? t('mockExamGrade.actions.saving') : '💾 ' + t('action.save')}
            </button>
            {saved && !dirty && <span className="meg-saved-hint">{t('mockExamGrade.actions.savedAll')}</span>}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default MockExamGradePage;
