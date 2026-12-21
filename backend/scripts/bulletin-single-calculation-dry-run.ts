/** Read-only comparison of stored published report cards against raw-mark calculations. */
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { calculerBulletin, calculerBulletinPrimaire, classStatistics } from '../../shared/grade-averages.cjs';
import { appreciationOn20 } from '../src/common/utils/appreciation.util';
import { primarySubjectCoefficient, primarySubjectMaxForSubject, isPrimaryEnglish } from '../src/modules/pdf/pdf.service';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const comparable = (value: unknown) => value != null && typeof value === 'object' && 'toNumber' in value
  ? (value as { toNumber: () => number }).toNumber()
  : value;
const eq = (a: unknown, b: unknown) => {
  const left = comparable(a), right = comparable(b);
  return left === right || (left == null && right == null);
};
const isPrimary = (level: string | null) => /^\s*(CI|CP\s*[12]?|CE\s*[12]|CM\s*[12])\s*$/i.test(level ?? '');
const quote = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = (rows: Record<string, unknown>[]) => {
  const headers = Object.keys(rows[0] ?? {});
  return '\uFEFF' + [headers.map(quote).join(','), ...rows.map((r) => headers.map((h) => quote(r[h])).join(','))].join('\r\n') + '\r\n';
};
const raw = (g: any) => [g.noteInterro1, g.noteInterro2, g.noteInterro3, g.noteInterro4, g.noteDevoir, g.noteComposition]
  .map((v) => v == null ? '' : String(v)).join('|');

async function main() {
  const output = path.resolve(process.argv.find((a) => a.startsWith('--output='))?.slice(9)
    ?? path.join(__dirname, '..', 'bulletin-single-calculation-dry-run.csv'));
  const prisma = new PrismaClient();
  try {
    const reports = await prisma.reportCard.findMany({
      include: {
        class: { select: { id: true, name: true, level: true } },
        student: { select: { admissionNumber: true, user: { select: { name: true } } } },
        grades: { include: { subject: { select: { id: true, nameFr: true, nameEn: true, code: true, category: true, maxScore: true } } } },
      },
      orderBy: [{ classId: 'asc' }, { academicYear: 'asc' }, { termNumber: 'asc' }],
    });
    const enrolments = await prisma.classStudent.findMany({
      where: { academicYear: { in: [...new Set(reports.map((r) => r.academicYear))] } },
      select: { classId: true, academicYear: true, studentId: true },
    });
    const classSizeByYear = new Map<string, number>();
    for (const e of enrolments) {
      const key = `${e.classId}|${e.academicYear}`;
      classSizeByYear.set(key, (classSizeByYear.get(key) ?? 0) + 1);
    }
    const groups = new Map<string, typeof reports>();
    for (const r of reports) {
      const key = `${r.classId}|${r.academicYear}|${r.termNumber}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const rows: Record<string, unknown>[] = [];
    const newByReport = new Map<string, any>();
    let changed = 0, changedRank = 0, changedMention = 0;
    for (const [key, group] of groups) {
      const calculated = group.map((r) => {
        const primary = isPrimary(r.class.level);
        const subjectInputs = r.grades.map((g: any) => ({
          ...g,
          coefficient: primary ? primarySubjectCoefficient(g.subject, r.class.level) : (g.coefficient ?? 1),
          maxScore: primary ? primarySubjectMaxForSubject(g.subject, r.class.level) : 20,
          english: primary && isPrimaryEnglish(g.subject),
        }));
        const result = primary ? calculerBulletinPrimaire(subjectInputs) : calculerBulletin(subjectInputs);
        const oldAverage = r.overallAverage;
        return { r, primary, result, oldAverage, newAverage: result.overallAverage,
          newMention: result.overallAverage == null ? null : appreciationOn20(primary ? result.overallAverage * 2 : result.overallAverage, 'fr') };
      });
      const stats = classStatistics(calculated.map((x) => ({ id: x.r.id, average: x.newAverage })));
      stats.classSize = classSizeByYear.get(`${group[0].classId}|${group[0].academicYear}`) ?? stats.classSize;
      for (const x of calculated) newByReport.set(x.r.id, { ...x, stats });
      for (const x of calculated) {
        const oldRank = x.r.classRank;
        const newRank = stats.ranks.get(x.r.id) ?? null;
        const oldMention = x.r.mention;
        const rankChanged = !eq(oldRank, newRank);
        const mentionChanged = !eq(oldMention, x.newMention);
        const subjectChanged = x.r.grades.some((g: any, i: number) => {
          const next = x.result.subjects[i];
          return !eq(g.moyenneMatiere ?? g.score, next.moyenneMatiere) ||
            !eq(g.weightedScore, x.primary ? next.points : next.weightedScore);
        });
        const classChanged = !eq(x.r.classSize, stats.classSize) || !eq(x.r.classAverage, stats.classAverage) ||
          !eq(x.r.classHighest, stats.classHighest) || !eq(x.r.classLowest, stats.classLowest);
        const any = subjectChanged || !eq(x.oldAverage, x.newAverage) || rankChanged || mentionChanged || classChanged;
        if (any) changed++;
        if (rankChanged) changedRank++;
        if (mentionChanged) changedMention++;
        rows.push({
          reportId: x.r.id, student: x.r.student.user?.name ?? x.r.student.admissionNumber,
          admissionNumber: x.r.student.admissionNumber, class: x.r.class.name, level: x.r.class.level,
          academicYear: x.r.academicYear, term: x.r.termName, status: x.r.status,
          primaryOwnRules: x.primary ? 'yes: configured scale/coefficient, English excluded, general mark /10 floored to 2 decimals' : 'no',
          subject: '', rawMarks: '', oldSubjectAverage: '', newSubjectAverage: '', oldPoints: '', newPoints: '',
          oldGeneralAverage: x.oldAverage, newGeneralAverage: x.newAverage,
          oldMention, newMention: x.newMention, oldRank, newRank,
          oldClassSize: x.r.classSize, newClassSize: stats.classSize,
          oldClassAverage: x.r.classAverage, newClassAverage: stats.classAverage,
          oldHighest: x.r.classHighest, newHighest: stats.classHighest,
          oldLowest: x.r.classLowest, newLowest: stats.classLowest,
          rankChanged, mentionChanged,
        });
        x.r.grades.forEach((g: any, i: number) => {
          const next = x.result.subjects[i];
          rows.push({
            reportId: x.r.id, student: x.r.student.user?.name ?? x.r.student.admissionNumber,
            admissionNumber: x.r.student.admissionNumber, class: x.r.class.name, level: x.r.class.level,
            academicYear: x.r.academicYear, term: x.r.termName,
            primaryOwnRules: x.primary ? 'yes: scale-specific points; English excluded from totals' : 'no',
            subject: g.subject.nameFr ?? g.subject.nameEn, rawMarks: raw(g), storedMoyenneMatiere: g.moyenneMatiere,
            oldSubjectAverage: g.moyenneMatiere ?? g.score, newSubjectAverage: next.moyenneMatiere,
            oldPoints: g.weightedScore, newPoints: x.primary ? next.points : next.weightedScore,
            storedAverageDifference: g.moyenneMatiere == null || next.moyenneMatiere == null ? '' : round2(g.moyenneMatiere - next.moyenneMatiere),
            generalAverage: x.newAverage,
          });
        });
      }
    }
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const allHeaders = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    fs.writeFileSync(output, '\uFEFF' + [allHeaders.map(quote).join(','), ...rows.map((row) => allHeaders.map((header) => quote(row[header])).join(','))].join('\r\n') + '\r\n', 'utf8');
    console.log('READ-ONLY DRY RUN — no database writes performed');
    console.log(`Report cards (all statuses, levels, terms): ${reports.length}`);
    console.log(`Bulletins with changed subject/general average, rank, mention, or class statistics: ${changed}`);
    console.log(`Bulletins with changed rank: ${changedRank}`);
    console.log(`Bulletins with changed mention: ${changedMention}`);
    console.log('Primary rule difference: subject averages are normalized to /20 for display; points use each subject scale and primary coefficient; English is excluded; general average is /10 and floored to 2 decimals.');
    console.log(`CSV: ${output}`);
    const targets = reports.filter((r) => /KOUAME Adjo Therese Hermine|AGBOYI Paul|GOLI Paul Reine Esther Mavie/i.test(r.student.user?.name ?? ''));
    for (const r of targets) {
      const x = newByReport.get(r.id);
      const st = x.stats;
      console.log(`TARGET ${r.student.user?.name ?? r.student.admissionNumber} | ${r.class.name} | ${r.academicYear} | ${r.termName}`);
      console.log(`CLASS old n/avg/high/low: ${r.classSize}/${r.classAverage}/${r.classHighest}/${r.classLowest}; new: ${st.classSize}/${st.classAverage}/${st.classHighest}/${st.classLowest}`);
      for (const g of r.grades as any[]) {
        const i = r.grades.indexOf(g), n = x.result.subjects[i];
        console.log(`SUBJECT ${g.subject.nameFr} raw=${raw(g)} stored=${g.moyenneMatiere} corrected=${n.moyenneMatiere} storedPoints=${g.weightedScore} correctedPoints=${x.primary ? n.points : n.weightedScore}`);
      }
      console.log(`GENERAL old=${r.overallAverage} new=${x.newAverage}; mention old=${r.mention} new=${x.newMention}; rank old=${r.classRank} new=${st.ranks.get(r.id) ?? null}`);
    }
  } finally { await prisma.$disconnect(); }
}
main().catch((error) => { console.error(error.message ?? error); process.exit(1); });
