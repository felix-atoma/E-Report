import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { analyticsService } from '../../../services/analyticsService';
import Loading from '../../../components/common/Loading/Loading';
import './StatsSheetPage.css';

const fmt = (v) => (v == null ? '—' : Number(v).toFixed(2).replace('.', ','));
const pct = (v) => `${String(v).replace('.', ',')} %`;
/** Minutes → « 1 h 25 min » */
const fmtDuration = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

/**
 * Fiche de statistiques du titulaire (une par classe et par trimestre), à imprimer sur une page A4 :
 * répartition des moyennes, moyennes extrêmes, moyenne de la classe, progrès, 5 premiers, signatures.
 */
export default function StatsSheetPage() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const back = pathname.startsWith('/admin') ? '/admin/statistics' : '/teacher/statistics';
  const classId = params.get('classId');
  const academicYear = params.get('academicYear');
  const termNumber = params.get('termNumber');

  const { data: s, isLoading, isError } = useQuery({
    queryKey: ['stats-sheet', classId, academicYear, termNumber],
    queryFn: () => analyticsService.statsSheet(classId, academicYear, termNumber).then((r) => r.data),
    enabled: !!(classId && academicYear && termNumber),
  });

  if (isLoading) return <div className="ssheet-loading"><Loading /></div>;
  if (isError || !s) {
    return (
      <div className="ssheet-loading">
        <p>Impossible de préparer la fiche. Choisissez une classe, un trimestre et l'année scolaire.</p>
        <Link to={back}>← Retour</Link>
      </div>
    );
  }

  const inst = s.institution ?? {};
  const att = s.attendance ?? { absentDays: 0, absentStudents: 0, excusedDays: 0, excusedStudents: 0, lateCount: 0, lateMinutes: 0, lateStudents: 0, source: 'AUCUNE' };
  const progressText = s.termNumber === 1 || s.progress == null
    ? 'Sans objet au 1er trimestre'
    : `${s.progress > 0 ? '+' : ''}${fmt(s.progress)} point(s) (${fmt(s.previousClassAverage)} → ${fmt(s.classAverage)})`;

  return (
    <div className="ssheet-screen">
      <div className="ssheet-toolbar no-print">
        <Link to={back} className="ssheet-toolbar__back">← Retour</Link>
        <button type="button" className="ssheet-toolbar__print" onClick={() => window.print()}>⬇️ Télécharger / imprimer en PDF</button>
      </div>

      <div className="ssheet-page">
        <header className="ssheet-head">
          {(inst.logo || inst.crest) && <img src={inst.logo || inst.crest} alt="" className="ssheet-head__logo" />}
          <div className="ssheet-head__text">
            <div className="ssheet-head__school">{inst.name}</div>
            {inst.address && <div className="ssheet-head__line">{inst.address}</div>}
            {inst.website && <div className="ssheet-head__line">{inst.website}</div>}
          </div>
        </header>

        <h1 className="ssheet-title">FICHE DE STATISTIQUES — {s.termLabel.toUpperCase()}</h1>
        <div className="ssheet-meta">
          <span><b>Classe :</b> {s.className}</span>
          <span><b>Période :</b> {s.termLabel}</span>
          <span><b>Année scolaire :</b> {s.academicYear}</span>
        </div>
        <div className="ssheet-meta">
          <span><b>Titulaire :</b> {s.classTeacher ?? '……………………………'}</span>
          <span><b>Effectif :</b> {s.enrolled}</span>
          {s.scale === 10 && <span><b>Moyennes :</b> sur 10</span>}
          <span><b>Classés :</b> {s.classified}</span>
        </div>

        <h2 className="ssheet-h2">1. Répartition des moyennes</h2>
        <table className="ssheet-table">
          <thead><tr><th>Tranche de moyenne</th><th>Nombre d'élèves</th><th>Pourcentage</th></tr></thead>
          <tbody>
            {(s.thresholds ?? s.bands).map((b, i) => (
              <tr key={b.label} className={i === 0 ? 'ssheet-row--pass' : ''}>
                <td className="ssheet-left">{b.label}</td><td>{b.count}</td><td>{pct(b.percentage)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td className="ssheet-left">Total</td><td>{s.classified}</td><td>{s.classified ? '100 %' : '—'}</td></tr></tfoot>
        </table>

        <h2 className="ssheet-h2">2. Moyennes</h2>
        <table className="ssheet-table">
          <thead><tr><th></th><th>Moyenne</th><th>Obtenue par</th></tr></thead>
          <tbody>
            <tr><td className="ssheet-left">Moyenne la plus forte</td><td>{fmt(s.highest?.value)}</td><td className="ssheet-left">{s.highest?.names.join(', ') ?? '—'}</td></tr>
            <tr><td className="ssheet-left">Moyenne la plus faible</td><td>{fmt(s.lowest?.value)}</td><td className="ssheet-left">{s.lowest?.names.join(', ') ?? '—'}</td></tr>
            <tr className="ssheet-row--pass"><td className="ssheet-left">Moyenne de la classe</td><td>{fmt(s.classAverage)}</td><td className="ssheet-left">{!s.atClassAverage ? '—'
              : s.atClassAverage.exact ? s.atClassAverage.names.join(', ')
              : `Aucun élève exactement — le plus proche : ${s.atClassAverage.names.join(', ')} (${fmt(s.atClassAverage.value)})`}</td></tr>
            <tr><td className="ssheet-left">Progrès de la classe</td><td colSpan={2} className="ssheet-left">{progressText}</td></tr>
          </tbody>
        </table>

        <h2 className="ssheet-h2">3. Absences et retards</h2>
        <table className="ssheet-table">
          <thead><tr><th></th><th>Total</th><th>Élèves concernés</th></tr></thead>
          <tbody>
            <tr><td className="ssheet-left">Absences non justifiées</td><td>{att.absentDays} jour(s)</td><td>{att.absentStudents}</td></tr>
            <tr><td className="ssheet-left">Absences justifiées</td><td>{att.excusedDays} jour(s)</td><td>{att.excusedStudents}</td></tr>
            <tr className="ssheet-row--pass"><td className="ssheet-left">Total des absences</td><td>{att.absentDays + att.excusedDays} jour(s)</td><td>—</td></tr>
            <tr><td className="ssheet-left">Retards</td><td>{att.lateCount} retard(s){att.lateMinutes ? ` · ${fmtDuration(att.lateMinutes)}` : ''}</td><td>{att.lateStudents}</td></tr>
          </tbody>
        </table>
        {att.source === 'AUCUNE' && <p className="ssheet-note">Aucun appel ni absence saisis pour ce trimestre.</p>}

        <h2 className="ssheet-h2">4. Les cinq premiers</h2>
        <table className="ssheet-table">
          <thead><tr><th>Rang</th><th>Nom et prénoms</th><th>Moyenne</th><th>Appréciation</th></tr></thead>
          <tbody>
            {s.top5.length ? s.top5.map((t, i) => (
              <tr key={`${t.name}-${i}`}><td>{t.rank === 1 ? '1er' : `${t.rank}e`}</td><td className="ssheet-left">{t.name}</td><td>{fmt(t.average)}</td><td>{t.appreciation}</td></tr>
            )) : <tr><td colSpan={4}>Aucune moyenne enregistrée pour ce trimestre.</td></tr>}
          </tbody>
        </table>

        <div className="ssheet-signs">
          <div className="ssheet-sign">
            <div className="ssheet-sign__title">{s.classTeacher ? 'Le Professeur titulaire' : 'Professeur titulaire non désigné'}</div>
            {s.classTeacherSignature && <img src={s.classTeacherSignature} alt="Signature du titulaire" className="ssheet-sign__image" />}
            <div className="ssheet-sign__name">{s.classTeacher ?? 'Nom : …………………………………'}</div>
            <div className="ssheet-sign__hint">Signature</div>
          </div>
          <div className="ssheet-sign">
            <div className="ssheet-sign__title">{s.directorSex === 'F' ? 'La Directrice' : s.directorSex === 'M' ? 'Le Directeur' : 'Le Directeur / La Directrice'}</div>
            {inst.directorSignature && <img src={inst.directorSignature} alt="Signature du directeur" className="ssheet-sign__image" />}
            <div className="ssheet-sign__name">{inst.directorName ?? 'Nom : …………………………………'}</div>
            <div className="ssheet-sign__hint">Signature et cachet</div>
          </div>
        </div>
        <div className="ssheet-foot">Fait le {new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}{inst.name ? ` · ${inst.name}` : ''}</div>
      </div>
    </div>
  );
}
