/**
 * Dry-run-first recomputation of published collège bulletins.
 *
 *   npm run bulletins:recompute -- --list-11
 *   npm run bulletins:recompute -- --classId=<id> --academicYear=<year> --termNumber=<n>
 *   npm run bulletins:recompute -- --classId=<id> --academicYear=<year> --termNumber=<n> --apply
 */
import { PrismaClient } from '@prisma/client';
import { calculerMoyenneBulletin } from '../../shared/grade-averages.cjs';
import { appreciationOn20 } from '../src/common/utils/appreciation.util';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const args = process.argv.slice(2);
const arg = (key: string) => args.find((v) => v.startsWith(`--${key}=`))?.slice(key.length + 3);

async function main() {
  const prisma = new PrismaClient();
  try {
    if (args.includes('--list-11')) {
      const reports = await prisma.reportCard.findMany({
        where: { status: 'PUBLISHED' },
        select: { classId: true, academicYear: true, termNumber: true, class: { select: { name: true, level: true } } },
      });
      const groups = new Map<string, { classId: string; academicYear: string; termNumber: number; className: string; level: string | null; count: number }>();
      for (const r of reports) {
        const key = `${r.classId}|${r.academicYear}|${r.termNumber}`;
        const group = groups.get(key) ?? { classId: r.classId, academicYear: r.academicYear, termNumber: r.termNumber, className: r.class.name, level: r.class.level, count: 0 };
        group.count++;
        groups.set(key, group);
      }
      console.table([...groups.values()].filter((g) => g.count === 11));
      return;
    }

    const classId = arg('classId');
    const academicYear = arg('academicYear');
    const termNumber = Number(arg('termNumber'));
    if (!classId || !academicYear || !Number.isInteger(termNumber) || termNumber < 1) {
      throw new Error('Provide --classId=<id> --academicYear=<year> --termNumber=<n>, or use --list-11. No records were changed.');
    }

    const reports = await prisma.reportCard.findMany({
      where: { classId, academicYear, termNumber, status: 'PUBLISHED' },
        include: { class: { select: { id: true, name: true, level: true, institutionId: true } }, student: { include: { user: { select: { name: true } } } }, grades: true },
      orderBy: { student: { user: { name: 'asc' } } },
    });
    if (!reports.length) throw new Error('No published reports found for this class, year, and term.');
    const level = reports[0].class.level ?? '';
    if (/\b(CI|CP|CE|CM)\b/i.test(level)) throw new Error(`Target ${reports[0].class.name} (${level}) is primary; this script targets collège only.`);

    const calculated = reports.map((report) => {
      const gradeChanges = report.grades.map((g) => {
        const c = calculerMoyenneBulletin([g.noteInterro1, g.noteInterro2, g.noteInterro3, g.noteInterro4], g.noteDevoir, g.noteComposition, g.coefficient ?? 1, 20);
        const average = c.moyenneMatiere ?? (g.moyenneMatiere ?? g.score ?? null);
        const points = c.weightedScore ?? (average == null ? null : round2(average * (g.coefficient ?? 1)));
        return { id: g.id, average, points, appreciation: average == null ? null : appreciationOn20(average, 'fr') };
      });
      const validGrades = gradeChanges.filter((g) => g.average != null && g.points != null);
      const coefficientTotal = validGrades.reduce((s, g) => s + (report.grades.find((x) => x.id === g.id)?.coefficient ?? 1), 0);
      const totalPoints = round2(validGrades.reduce((s, g) => s + g.points!, 0));
      const average = coefficientTotal > 0 ? round2(totalPoints / coefficientTotal) : null;
      return { report, gradeChanges, totalPoints, average, mention: average == null ? null : appreciationOn20(average, 'fr') };
    });
    const ranked = [...calculated].sort((a, b) => (b.average ?? 0) - (a.average ?? 0));
    const rankById = new Map(ranked.map((r, i) => [r.report.id, i + 1]));
    const averages = calculated.map((r) => r.average ?? 0);
    const classAverage = round2(averages.reduce((s, v) => s + v, 0) / averages.length);
    const highest = round2(Math.max(...averages));
    const lowest = round2(Math.min(...averages));
    const rows = calculated.map((r) => ({
      student: r.report.student.user?.name ?? r.report.student.admissionNumber,
      beforeAverage: r.report.overallAverage, afterAverage: r.average,
      beforeRank: r.report.classRank, afterRank: rankById.get(r.report.id),
      beforeClassAverage: r.report.classAverage, afterClassAverage: classAverage,
      beforeHighest: r.report.classHighest, afterHighest: highest,
      beforeLowest: r.report.classLowest, afterLowest: lowest,
      beforePoints: round2(r.report.grades.reduce((s, g) => s + (g.weightedScore ?? 0), 0)), afterPoints: r.totalPoints,
    }));
    console.log(`${args.includes('--apply') ? 'APPLY' : 'DRY RUN'}: ${reports[0].class.name}, ${academicYear}, T${termNumber}; ${reports.length} published report(s)`);
    console.table(rows);
    if (!args.includes('--apply')) {
      console.log('Dry run only; pass --apply to update saved grade/report values and regenerate PDFs.');
      return;
    }

    for (const item of calculated) {
      await prisma.$transaction([
        ...item.gradeChanges.map((g) => prisma.grade.update({ where: { id: g.id }, data: { moyenneMatiere: g.average, score: g.average ?? 0, weightedScore: g.points, appreciation: g.appreciation } })),
        prisma.reportCard.update({ where: { id: item.report.id }, data: {
          overallAverage: item.average, mention: item.mention, classRank: rankById.get(item.report.id), classSize: reports.length,
          classAverage, classHighest: highest, classLowest: lowest,
        } }),
      ]);
    }
    await prisma.$disconnect();
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../src/app.module');
    const { ReportsService } = await import('../src/modules/reports/reports.service');
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
    try {
      const reportsService = app.get(ReportsService);
      for (const r of reports) await reportsService.regeneratePdf(r.id, r.class.institutionId);
    } finally {
      await app.close();
    }
    console.log(`Updated ${reports.length} reports and regenerated their PDFs.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
