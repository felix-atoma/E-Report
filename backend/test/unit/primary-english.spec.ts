import QRCode from 'qrcode';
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
    expect(isPrimaryEnglish({ nameFr: 'Je sais écrire les mots (Dictée)', code: 'DIC', category: 'ANGLAIS' })).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'Je sais écrire les mots (Dictée)', code: 'D/ S', category: 'ANGLAIS' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'Education artistique (Dessin)', code: 'DS', category: 'ANGLAIS' })).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'Grammaire', nameEn: 'English Grammar', code: 'GR', category: 'ANGLAIS' })).toBe(false);
    // Section anglaise choisie dans Matières : Reading Comprehension, Dictation…
    expect(isPrimaryEnglish({ nameFr: 'Reading Comprehension', category: 'ANGLAIS' })).toBe(true);
    expect(isPrimaryEnglish({ nameFr: 'Reading Comprehension', category: 'LANGUES' })).toBe(false);
    expect(isPrimaryEnglish({ nameFr: 'English Writing', code: 'EW' })).toBe(true);
  });

  it('uses class and subject rules for primary coefficients and scales', () => {
    const coef = (nameFr: string, level: string) => primarySubjectCoefficient({ nameFr }, level);
    expect(coef('Lecture', 'CP1')).toBe(1);
    expect(primarySubjectMaxForSubject({ nameFr: 'Lecture', maxScore: 20 }, 'CP2')).toBe(10);
    expect(primarySubjectMaxForSubject({ nameFr: 'Reading Comprehension', category: 'ANGLAIS', maxScore: 10 }, 'CP2')).toBe(20);
    expect(primarySubjectMaxForSubject({ nameFr: 'English Grammar', maxScore: 10 }, 'CM2')).toBe(20);
    expect(primarySubjectMaxForSubject({ nameFr: 'English Writing', code: 'EW', maxScore: 10 }, 'CM2')).toBe(20);
    expect(primarySubjectMaxForSubject({ nameFr: 'Grammaire', nameEn: 'English Grammar', code: 'GR', category: 'ANGLAIS', maxScore: 10 }, 'CM2')).toBe(20);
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
    afterEach(() => jest.restoreAllMocks());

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
      expect(out).toContain('class="pr-grades-wrap pr-grades-wrap--primary"');
      expect(table).toContain('Français');
      expect(table).not.toContain('Anglais');
      expect(table.match(/<col style="width:/g)).toHaveLength(12);
      expect(out).toContain('.pr-grades--primary { table-layout: fixed; }');
      expect(out).toContain('Appréciations du Professeur Principal');
      expect(out).not.toContain('Appréciations de la Direction');
      expect(out).toContain('class="pr-extra"');
      expect(out.slice(tableEnd)).toContain('Anglais');
      expect(table).toContain('7,00 / 10'); // le français est une matière de coefficient 1, sur 10
    });

    it('creates a standalone English bulletin with its own total and average', async () => {
      const d: any = data('CM2');
      d.grades = [
        { ...grade('Français', 14), subject: { nameFr: 'Français', nameEn: 'French', code: 'FR', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Reading Comprehension', 12), subject: { nameFr: 'Reading Comprehension', nameEn: 'Compréhension de lecture', code: 'RC', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Oral', 13), subject: { nameFr: 'English Oral', nameEn: 'Anglais oral', code: 'OE', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Dictée', 14), subject: { nameFr: 'Dictée', nameEn: 'Dictation / Spelling', code: 'D/ S', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Grammar', 15), subject: { nameFr: 'English Grammar', nameEn: 'Grammaire', code: 'EG', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('English Writing', 15), subject: { nameFr: 'English Writing', nameEn: 'Expression écrite anglaise', code: 'ER', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Grammaire', 15), subject: { nameFr: 'Grammaire', nameEn: 'English Grammar', code: 'GR', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Compréhension de lecture', 16), subject: { nameFr: 'Compréhension de lecture', nameEn: 'Reading Comprehension', code: 'LFR', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Mathématiques', 17), subject: { nameFr: 'Mathématiques', nameEn: 'Mathematics', code: 'MCM', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade("(J'apprends à dire) Récitation", 16), subject: { nameFr: "(J'apprends à dire) Récitation", nameEn: 'Recitation', code: 'REC', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Education artistique (Dessin)', 16), subject: { nameFr: 'Education artistique (Dessin)', nameEn: 'Arts (Drawing)', code: 'DS', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade("J'apprends à écrire (Copie)", 16), subject: { nameFr: "J'apprends à écrire (Copie)", nameEn: 'Copying', code: 'CP', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade("J'apprends à lire (Lecture)", 16), subject: { nameFr: "J'apprends à lire (Lecture)", nameEn: 'Reading', code: 'LEC', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade("J'apprends à parler (Langage)", 16), subject: { nameFr: "J'apprends à parler (Langage)", nameEn: 'Speaking', code: 'LG', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade("Je sais écrire les mots (Dictée)", 16), subject: { nameFr: "Je sais écrire les mots (Dictée)", nameEn: 'Word Dictation', code: 'DIC', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Mathématiques (Calcul écrit)', 16), subject: { nameFr: 'Mathématiques (Calcul écrit)', nameEn: 'Mathematics (Written Calculation)', code: 'CEET', maxScore: 20, category: 'ANGLAIS' } },
        { ...grade('Problème', 16), subject: { nameFr: 'Problème', nameEn: 'Problem Solving', code: 'PBCP', maxScore: 20, category: 'ANGLAIS' } },
      ];
      d.englishOnly = true;
      const out = await html(d);
      expect(out).toContain('ENGLISH REPORT');
      expect(out).toContain('Reading Comprehension');
      expect(out).toContain('Oral English');
      expect(out).toContain('Dictation / Spelling');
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
      expect(out).not.toContain('MCM');
      expect(out).not.toContain('Français');
      expect(out).toContain('69,00 / 100');
      expect(out).toContain('69,00%');
      expect(out).toContain('English average (%)');
      expect(out).toContain('69,00%</strong>');
      expect(out).not.toContain('6,90 / 10');
    });

    it('counts each English subject out of 20 in the total points', async () => {
      const d: any = data('CM2');
      const englishSubjects: Array<[string, string, number]> = [
        ['Reading Comprehension', 'RC', 12],
        ['Oral English', 'OE', 13],
        ['Dictation / Spelling', 'D/ S', 14],
        ['English Grammar', 'EG', 15],
        ['English Writing', 'ER', 15],
      ];
      d.grades = englishSubjects.map(([nameFr, code, score]) => ({
        ...grade(nameFr, score),
        subject: { nameFr, code, maxScore: 20, category: 'ANGLAIS' },
      }));
      d.englishOnly = true;

      const out = await html(d);

      expect(out).toContain('69,00 / 100');
    });

    it('marks an unpublished English bulletin as a preview', async () => {
      const d: any = data('CM2');
      d.report.id = 'ac0b87cf-37f1-4dfb-91ca-d580fd1b497c';
      d.report.status = 'DRAFT';
      d.englishOnly = true;
      d.draftPreview = true;

      const qrSpy = jest.spyOn(QRCode, 'toDataURL');
      const out = await html(d);

      expect(qrSpy).toHaveBeenCalledWith(
        'http://localhost:5173/verify?code=2027T1-AC0B-87CF',
        expect.objectContaining({ margin: 0, width: 220, errorCorrectionLevel: 'M' }),
      );
      expect(out).toContain('class="prh__qr"');
      expect(out).toContain('UNPUBLISHED PREVIEW — ENGLISH REPORT');
    });

    it('puts the published security code in the verification URL QR', async () => {
      const d: any = data('CM2');
      d.report.securityCode = '2027T1-SECURE-CODE';
      const qrSpy = jest.spyOn(QRCode, 'toDataURL');

      const out = await html(d);

      expect(qrSpy).toHaveBeenCalledWith(
        'http://localhost:5173/verify?code=2027T1-SECURE-CODE',
        expect.objectContaining({ margin: 0, width: 220, errorCorrectionLevel: 'M' }),
      );
      expect(out).toContain('class="prh__qr"');
    });

    it('uses 50% as the passing threshold for the English average', async () => {
      const d: any = data('CM2');
      d.grades = [grade('Reading Comprehension', 7, {
        subject: { nameFr: 'Reading Comprehension', maxScore: 20, category: 'ANGLAIS' },
      })];
      d.englishOnly = true;

      const out = await html(d);

      expect(out).toContain('35,00%');
      expect(out).toContain('prh__val--fail">35,00%</td>');
      expect(out).toContain('pr-val--fail">35,00%</strong>');
    });

    it('secondary school: English stays a normal subject in the table', async () => {
      const d: any = data('3ème');
      d.grades = [
        grade('SVT', 14, { coefficient: 4, weightedScore: 56 }),
        grade('Anglais', 18, { coefficient: 2, weightedScore: 36 }),
      ];
      const out = await html(d);
      expect(out).not.toContain('class="pr-extra"');
      expect(out).toContain('Anglais');
      expect(out).toMatch(/<td class="pr-grades__col-matiere">SVT<\/td>[\s\S]*?<td>4<\/td>/);
    });
  });
});
