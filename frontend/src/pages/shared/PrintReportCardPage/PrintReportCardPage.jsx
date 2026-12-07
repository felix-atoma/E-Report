import { Link, useParams } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import { useAuth } from '../../../context/AuthContext';
import { reportsService } from '../../../services/reportsService';
import { institutionsService } from '../../../services/institutionsService';
import { schoolIdentity } from '../../../utils/schoolIdentity';
import { gradesService } from '../../../services/gradesService';
import Loading from '../../../components/common/Loading/Loading';
import PrintFormatPicker from '../../../components/common/PrintFormatPicker/PrintFormatPicker';
import { scoreToFrench } from '../../../utils/numberToFrench';
import './PrintReportCardPage.css';
import { isPrimaryLevel } from '../../../utils/examKinds';

const CONDUCT_LABELS = {
  TRES_BIEN: 'Très Bien / Excellente', BIEN: 'Bien', ASSEZ_BIEN: 'Assez bien',
  PASSABLE: 'Passable', MEDIOCRE: 'Médiocre', MAUVAISE: 'Mauvaise',
};

function fmt(v) {
  if (v == null) return '—';
  return Number(v).toFixed(2).replace('.', ',');
}

const ICONS = {
  phone: <svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>,
  pin:   <svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>,
  mail:  <svg viewBox="0 0 24 24"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z"/></svg>,
  globe: <svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.9a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4H4.3zm.8 2h2.9c.3 1.3.8 2.5 1.4 3.6A8 8 0 0 1 5.1 16zM8 8H5.1a8 8 0 0 1 4.3-3.6C8.8 5.5 8.3 6.7 8 8zm4 12c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6zM16.3 14a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4h-3.4z"/></svg>,
  star:  <svg viewBox="0 0 24 24"><path d="M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14l-1.7 7z"/></svg>,
  user:  <svg viewBox="0 0 24 24"><path d="M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4.3 0-9 2.2-9 5v3h18v-3c0-2.8-4.7-5-9-5z"/></svg>,
};

// Filigrane — même logique que buildWatermark() côté PDF (backend/src/modules/pdf/pdf.service.ts)
function buildWatermark(name) {
  const text = (name ?? '').trim().toUpperCase();
  if (!text) return null;
  let lines = [text];
  if (text.length > 24 && text.includes(' ')) {
    const words = text.split(/\s+/);
    let best = { diff: Infinity, i: 1 };
    for (let i = 1; i < words.length; i++) {
      const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
      if (diff < best.diff) best = { diff, i };
    }
    lines = [words.slice(0, best.i).join(' '), words.slice(best.i).join(' ')];
  }
  const longest = Math.max(...lines.map((l) => l.length));
  const fontSize = Math.round(Math.min(120, Math.max(34, 680 / (longest * 0.72))));
  const lineHeight = Math.round(fontSize * 1.1);
  return {
    height: lineHeight * lines.length + Math.round(fontSize * 0.3),
    fontSize,
    lines: lines.map((t, i) => ({
      text: t,
      y: Math.round(fontSize * 0.95) + i * lineHeight,
      fit: t.length * fontSize * 0.72 > 600,
    })),
  };
}

function fallbackSerial(report) {
  if (!report) return null;
  const ay = (report.academicYear ?? '').replace('-', '').slice(-4);
  const id = (report.id ?? '').replace(/-/g, '').toUpperCase().slice(0, 8);
  return `${ay}T${report.termNumber ?? 1}-${id.slice(0,4)}-${id.slice(4,8)}`;
}
// Minutes → heures, une décimale, virgule française (90 → "1,5")
function fmtHours(minutes) {
  return String(Math.round((minutes / 60) * 10) / 10).replace('.', ',');
}

function fmtNote(v) {
  if (v == null) return '—';
  return Number(v).toFixed(0);
}

const DECISION_CHOICES = ['Admis(e) en classe supérieure', 'Redoublant(e)', 'Admis(e) sous réserve', 'Exclu(e)'];

/**
 * Décision du conseil des professeurs (bulletin de la dernière période) : l'admin ou le titulaire
 * peut remplacer la décision proposée, ou y revenir. Affiché à l'écran seulement, jamais imprimé.
 */
function CouncilDecisionEditor({ reportId, recap }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const mutation = useMutation({
    mutationFn: (decision) => reportsService.setCouncilDecision(reportId, decision).then((r) => r.data),
    onSuccess: (termRecap) => {
      qc.setQueryData(['report', reportId], (old) => (old ? { ...old, termRecap } : old));
      setEditing(false);
      toast.success('Décision enregistrée');
    },
    onError: (err) => toast.error(err?.response?.data?.message ?? "Impossible d'enregistrer la décision"),
  });

  if (editing) {
    return (
      <span className="pr-decision-edit no-print">
        <input
          list="pr-decision-choices" value={draft} maxLength={200} autoFocus
          onChange={(e) => setDraft(e.target.value)} placeholder="Décision du conseil"
        />
        <datalist id="pr-decision-choices">
          {DECISION_CHOICES.map((c) => <option key={c} value={c} />)}
        </datalist>
        <button type="button" disabled={mutation.isPending || !draft.trim()} onClick={() => mutation.mutate(draft)}>Enregistrer</button>
        <button type="button" onClick={() => setEditing(false)}>Annuler</button>
      </span>
    );
  }
  return (
    <span className="pr-decision-meta no-print">
      {recap.councilDecisionManual
        ? <>Saisie par l'établissement · <button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>revenir à la proposition ({recap.proposedDecision ?? '—'})</button></>
        : 'Proposée selon la moyenne annuelle'}
      {' · '}<button type="button" onClick={() => { setDraft(recap.councilDecision ?? ''); setEditing(true); }}>modifier</button>
    </span>
  );
}

export default function PrintReportCardPage() {
  const { id } = useParams();
  const { user } = useAuth();

  const { data: report, isLoading: loadingReport } = useQuery({
    queryKey: ['report', id],
    queryFn: () => reportsService.get(id).then((r) => r.data),
    enabled: !!id,
  });

  const { data: institution, isLoading: loadingInst } = useQuery({
    queryKey: ['institution-me'],
    queryFn: () => institutionsService.me().then((r) => r.data),
  });

  const { data: fiches = [] } = useQuery({
    queryKey: ['fiches-print', report?.classId, report?.academicYear, report?.termNumber],
    queryFn: () =>
      gradesService.listFiches(report.classId, report.academicYear, report.termNumber).then((r) => r.data),
    enabled: !!report?.classId && !!report?.academicYear && !!report?.termNumber,
  });

  // Reduce the content only as much as needed to prevent overflow on the A4 page.
  const fitRef = useRef(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const el = fitRef.current;
    if (!el) return undefined;
    const measure = () => {
      const page = el.parentElement;
      if (!page?.clientWidth || !page.clientHeight) return;
      const availableWidth = page.clientWidth;
      const availableHeight = page.clientHeight;
      let next = 1;
      for (let attempt = 0; attempt < 8; attempt++) {
        el.style.setProperty('--fit', String(next));
        const overflowScale = Math.min(
          1,
          el.clientWidth / Math.max(el.scrollWidth, 1),
          el.clientHeight / Math.max(el.scrollHeight, 1),
        );
        if (overflowScale >= 0.9999) break;
        next = Math.max(0.001, Math.floor(next * overflowScale * 0.995 * 10000) / 10000);
      }
      el.style.setProperty('--fit', String(next));
      setFit((current) => current === next ? current : next);
    };
    measure();
    let cancelled = false;
    document.fonts?.ready?.then(() => { if (!cancelled) measure(); }).catch(() => {});
    const images = Array.from(el.querySelectorAll('img'));
    images.forEach((image) => {
      image.addEventListener('load', measure);
      image.addEventListener('error', measure);
    });
    window.addEventListener('beforeprint', measure);
    return () => {
      cancelled = true;
      images.forEach((image) => {
        image.removeEventListener('load', measure);
        image.removeEventListener('error', measure);
      });
      window.removeEventListener('beforeprint', measure);
    };
  });

  // Le QR ouvre la vérification publique, comme celui des relevés.
  const [qrDataUri, setQrDataUri] = useState(null);
  const [qrReady, setQrReady] = useState(false);
  const [qrError, setQrError] = useState(false);
  useEffect(() => {
    setQrDataUri(null);
    setQrReady(false);
    setQrError(false);
    if (!report) return undefined;
    const code = report.securityCode ?? fallbackSerial(report);
    if (!code) { setQrError(true); return undefined; }
    let cancelled = false;
    QRCode.toDataURL(`${window.location.origin}/verify?code=${encodeURIComponent(String(code))}`, {
      margin: 0,
      width: 220,
      errorCorrectionLevel: 'M',
    })
      .then((uri) => { if (!cancelled) setQrDataUri(uri); })
      .catch(() => {
        if (!cancelled) {
          setQrDataUri(null);
          setQrError(true);
        }
      });
    return () => { cancelled = true; };
  }, [report?.securityCode, report?.id, report?.academicYear, report?.termNumber]);

  useEffect(() => {
    if (!report) return;
    const name = report.student?.user?.name ?? report.student?.admissionNumber ?? 'Bulletin';
    const term = report.termName ?? `Trimestre ${report.termNumber}`;
    const prev = document.title;
    document.title = `${name} - ${term} ${report.academicYear ?? ''}`.trim();
    return () => { document.title = prev; };
  }, [report]);

  useEffect(() => {
    if (!institution) return;
    const branding = institution.brandingSettings ?? {};
    const primary   = branding.primaryColor  || '#1e3a8a';
    const secondary = branding.secondaryColor || '#f59e0b';
    const fontName  = (branding.bulletinFontFamily || 'Arial').trim();
    const fontSize  = branding.bulletinFontSize || '10px';

    // Load from Google Fonts if not a known system font
    const SYSTEM_FONTS = new Set([
      'Arial', 'Helvetica', 'Times New Roman', 'Times', 'Georgia', 'Garamond',
      'Palatino Linotype', 'Palatino', 'Trebuchet MS', 'Verdana', 'Geneva',
      'Courier New', 'Courier', 'Impact', 'Comic Sans MS',
    ]);
    if (!SYSTEM_FONTS.has(fontName)) {
      const linkId = `gf-${fontName.replace(/\s+/g, '-').toLowerCase()}`;
      if (!document.getElementById(linkId)) {
        const link = document.createElement('link');
        link.id = linkId;
        link.rel = 'stylesheet';
        link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:wght@400;700&display=swap`;
        document.head.appendChild(link);
      }
    }

    const fontFamilyCss = `'${fontName}', sans-serif`;
    const h1Size   = branding.bulletinH1Size   || '1.3em';
    const h1Weight = branding.bulletinH1Weight || '900';
    const h2Size   = branding.bulletinH2Size   || '1.1em';
    const h2Weight = branding.bulletinH2Weight || '900';
    const h3Size   = branding.bulletinH3Size   || '0.8em';
    const h3Weight = branding.bulletinH3Weight || '800';
    const el = document.createElement('style');
    el.id = 'bulletin-theme';
    el.textContent = `:root {
      --bulletin-primary: ${primary};
      --bulletin-secondary: ${secondary};
      --bulletin-font-family: ${fontFamilyCss};
      --bulletin-font-size: ${fontSize};
      --bulletin-h1-size: ${h1Size};
      --bulletin-h1-weight: ${h1Weight};
      --bulletin-h2-size: ${h2Size};
      --bulletin-h2-weight: ${h2Weight};
      --bulletin-h3-size: ${h3Size};
      --bulletin-h3-weight: ${h3Weight};
    }`;
    document.head.appendChild(el);
    return () => el.remove();
  }, [institution]);

  if (loadingReport || loadingInst) {
    return <div className="print-page__loading"><Loading /></div>;
  }

  if (!report) {
    return <div className="print-page__loading">Bulletin introuvable.</div>;
  }

  const grades = [...(report.grades ?? [])].sort((a, b) => (b.coefficient ?? 0) - (a.coefficient ?? 0));
  const totalCoef   = grades.reduce((s, g) => s + (g.coefficient ?? 0), 0);
  const totalPoints = grades.reduce((s, g) => s + (g.weightedScore ?? 0), 0);

  // Primaire (CI → CM2) : moyenne générale sur 10 ; moyennes par matière restent normalisées sur 20.
  // Même règle que isPrimaryLevel() côté PDF (backend/src/modules/pdf/pdf.service.ts).
  const isPrimary = isPrimaryLevel(report.class?.level);
  const denom = isPrimary ? 10 : 20;
  const fmtS = (v) => (v == null ? '—' : fmt(v));
  // Rappel des périodes précédentes / moyenne annuelle (calculés côté serveur, réglages de l'école)
  const recap = report.termRecap ?? null;
  const threshold = recap?.promotionThreshold ?? 10;
  const annualFailing = recap?.annualAverage != null && recap.annualAverage < threshold;
  // Admin ou titulaire de la classe : peut modifier la décision du conseil
  const canEditDecision = user?.role === 'ADMIN' || (user?.role === 'TEACHER' && report.class?.teacher?.id === user?.id);
  // Primaire : chaque matière garde son barème (« Noté sur » 10 ou 20) ; total = somme des notes sur
  // la somme des barèmes, moyenne /10 = total ÷ maximum × 10. Même calcul que primaryTotals() côté PDF.
  const level = report.class?.level ?? '';
  const normalizedName = (g) => (g.subject?.nameFr ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ceCoef2 = (g) => /dictee.*question|question.*dictee|calcul\s+ecrit|probleme/.test(normalizedName(g));
  const cmCoef2 = (g) => /dictee.*question|question.*dictee|etude\s+de\s+texte|calcul\s+ecrit|probleme/.test(normalizedName(g));
  const isCe12 = /^\s*CE\s*[12]\s*$/i.test(level);
  const isCm12 = /^\s*CM\s*[12]\s*$/i.test(level);
  const primaryCoefficient = (g) => isCe12 ? (ceCoef2(g) ? 2 : 1) : isCm12 ? (cmCoef2(g) ? 2 : 1) : 1;
  const subjectMax = (g) => primaryCoefficient(g) === 2 ? 20 : 10;
  const displayCoefficient = (g) => isPrimary ? primaryCoefficient(g) : g.coefficient;
  // Les matières anglaises sont imprimées dans le PDF anglais séparé.
  const isEnglish = (g) => {
    const code = (g.subject?.code ?? '').trim().toUpperCase().replace(/\s*\/\s*/g, '/');
    if (code) return ['D/S', 'EG', 'ER', 'OE', 'RC'].includes(code);
    const nameFr = (g.subject?.nameFr ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const nameEn = (g.subject?.nameEn ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/\bfrancais\b/.test(nameFr) || /\bfrench\b/.test(nameEn)) return false;
    return g.subject?.category?.trim().toUpperCase() === 'ANGLAIS' || /anglais|english/i.test(`${nameFr} ${nameEn}`);
  };
  const primaryGrades = isPrimary ? grades.filter((g) => !isEnglish(g)) : grades;
  const englishGrades = [];
  const englishTotal = 0;
  const englishTotalMax = 0;
  let primaryTotal = 0;
  let primaryTotalMax = 0;
  let primaryTotalCoefficient = 0;
  primaryGrades.forEach((g) => {
    const m20 = g.moyenneMatiere ?? g.score;
    if (m20 == null) return;
    const coefficient = primaryCoefficient(g);
    primaryTotal += (m20 / 2) * coefficient;
    primaryTotalMax += 10 * coefficient;
    primaryTotalCoefficient += coefficient;
  });
  // La valeur interne est conservée sur 20 ; le bulletin l'affiche sur 10 au primaire.
  const displayAverage = isPrimary && primaryTotalMax > 0
    ? Math.floor((primaryTotal / primaryTotalCoefficient) * 100) / 100
    : report.overallAverage;
  const absences = report.attendanceDays != null && report.attendancePresent != null
    ? report.attendanceDays - report.attendancePresent
    : null;

  const studentName = report.student?.user?.name ?? report.student?.admissionNumber ?? '—';
  // Date de naissance et photo facultatives : absentes du bulletin quand l'école ne les fournit pas
  const dob = report.student?.dateOfBirth
    ? new Date(report.student.dateOfBirth).toLocaleDateString('fr-FR')
    : null;
  const photo = report.student?.user?.profileImage ?? null;
  const termLabel = report.termName ?? `Trimestre ${report.termNumber}`;

  // Nom de l'établissement et directeur du cycle de la classe (primaire / secondaire)
  const ident = schoolIdentity(institution?.brandingSettings, institution?.name ?? '', report.class?.level);
  const watermark = buildWatermark(ident.name);
  const countryLine = [institution?.country, institution?.countryMotto].filter(Boolean).join(' — ');
  const circonscription = institution?.brandingSettings?.circonscription ?? null;
  const headerLogo = institution?.logo || institution?.crest || null;
  // Cachet numérique : réglage de l'école, et uniquement sur un bulletin publié (comme le PDF)
  const digitalStamp = institution?.brandingSettings?.stampMode === 'DIGITAL' && institution?.stamp && report?.status === 'PUBLISHED'
    ? institution.stamp : null;
  const sex = report.student?.sex;
  const sexLabel = sex === 'F' ? 'Féminin' : sex === 'M' ? 'Masculin' : '—';
  const rankLabel = report.classRank != null
    ? (report.classRank === 1 ? (sex === 'F' ? '1ère' : '1er') : `${report.classRank}e`)
    : null;

  return (
    <div className="print-page">
      {/* Toolbar — hidden on print */}
      <div className="print-page__toolbar no-print">
        {(user?.role === 'ADMIN' || user?.role === 'TEACHER') && (
          <Link className="print-page__btn print-page__btn--stats" to={`/reports/${id}/statistiques`}>
            📊 Statistiques de la classe
          </Link>
        )}
        <PrintFormatPicker defaultFormat="A4 portrait" />
        <button
          className="print-page__btn print-page__btn--print"
          onClick={() => window.print()}
          disabled={!qrReady}
          aria-busy={!qrReady && !qrError}
        >
          🖨️ {qrReady ? 'Imprimer / Enregistrer PDF' : qrError ? 'QR indisponible' : 'Préparation du QR…'}
        </button>
        {qrError && <span className="print-page__qr-error" role="alert">Impossible de préparer le code QR. Actualisez la page avant impression.</span>}
        <button className="print-page__btn print-page__btn--close" onClick={() => window.close()}>
          ✕ Fermer
        </button>
      </div>

      {/* Professeur principal manquant : avertissement à l'écran seulement (non imprimé) */}
      {!report.class?.teacher ? (
        <div className="print-page__warning no-print">
          ⚠️ Aucun professeur principal (titulaire) n'est désigné pour la classe {report.class?.name}.
          Son nom et sa signature ne peuvent pas apparaître sur le bulletin. L'administrateur doit le
          désigner dans <strong>Classes → modifier la classe → Professeur principal</strong>.
        </div>
      ) : !report.classTeacherSignature && (
        <div className="print-page__warning no-print">
          ⚠️ {report.class.teacher.name}, titulaire de la classe, n'a encore signé aucune fiche de notes avec
          sa signature (dessinée ou importée). Sa signature apparaîtra ici dès qu'il aura signé une fiche.
        </div>
      )}

      {/* A4 page */}
      <div className="print-page__a4" data-fit={fit < 1 ? fit : undefined}>

        {/* ── Full-page watermark — SVG stretches name to fixed width ─────── */}
        {watermark && (
          <svg className="pr-watermark" aria-hidden="true" viewBox={`0 0 700 ${watermark.height}`} xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
            {watermark.lines.map((line) => (
              <text
                key={line.y}
                x="350" y={line.y}
                textAnchor="middle"
                fontSize={watermark.fontSize}
                className="pr-watermark__text"
                {...(line.fit ? { textLength: 680, lengthAdjust: 'spacingAndGlyphs' } : {})}
              >
                {line.text}
              </text>
            ))}
          </svg>
        )}

        {/* Contenu réduit si besoin pour tenir sur une page (voir fitRef) */}
        <div className="print-page__fit" ref={fitRef}>

        {/* ── En-tête (même modèle que le PDF) ─────────────────────────── */}
        <div className="prh">
          {(countryLine || circonscription) && (
            <div className="prh__country">
              <span>{countryLine}</span>
              {circonscription && <span>{circonscription}</span>}
            </div>
          )}
          <div className="prh__name">{ident.name || 'Établissement scolaire'}</div>
          <div className="prh__body">
            {headerLogo && <img src={headerLogo} alt="Logo" className="prh__logo" />}
            <ul className="prh__contacts">
              {institution?.phone && <li><span className="prh__ico">{ICONS.phone}</span>{institution.phone}</li>}
              {institution?.address && <li><span className="prh__ico">{ICONS.pin}</span>{institution.address}</li>}
              {institution?.email && <li><span className="prh__ico">{ICONS.mail}</span>{institution.email}</li>}
              {institution?.website && <li><span className="prh__ico">{ICONS.globe}</span>{institution.website}</li>}
              {institution?.motto && (
                <li><span className="prh__ico">{ICONS.star}</span><span className="prh__motto">{institution.motto}</span></li>
              )}
            </ul>
            <div className="prh__verify">
              {qrDataUri && (
                <img
                  src={qrDataUri}
                  alt="Code de vérification"
                  className="prh__qr"
                  onLoad={() => setQrReady(true)}
                  onError={() => { setQrReady(false); setQrError(true); }}
                />
              )}
              <div className="prh__serial">N° {report.securityCode ?? fallbackSerial(report)}</div>
            </div>
            {photo && <div className="prh__photo"><img src={photo} alt="Photo élève" /></div>}
          </div>
        </div>

        <div className="prh__banner">
          BULLETIN DE NOTES — <span className="prh__banner-term">{termLabel}</span>
        </div>

        <table className="prh__info">
          <tbody>
            <tr>
              <td className="prh__lbl">Nom et prénoms</td><td className="prh__sep">:</td><td className="prh__val">{studentName}</td>
              <td className="prh__lbl">N° Matricule</td><td className="prh__sep">:</td><td className="prh__val">{report.student?.admissionNumber ?? '—'}</td>
            </tr>
            {dob ? (
              <>
                <tr>
                  <td className="prh__lbl">Sexe</td><td className="prh__sep">:</td><td className="prh__val">{sexLabel}</td>
                  <td className="prh__lbl">Date de naissance</td><td className="prh__sep">:</td><td className="prh__val">{dob}</td>
                </tr>
                <tr>
                  <td className="prh__lbl">Classe</td><td className="prh__sep">:</td><td className="prh__val">{report.class?.name ?? '—'}</td>
                  <td className="prh__lbl">Effectif</td><td className="prh__sep">:</td><td className="prh__val">{report.classSize ? `${report.classSize} élèves` : '—'}</td>
                </tr>
              </>
            ) : (
              // Sans date de naissance : Sexe et Classe sur une ligne ; l'effectif reste lisible dans le rang (12e / 45)
              <tr>
                <td className="prh__lbl">Sexe</td><td className="prh__sep">:</td><td className="prh__val">{sexLabel}</td>
                <td className="prh__lbl">Classe</td><td className="prh__sep">:</td><td className="prh__val">{report.class?.name ?? '—'}</td>
              </tr>
            )}
            <tr>
              <td className="prh__lbl">Rang</td><td className="prh__sep">:</td>
              <td className="prh__val prh__val--strong">{rankLabel ? `${rankLabel}${report.classSize ? ` / ${report.classSize}` : ''}` : '—'}</td>
              <td className="prh__lbl">Année scolaire</td><td className="prh__sep">:</td><td className="prh__val">{report.academicYear ?? '—'}</td>
            </tr>
            <tr>
              <td className="prh__lbl">Moyenne générale</td><td className="prh__sep">:</td>
              <td className={`prh__val prh__val--strong${displayAverage != null && displayAverage < denom / 2 ? ' prh__val--fail' : ''}`}>
                {displayAverage != null ? `${fmtS(displayAverage)} / ${denom}` : '—'}
              </td>
              <td className="prh__lbl">Période</td><td className="prh__sep">:</td><td className="prh__val">{termLabel}</td>
            </tr>
            <tr>
              <td className="prh__lbl">Mention</td><td className="prh__sep">:</td><td className="prh__val prh__val--strong">{report.mention ?? '—'}</td>
              <td className="prh__lbl">Conduite</td><td className="prh__sep">:</td>
              <td className="prh__val">{report.conductRating ? CONDUCT_LABELS[report.conductRating] : '—'}</td>
            </tr>
          </tbody>
        </table>

        {/* ── Grades table ───────────────────────────────────────────────── */}
        <div className={`pr-grades-wrap${isPrimary ? ' pr-grades-wrap--primary' : ''}`}>
          {isPrimary ? (
          <div className="pr-primary-row">
          <table className="pr-grades pr-grades--primary">
            <colgroup>
              <col style={{ width: '16%' }} />
              <col style={{ width: '6%' }} />
              <col style={{ width: '6%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '6%' }} />
              <col style={{ width: '5%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '5%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '8%' }} />
            </colgroup>
            <thead>
              <tr className="pr-grades__head-top">
                <th rowSpan={2} className="pr-grades__col-matiere">Matière</th>
                <th colSpan={2} className="pr-grades__group">Interrogations</th>
                <th rowSpan={2} className="pr-grades__col-dev">Devoir</th>
                <th rowSpan={2} className="pr-grades__col-cmp">Composition</th>
                <th rowSpan={2} className="pr-grades__col-moy">Moy.</th>
                <th rowSpan={2} className="pr-grades__col-coef">Coef</th>
                <th rowSpan={2} className="pr-grades__col-pts">Points</th>
                <th rowSpan={2} className="pr-grades__col-rang">Rang</th>
                <th rowSpan={2} className="pr-grades__col-appr">Appréciation</th>
                <th rowSpan={2} className="pr-grades__col-prof">Nom du professeur</th>
                <th rowSpan={2} className="pr-grades__col-sig">Signature du professeur</th>
              </tr>
              <tr className="pr-grades__head-sub">
                <th className="pr-grades__col-num">Interrogation 1</th>
                <th className="pr-grades__col-num">Interrogation 2</th>
              </tr>
            </thead>
            <tbody>
              {primaryGrades.map((g) => {
                const moy = g.moyenneMatiere ?? g.score;
                const fail = moy != null && moy < 10;   // moitié du barème de la matière
                return (
                  <tr key={g.subjectId ?? g.id}>
                    <td className="pr-grades__col-matiere">{g.subject?.nameFr ?? '—'}</td>
                    <td>{fmtNote(g.noteInterro1)}</td>
                    <td>{fmtNote(g.noteInterro2)}</td>
                    <td className="pr-grades__col-dev">{fmtNote(g.noteDevoir)}</td>
                    <td className="pr-grades__col-cmp">{fmtNote(g.noteComposition)}</td>
                    <td className={`pr-grades__col-moy${fail ? ' pr-grades__fail' : ' pr-grades__pass'}`}>
                      {fmt(moy)}
                    </td>
                    <td>{displayCoefficient(g) ?? '—'}</td>
                    <td className="pr-grades__col-pts">{fmt(g.weightedScore)}</td>
                    <td className="pr-grades__col-rang">{g.rangMatiere ?? '—'}</td>
                    <td className={`pr-grades__col-appr${g.appreciation ? (fail ? ' pr-appr--fail' : ' pr-appr--pass') : ''}`}>{g.appreciation ?? '—'}</td>
                    <td className="pr-grades__col-prof">{g.teacherName ?? '—'}</td>
                    <td className="pr-grades__col-sig">
                      {(() => {
                        const fiche = fiches.find((f) => f.subjectId === g.subjectId);
                        return fiche?.isSigned ? (fiche.signatureData === 'ADMIN_VERIFIED'
                          ? <span className="pr-sig-verified">✓</span>
                          : fiche.signatureData ? <img src={fiche.signatureData} alt="" className="pr-sig-img" /> : <div className="pr-sig-blank" />)
                          : <div className="pr-sig-blank" />;
                      })()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="pr-grades__foot">
                <td colSpan={5} className="pr-grades__foot-label">TOTAL DES POINTS</td>
                <td colSpan={2}>{fmt(primaryTotal)} / {primaryTotalMax}</td>
                <td colSpan={2} className="pr-grades__foot-label">MOYENNE</td>
                <td>{fmtS(displayAverage)} / 10</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
          {englishGrades.length > 0 && (
            <div className="pr-extra">
              <div className="pr-extra__title">ANGLAIS</div>
              <table className="pr-extra__table">
                <thead><tr><th className="pr-extra__subj">Matière</th><th>Note</th><th>Rang</th></tr></thead>
                <tbody>
                  {englishGrades.map((g) => {
                    const moy = g.moyenneMatiere ?? g.score;
                    const fail = moy != null && moy < 10;
                    return (
                      <tr key={g.subjectId ?? g.id}>
                        <td className="pr-extra__subj">{g.subject?.nameFr ?? '—'}</td>
                        <td className={`pr-extra__note${fail ? ' pr-grades__fail' : ' pr-grades__pass'}`}>
                          {moy == null ? '—' : fmt((moy * subjectMax(g)) / 20)}
                          <span className="pr-val-denom">/{subjectMax(g)}</span>
                        </td>
                        <td>{g.rangMatiere ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
                {englishGrades.length > 1 && englishTotalMax > 0 && (
                  <tfoot>
                    <tr><td className="pr-extra__subj">Total</td><td colSpan={2}>{fmt(englishTotal)} / {englishTotalMax}</td></tr>
                  </tfoot>
                )}
              </table>
              <div className="pr-extra__hint">Hors total et moyenne</div>
            </div>
          )}
          </div>
          ) : (
          <table className="pr-grades">
            <thead>
              <tr className="pr-grades__head-top">
                <th rowSpan={2} className="pr-grades__col-matiere">Matière</th>
                <th colSpan={2} className="pr-grades__group">Interrogations</th>
                <th rowSpan={2} className="pr-grades__col-dev">Devoir</th>
                <th rowSpan={2} className="pr-grades__col-cmp">Compo.</th>
                <th rowSpan={2} className="pr-grades__col-moy">Moy.</th>
                <th rowSpan={2} className="pr-grades__col-coef">Coef</th>
                <th rowSpan={2} className="pr-grades__col-pts">Points</th>
                <th rowSpan={2} className="pr-grades__col-rang">Rang</th>
                <th rowSpan={2} className="pr-grades__col-appr">Appréciation</th>
                <th rowSpan={2} className="pr-grades__col-prof">Nom du prof.</th>
                <th rowSpan={2} className="pr-grades__col-sig">Signature</th>
              </tr>
              <tr className="pr-grades__head-sub">
                <th className="pr-grades__col-num">Interro 1</th>
                <th className="pr-grades__col-num">Interro 2</th>
              </tr>
            </thead>
            <tbody>
              {grades.map((g) => {
                const moy = g.moyenneMatiere ?? g.score;
                const fail = moy != null && moy < (g.subject?.passMark ?? 10);
                const fiche = fiches.find((f) => f.subjectId === g.subjectId);
                const isAdminVerified = fiche?.signatureData === 'ADMIN_VERIFIED';
                return (
                  <tr key={g.subjectId ?? g.id}>
                    <td className="pr-grades__col-matiere">{g.subject?.nameFr ?? '—'}</td>
                    <td>{fmtNote(g.noteInterro1)}</td>
                    <td>{fmtNote(g.noteInterro2)}</td>
                    <td className="pr-grades__col-dev">{fmtNote(g.noteDevoir)}</td>
                    <td className="pr-grades__col-cmp">{fmtNote(g.noteComposition)}</td>
                    <td className={`pr-grades__col-moy${fail ? ' pr-grades__fail' : ' pr-grades__pass'}`}>
                      {fmt(moy)}
                    </td>
                    <td>{displayCoefficient(g) ?? '—'}</td>
                    <td className="pr-grades__col-pts">{fmt(g.weightedScore)}</td>
                    <td className="pr-grades__col-rang">{g.rangMatiere ?? '—'}</td>
                    <td className={`pr-grades__col-appr${g.appreciation ? (fail ? ' pr-appr--fail' : ' pr-appr--pass') : ''}`}>{g.appreciation ?? '—'}</td>
                    <td className="pr-grades__col-prof">{g.teacherName ?? '—'}</td>
                    <td className="pr-grades__col-sig">
                      {fiche?.isSigned ? (
                        isAdminVerified ? (
                          <span className="pr-sig-verified">✓</span>
                        ) : fiche.signatureData ? (
                          <img src={fiche.signatureData} alt="" className="pr-sig-img" />
                        ) : <div className="pr-sig-blank" />
                      ) : <div className="pr-sig-blank" />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="pr-grades__foot">
                <td colSpan={6} className="pr-grades__foot-label">TOTAUX</td>
                <td>{totalCoef}</td>
                <td>{fmt(totalPoints)}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
          )}
        </div>

        {/* ── Results band ───────────────────────────────────────────────── */}
        <div className="pr-results">
          {/* Student result */}
          <div className="pr-results__section pr-results__section--student">
            <div className="pr-results__section-title">Résultats de l'élève</div>
            <div className="pr-results__cells">
              <div className="pr-results__cell pr-results__cell--big pr-results__cell--red">
                <label>Moyenne Générale</label>
                <strong className={displayAverage >= denom / 2 ? 'pr-val--pass' : 'pr-val--fail'}>
                  {fmtS(displayAverage)}<span className="pr-val-denom"> / {denom}</span>
                </strong>
              </div>
              {isPrimary && (
                <div className="pr-results__cell">
                  <label>Total des points</label>
                  <strong>{fmt(primaryTotal)}<span className="pr-val-denom"> / {primaryTotalMax}</span></strong>
                </div>
              )}
              <div className="pr-results__cell pr-results__cell--red">
                <label>Mention</label>
                <strong>{report.mention ?? '—'}</strong>
              </div>
              <div className="pr-results__cell pr-results__cell--red">
                <label>Rang</label>
                <strong>{report.classRank ?? '—'}<span className="pr-val-denom"> / {report.classSize ?? '—'}</span></strong>
              </div>
              <div className="pr-results__cell">
                <label>Conduite</label>
                <strong>{report.conductRating ? CONDUCT_LABELS[report.conductRating] : '—'}</strong>
              </div>
              <div className="pr-results__cell">
                <label>Abs. non justifiées</label>
                <strong>{report.attendanceAbsent != null ? `${report.attendanceAbsent} j` : '0 h'}</strong>
              </div>
              <div className="pr-results__cell">
                <label>Abs. justifiées</label>
                <strong>{report.attendanceExcused != null ? `${report.attendanceExcused} j` : '—'}</strong>
              </div>
              <div className="pr-results__cell">
                <label>Retards</label>
                <strong>
                  {report.attendanceLateMinutes != null
                    ? `${fmtHours(report.attendanceLateMinutes)} h`
                    : report.attendanceLate != null ? report.attendanceLate : '0 h'}
                </strong>
              </div>
              {report.honorCouncil && (
                <div className="pr-results__cell pr-results__cell--honor">
                  <strong>🏆 Tableau d'honneur</strong>
                </div>
              )}
            </div>
          </div>
          {/* Class stats */}
          <div className="pr-results__section pr-results__section--class">
            <div className="pr-results__section-title">Statistiques de la classe</div>
            <div className="pr-results__cells">
              <div className="pr-results__cell">
                <label>Moy. de la classe</label>
                <strong>{fmtS(report.classAverage)}</strong>
              </div>
              <div className="pr-results__cell pr-results__cell--high pr-results__cell--red">
                <label>Plus forte moy.</label>
                <strong>{fmtS(report.classHighest)}</strong>
              </div>
              <div className="pr-results__cell pr-results__cell--low pr-results__cell--red">
                <label>Plus faible moy.</label>
                <strong>{fmtS(report.classLowest)}</strong>
              </div>
              <div className="pr-results__cell">
                <label>Effectif</label>
                <strong>{report.classSize ?? '—'}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* ── Moyenne générale en lettres ──────────────────────────────────── */}
        {displayAverage != null && (
          <div className="pr-avg-words">
            <span className="pr-avg-words__label">Moyenne générale en lettres :</span>
            <span className="pr-avg-words__value">{scoreToFrench(Number(fmtS(displayAverage).replace(',', '.')))}</span>
            <span className="pr-avg-words__denom">sur {isPrimary ? 'dix' : 'vingt'}</span>
          </div>
        )}

        {/* ── Rentrée suivante (primaire) : pour que les parents se préparent ── */}
        {isPrimary && report.nextTerm && (
          <div className="pr-next-term">
            <span className="pr-next-term__label">📅 {report.nextTerm.label} :</span>
            <span className="pr-next-term__date">{report.nextTerm.dateLabel}</span>
            <span className="pr-next-term__hint">— Merci de préparer la rentrée de votre enfant.</span>
          </div>
        )}

        {/* ── Rappel des périodes précédentes (2e et 3e trimestres) ; au dernier trimestre :
              moyenne annuelle et décision du conseil des professeurs ───────────────────── */}
        {recap && (recap.previous.length > 0 || recap.isLastTerm) && (
          <div className={`pr-annual-bar${recap.isLastTerm ? '' : ' pr-annual-bar--compact'}`}>
            {recap.previous.map((p) => (
              <div key={p.termNumber} className="pr-annual-bar__cell">
                <label>{p.label}</label>
                <strong className={p.average != null && p.average < threshold ? 'pr-val--fail' : 'pr-val--pass'}>
                  {p.average != null ? fmtS(p.average) : '—'}<span className="pr-val-denom"> / {denom}</span>
                </strong>
              </div>
            ))}
            {recap.isLastTerm && (
              <div className="pr-annual-bar__decision">
                <label>Décision du conseil des professeurs</label>
                <strong className={`pr-annual-bar__decision-text ${annualFailing ? 'pr-val--fail' : 'pr-val--pass'}`}>{recap.councilDecision ?? '—'}</strong>
                {canEditDecision && <CouncilDecisionEditor reportId={id} recap={recap} />}
              </div>
            )}
          </div>
        )}

        {/* ── Comments ───────────────────────────────────────────────────── */}
        <div className="pr-comments">
          <div className="pr-comment-box">
            <div className="pr-comment-box__label">Appréciations du Professeur Principal</div>
            <div className="pr-comment-box__text">
              {report.teacherComment ? `« ${report.teacherComment} »` : <span className="pr-comment-box__empty">&nbsp;</span>}
            </div>
          </div>
          <div className="pr-comment-box">
            <div className="pr-comment-box__label">Appréciations de la Direction</div>
            <div className="pr-comment-box__text">
              {report.principalComment ? `« ${report.principalComment} »` : <span className="pr-comment-box__empty">&nbsp;</span>}
            </div>
          </div>
        </div>

        {/* ── Signature row ──────────────────────────────────────────────── */}
        <div className="pr-signatures">
          <div className="pr-sig">
            {report.classTeacherSignature
              ? <div className="pr-sig__area pr-sig__area--signed"><img src={report.classTeacherSignature} alt="Signature du titulaire" /></div>
              : <div className="pr-sig__area" />}
            <div className="pr-sig__line" />
            <div className="pr-sig__name">{report.class?.teacher?.name ?? ''}</div>
            <div className="pr-sig__label">Le Professeur Principal</div>
          </div>
          <div className="pr-sig pr-sig--stamp">
            <div className={`pr-sig__area pr-sig__area--stamp${digitalStamp ? ' pr-sig__area--stamped' : ''}`} />
            {digitalStamp && <img className="pr-sig__stamp-img" src={digitalStamp} alt="Cachet de l'établissement" />}
            <div className="pr-sig__label pr-sig__label--stamp">Cachet de l'établissement</div>
          </div>
          <div className="pr-sig">
            {/* Signature du directeur (Personnalisation) : seulement sur un bulletin publié */}
            {report.status === 'PUBLISHED' && ident.directorSignature
              ? <div className="pr-sig__area pr-sig__area--signed"><img src={ident.directorSignature} alt="Signature du directeur" /></div>
              : <div className="pr-sig__area" />}
            <div className="pr-sig__line" />
            <div className="pr-sig__name">{ident.directorName || (ident.name ? `Direction — ${ident.name}` : 'Le Directeur')}</div>
            <div className="pr-sig__label">{report.directorSex === 'F' ? 'La Directrice' : report.directorSex === 'M' ? 'Le Directeur' : 'La Direction'}</div>
          </div>
          <div className="pr-sig pr-sig--visa">
            <div className="pr-sig__area" />
            <div className="pr-sig__line" />
            <div className="pr-sig__date">Vu le : ___ / ___ / ______</div>
            <div className="pr-sig__label">Visa des Parents</div>
          </div>
        </div>

        {/* ── Footer ─────────────────────────────────────────────────────── */}
        <div className="pr-footer">
          <span>{ident.name}</span>
          <span className="pr-footer__security">
            N° Série : <strong>{report.securityCode ?? fallbackSerial(report)}</strong>
            {' '}· Vérifier sur{' '}
            <span className="pr-footer__verify-url">{window.location.origin}/verify</span>
          </span>
        </div>

        </div>
      </div>
    </div>
  );
}
