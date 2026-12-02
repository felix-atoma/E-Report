import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { reportsService } from '../../../services/reportsService';
import { gradesService } from '../../../services/gradesService';
import { aiService } from '../../../services/aiService';
import { isPrimaryLevel } from '../../../utils/examKinds';
import { useAuth } from '../../../context/AuthContext';
import AppShell from '../../../components/layout/AppShell/AppShell';
import PageHeader from '../../../components/layout/PageHeader/PageHeader';
import Card from '../../../components/common/Card/Card';
import Button from '../../../components/common/Button/Button';
import StatusPill from '../../../components/common/StatusPill/StatusPill';
import ConfirmDialog from '../../../components/common/ConfirmDialog/ConfirmDialog';
import Loading from '../../../components/common/Loading/Loading';
import './EditReportCardPage.css';

// ── Appreciation templates ─────────────────────────────────────────────────
function appreciationTemplatesFor(sex) {
  const neutral = {
    '🟢 Excellent': [
      'Résultats excellents. Très bonne maîtrise des matières.',
      'Félicitations ! Le travail fourni est remarquable et l’attitude en classe irréprochable.',
      'Travail excellent et participation active. Un modèle pour la classe.',
    ],
    '🔵 Bien': [
      'Bons résultats. Des efforts supplémentaires sont encouragés.',
      'Bon trimestre dans l’ensemble. Une plus grande régularité permettrait de progresser.',
      'Des efforts notables ont été fournis. Les résultats peuvent encore progresser.',
    ],
    '🟡 Passable': [
      'Résultats moyens. Un effort supplémentaire est nécessaire pour progresser.',
      'Les résultats peuvent progresser avec davantage d’attention et de régularité.',
      'Des lacunes persistent. Un travail régulier à la maison est indispensable.',
    ],
    '🔴 Insuffisant': [
      'Les résultats restent très insuffisants. Un travail régulier est indispensable pour rattraper le retard.',
      'Les efforts fournis restent insuffisants. Une remise en question des méthodes de travail s’impose.',
      'Des absences répétées et un manque de travail pénalisent les résultats.',
    ],
  };
  if (sex !== 'M' && sex !== 'F') return neutral;

  const isFemale = sex === 'F';
  return {
    ...neutral,
    '🟢 Excellent': [
      `Élève ${isFemale ? 'brillante, sérieuse et très travailleuse' : 'brillant, sérieux et très travailleur'}.`,
      ...neutral['🟢 Excellent'],
      `Très ${isFemale ? 'bonne' : 'bon'} élève, ${isFemale ? 'régulière' : 'régulier'} dans l’effort et toujours ${isFemale ? 'attentive' : 'attentif'}.`,
    ],
    '🔵 Bien': [
      `Élève ${isFemale ? 'sérieuse' : 'sérieux'} qui mérite d’être ${isFemale ? 'encouragée' : 'encouragé'}.`,
      ...neutral['🔵 Bien'],
      `${isFemale ? 'Bonne' : 'Bon'} élève, mais doit être plus ${isFemale ? 'régulière' : 'régulier'} dans le travail.`,
    ],
  };
}

function TemplatesPicker({ onSelect, disabled, sex }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const templates = appreciationTemplatesFor(sex);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div className="appr-picker" ref={ref}>
      <button
        type="button"
        className="appr-picker__toggle"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title="Choisir une appréciation type"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
        Appréciations types
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points={open ? '18 15 12 9 6 15' : '6 9 12 15 18 9'}/>
        </svg>
      </button>

      {open && (
        <div className="appr-picker__panel">
          {Object.entries(templates).map(([category, phrases]) => (
            <div key={category} className="appr-picker__group">
              <p className="appr-picker__category">{category}</p>
              {phrases.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  className="appr-picker__item"
                  onClick={() => { onSelect(phrase); setOpen(false); }}
                >
                  {phrase}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function calculateAverage(gradeRows) {
  const valid = gradeRows.filter((g) => g.score !== '' && g.coefficient);
  if (!valid.length) return null;
  const totalPoints = valid.reduce((s, g) => s + Number(g.score) * Number(g.coefficient), 0);
  const totalCoef   = valid.reduce((s, g) => s + Number(g.coefficient), 0);
  return totalCoef > 0 ? Math.round((totalPoints / totalCoef) * 100) / 100 : null;
}

function getMention(avg) {
  if (avg === null) return '';
  if (avg >= 18) return 'mention.excellent';
  if (avg >= 16) return 'mention.tresBien';
  if (avg >= 14) return 'mention.bien';
  if (avg >= 12) return 'mention.assezBien';
  if (avg >= 10) return 'mention.passable';
  if (avg >= 8) return 'mention.insuffisant';
  return 'mention.tresInsuffisant';
}

function GradeTable({ rows, onChange, locked, t }) {
  return (
    <div className="grade-table-wrap">
      <table className="grade-table">
        <thead>
          <tr>
            <th className="grade-table__th grade-table__th--subject">{t('gradeTable.subject')}</th>
            <th className="grade-table__th">{t('gradeTable.coef')}</th>
            <th className="grade-table__th">{t('gradeTable.score')}</th>
            <th className="grade-table__th">{t('gradeTable.points')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const weighted = row.score !== '' && row.coefficient
              ? (Number(row.score) * Number(row.coefficient)).toFixed(2)
              : '—';
            return (
              <tr key={row.subjectId} className="grade-table__row">
                <td className="grade-table__td grade-table__td--subject">
                  <div className="grade-table__subject-name">{row.subjectName}</div>
                  {row.subjectCode && (
                    <div className="grade-table__subject-code">{row.subjectCode}</div>
                  )}
                </td>
                <td className="grade-table__td">
                  <input
                    type="number"
                    className="grade-table__input grade-table__input--coef"
                    value={row.coefficient}
                    min="0.5" max="10" step="0.5"
                    disabled={locked}
                    onChange={(e) => onChange(row.subjectId, 'coefficient', e.target.value)}
                  />
                </td>
                <td className="grade-table__td">
                  <input
                    type="number"
                    className={`grade-table__input grade-table__input--score ${
                      row.score !== '' && Number(row.score) < 10 ? 'grade-table__input--fail' : ''
                    }`}
                    value={row.score}
                    min="0" max="20" step="0.25"
                    placeholder="—"
                    disabled={locked}
                    onChange={(e) => onChange(row.subjectId, 'score', e.target.value)}
                  />
                </td>
                <td className="grade-table__td grade-table__td--weighted">
                  {weighted}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EditReportCardPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { t } = useTranslation();

  const [gradeRows, setGradeRows]         = useState([]);
  const [teacherComment, setComment]      = useState('');
  const [conduct, setConduct]             = useState('');
  const [absences, setAbsences]           = useState('');
  const [lates, setLates]                 = useState('');
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [dirty, setDirty]                 = useState(false);
  const [aiLoading, setAiLoading]         = useState(false);
  const [englishPdfLoading, setEnglishPdfLoading] = useState(false);

  const { data: report, isLoading: loadingReport } = useQuery({
    queryKey: ['report', id],
    queryFn: () => reportsService.get(id).then((r) => r.data),
    enabled: !!id,
  });

  const { data: grades, isLoading: loadingGrades } = useQuery({
    queryKey: ['grades', id],
    queryFn: () => gradesService.getForReport(id).then((r) => r.data),
    enabled: !!id,
  });

  useEffect(() => {
    if (!report || !grades) return;
    const classSubjects = report.class?.subjects ?? [];
    const rows = classSubjects.map((cs) => {
      const subj = cs.subject;
      const existing = grades.find((g) => g.subjectId === subj.id);
      return {
        subjectId:   subj.id,
        subjectName: subj.nameFr,
        subjectCode: subj.code ?? '',
        coefficient: existing?.coefficient ?? 1,
        score:       existing?.score != null ? String(existing.score) : '',
        comment:     existing?.comment ?? '',
      };
    });
    setGradeRows(rows);
    setComment(report.teacherComment ?? '');
    // Conduite vide : on part de la proposition (absences, retards, dossier disciplinaire)
    setConduct(report.conductRating ?? report.conductSuggestion?.rating ?? '');
    setAbsences(report.attendanceAbsent != null ? String(report.attendanceAbsent) : '');
    setLates(report.attendanceLate != null ? String(report.attendanceLate) : '');
  }, [report, grades]);

  const handleGradeChange = useCallback((subjectId, field, value) => {
    setGradeRows((prev) =>
      prev.map((r) => r.subjectId === subjectId ? { ...r, [field]: value } : r)
    );
    setDirty(true);
  }, []);

  const saveMutation = useMutation({
    mutationFn: () => {
      const gradesToSave = gradeRows
        .filter((r) => r.score !== '')
        .map((r) => ({
          subjectId:   r.subjectId,
          score:       Number(r.score),
          coefficient: Number(r.coefficient),
        }));
      return Promise.all([
        gradesService.bulkUpsert(id, gradesToSave),
        reportsService.update(id, {
          teacherComment: teacherComment || undefined,
          conductRating: conduct || undefined,
          attendanceAbsent: absences !== '' ? Number(absences) : undefined,
          attendanceLate:   lates    !== '' ? Number(lates)    : undefined,
        }),
      ]);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['report', id] });
      qc.invalidateQueries({ queryKey: ['grades', id] });
      toast.success('Brouillon enregistré');
      setDirty(false);
    },
    onError: (err) => toast.error(err?.response?.data?.message ?? 'Erreur de sauvegarde'),
  });

  const submitMutation = useMutation({
    mutationFn: () => reportsService.submit(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['report', id] });
      toast.success('Bulletin soumis pour révision');
    },
    onError: (err) => toast.error(err?.response?.data?.message ?? 'Erreur de soumission'),
  });

  const publishMutation = useMutation({
    mutationFn: () => reportsService.publish(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['report', id] });
      toast.success('Bulletin publié — livraison en cours');
      setConfirmPublish(false);
    },
    onError: (err) => {
      toast.error(err?.response?.data?.message ?? 'Erreur de publication');
      setConfirmPublish(false);
    },
  });

  if (loadingReport || loadingGrades) {
    return <AppShell title="Bulletin"><Loading /></AppShell>;
  }

  if (!report) {
    return (
      <AppShell title="Bulletin">
        <p className="edit-report__error">Bulletin introuvable.</p>
      </AppShell>
    );
  }

  const locked   = report.status === 'PUBLISHED';
  const canSubmit  = report.status === 'DRAFT';
  const canPublish = report.status === 'REVIEW' || report.status === 'DRAFT';

  async function handleAiComment() {
    if (avg === null || gradeRows.filter((r) => r.score !== '').length === 0) {
      toast('Saisissez au moins une note avant de générer un commentaire.', { icon: 'ℹ️' });
      return;
    }
    setAiLoading(true);
    try {
      const res = await aiService.generateReportComment({
        studentName: report.student?.user?.name ?? report.student?.admissionNumber ?? 'Élève',
        sex: report.student?.sex ?? null,
        teacherSex: report.class?.teacher?.sex ?? null,
        isPrimary: isPrimaryLevel(report.class?.level),
        className:   report.class?.name ?? 'la classe',
        avg,
        mention,
        grades: gradeRows
          .filter((r) => r.score !== '')
          .map((r) => ({ subject: r.subjectName, score: Number(r.score), coefficient: Number(r.coefficient) })),
      });
      setComment(res.data.comment);
      setDirty(true);
      toast.success('Appréciation générée');
    } catch (err) {
      toast.error(err?.response?.data?.message ?? "Erreur lors de la génération");
    } finally {
      setAiLoading(false);
    }
  }

  const avg = calculateAverage(gradeRows);
  const averageScale = isPrimaryLevel(report.class?.level) ? 10 : 20;
  const displayAverage = avg == null ? null : avg / (averageScale === 10 ? 2 : 1);
  const mention = getMention(avg);

  const termLabel = report.termName ?? `Trimestre ${report.termNumber}`;

  return (
    <AppShell title={`Bulletin — ${report.class?.name ?? ''}`}>
      <PageHeader
        title={`${report.class?.name ?? 'Bulletin'} — ${termLabel}`}
        subtitle={report.academicYear}
        actions={
          <div className="edit-report__header-actions">
            <StatusPill status={report.status} />
            {locked && (
              <Link
                to={`/reports/${id}/print`}
                target="_blank"
                rel="noreferrer"
                className="edit-report__print-btn"
              >
                🖨️ Imprimer / PDF
              </Link>
            )}
            {user?.role === 'ADMIN' && isPrimaryLevel(report.class?.level) && (
              <Button
                variant="ghost"
                disabled={englishPdfLoading}
                onClick={async () => {
                  setEnglishPdfLoading(true);
                  try {
                    const res = await reportsService.downloadPdf(id, true);
                    const url = URL.createObjectURL(res.data);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `${locked ? 'bulletin' : 'apercu-bulletin'}-anglais-${id}.pdf`;
                    link.click();
                    URL.revokeObjectURL(url);
                  } catch (err) {
                    toast.error(err?.response?.data?.message ?? 'Impossible de télécharger le bulletin anglais');
                  } finally {
                    setEnglishPdfLoading(false);
                  }
                }}
              >
                {englishPdfLoading
                  ? 'Téléchargement…'
                  : locked
                    ? '🇬🇧 Bulletin anglais (primaire)'
                    : '🇬🇧 Aperçu anglais (non publié)'}
              </Button>
            )}
            {!locked && (
              <Button
                variant="ghost"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || !dirty}
              >
                {saveMutation.isPending ? 'Enregistrement…' : 'Enregistrer'}
              </Button>
            )}
            {canSubmit && (
              <Button
                variant="secondary"
                onClick={() => { saveMutation.mutate(); submitMutation.mutate(); }}
                disabled={submitMutation.isPending}
              >
                Soumettre
              </Button>
            )}
            {canPublish && (
              <Button onClick={() => setConfirmPublish(true)} disabled={publishMutation.isPending}>
                Publier
              </Button>
            )}
          </div>
        }
      />

      <div className="edit-report__layout">
        {/* Grade entry */}
        <Card className="edit-report__grades-card">
          <div className="edit-report__grades-header">
            <h3 className="edit-report__section-title">Saisie des notes</h3>
            {avg !== null && (
              <div className="edit-report__avg">
                <span className="edit-report__avg-value">
                  {displayAverage.toFixed(2).replace('.', ',')}
                </span>
                <span className="edit-report__avg-label">/{averageScale}</span>
                <span className={`edit-report__mention edit-report__mention--${avg >= 10 ? 'pass' : 'fail'}`}>
                  {mention ? t(mention) : ''}
                </span>
              </div>
            )}
          </div>

          {gradeRows.length === 0 ? (
            <p className="edit-report__empty">
              Aucune matière assignée à cette classe. Ajoutez des matières depuis la page Classes.
            </p>
          ) : (
            <GradeTable rows={gradeRows} onChange={handleGradeChange} locked={locked} t={t} />
          )}
        </Card>

        {/* Attendance + Comments */}
        <div className="edit-report__sidebar">
          <Card className="edit-report__attendance-card">
            <h3 className="edit-report__section-title">Présences</h3>
            <div className="edit-report__attendance-row">
              <div className="edit-report__attendance-field">
                <label className="edit-report__field-label">Absences (h)</label>
                <input
                  type="number" min="0"
                  className="edit-report__number-input"
                  value={absences}
                  disabled={locked}
                  onChange={(e) => { setAbsences(e.target.value); setDirty(true); }}
                />
              </div>
              <div className="edit-report__attendance-field">
                <label className="edit-report__field-label">Retards</label>
                <input
                  type="number" min="0"
                  className="edit-report__number-input"
                  value={lates}
                  disabled={locked}
                  onChange={(e) => { setLates(e.target.value); setDirty(true); }}
                />
              </div>
            </div>
          </Card>

          <Card className="edit-report__comment-card">
            <div className="edit-report__comment-header">
              <h3 className="edit-report__section-title">Appréciation du professeur principal</h3>
              <div className="edit-report__comment-actions">
                <TemplatesPicker
                  onSelect={(phrase) => { setComment(phrase); setDirty(true); }}
                  disabled={locked}
                  sex={report.student?.sex}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={locked || aiLoading}
                  onClick={handleAiComment}
                  title="Générer une appréciation avec l'IA"
                >
                  {aiLoading ? '⏳ Génération…' : '✨ IA'}
                </Button>
              </div>
            </div>
            <textarea
              className="edit-report__textarea"
              rows={5}
              value={teacherComment}
              disabled={locked}
              placeholder="Observations générales sur l'élève… ou choisissez une appréciation type ci-dessus."
              onChange={(e) => { setComment(e.target.value); setDirty(true); }}
            />
            {/* Conduite : à côté de l'observation, avec la proposition automatique */}
            <div className="edit-report__conduct">
              <label htmlFor="conduct">Conduite</label>
              <select id="conduct" value={conduct} disabled={locked}
                onChange={(e) => { setConduct(e.target.value); setDirty(true); }}>
                <option value="">— Non renseignée —</option>
                <option value="TRES_BIEN">{t('conduct.TRES_BIEN')}</option>
                <option value="BIEN">{t('conduct.BIEN')}</option>
                <option value="PASSABLE">{t('conduct.PASSABLE')}</option>
                <option value="MEDIOCRE">{t('conduct.MEDIOCRE')}</option>
              </select>
              {!report?.conductRating && report?.conductSuggestion && conduct === report.conductSuggestion.rating && (
                <span className="edit-report__conduct-auto">✨ Proposée d'après : {report.conductSuggestion.reason}. Enregistrez pour la confirmer.</span>
              )}
            </div>
          </Card>

          {/* Summary */}
          {avg !== null && (
            <Card className="edit-report__summary">
              <h3 className="edit-report__section-title">Récapitulatif</h3>
              <div className="edit-report__summary-row">
                <span>Moyenne générale</span>
                <strong>{displayAverage.toFixed(2).replace('.', ',')} / {averageScale}</strong>
              </div>
              <div className="edit-report__summary-row">
                <span>Mention</span>
                <strong>{mention ? t(mention) : '—'}</strong>
              </div>
              <div className="edit-report__summary-row">
                <span>Matières saisies</span>
                <strong>{gradeRows.filter((r) => r.score !== '').length} / {gradeRows.length}</strong>
              </div>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmPublish}
        onClose={() => setConfirmPublish(false)}
        onConfirm={() => publishMutation.mutate()}
        loading={publishMutation.isPending}
        title="Publier le bulletin"
        message={(!report?.conductRating
          ? '⚠️ La conduite n\'est pas enregistrée : elle restera vide sur le bulletin. Choisissez-la puis cliquez sur « Enregistrer » avant de publier. '
          : '') + 'Publier ce bulletin ? Le PDF sera généré et envoyé aux parents selon leur statut de paiement. Cette action est irréversible.'}
        confirmLabel="Publier"
        variant="primary"
      />
    </AppShell>
  );
}

export default EditReportCardPage;
