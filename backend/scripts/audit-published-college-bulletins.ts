/** Read-only audit of recalculated averages for every published collège bulletin. */
import { PrismaClient } from '@prisma/client';
import { calculerMoyenneBulletin } from '../../shared/grade-averages.cjs';
import { appreciationOn20 } from '../src/common/utils/appreciation.util';
import * as fs from 'fs';
import * as path from 'path';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const isCollege = (level: string | null) => /^(6|5|4|3)(e|è|eme|ème)/i.test(level ?? '');
const csv = (value: unknown) => {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  return `"${text.replace(/"/g, '""')}"`;
};
const same = (a: unknown, b: unknown) => a === b || (a == null && b == null);

async function main() {
  const outputPath = path.resolve(process.argv.find((a) => a.startsWith('--output='))?.slice(9)
    ?? path.join(__dirname, '..', 'bulletin-correction-dry-run.csv'));
  const prisma = new PrismaClient();
  try {
    const reports = await prisma.reportCard.findMany({
      where: { status: 'PUBLISHED' },
      include: {
        class: { select: { id: true, name: true, level: true } },
        student: { include: { user: { select: { name: true } } } },
        grades: { include: { subject: { select: { nameFr: true, nameEn: true } } } },
      },
      orderBy: [{ classId: 'asc' }, { academicYear: 'asc' }, { termNumber: 'asc' }],
    });
    const collegeReports = reports.filter((r) => isCollege(r.class.level));
    const groups = new Map<string, typeof collegeReports>();
    for (const report of collegeReports) {
      const key = `${report.classId}|${report.academicYear}|${report.termNumber}`;
      groups.set(key, [...(groups.get(key) ?? []), report]);
    }

    const rows: Record<string, unknown>[] = [];
    const categoryStudents = { averageOnly: new Set<string>(), rank: new Set<string>(), mention: new Set<string>(), passFail: new Set<string>() };
    let changedBulletins = 0;
    for (const group of groups.values()) {
      const computed = group.map((report) => {
        const subjects = report.grades.map((grade) => {
          const result = calculerMoyenneBulletin(
            [grade.noteInterro1, grade.noteInterro2, grade.noteInterro3, grade.noteInterro4],
            grade.noteDevoir, grade.noteComposition, grade.coefficient ?? 1, 20,
          );
          const next = result.moyenneMatiere ?? grade.moyenneMatiere ?? grade.score ?? null;
          return { subject: grade.subject.nameFr ?? grade.subject.nameEn, oldAverage: grade.moyenneMatiere ?? grade.score ?? null, newAverage: next };
        });
        const valid = report.grades.map((grade, i) => ({
          points: subjects[i].newAverage == null ? null : round2(Number(subjects[i].newAverage) * (grade.coefficient ?? 1)),
          coefficient: grade.coefficient ?? 1,
        })).filter((g) => g.points != null);
        const totalCoef = valid.reduce((sum, g) => sum + g.coefficient, 0);
        const newAverage = totalCoef > 0
          ? round2(valid.reduce((sum, g) => sum + Number(g.points), 0) / totalCoef)
          : null;
        return { report, subjects, newAverage, newMention: newAverage == null ? null : appreciationOn20(newAverage, 'fr') };
      });
      const sorted = [...computed].sort((a, b) => (b.newAverage ?? 0) - (a.newAverage ?? 0));
      const rankById = new Map(sorted.map((item, index) => [item.report.id, index + 1]));
      for (const item of computed) {
        const { report } = item;
        const oldPass = report.overallAverage == null ? null : report.overallAverage >= 10;
        const newPass = item.newAverage == null ? null : item.newAverage >= 10;
        const averageChanged = !same(report.overallAverage, item.newAverage);
        const rankChanged = !same(report.classRank, rankById.get(report.id));
        const mentionChanged = !same(report.mention, item.newMention);
        const passFailChanged = !same(oldPass, newPass);
        const studentId = report.studentId;
        if (averageChanged || rankChanged || mentionChanged || passFailChanged) changedBulletins++;
        if (rankChanged) categoryStudents.rank.add(studentId);
        if (mentionChanged) categoryStudents.mention.add(studentId);
        if (passFailChanged) categoryStudents.passFail.add(studentId);
        if (averageChanged && !rankChanged && !mentionChanged && !passFailChanged) categoryStudents.averageOnly.add(studentId);
        rows.push({
          report_id: report.id, student_id: report.studentId, student: report.student.user?.name ?? report.student.admissionNumber,
          admission_number: report.student.admissionNumber, class: report.class.name, level: report.class.level,
          academic_year: report.academicYear, term: report.termName, published_at: report.publishedAt?.toISOString() ?? '',
          old_subject_averages: item.subjects.map((s) => `${s.subject}: ${s.oldAverage ?? ''}`).join(' | '),
          new_subject_averages: item.subjects.map((s) => `${s.subject}: ${s.newAverage ?? ''}`).join(' | '),
          old_general_average: report.overallAverage, new_general_average: item.newAverage,
          old_rank: report.classRank, new_rank: rankById.get(report.id), old_mention: report.mention,
          new_mention: item.newMention, old_pass_fail: oldPass == null ? '' : oldPass ? 'PASS' : 'FAIL',
          new_pass_fail: newPass == null ? '' : newPass ? 'PASS' : 'FAIL',
          average_changed: averageChanged, rank_changed: rankChanged, mention_changed: mentionChanged,
          pass_fail_changed: passFailChanged,
        });
      }
    }

    const headers = Object.keys(rows[0] ?? {
      report_id: '', student_id: '', student: '', admission_number: '', class: '', level: '', academic_year: '', term: '', published_at: '',
      old_subject_averages: '', new_subject_averages: '', old_general_average: '', new_general_average: '', old_rank: '', new_rank: '',
      old_mention: '', new_mention: '', old_pass_fail: '', new_pass_fail: '', average_changed: '', rank_changed: '', mention_changed: '', pass_fail_changed: '',
    });
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '\uFEFF' + [headers.map(csv).join(','), ...rows.map((row) => headers.map((h) => csv(row[h])).join(','))].join('\r\n') + '\r\n', 'utf8');
    console.log('READ-ONLY DRY RUN — no database writes performed');
    console.log(`Published collège bulletins: ${collegeReports.length}`);
    console.log(`Students with any changed value: ${new Set(rows.filter((r) => r.average_changed || r.rank_changed || r.mention_changed || r.pass_fail_changed).map((r) => r.student_id)).size}`);
    console.log(`Changed in average only: ${categoryStudents.averageOnly.size}`);
    console.log(`Changed rank: ${categoryStudents.rank.size}`);
    console.log(`Changed mention: ${categoryStudents.mention.size}`);
    console.log(`Changed pass/fail: ${categoryStudents.passFail.size}`);
    console.log(`Bulletins with at least one changed value: ${changedBulletins}`);
    console.log(`CSV: ${outputPath}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error.message ?? error); process.exit(1); });
