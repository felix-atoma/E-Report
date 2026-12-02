import { PdfService, ReportCardData, isPrimaryEnglish, primarySubjectCoefficient, primarySubjectMaxForSubject, primaryTotals } from '../../src/modules/pdf/pdf.service';

/** Primaire : l'anglais est noté à part (encadré à côté du tableau), hors total, moyenne et rang. */
describe('primary school — English graded separately', () => {
  const g = (nameFr: string, moy20: number, maxScore = 20) => ({ moyenneMatiere: moy20, coefficient: maxScore <= 10 ? 1 : 2, subject: { nameFr, maxScore } });

  it('recognises the English subject', () => {
    expect(isPrimaryEnglish({ nameFr: 'Anglais' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'Langue anglaise' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'English' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'Français' })).toBe(false);
    expect(isPrimaryEnglish(null)).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'Grammaire', nameEn: 'English Grammar', category: 'LANGUES' })).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'Français', nameEn: 'French', category: 'ANGLAIS' })).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'Dictée', nameEn: 'Dictation / Spelling', category: 'ANGLAIS' })).toBe(true);
    // Section anglaise choisie dans Matières : Reading Comprehension, Dictation…
    expect(isPrimaryEnglish({ nameFr: 'Reading Comprehension', category: 'ANGLAIS' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'Reading Comprehension', category: 'LANGUES' })).toBe(false);
  });

  it('uses class and subject rules for primary coefficients and scales', () => {
    const coef = (nameFr: string, level: string) => primarySubjectCoefficient({ nameFr }, level);
    expect(coef('Lecture', 'CP1')).toBe(1);
    expect(primarySubjectMaxForSubject({ nameFr: 'Lecture', maxScore: 20 }, 'CP2')).toBe(10);
    expect(coef('Dictée et Questions', 'CE1')).toBe(2);
    expect(coef('Calcul écrit', 'CE2')).toBe(2);
    expect(coef('Problème', 'CE2')).toBe(2);
    expect(coef('Étude de texte', 'CE1')).toBe(1);
    expect(coef('Étude de texte', 'CM1')).toBe(2);
    expect(coef('Calcul écrit', 'CM2')).toBe(2);
    expect(coef('Lecture', 'CM2')).toBe(1);
  });

  it('returns the primary overall average directly on 10', () => {
    const result = primaryTotals([
      { moyenneMatiere: 20, subject: { nameFr: 'Dictée et questions' } },
      { moyenneMatiere: 10, subject: { nameFr: 'Lecture' } },
    ], 'CE1');
    expect(result.average10).toBe(8.33);
  });

  it('applies subject coefficients to the maximum, not again to earned points', () => {
    const grades = [
      { moyenneMatiere: 10, coefficient: 2, subject: { nameFr: 'Maths', maxScore: 20 } },
      { moyenneMatiere: 10, coefficient: 2, subject: { nameFr: 'Français', maxScore: 20 } },
      { moyenneMatiere: 10, coefficient: 2, subject: { nameFr: 'Sciences', maxScore: 20 } },
      ...[3, 3, 3, 2, 2, 2, 2].map((mark, i) => ({ moyenneMatiere: mark * 2, coefficient: 1, subject: { nameFr: `Matière ${i}`, maxScore: 10 } })),
    ];
    expect(primaryTotals(grades)).toEqual({ total: 47, max: 130, average10: 3.61 });
  });

  it('leaves English out of the total and the average', () => {
    // Français 16/20 + Calcul 8/10 (= 16/20) → 24 / 30 → 8/10 → 16/20 ; l'anglais (4/20) ne change rien
    const without = primaryTotals([g('Français', 16), g('Calcul', 16, 10)]);
    const withEnglish = primaryTotals([g('Français', 16), g('Calcul', 16, 10), g('Anglais', 4)]);
    expect(withEnglish).toEqual(without);
    expect(withEnglish).toEqual({ total: 24, max: 30, average10: 8 });
  });

  describe('bulletin HTML', () => {
    const service = new PdfService({ get: (_k: string, d?: any) => d } as any, { enabled: false } as any);
    const grade = (nameFr: string, moy: number, extra: Record<string, any> = {}) => ({
      subjectId: nameFr, moyenneMatiere: moy, score: moy, coefficient: 2, weightedScore: moy,
      subject: { nameFr, maxScore: 20 }, ...extra,
    });
    const data = (classLevel: string): ReportCardData => ({
      report: { id: 'r1', termName: '1er trimestre', academicYear: '2026-2027', termNumber: 1, status: 'PUBLISHED',
        overallAverage: 14, classRank: 2, classSize: 30 } as any,
      student: { admissionNumber: 'M1', user: { name: 'Kofi' } } as any,
      grades: [grade('Français', 14), grade('Anglais', 18, { rangMatiere: 1, appreciation: 'Très bien' })] as any,
      className: 'CM2', classLevel,
      institution: { name: 'École', address: null, phone: null, motto: null, logo: null, crest: null, stamp: null, brandingSettings: {} },
    } as any);
    const html = (d: ReportCardData) => (service as any).buildHtml(d) as Promise<string>;

    it('CM2: separates English from the general bulletin and totals', async () => {
      const out = await html(data('CM2'));
      const tableStart = out.indexOf('<table class="pr-grades pr-grades--primary"');
      const tableEnd = out.indexOf('</table>', tableStart) + '</table>'.length;
      const table = out.slice(tableStart, tableEnd);
      expect(table).toContain('Français');
      expect(table).not.toContain('Anglais');
      expect(out).toContain('class="pr-extra"');
      expect(out.slice(tableEnd)).toContain('Anglais');
      expect(table).toContain('7,00 / 10'); // le français est une matière de coefficient 1, sur 10
    });

    it('creates a standalone English bulletin with its own total and average', async () => {
      const d: any = data('CM2');
      d.grades = [
        grade('Français', 14),
        { ...grade('Reading Comprehension', 12), subject: { nameFr: 'Reading Comprehension', nameEn: 'Compréhension de lecture', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Oral', 13), subject: { nameFr: 'English Oral', nameEn: 'Anglais oral', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Dictée', 14), subject: { nameFr: 'Dictée', nameEn: 'Dictation / Spelling', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Expression écrite et grammaire', 15), subject: { nameFr: 'Expression écrite et grammaire', nameEn: 'English Writing and Grammar', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Grammar', 15), subject: { nameFr: 'English Grammar', nameEn: 'Grammaire', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Writing', 15), subject: { nameFr: 'English Writing', nameEn: 'Expression écrite anglaise', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Grammaire', 15), subject: { nameFr: 'Grammaire', nameEn: 'English Grammar', maxScore: 20, category: 'LANGUES' } },
        { ...grade('Compréhension de lecture', 16), subject: { nameFr: 'Compréhension de lecture', nameEn: 'Reading Comprehension', maxScore: 20, category: 'FRANCAIS' } },
        { ...grade('Mathématiques', 17), subject: { nameFr: 'Mathématiques', nameEn: 'Mathematics', maxScore: 20, category: 'ANGLAIS' } },
        ...[
          "(J'apprends à dire) Récitation",
          'Education artistique (Dessin)',
          "J'apprends à écrire (Copie)",
          "J'apprends à lire (Lecture)",
          "J'apprends à parler (Langage)",
          "Je sais écrire les mots (Dictée)",
          'Mathématiques (Calcul écrit)',
          'Problème',
        ].map((nameFr) => ({
          ...grade(nameFr, 16),
          subject: { nameFr, nameEn: nameFr, maxScore: 20, category: 'ANGLAIS' },
        })),
        { ...grade('Français', 19), subject: { nameFr: 'Français', nameEn: 'French', maxScore: 20, category: 'ANGLAIS' } },
      ];
      d.englishOnly = true;
      const out = await html(d);
      expect(out).toContain('ENGLISH REPORT');
      expect(out).toContain('Reading Comprehension');
      expect(out).toContain('Oral English');
      expect(out).toContain('Dictation / Spelling');
      expect(out).toContain('English Writing and Grammar');
      expect(out).toContain('English Grammar');
      expect(out).toContain('English Writing');
      expect(out).not.toContain('Compréhension de lecture');
      expect(out).not.toContain('Anglais oral');
      expect(out).not.toContain('Grammaire');
      expect(out).not.toContain('Expression écrite et grammaire');
      expect(out.match(/>English Grammar<\/td>/g)).toHaveLength(1);
      expect(out).not.toContain('Mathématiques');
      expect(out).not.toContain('Récitation');
      expect(out).not.toContain('Education artistique');
      expect(out).not.toContain('Copie');
      expect(out).not.toContain('Lecture');
      expect(out).not.toContain('Langage');
      expect(out).not.toContain('Dictée');
      expect(out).not.toContain('Calcul écrit');
      expect(out).not.toContain('Problème');
      expect(out).not.toContain('Français');
      expect(out).toContain('42,00 / 60');
      expect(out).toContain('7,00 / 10');
    });

    it('secondary school: English stays a normal subject in the table', async () => {
      const out = await html(data('3ème'));
      expect(out).not.toContain('class="pr-extra"');
      expect(out).toContain('Anglais');
    });
  });
});
