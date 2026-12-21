import { appreciationOn20 } from '../../common/utils/appreciation.util';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import archiver = require('archiver');
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService, isPrimaryLevel, isSecondaryLevel, isPrimaryEnglish, primaryTotals, nextTermStart, primarySubjectMax, primarySubjectMaxForSubject, primarySubjectCoefficient } from '../pdf/pdf.service';
import { AttendanceService, resolveTermRange, TermAttendance } from '../attendance/attendance.service';
import { suggestConduct, ConductSuggestion } from './conduct-suggestion';
import {
  annualSettings, annualAverage as computeAnnualAverage, proposedDecision, expectedTermCount as termCountFor, rankWithTies, thresholdOnScale,
} from './annual';
import { AiService } from '../ai/ai.service';
import { calculerMoyenneBulletin, calculerBulletin, calculerBulletinPrimaire, classStatistics } from '../../../../shared/grade-averages.cjs';

const CONDUCT_LABELS_FR: Record<string, string> = {
  TRES_BIEN: 'Très bien', BIEN: 'Bien', ASSEZ_BIEN: 'Assez bien',
  PASSABLE: 'Passable', MEDIOCRE: 'Médiocre', MAUVAISE: 'Mauvaise',
};
import { Role } from '../../common/enums/role.enum';
import { CreateReportDto } from './dto/create-report.dto';
import { UpdateReportDto } from './dto/update-report.dto';
import { TitulaireEntryDto } from './dto/titulaire-entry.dto';
import { BulkZipDto } from './dto/bulk-zip.dto';

type TitulaireCommentReport = {
  student: { sex: string | null; admissionNumber: string; user: { name: string } | null };
  class: { name: string; level: string | null; teacher?: { sex: string | null } | null };
  grades: Array<{
    moyenneMatiere: number | null;
    score: number;
    coefficient: number;
    noteInterro1?: number | null;
    noteInterro2?: number | null;
    noteInterro3?: number | null;
    noteInterro4?: number | null;
    noteDevoir?: number | null;
    noteComposition?: number | null;
    subject: { nameFr: string; maxScore: number | null; category: string | null };
  }>;
  termName: string;
  overallAverage: number | null;
  mention: string | null;
  classRank: number | null;
  classSize: number | null;
  classAverage: number | null;
  conductRating: string | null;
  attendanceAbsent: number | null;
  attendanceLateMinutes: number | null;
};

/** Mention calculée avec la moyenne générale de la classe convertie sur 20 pour le barème commun. */
function computeMention(avg: number, level?: string | null): string {
  return appreciationOn20(isPrimaryLevel(level) ? avg * 2 : avg, 'fr');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateSecurityCode(academicYear: string, termNumber: number): string {
  const parts = academicYear.split('-');
  const sy = (parts[0] ?? '').slice(-2);
  const ey = (parts[1] ?? String(Number(parts[0] ?? '2024') + 1)).slice(-2);
  const rand = (n: number) =>
    Array.from({ length: n }, () =>
      CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
    ).join('');
  return `${sy}${ey}T${termNumber}-${rand(4)}-${rand(4)}`;
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    private readonly pdf: PdfService,
    private readonly attendance: AttendanceService,
    private readonly ai: AiService,
  ) {}

  async palmares(
    institutionId: string,
    filters: { classId?: string; academicYear?: string; termName?: string },
  ) {
    const where: any = {
      class: { institutionId },
      status: 'PUBLISHED',
    };
    if (filters.classId) where.classId = filters.classId;
    if (filters.academicYear) where.academicYear = filters.academicYear;
    if (filters.termName) where.termName = filters.termName;

    const reports = await this.prisma.reportCard.findMany({
      where,
      include: {
        student: { include: { user: { select: { name: true } } } },
        class: { select: { id: true, name: true, level: true } },
        grades: { include: { subject: { select: { maxScore: true, nameFr: true, nameEn: true, code: true, category: true } } } },
      },
      orderBy: [{ classRank: 'asc' }, { overallAverage: 'desc' }],
    });
    const groups = new Map<string, any[]>();
    for (const report of reports as any[]) {
      const key = `${report.classId}|${report.academicYear}|${report.termNumber}`;
      groups.set(key, [...(groups.get(key) ?? []), report]);
    }
    const corrected = new Map<string, any>();
    for (const group of groups.values()) {
      const stats = classStatistics(group.map((report) => ({ id: report.id, average: this.computeOverallAverage(report.grades, report.class.level) })));
      for (const report of group) corrected.set(report.id, {
        overallAverage: this.computeOverallAverage(report.grades, report.class.level),
        classRank: stats.ranks.get(report.id) ?? null,
        classSize: stats.classSize,
        classAverage: stats.classAverage,
        classHighest: stats.classHighest,
        classLowest: stats.classLowest,
      });
    }
    return (reports as any[]).map(({ grades, ...report }) => ({
      ...report,
      ...corrected.get(report.id),
      mention: corrected.get(report.id)?.overallAverage == null ? null : computeMention(corrected.get(report.id).overallAverage, report.class.level),
    }));
  }

  async findAll(
    institutionId: string,
    userId: string,
    role: Role,
    filters: { classId?: string; studentId?: string; academicYear?: string; termNumber?: number },
  ) {
    const where: any = { class: { institutionId } };

    if (role === Role.TEACHER) {
      where.OR = [
        { createdById: userId },
        { class: { teacherId: userId } },
        { class: { subjects: { some: { teacherId: userId } } } },
      ];
    }
    if (role === Role.STUDENT) {
      const student = await this.prisma.student.findFirst({ where: { userId } });
      if (student) where.studentId = student.id;
    }
    if (role === Role.PARENT) {
      const children = await this.prisma.student.findMany({ where: { parentId: userId }, select: { id: true } });
      where.studentId = { in: children.map((c) => c.id) };
    }

    if (filters.classId) where.classId = filters.classId;
    if (filters.studentId) where.studentId = filters.studentId;
    if (filters.academicYear) where.academicYear = filters.academicYear;
    if (filters.termNumber) where.termNumber = filters.termNumber;

    const reports = await this.prisma.reportCard.findMany({
      where,
      include: {
        student: { include: { user: { select: { name: true } } } },
        class: { select: { id: true, name: true, level: true } },
        createdBy: { select: { id: true, name: true } },
        grades: { include: { subject: { select: { maxScore: true } } } },
      },
      orderBy: [{ academicYear: 'desc' }, { termNumber: 'desc' }, { student: { admissionNumber: 'asc' } }],
    });
    const reportsWithObservationAverages = reports.map((report) => {
      const grades = 'grades' in report ? report.grades : [];
      const primary = isPrimaryLevel(report.class?.level);
      const computedAverage = grades.length ? this.computeOverallAverage(grades as any, report.class?.level) : null;
      const observationAverage = computedAverage == null ? null : computedAverage * (primary ? 2 : 1);
      return { ...report, observationAverage };
    });

    // Page du titulaire (une classe, un trimestre) : conduite proposée pour chaque élève
    if ((role === Role.TEACHER || role === Role.ADMIN) && filters.classId && filters.termNumber && reports.length) {
      const suggestions = await this.conductSuggestions(institutionId, reports);
      return reportsWithObservationAverages.map((r) => ({ ...r, conductSuggestion: suggestions.get(r.id) ?? null }));
    }
    return reportsWithObservationAverages;
  }

  /**
   * Conduite proposée par bulletin : absences non justifiées, retards et dossier disciplinaire
   * de la période du bulletin. Proposition seulement : le titulaire décide.
   */
  private async conductSuggestions(
    institutionId: string,
    reports: Array<{ id: string; studentId: string; classId: string; academicYear: string; termType: any; termNumber: number;
      attendanceAbsent?: number | null; attendanceLate?: number | null; warnings?: number | null }>,
  ): Promise<Map<string, ConductSuggestion>> {
    const out = new Map<string, ConductSuggestion>();
    if (!reports.length) return out;

    const attendancePeriods = new Map<string, {
      classId: string; academicYear: string; termType: string; termNumber: number;
    }>();
    for (const r of reports) {
      if (r.attendanceAbsent != null && r.attendanceLate != null) continue;
      const period = {
        classId: r.classId,
        academicYear: r.academicYear,
        termType: String(r.termType ?? 'TRIMESTRE'),
        termNumber: r.termNumber,
      };
      attendancePeriods.set(JSON.stringify(period), period);
    }
    const attendanceByPeriod = new Map<string, Map<string, TermAttendance>>();
    await Promise.all([...attendancePeriods.entries()].map(async ([key, period]) => {
      const attendance = await this.attendance.computeTermAttendance(
        period.classId, period.academicYear, period.termType, period.termNumber, institutionId,
      );
      attendanceByPeriod.set(key, attendance);
    }));

    const inst = await this.prisma.institution.findUnique({ where: { id: institutionId }, select: { academicSettings: true } });
    // Période de chaque bulletin, puis dossier disciplinaire des élèves concernés sur l'ensemble
    const ranges = new Map(reports.map((r) => [r.id,
      resolveTermRange(inst?.academicSettings, r.academicYear, String(r.termType ?? 'TRIMESTRE'), r.termNumber)]));
    const starts = [...ranges.values()].filter(Boolean).map((x) => x!.start.getTime());
    const ends = [...ranges.values()].filter(Boolean).map((x) => x!.end.getTime());
    const records = starts.length
      ? await this.prisma.disciplinaryRecord.findMany({
        where: {
          institutionId,
          studentId: { in: [...new Set(reports.map((r) => r.studentId))] },
          date: { gte: new Date(Math.min(...starts)), lte: new Date(Math.max(...ends) + 86_400_000) },
        },
        select: { studentId: true, type: true, date: true },
      })
      : [];
    for (const r of reports) {
      const range = ranges.get(r.id);
      const periodKey = JSON.stringify({
        classId: r.classId,
        academicYear: r.academicYear,
        termType: String(r.termType ?? 'TRIMESTRE'),
        termNumber: r.termNumber,
      });
      const attendance = attendanceByPeriod.get(periodKey)?.get(r.studentId);
      const discipline = range
        ? records.filter((d) => d.studentId === r.studentId && d.date >= range.start && d.date.getTime() < range.end.getTime() + 86_400_000)
        : [];
      out.set(r.id, suggestConduct({
        absentDays: r.attendanceAbsent ?? attendance?.absentDays,
        lateCount: r.attendanceLate ?? attendance?.lateCount,
        warnings: r.warnings,
        discipline,
      }));
    }
    return out;
  }

  async findOne(id: string, institutionId: string, userId?: string, role?: Role) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id, class: { institutionId } },
      include: {
        student: {
          include: {
            user: { select: { name: true, profileImage: true } },
            parent: { select: { id: true, name: true } },
          },
        },
        class: {
          select: {
            id: true, name: true, level: true, series: true,
            teacher: { select: { id: true, name: true, sex: true } },
            subjects: { include: { subject: { select: { id: true, nameFr: true, code: true, passMark: true } } }, orderBy: { subject: { nameFr: 'asc' } } },
          },
        },
        createdBy: { select: { id: true, name: true } },
        grades: {
          include: { subject: { select: { id: true, nameFr: true, nameEn: true, code: true, passMark: true, maxScore: true, category: true } } },
          orderBy: { coefficient: 'desc' },
        },
      },
    });
    if (!report) throw new NotFoundException('Report card not found');

    if (role === Role.TEACHER && userId) {
      const hasAccess = await this.prisma.class.findFirst({
        where: {
          id: report.classId,
          OR: [
            { teacherId: userId },
            { subjects: { some: { teacherId: userId } } },
          ],
        },
      });
      if (!hasAccess && report.createdById !== userId) {
        throw new ForbiddenException('You do not have access to this report');
      }
    }
    // Parents et élèves : uniquement leurs bulletins (avant : n'importe quel bulletin de l'école)
    if ((role === Role.PARENT && report.student?.parentId !== userId) ||
        (role === Role.STUDENT && report.student?.userId !== userId)) {
      throw new NotFoundException('Report card not found');
    }

    // Signature du titulaire (celle de ses fiches de notes) pour le bas du bulletin
    const classTeacherSignature = await this.titulaireSignature(
      report.class?.teacher?.id, report.classId, report.academicYear, report.termNumber,
    );
    const directorSex = await this.directorSex(institutionId);
    // Primaire : date de la rentrée suivante (dates réglées dans Paramètres)
    let nextTerm: { label: string; dateLabel: string } | null = null;
    if (isPrimaryLevel(report.class?.level)) {
      const inst = await this.prisma.institution.findUnique({ where: { id: institutionId }, select: { academicSettings: true } });
      nextTerm = nextTermStart(inst?.academicSettings, report.academicYear, report.termType, report.termNumber);
    }
    const conductSuggestion = role === Role.TEACHER || role === Role.ADMIN
      ? (await this.conductSuggestions(institutionId, [report as any])).get(report.id) ?? null
      : null;
    const termRecap = await this.termRecap({ ...report, classLevel: report.class?.level }, institutionId);
    const grades = report.grades.map((grade: any) => {
      const calculated = this.calculateSubject(grade, report.class?.level);
      return { ...grade, moyenneMatiere: calculated.moyenneMatiere, score: calculated.moyenneMatiere, weightedScore: calculated.weightedScore };
    });
    const calculatedOverallAverage = this.computeOverallAverage(grades as any, report.class?.level);
    const overallAverage = calculatedOverallAverage;
    const mention = overallAverage == null ? null : computeMention(overallAverage, report.class?.level);
    const classmates = await this.prisma.reportCard.findMany({
      where: { classId: report.classId, academicYear: report.academicYear, termNumber: report.termNumber,
        ...(report.status === 'PUBLISHED' ? { status: 'PUBLISHED' } : {}) },
      include: { grades: { include: { subject: { select: { maxScore: true } } } } },
    }) ?? [];
    const classAverages = classmates.map((r: any) => ({ id: r.id, average: this.computeOverallAverage(r.grades, report.class?.level) }));
    const stats = classStatistics(classAverages);
    const enrolments = await this.prisma.classStudent.findMany({
      where: { classId: report.classId, academicYear: report.academicYear }, select: { studentId: true },
    });
    stats.classSize = enrolments?.length || stats.classSize;
    const subjectRanks = new Map<string, number | null>();
    for (const grade of grades as any[]) {
      const candidates = classmates.map((r: any) => {
        const peer = r.grades.find((g: any) => g.subjectId === grade.subjectId);
        return { id: r.id, average: peer ? this.calculateSubject(peer, report.class?.level).moyenneMatiere : null };
      }).filter((x: any) => x.average != null).sort((a: any, b: any) => b.average - a.average);
      const index = candidates.findIndex((x: any) => x.id === report.id);
      if (index >= 0) {
        let rank = index + 1;
        while (rank > 1 && candidates[rank - 2].average === candidates[index].average) rank--;
        subjectRanks.set(grade.subjectId, rank);
      } else subjectRanks.set(grade.subjectId, null);
    }
    const gradesWithRanks = (grades as any[]).map((g) => ({ ...g, rangMatiere: subjectRanks.get(g.subjectId) ?? null }));
    // Avant publication, l'aperçu montre déjà les absences / retards calculés depuis les appels
    const attendanceFill = report.status !== 'PUBLISHED' ? await this.autoAttendanceFill(report as any, institutionId) : {};
    return {
      ...report,
      grades: gradesWithRanks,
      overallAverage,
      mention,
      classRank: stats.ranks.get(report.id) ?? null,
      classSize: stats.classSize,
      classAverage: stats.classAverage,
      classHighest: stats.classHighest,
      classLowest: stats.classLowest,
      ...attendanceFill,
      classTeacherSignature,
      directorSex,
      nextTerm,
      conductSuggestion,
      termRecap,
    };
  }

  private async directorSex(institutionId: string): Promise<string | null> {
    const director = await this.prisma.user.findFirst({
      where: { institutionId, role: Role.ADMIN, isActive: true, sex: { not: null } },
      select: { sex: true },
      orderBy: { createdAt: 'asc' },
    });
    return director?.sex ?? null;
  }

  /**
   * Rappel des périodes précédentes sur le bulletin : au 2e trimestre la moyenne du 1er ; au 3e celles
   * du 1er et du 2e, puis la moyenne annuelle et la décision du conseil des professeurs (calculées
   * comme le bulletin annuel : réglages de l'école, décision saisie à la main prioritaire).
   */
  async termRecap(
    report: {
      studentId: string; academicYear: string; termNumber: number; termType?: string | null;
      overallAverage: number | null; councilDecision?: string | null; councilDecisionManual?: boolean | null; classLevel?: string | null;
    },
    institutionId: string,
  ) {
    const [previousReports, inst] = await Promise.all([
      this.prisma.reportCard.findMany({
        where: {
          studentId: report.studentId, academicYear: report.academicYear, status: 'PUBLISHED',
          termNumber: { lt: report.termNumber }, class: { institutionId },
        },
        orderBy: { termNumber: 'asc' },
        include: { grades: { include: { subject: { select: { maxScore: true, nameFr: true, nameEn: true, code: true, category: true } } } } },
      }),
      this.prisma.institution.findUnique({ where: { id: institutionId }, select: { academicSettings: true } }),
    ]);
    const correctedPreviousReports = previousReports.map((r: any) => ({
      termNumber: r.termNumber, termType: r.termType,
      overallAverage: r.grades?.length ? this.computeOverallAverage(r.grades, report.classLevel) : r.overallAverage,
    }));
    const isSemester = report.termType === 'SEMESTRE';
    const label = (n: number) => `Moyenne du ${n === 1 ? '1er' : `${n}e`} ${isSemester ? 'semestre' : 'trimestre'}`;
    const previous = Array.from({ length: Math.max(0, report.termNumber - 1) }, (_, i) => i + 1).map((n) => ({
      termNumber: n,
      label: label(n),
      average: correctedPreviousReports.find((r) => r.termNumber === n)?.overallAverage ?? null,
    }));

    const expected = report.termType === 'TRIMESTRE' ? 3 : report.termType === 'SEMESTRE' ? 2 : null;
    const isLastTerm = expected != null && report.termNumber === expected;
    const settings = annualSettings(inst?.academicSettings);
    const annual = isLastTerm
      ? computeAnnualAverage([...correctedPreviousReports, { termNumber: report.termNumber, overallAverage: report.overallAverage }], expected!, settings.weighting)
      : null;
    const promotionThreshold = thresholdOnScale(settings.promotionThreshold, isPrimaryLevel(report.classLevel));
    const proposed = isLastTerm ? proposedDecision(annual, promotionThreshold) : null;
    const decisionManual = isLastTerm && !!report.councilDecisionManual;
    const councilDecision = decisionManual ? report.councilDecision ?? null : proposed;
    return {
      previous, isLastTerm, annualAverage: annual, councilDecision, promotionThreshold,
      proposedDecision: proposed, councilDecisionManual: decisionManual,
    };
  }

  /**
   * Signature du titulaire affichée sur le bulletin : la même que celle qu'il appose sur ses fiches
   * de notes. On prend de préférence sa fiche signée de cette classe et de ce trimestre, sinon sa
   * fiche signée la plus récente. Les validations administratives (« ADMIN_VERIFIED ») ne comptent pas.
   */
  private async titulaireSignature(
    teacherId: string | null | undefined, classId: string, academicYear: string, termNumber: number,
  ): Promise<string | null> {
    if (!teacherId) return null;
    const where = { signedById: teacherId, signedAt: { not: null }, signatureData: { not: null } };
    const exclude = { NOT: { signatureData: 'ADMIN_VERIFIED' } };
    const sameTerm = await this.prisma.gradeFiche.findFirst({
      where: { ...where, ...exclude, classId, academicYear, termNumber },
      orderBy: { signedAt: 'desc' },
      select: { signatureData: true },
    });
    if (sameTerm?.signatureData) return sameTerm.signatureData;
    const latest = await this.prisma.gradeFiche.findFirst({
      where: { ...where, ...exclude },
      orderBy: { signedAt: 'desc' },
      select: { signatureData: true },
    });
    return latest?.signatureData ?? null;
  }

  async create(dto: CreateReportDto, institutionId: string, createdById: string) {
    const cls = await this.prisma.class.findFirst({
      where: { id: dto.classId, institutionId },
      include: { students: { select: { studentId: true } } },
    });
    if (!cls) throw new NotFoundException('Class not found');

    const termName =
      dto.termName ||
      (dto.termType === 'SEMESTRE'
        ? `Semestre ${dto.termNumber}`
        : `Trimestre ${dto.termNumber}`);

    const created = await this.prisma.$transaction(
      cls.students.map((cs) =>
        this.prisma.reportCard.upsert({
          where: {
            studentId_academicYear_termNumber: {
              studentId: cs.studentId,
              academicYear: dto.academicYear,
              termNumber: dto.termNumber,
            },
          },
          create: {
            studentId: cs.studentId,
            classId: dto.classId,
            academicYear: dto.academicYear,
            termType: dto.termType as any,
            termNumber: dto.termNumber,
            termName,
            createdById,
            securityCode: generateSecurityCode(dto.academicYear, dto.termNumber),
          },
          update: {},
        }),
      ),
    );

    return { count: created.length, classId: dto.classId, termNumber: dto.termNumber };
  }

  async update(id: string, dto: UpdateReportDto, institutionId: string, userId: string, role: Role) {
    const report = await this.ensureEditable(id, institutionId, userId, role);
    const updated = await this.prisma.reportCard.update({ where: { id }, data: dto });
    // Correction par l'administrateur d'un bulletin déjà publié : journal + PDF refait pour les parents
    if (report.status === 'PUBLISHED') {
      await this.prisma.auditLog.create({
        data: { userId, action: 'ADMIN_CORRECTION', resource: 'ReportCard', resourceId: id, metadata: { fields: Object.keys(dto) } as any },
      }).catch(() => undefined);
      this.regeneratePdf(id, institutionId).catch((e) => this.logger.warn(`PDF non régénéré après correction ${id} : ${e?.message ?? e}`));
    }
    return updated;
  }

  /**
   * Après une correction de l'administrateur sur une fiche de notes (coefficient, note…) : les bulletins
   * déjà publiés de la classe pour ce trimestre sont recalculés (moyenne, mention, rang, statistiques
   * de la classe, moyenne annuelle au dernier trimestre) puis leurs PDF refaits.
   */
  @OnEvent('grades.corrected')
  async recomputePublishedClassTerm(payload: { classId: string; academicYear: string; termNumber: number; institutionId: string }) {
    const { classId, academicYear, termNumber, institutionId } = payload;
    try {
      const reports = await this.prisma.reportCard.findMany({
        where: { classId, academicYear, termNumber, status: 'PUBLISHED' },
        include: { grades: { include: { subject: { select: { maxScore: true, category: true } } } }, class: { select: { level: true } } },
      });
      if (!reports.length) return { recomputed: 0 };
      const averages = reports.map((r) => ({ r, avg: this.computeOverallAverage(r.grades as any, r.class.level) }));
      const statistics = classStatistics(averages.map((x) => ({ id: x.r.id, average: x.avg })));
      const rankMap = statistics.ranks;
      const classHighest = statistics.classHighest;
      const classLowest = statistics.classLowest;
      const classAverage = statistics.classAverage;

      const inst = await this.prisma.institution.findUnique({ where: { id: institutionId }, select: { academicSettings: true } });
      const settings = annualSettings(inst?.academicSettings);
      for (const { r, avg } of averages) {
        const expected = r.termType === 'SEMESTRE' ? 2 : r.termType === 'TRIMESTRE' ? 3 : null;
        let annual: { annualAverage?: number | null; councilDecision?: string | null } = {};
        if (expected !== null && r.termNumber === expected && avg !== null) {
          const prior = await this.prisma.reportCard.findMany({
            where: { studentId: r.studentId, academicYear, status: 'PUBLISHED', id: { not: r.id } },
            select: { termNumber: true, overallAverage: true },
          });
          const annualAverage = computeAnnualAverage([...prior, { termNumber: r.termNumber, overallAverage: avg }], expected, settings.weighting);
          annual = {
            annualAverage,
            councilDecision: (r as any).councilDecisionManual ? (r as any).councilDecision : proposedDecision(annualAverage, thresholdOnScale(settings.promotionThreshold, isPrimaryLevel(r.class.level))),
          };
        }
        await this.prisma.reportCard.update({
          where: { id: r.id },
          data: {
            overallAverage: avg, mention: avg !== null ? computeMention(avg, r.class.level) : null,
            classRank: rankMap.get(r.id), classSize: reports.length, classHighest, classLowest, classAverage, ...annual,
          },
        });
      }
      // PDF refaits en arrière-plan (les parents téléchargent la version corrigée)
      (async () => {
        for (const r of reports) await this.regeneratePdf(r.id, institutionId).catch(() => undefined);
      })();
      this.logger.log(`Correction : ${reports.length} bulletin(s) publiés recalculés (classe ${classId}, T${termNumber})`);
      return { recomputed: reports.length };
    } catch (err: any) {
      this.logger.error(`recomputePublishedClassTerm failed: ${err?.message ?? err}`);
      return { recomputed: 0 };
    }
  }

  async submit(id: string, institutionId: string, userId: string, role: Role) {
    const report = await this.ensureEditable(id, institutionId, userId, role);
    if (report.status !== 'DRAFT') throw new BadRequestException('Only DRAFT reports can be submitted');
    return this.prisma.reportCard.update({ where: { id }, data: { status: 'REVIEW' } });
  }

  /**
   * Moyenne générale d'un bulletin (sur 20) à partir de ses notes — celle calculée à la publication,
   * aussi utilisée par le conseil de classe avant que les bulletins soient publiés.
   */
  private calculateSubject(grade: any, level: string | null | undefined): any {
    if (isPrimaryLevel(level)) {
      return calculerBulletinPrimaire([{
        ...grade,
        coefficient: primarySubjectCoefficient(grade.subject, level),
        maxScore: primarySubjectMaxForSubject(grade.subject, level),
        english: isPrimaryEnglish(grade.subject),
      }]).subjects[0];
    }
    return calculerBulletin([grade]).subjects[0];
  }

  private computeOverallAverage(grades: Parameters<typeof primaryTotals>[0], level: string | null | undefined): number | null {
    // Primary rules use corrected raw mark averages, then their configured scale and coefficients.
    if (isPrimaryLevel(level)) {
      return calculerBulletinPrimaire((grades ?? []).map((grade: any) => ({
        ...grade, coefficient: primarySubjectCoefficient(grade.subject, level),
        maxScore: primarySubjectMaxForSubject(grade.subject, level), english: isPrimaryEnglish(grade.subject),
      }))).overallAverage;
    }
    if (!grades?.length) return null;
    return calculerBulletin(grades as any[]).overallAverage;
  }

  /** Seul le professeur titulaire de la classe relit et publie ses bulletins (l'admin garde ce droit). */
  private async assertTitulaireOrAdmin(classId: string, institutionId: string, userId: string, role: Role) {
    if (role === Role.ADMIN) return;
    const cls = await this.prisma.class.findFirst({
      where: { id: classId, institutionId },
      select: { teacherId: true },
    });
    if (!cls) throw new NotFoundException('Class not found');
    if (role !== Role.TEACHER || !userId || cls.teacherId !== userId) {
      throw new ForbiddenException('Seul le professeur titulaire de cette classe peut relire et publier ses bulletins');
    }
  }

  async publish(id: string, institutionId: string, userId: string, role: Role) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id, class: { institutionId } },
      include: {
        grades: {
          include: { subject: { select: { nameFr: true, passMark: true, maxScore: true, category: true } } },
        },
        student: {
          include: {
            user: { select: { name: true } },
            parent: { select: { id: true } },
          },
        },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true } } } },
      },
    });
    if (!report) throw new NotFoundException('Report card not found');
    // Publication : le professeur titulaire de la classe (ou l'administrateur)
    await this.assertTitulaireOrAdmin(report.classId, institutionId, userId, role);
    if (report.status !== 'REVIEW') throw new BadRequestException('Only REVIEW reports can be published');

    // Verify all teacher fiches are signed
    const classSubjects = await this.prisma.classSubject.findMany({
      where: { classId: report.classId },
    });
    const fiches = await this.prisma.gradeFiche.findMany({
      where: {
        classId: report.classId,
        academicYear: report.academicYear,
        termNumber: report.termNumber,
      },
    });
    const signedSubjectIds = new Set(
      fiches.filter((f) => f.signedAt).map((f) => f.subjectId),
    );
    const unsigned = classSubjects.filter((cs) => !signedSubjectIds.has(cs.subjectId));
    if (unsigned.length > 0) {
      throw new BadRequestException(
        `${unsigned.length} fiche(s) de notes non signée(s). Tous les professeurs doivent signer leur fiche avant la publication.`,
      );
    }

    // Compute overall average
    const grades = report.grades;
    const overallAverage = this.computeOverallAverage(grades, report.class.level);

    // Recompute class ranks for this class/year/term
    const siblings = await this.prisma.reportCard.findMany({
      where: {
        classId: report.classId,
        academicYear: report.academicYear,
        termNumber: report.termNumber,
        status: 'PUBLISHED',
      },
      include: { grades: true },
    });

    const allAverages = [
      ...siblings.map((r: any) => ({ id: r.id, avg: this.computeOverallAverage(r.grades as any, report.class.level) })),
      { id, avg: overallAverage },
    ];
    const statistics = classStatistics(allAverages.map((r) => ({ id: r.id, average: r.avg })));
    const rankMap = statistics.ranks;
    const enrolments = await this.prisma.classStudent.findMany({
      where: { classId: report.classId, academicYear: report.academicYear }, select: { studentId: true },
    });
    const classSize = enrolments?.length || statistics.classSize;
    const classHighest = statistics.classHighest;
    const classLowest = statistics.classLowest;
    const classAverage = statistics.classAverage;

    await this.prisma.$transaction(
      allAverages.filter((r) => r.avg != null).map((r) =>
        this.prisma.reportCard.update({
          where: { id: r.id },
          data: { classRank: rankMap.get(r.id), classSize, classHighest, classLowest, classAverage },
        }),
      ),
    );

    const mention = overallAverage !== null ? computeMention(overallAverage, report.class.level) : null;

    // Compute annual average on the last term
    const expectedTermCount =
      report.termType === 'SEMESTRE' ? 2 : report.termType === 'TRIMESTRE' ? 3 : null;
    const isLastTerm = expectedTermCount !== null && report.termNumber === expectedTermCount;

    let annualAverage: number | null = null;
    let councilDecision: string | null = null;

    if (isLastTerm && overallAverage !== null) {
      const [priorTerms, inst] = await Promise.all([
        this.prisma.reportCard.findMany({
          where: {
            studentId: report.studentId,
            academicYear: report.academicYear,
            status: 'PUBLISHED',
            id: { not: id },
          },
          select: { termNumber: true, overallAverage: true },
        }),
        this.prisma.institution.findUnique({ where: { id: institutionId }, select: { academicSettings: true } }),
      ]);
      // Règles de l'école (poids des périodes, seuil de passage) ; une période sans moyenne est ignorée
      const settings = annualSettings(inst?.academicSettings);
      annualAverage = computeAnnualAverage(
        [...priorTerms, { termNumber: report.termNumber, overallAverage }],
        expectedTermCount!,
        settings.weighting,
      );
      // Une décision saisie par l'admin ou le titulaire n'est pas écrasée
      councilDecision = (report as any).councilDecisionManual
        ? (report as any).councilDecision
        : proposedDecision(annualAverage, thresholdOnScale(settings.promotionThreshold, isPrimaryLevel(report.class.level)));
    }

    // Absences et retards : pré-remplis depuis les appels des professeurs ; une valeur corrigée par
    // le titulaire (champ non vide) est gardée, seuls les champs vides prennent le calcul.
    const attendanceData = await this.autoAttendanceFill(report as any, institutionId);

    const published = await this.prisma.reportCard.update({
      where: { id },
      data: {
        ...attendanceData,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        // Backfill a security code at publish time if one wasn't already
        // set at creation - covers reports created before this field existed,
        // or via any path that skipped generating one.
        securityCode: report.securityCode ?? generateSecurityCode(report.academicYear, report.termNumber),
        overallAverage,
        classRank: rankMap.get(id),
        classSize,
        classHighest,
        classLowest,
        classAverage,
        mention,
        annualAverage,
        councilDecision,
      },
      include: {
        student: {
          include: {
            user: { select: { name: true } },
            parent: { select: { id: true } },
          },
        },
      },
    });

    // Reload report with full grade detail for PDF
    const reportWithFullGrades = await this.prisma.reportCard.findFirst({
      where: { id },
      include: {
        grades: {
          include: { subject: { select: { nameFr: true, passMark: true, maxScore: true, category: true } } },
          orderBy: { coefficient: 'desc' },
        },
        student: {
          include: {
            user: { select: { name: true, profileImage: true } },
            parent: { select: { id: true } },
          },
        },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true } } } },
      },
    });

    // Attach fiche signature data to each grade for PDF rendering
    const ficheMap = new Map(fiches.map((f) => [f.subjectId, f]));
    if (reportWithFullGrades) {
      reportWithFullGrades.grades = reportWithFullGrades.grades.map((g: any) => ({
        ...g,
        ficheSignedAt: ficheMap.get(g.subjectId)?.signedAt ?? null,
        signatureData: ficheMap.get(g.subjectId)?.signatureData ?? null,
      }));
    }

    // Generate PDF in the background — don't block the response
    this.generateAndSavePdf(published, reportWithFullGrades ?? report, institutionId).catch((err) =>
      this.logger.error(`PDF generation failed for report ${id}`, err),
    );

    // Publishing this report may have changed every sibling's class rank. Refresh their
    // saved PDFs as well, otherwise older bulletins keep showing the ranking from before
    // this student was published.
    (async () => {
      for (const sibling of siblings) {
        await this.regeneratePdf(sibling.id, institutionId).catch((err) =>
          this.logger.warn(`PDF non régénéré après publication ${sibling.id} : ${err?.message ?? err}`),
        );
      }
    })();

    this.events.emit('report.published', { report: published, institutionId });

    return published;
  }

  // ─── PDF generation (called after publish) ───────────────────────────────

  private async generateAndSavePdf(published: any, reportWithGrades: any, institutionId: string) {
    const institution = await this.prisma.institution.findUnique({
      where: { id: institutionId },
      select: { name: true, country: true, countryMotto: true, address: true, phone: true, email: true, website: true, motto: true, logo: true, crest: true, stamp: true, brandingSettings: true, academicSettings: true },
    });
    if (!institution) return;

    const pdfUrl = await this.pdf.generateReportCardPdf({
      stampDelivery: 'ELECTRONIC',
      directorSex: await this.directorSex(institutionId),
      termRecap: await this.termRecap({ ...(published as any), classLevel: reportWithGrades.class?.level }, institutionId),
      report: {
        id: published.id,
        termName: published.termName,
        academicYear: published.academicYear,
        termNumber: published.termNumber, termType: (published as any).termType,
        overallAverage: published.overallAverage,
        classRank: published.classRank,
        classSize: published.classSize,
        classHighest: (published as any).classHighest ?? null,
        classLowest: (published as any).classLowest ?? null,
        classAverage: (published as any).classAverage ?? null,
        mention: published.mention,
        conductRating: published.conductRating,
        teacherComment: published.teacherComment,
        principalComment: published.principalComment,
        attendanceDays: published.attendanceDays,
        attendancePresent: published.attendancePresent,
        attendanceLate: (published as any).attendanceLate ?? null,
        attendanceAbsent: (published as any).attendanceAbsent ?? null,
        attendanceAbsentHours: (published as any).attendanceAbsentHours ?? null,
        attendanceExcused: (published as any).attendanceExcused ?? null,
        attendanceLateMinutes: (published as any).attendanceLateMinutes ?? null,
        honorCouncil: (published as any).honorCouncil ?? null,
        commendations: (published as any).commendations ?? null,
        warnings: (published as any).warnings ?? null,
        annualAverage: (published as any).annualAverage ?? null,
        councilDecision: (published as any).councilDecision ?? null,
        securityCode: (published as any).securityCode ?? null,
        status: published.status,
      },
      student: {
        admissionNumber: reportWithGrades.student.admissionNumber,
        dateOfBirth: reportWithGrades.student.dateOfBirth,
        sex: reportWithGrades.student.sex ?? null,
        user: reportWithGrades.student.user,
      },
      className: reportWithGrades.class.name,
      classLevel: reportWithGrades.class.level ?? null,
      classTeacherName: reportWithGrades.class.teacher?.name ?? null,
      classTeacherSignature: await this.titulaireSignature(reportWithGrades.class.teacher?.id, published.classId, published.academicYear, published.termNumber),
      grades: reportWithGrades.grades.map((g: any) => ({
        score: g.score,
        moyenneMatiere: g.moyenneMatiere,
        coefficient: g.coefficient,
        weightedScore: g.weightedScore,
        noteInterro1: g.noteInterro1,
        noteInterro2: g.noteInterro2,
        noteInterro3: g.noteInterro3,
        noteInterro4: g.noteInterro4,
        noteDevoir: g.noteDevoir,
        noteComposition: g.noteComposition,
        rangMatiere: g.rangMatiere,
        appreciation: g.appreciation,
        teacherComment: g.teacherComment,
        teacherName: g.teacherName,
        ficheSignedAt: g.ficheSignedAt ?? null,
        signatureData: g.signatureData ?? null,
        subject: { nameFr: g.subject.nameFr, passMark: g.subject.passMark, maxScore: g.subject.maxScore, category: (g.subject as any).category ?? null },
      })),
      institution,
    });

    await this.prisma.reportCard.update({
      where: { id: published.id },
      data: { pdfUrl },
    });

    this.logger.log(`PDF generated for report ${published.id}: ${pdfUrl}`);
  }

  async verifyByCode(securityCode: string) {
    const report = await this.prisma.reportCard.findFirst({
      where: { securityCode, status: 'PUBLISHED' },
      select: {
        id: true,
        securityCode: true,
        academicYear: true,
        termName: true,
        termNumber: true,
        overallAverage: true,
        mention: true,
        classRank: true,
        classSize: true,
        publishedAt: true,
        grades: { include: { subject: { select: { maxScore: true, category: true, nameFr: true, nameEn: true, code: true } } } },
        student: {
          select: {
            admissionNumber: true,
            user: { select: { name: true } },
          },
        },
        class: { select: { id: true, name: true, level: true, teacher: { select: { id: true, name: true } } } },
      },
    });
    if (!report) {
      return { valid: false, message: 'Code invalide ou bulletin non publié' };
    }
    const classmates = await this.prisma.reportCard.findMany({
      where: { classId: (report as any).class.id, academicYear: report.academicYear, termNumber: report.termNumber, status: 'PUBLISHED' },
      include: { grades: true },
    });
    const ranked = classmates.map((r: any) => ({ id: r.id, average: this.computeOverallAverage(r.grades, report.class?.level) }))
      .sort((a, b) => (b.average ?? 0) - (a.average ?? 0));
    const statistics = classStatistics(ranked);
    const rank = statistics.ranks.get(report.id) ?? null;
    const overallAverage = this.computeOverallAverage((report as any).grades, report.class?.level);
    const totalPoints = isPrimaryLevel(report.class?.level)
      ? primaryTotals((report as any).grades, report.class?.level).total
      : (report as any).grades.reduce((sum: number, g: any) => {
      const calc = calculerMoyenneBulletin([g.noteInterro1, g.noteInterro2, g.noteInterro3, g.noteInterro4], g.noteDevoir, g.noteComposition, g.coefficient ?? 1, 20);
      return sum + (calc.weightedScore ?? 0);
      }, 0);
    return {
      valid: true,
      studentName: report.student?.user?.name ?? report.student?.admissionNumber ?? '—',
      admissionNumber: report.student?.admissionNumber,
      className: report.class?.name,
      classLevel: report.class?.level,
      academicYear: report.academicYear,
      termName: report.termName,
      overallAverage,
      totalPoints: Math.round(totalPoints * 100) / 100,
      mention: overallAverage == null ? null : computeMention(overallAverage, report.class?.level),
      classRank: rank || null,
      classSize: statistics.classSize,
      classAverage: statistics.classAverage,
      classHighest: statistics.classHighest,
      classLowest: statistics.classLowest,
      publishedAt: report.publishedAt,
      securityCode: report.securityCode,
    };
  }

  /**
   * Absences / retards calculés depuis les appels des professeurs pour les champs que le titulaire
   * a laissés vides (null = « suivre les appels »). Un élève sans aucun appel dans une classe où
   * l'appel est fait compte 0 ; sans aucun appel dans la classe, rien n'est rempli.
   */
  private async autoAttendanceFill(
    report: { studentId: string; classId: string; academicYear: string; termType: any; termNumber: number;
      attendanceDays?: number | null; attendancePresent?: number | null; attendanceAbsent?: number | null; attendanceExcused?: number | null; attendanceLate?: number | null; attendanceLateMinutes?: number | null },
    institutionId: string,
    classAttendance?: Map<string, { attendanceDays: number; presentDays: number; absentDays: number; excusedDays: number; lateCount: number; lateMinutes: number }>,
  ) {
    const map = classAttendance ?? await this.attendance.computeTermAttendance(
      report.classId, report.academicYear, String(report.termType ?? 'TRIMESTRE'), report.termNumber, institutionId,
    );
    return this.autoAttendanceFillSync(map, report.studentId, report);
  }

  /** Même calcul, à partir des appels déjà chargés : remplit les clés de `current` qui valent null. */
  private autoAttendanceFillSync(
    map: Map<string, { attendanceDays: number; presentDays: number; absentDays: number; excusedDays: number; lateCount: number; lateMinutes: number }>,
    studentId: string,
    current: { attendanceDays?: number | null; attendancePresent?: number | null; attendanceAbsent?: number | null; attendanceExcused?: number | null; attendanceLate?: number | null; attendanceLateMinutes?: number | null },
  ) {
    if (!map.size) return {};
    const att = map.get(studentId) ?? { attendanceDays: 0, presentDays: 0, absentDays: 0, excusedDays: 0, lateCount: 0, lateMinutes: 0 };
    const auto = {
      attendanceDays: att.attendanceDays, attendancePresent: att.presentDays,
      attendanceAbsent: att.absentDays, attendanceExcused: att.excusedDays,
      attendanceLate: att.lateCount, attendanceLateMinutes: att.lateMinutes,
    };
    const data: Record<string, number> = {};
    for (const k of Object.keys(auto) as (keyof typeof auto)[]) {
      if (k in current ? current[k] == null : false) data[k] = auto[k];
    }
    return data;
  }

  async bulkTitulaireUpsert(dto: TitulaireEntryDto, institutionId: string, userId: string, role: Role) {
    const cls = await this.prisma.class.findFirst({
      where: { id: dto.classId, institutionId },
    });
    if (!cls) throw new NotFoundException('Class not found');

    if (role !== Role.ADMIN && cls.teacherId !== userId) {
      throw new ForbiddenException('Only the homeroom teacher or admin can update titulaire fields');
    }

    const termName =
      dto.termName ||
      (dto.termType === 'SEMESTRE'
        ? `Semestre ${dto.termNumber}`
        : `Trimestre ${dto.termNumber}`);

    // Bulletin déjà publié : « suivre les appels » (null) y écrit la valeur calculée, le bulletin reste complet
    const [existing, classAttendance] = await Promise.all([
      this.prisma.reportCard.findMany({
        where: { classId: dto.classId, academicYear: dto.academicYear, termNumber: dto.termNumber },
        select: { studentId: true, status: true },
      }),
      this.attendance.computeTermAttendance(dto.classId, dto.academicYear, dto.termType, dto.termNumber, institutionId),
    ]);
    const publishedIds = new Set(existing.filter((r) => r.status === 'PUBLISHED').map((r) => r.studentId));

    const results = await this.prisma.$transaction(
      dto.entries.map((entry) => {
        const {
          studentId, attendanceDays, attendancePresent,
          attendanceExcluded, attendanceAbsentHours, warnings, commendations,
          honorCouncil, conductRating, teacherComment,
        } = entry;

        // Absences / retards : seules les clés envoyées sont modifiées
        const att: Record<string, number | null> = {};
        for (const k of ['attendanceDays', 'attendancePresent', 'attendanceAbsent', 'attendanceExcused', 'attendanceLate', 'attendanceLateMinutes'] as const) {
          if (entry[k] !== undefined) att[k] = entry[k] ?? null;
        }
        const autoFill = publishedIds.has(studentId) ? this.autoAttendanceFillSync(classAttendance, studentId, att) : {};

        const fields = {
          attendanceDays, attendancePresent,
          attendanceExcluded, attendanceAbsentHours, warnings, commendations,
          honorCouncil, conductRating: conductRating as any, teacherComment,
          ...att,
          ...autoFill,
        };

        return this.prisma.reportCard.upsert({
          where: {
            studentId_academicYear_termNumber: {
              studentId,
              academicYear: dto.academicYear,
              termNumber: dto.termNumber,
            },
          },
          create: {
            studentId,
            classId: dto.classId,
            academicYear: dto.academicYear,
            termType: dto.termType as any,
            termNumber: dto.termNumber,
            termName,
            createdById: userId,
            ...fields,
          },
          update: fields,
        });
      }),
    );

    // Admin qui corrige des bulletins déjà publiés (conduite, absences, observation…) : PDF refaits
    if (role === Role.ADMIN && publishedIds.size) {
      const ids = results.filter((r) => publishedIds.has(r.studentId)).map((r) => r.id);
      await this.prisma.auditLog.create({
        data: { userId, action: 'ADMIN_CORRECTION', resource: 'TitulaireEntry', resourceId: dto.classId, metadata: { termNumber: dto.termNumber, reports: ids.length } as any },
      }).catch(() => undefined);
      (async () => { for (const id of ids) await this.regeneratePdf(id, institutionId).catch(() => undefined); })();
    }

    return { count: results.length };
  }

  /** Bulletins publiés avant l'ajout du code de sécurité : on en génère un (nécessaire au QR code). */
  private async ensureSecurityCode(report: { id: string; academicYear: string; termNumber: number; securityCode?: string | null }) {
    if (report.securityCode) return;
    const securityCode = generateSecurityCode(report.academicYear, report.termNumber);
    await this.prisma.reportCard.update({ where: { id: report.id }, data: { securityCode } });
    report.securityCode = securityCode;
  }

  async regeneratePdf(id: string, institutionId: string) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id, class: { institutionId }, status: 'PUBLISHED' },
      include: {
        grades: {
          include: { subject: { select: { nameFr: true, passMark: true, maxScore: true, category: true } } },
          orderBy: { coefficient: 'desc' },
        },
        student: {
          include: {
            user: { select: { name: true, profileImage: true } },
          },
        },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true } } } },
      },
    });
    if (!report) throw new NotFoundException('Published report card not found');
    await this.ensureSecurityCode(report);

    const classmates = await this.prisma.reportCard.findMany({
      where: { classId: report.classId, academicYear: report.academicYear, termNumber: report.termNumber, status: 'PUBLISHED' },
      include: { grades: { include: { subject: { select: { maxScore: true } } } } },
    });
    const correctedAverages = classmates.map((r: any) => ({ id: r.id, average: this.computeOverallAverage(r.grades, report.class.level) }));
    const correctedStats = classStatistics(correctedAverages);
    const corrected = {
      ...report,
      overallAverage: this.computeOverallAverage(report.grades as any, report.class.level),
      mention: (() => { const avg = this.computeOverallAverage(report.grades as any, report.class.level); return avg == null ? null : computeMention(avg, report.class.level); })(),
      classRank: correctedStats.ranks.get(report.id) ?? null,
      classSize: correctedStats.classSize,
      classAverage: correctedStats.classAverage,
      classHighest: correctedStats.classHighest,
      classLowest: correctedStats.classLowest,
    };

    const fiches = await this.prisma.gradeFiche.findMany({
      where: { classId: report.classId, academicYear: report.academicYear, termNumber: report.termNumber },
    });
    const ficheMap = new Map(fiches.map((f) => [f.subjectId, f]));
    const gradesWithFiche = report.grades.map((g: any) => ({
      ...g,
      ficheSignedAt: ficheMap.get(g.subjectId)?.signedAt ?? null,
      signatureData: ficheMap.get(g.subjectId)?.signatureData ?? null,
    }));

    await this.generateAndSavePdf(corrected, { ...corrected, grades: gradesWithFiche }, institutionId);

    const updated = await this.prisma.reportCard.findUnique({ where: { id }, select: { pdfUrl: true } });
    return { pdfUrl: updated?.pdfUrl };
  }

  /**
   * Régénère le PDF stocké (pdfUrl) de tous les bulletins publiés — après un changement de modèle.
   * Séquentiel pour ne pas saturer Puppeteer. Les anciens fichiers sont conservés : les liens déjà
   * envoyés par WhatsApp/e-mail continuent de fonctionner (avec l'ancien modèle).
   */
  async regeneratePublishedPdfs(
    options: {
      institutionId?: string;
      /** Seulement les bulletins sans PDF stocké (reprise après interruption). */
      onlyMissing?: boolean;
      onProgress?: (done: number, total: number, failed: number) => void;
    } = {},
  ): Promise<{ total: number; regenerated: number; failed: number }> {
    const reports = await this.prisma.reportCard.findMany({
      where: {
        status: 'PUBLISHED',
        ...(options.institutionId ? { class: { institutionId: options.institutionId } } : {}),
        ...(options.onlyMissing ? { pdfUrl: null } : {}),
      },
      select: { id: true, pdfUrl: true, class: { select: { institutionId: true } } },
      orderBy: { publishedAt: 'desc' },
    });

    let regenerated = 0;
    let failed = 0;
    for (const [i, r] of reports.entries()) {
      try {
        const { pdfUrl } = await this.regeneratePdf(r.id, r.class.institutionId);
        // Échec d'envoi vers Cloudinary → le service retombe sur un lien local (localhost) que les
        // parents ne peuvent pas ouvrir : on garde alors l'ancien lien.
        if (!pdfUrl || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(pdfUrl)) {
          await this.prisma.reportCard.update({ where: { id: r.id }, data: { pdfUrl: r.pdfUrl } });
          throw new Error(`upload failed, kept previous link (got ${pdfUrl ?? 'no url'})`);
        }
        regenerated++;
      } catch (err: any) {
        failed++;
        this.logger.warn(`regeneratePublishedPdfs: report ${r.id} failed — ${err?.message ?? err}`);
      }
      options.onProgress?.(i + 1, reports.length, failed);
    }
    return { total: reports.length, regenerated, failed };
  }

  async getAnnualReport(
    studentId: string, academicYear: string, institutionId: string,
    viewer?: { id: string; role: string },
  ) {
    // Parents et élèves : uniquement leur enfant / eux-mêmes (avant : n'importe quel élève de l'école)
    const ownership =
      viewer?.role === Role.PARENT ? { parentId: viewer.id } :
      viewer?.role === Role.STUDENT ? { userId: viewer.id } : {};
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, institutionId, ...ownership },
      include: { user: { select: { name: true, profileImage: true } } },
    });
    if (!student) throw new NotFoundException('Student not found');

    const reports = await this.prisma.reportCard.findMany({
      where: { studentId, academicYear, status: 'PUBLISHED', class: { institutionId } },
      include: {
        class: { select: { id: true, name: true, level: true, teacher: { select: { id: true, name: true } } } },
        grades: { include: { subject: { select: { nameFr: true, passMark: true, maxScore: true, category: true } } } },
      },
      orderBy: { termNumber: 'asc' },
    });

    if (!reports.length) throw new NotFoundException('No published reports found for this year');

    const institution = await this.prisma.institution.findUnique({
      where: { id: institutionId },
      select: { name: true, country: true, countryMotto: true, address: true, phone: true, email: true, website: true, motto: true, logo: true, crest: true, stamp: true, brandingSettings: true, academicSettings: true },
    });

    const lastTerm = reports[reports.length - 1];
    const settings = annualSettings(institution?.academicSettings);
    // Colonnes = toutes les périodes de l'année (T1, T2, T3), placées par numéro : un trimestre non
    // publié laisse sa colonne vide (avant, sans T1 les notes du T3 disparaissaient).
    const termCount = termCountFor(lastTerm.termType, reports.map((r) => r.termNumber));
    const isPrimary = isPrimaryLevel(lastTerm.class?.level);

    const subjectMap = new Map<string, { nameFr: string; coefficient: number; passMark: number; max: number; termAverages: (number | null)[] }>();
    for (const report of reports) {
      const idx = report.termNumber - 1;
      for (const g of report.grades) {
        if (!subjectMap.has(g.subjectId)) {
          subjectMap.set(g.subjectId, {
            nameFr: g.subject.nameFr,
            coefficient: g.coefficient,
            passMark: g.subject.passMark,
            // Barème de la matière : au primaire 10 ou 20 selon la matière, sinon 20
            max: isPrimary ? primarySubjectMax(g.subject.maxScore) : 20,
            termAverages: Array(termCount).fill(null),
          });
        }
        const entry = subjectMap.get(g.subjectId)!;
        entry.coefficient = g.coefficient; // use latest coef
        if (idx >= 0 && idx < termCount) entry.termAverages[idx] = calculerMoyenneBulletin(
          [g.noteInterro1, g.noteInterro2, g.noteInterro3, g.noteInterro4], g.noteDevoir,
          g.noteComposition, g.coefficient ?? 1, isPrimary ? g.subject.maxScore ?? 20 : 20,
        ).moyenneMatiere;
      }
    }

    const subjects = Array.from(subjectMap.values()).map((s) => ({
      ...s,
      annualAverage: computeAnnualAverage(
        s.termAverages.map((avg, i) => ({ termNumber: i + 1, overallAverage: avg })), termCount, settings.weighting,
      ),
    })).sort((a, b) => b.coefficient - a.coefficient);

    // Moyenne annuelle recalculée à chaque affichage (une correction du T1 ou du T2 est prise en compte)
    const correctedReports = reports.map((r) => ({ ...r, overallAverage: this.computeOverallAverage(r.grades as any, lastTerm.class.level) }));
    const annualAvg = computeAnnualAverage(correctedReports, termCount, settings.weighting);
    const isComplete = Array.from({ length: termCount }, (_, i) => i + 1).every((n) => reports.some((r) => r.termNumber === n));

    // Rang annuel dans la classe du dernier bulletin, mêmes règles pour tous les élèves
    const classReports = await this.prisma.reportCard.findMany({
      where: { classId: lastTerm.classId, academicYear, status: 'PUBLISHED' },
      include: { grades: { include: { subject: { select: { maxScore: true } } } } },
    });
    const byStudent = new Map<string, { termNumber: number; overallAverage: number | null }[]>();
    for (const r of classReports) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), {
      termNumber: r.termNumber,
      overallAverage: this.computeOverallAverage(r.grades as any, lastTerm.class.level),
    }]);
    const classAnnual = [...byStudent.entries()].map(([id, terms]) => ({ id, average: computeAnnualAverage(terms, termCount, settings.weighting) }));
    const ranks = rankWithTies(classAnnual);
    const classAverages = classAnnual.map((c) => c.average).filter((v): v is number => v != null);
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const termStats = new Map<number, ReturnType<typeof classStatistics>>();
    for (let term = 1; term <= termCount; term++) {
      const averages = classReports.filter((r) => r.termNumber === term).map((r: any) => ({
        id: r.id,
        average: this.computeOverallAverage(r.grades as any, lastTerm.class.level),
      }));
      termStats.set(term, classStatistics(averages));
    }

    const proposed = proposedDecision(annualAvg, thresholdOnScale(settings.promotionThreshold, isPrimary));
    const manual = !!(lastTerm as any).councilDecisionManual;

    return {
      student: {
        id: student.id,
        name: student.user?.name ?? student.admissionNumber,
        admissionNumber: student.admissionNumber,
        dateOfBirth: student.dateOfBirth,
        sex: student.sex ?? null,
        profileImage: student.user?.profileImage ?? null,
      },
      class: lastTerm.class,
      institution,
      academicYear,
      termSystem: lastTerm.termType,
      terms: reports.map((r) => {
        const avg = this.computeOverallAverage(r.grades as any, lastTerm.class.level);
        const stats = termStats.get(r.termNumber)!;
        return {
          termNumber: r.termNumber, termType: (r as any).termType, termName: r.termName,
          overallAverage: avg, classRank: stats.ranks.get(r.id) ?? null,
          classSize: stats.classSize, classHighest: stats.classHighest, classLowest: stats.classLowest,
          classAverage: stats.classAverage,
          mention: avg == null ? null : computeMention(avg, lastTerm.class.level),
          conductRating: r.conductRating, attendanceAbsentHours: r.attendanceAbsentHours,
          attendanceLate: r.attendanceLate, warnings: r.warnings, commendations: r.commendations,
          honorCouncil: r.honorCouncil, teacherComment: r.teacherComment, principalComment: r.principalComment,
        };
      }),
      subjects,
      isPrimary,
      termCount,
      isComplete,
      weighting: settings.weighting,
      annualAverage: annualAvg,
      annualRank: ranks.get(studentId) ?? null,
      annualClassSize: ranks.size,
      annualClassHighest: classAverages.length ? round2(Math.max(...classAverages)) : null,
      annualClassLowest: classAverages.length ? round2(Math.min(...classAverages)) : null,
      annualClassAverage: classAverages.length ? round2(classAverages.reduce((a, b) => a + b, 0) / classAverages.length) : null,
      // Décision : celle saisie par l'admin / le titulaire, sinon celle proposée selon le seuil de l'école
      councilDecision: manual ? lastTerm.councilDecision : proposed,
      councilDecisionManual: manual,
      proposedDecision: proposed,
      promotionThreshold: thresholdOnScale(settings.promotionThreshold, isPrimary),
      mention: annualAvg != null ? computeMention(annualAvg, lastTerm.class?.level) : null,
      canEditDecision: viewer?.role === Role.ADMIN || (viewer?.role === Role.TEACHER && lastTerm.class?.teacher?.id === viewer.id),
    };
  }

  /**
   * Décision du conseil des professeurs saisie par l'admin ou le titulaire, sur le bulletin de la
   * dernière période (3e trimestre / 2e semestre), publié ou non. `decision` vide = revenir à la
   * décision proposée selon le seuil de passage de l'école.
   */
  async setCouncilDecision(reportId: string, decision: string | null | undefined, institutionId: string, userId: string, role: Role) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id: reportId, class: { institutionId } },
      select: {
        id: true, classId: true, studentId: true, academicYear: true, termNumber: true, termType: true,
        overallAverage: true, councilDecision: true, councilDecisionManual: true, status: true,
        class: { select: { level: true } },
      },
    });
    if (!report) throw new NotFoundException('Report card not found');
    await this.assertTitulaireOrAdmin(report.classId, institutionId, userId, role);
    const expected = report.termType === 'TRIMESTRE' ? 3 : report.termType === 'SEMESTRE' ? 2 : null;
    if (report.termNumber !== expected) {
      throw new BadRequestException("La décision du conseil se saisit sur le bulletin de la dernière période de l'année.");
    }

    // Décision verrouillée une fois le bulletin publié (déjà communiquée aux parents)
    if ((report as any).status === 'PUBLISHED') {
      throw new BadRequestException('Bulletin publié : dépubliez-le pour modifier la décision du conseil.');
    }

    const text = decision?.trim();
    const data = text
      ? { councilDecision: text.slice(0, 200), councilDecisionManual: true }
      : { councilDecision: (await this.termRecap({ ...report, classLevel: report.class?.level, councilDecisionManual: false }, institutionId)).councilDecision, councilDecisionManual: false };
    await this.prisma.reportCard.update({ where: { id: report.id }, data });
    return this.termRecap({ ...report, classLevel: report.class?.level, ...data }, institutionId);
  }

  /**
   * Conseil de classe de fin d'année : pour chaque élève inscrit, moyennes de chaque période (celles
   * des bulletins publiés ; sinon calculées en direct depuis les notes), moyenne annuelle, rang annuel,
   * absences, et décision (saisie, sinon proposée selon le seuil de l'école). La décision est rangée
   * sur le bulletin de la dernière période ; elle est verrouillée une fois ce bulletin publié.
   */
  async councilSheet(classId: string, academicYear: string, institutionId: string, userId: string, role: Role) {
    await this.assertTitulaireOrAdmin(classId, institutionId, userId, role);
    const [cls, inst, enrolments, reports] = await Promise.all([
      this.prisma.class.findFirst({
        where: { id: classId, institutionId },
        select: { id: true, name: true, level: true, teacher: { select: { id: true, name: true } } },
      }),
      this.prisma.institution.findUnique({ where: { id: institutionId }, select: { name: true, address: true, logo: true, academicSettings: true, brandingSettings: true } }),
      this.prisma.classStudent.findMany({
        where: { classId, academicYear },
        select: { studentId: true, student: { select: { admissionNumber: true, sex: true, user: { select: { name: true } } } } },
      }),
      this.prisma.reportCard.findMany({
        where: { classId, academicYear },
        include: { grades: { include: { subject: { select: { maxScore: true, nameFr: true, category: true } } } } },
      }),
    ]);
    if (!cls) throw new NotFoundException('Class not found');

    const settings = annualSettings(inst?.academicSettings);
    const termType = reports[0]?.termType ?? ((inst?.academicSettings as any)?.termType === 'SEMESTRE' ? 'SEMESTRE' : 'TRIMESTRE');
    const termCount = termCountFor(termType, reports.map((r) => r.termNumber));

    const byStudent = new Map<string, typeof reports>();
    for (const r of reports) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), r]);
    const seen = new Set<string>();
    const rows = enrolments.filter((e) => !seen.has(e.studentId) && seen.add(e.studentId)).map((e) => {
      const own = byStudent.get(e.studentId) ?? [];
      const terms = Array.from({ length: termCount }, (_, i) => {
        const r = own.find((x) => x.termNumber === i + 1);
        if (!r) return { termNumber: i + 1, average: null as number | null, published: false };
        const published = r.status === 'PUBLISHED';
        return { termNumber: i + 1, average: this.computeOverallAverage(r.grades, cls.level), published };
      });
      const annual = computeAnnualAverage(terms.map((t) => ({ termNumber: t.termNumber, overallAverage: t.average })), termCount, settings.weighting);
      const last = own.find((x) => x.termNumber === termCount) ?? null;
      // Pas de décision proposée tant que toutes les périodes n'ont pas de moyenne (en cours d'année)
      const complete = terms.every((t) => t.average != null);
      const proposed = complete ? proposedDecision(annual, thresholdOnScale(settings.promotionThreshold, isPrimaryLevel(cls.level))) : null;
      const manual = !!last?.councilDecisionManual;
      return {
        studentId: e.studentId,
        name: e.student.user?.name ?? e.student.admissionNumber,
        admissionNumber: e.student.admissionNumber,
        sex: e.student.sex ?? null,
        terms,
        annualAverage: annual,
        complete,
        absences: own.reduce((s, r) => s + (r.attendanceAbsentHours ?? 0), 0),
        warnings: own.filter((r) => r.warnings).length,
        lastReportId: last?.id ?? null,
        locked: last?.status === 'PUBLISHED',
        proposedDecision: proposed,
        councilDecision: manual ? last?.councilDecision ?? null : proposed,
        councilDecisionManual: manual,
      };
    });
    const ranks = rankWithTies(rows.map((r) => ({ id: r.studentId, average: r.annualAverage })));
    const withRank = rows
      .map((r) => ({ ...r, annualRank: ranks.get(r.studentId) ?? null }))
      .sort((a, b) => (a.annualRank ?? 1e9) - (b.annualRank ?? 1e9) || a.name.localeCompare(b.name, 'fr'));

    return {
      class: { id: cls.id, name: cls.name, level: cls.level, teacher: cls.teacher },
      institution: { name: inst?.name ?? '', address: inst?.address ?? '', logo: inst?.logo ?? null, brandingSettings: inst?.brandingSettings ?? null },
      academicYear,
      termType,
      termCount,
      isPrimary: isPrimaryLevel(cls.level),
      promotionThreshold: thresholdOnScale(settings.promotionThreshold, isPrimaryLevel(cls.level)),
      weighting: settings.weighting,
      rows: withRank,
    };
  }

  /**
   * Validation du conseil : chaque décision est enregistrée sur le bulletin de la dernière période de
   * l'élève (non publié). Une décision vide revient à la proposition automatique.
   */
  async saveCouncil(
    classId: string, academicYear: string, decisions: { studentId: string; decision?: string | null }[],
    institutionId: string, userId: string, role: Role,
  ) {
    const sheet = await this.councilSheet(classId, academicYear, institutionId, userId, role);
    const byStudent = new Map(sheet.rows.map((r) => [r.studentId, r]));
    let saved = 0; let locked = 0; let missing = 0;
    const updates: ReturnType<typeof this.prisma.reportCard.update>[] = [];
    for (const d of decisions) {
      const row = byStudent.get(d.studentId);
      if (!row?.lastReportId) { missing++; continue; }
      if (row.locked) { locked++; continue; }
      const text = d.decision?.trim();
      updates.push(this.prisma.reportCard.update({
        where: { id: row.lastReportId },
        data: text
          ? { councilDecision: text.slice(0, 200), councilDecisionManual: true }
          : { councilDecision: row.proposedDecision, councilDecisionManual: false },
      }));
      saved++;
    }
    if (updates.length) await this.prisma.$transaction(updates);
    return { saved, locked, missing, sheet: await this.councilSheet(classId, academicYear, institutionId, userId, role) };
  }

  async bulkPublish(
    classId: string,
    academicYear: string,
    termNumber: number,
    institutionId: string,
    userId: string,
    role: Role,
  ): Promise<{ published: number; skipped: number }> {
    await this.assertTitulaireOrAdmin(classId, institutionId, userId, role);
    const candidates = await this.prisma.reportCard.findMany({
      where: { classId, academicYear, termNumber, status: 'REVIEW', class: { institutionId } },
      select: { id: true },
    });

    if (!candidates.length) {
      return { published: 0, skipped: 0 };
    }

    let published = 0;
    let skipped = 0;

    for (const { id } of candidates) {
      try {
        // Droits déjà vérifiés pour toute la classe ci-dessus
        await this.publish(id, institutionId, userId, Role.ADMIN);
        published++;
      } catch (err) {
        this.logger.warn(`bulkPublish: skipped report ${id} — ${err?.message}`);
        skipped++;
      }
    }

    return { published, skipped };
  }

  // ─── Préparation automatique des bulletins d'une classe ──────────────────

  /**
   * État de la classe pour un trimestre : fiches de notes signées (par matière) et bulletins
   * par statut. Sert au bandeau de la page du titulaire.
   */
  async classStatus(classId: string, academicYear: string, termNumber: number, institutionId: string) {
    const cls = await this.prisma.class.findFirst({
      where: { id: classId, institutionId },
      select: { id: true, teacherId: true, subjects: { select: { subjectId: true, subject: { select: { nameFr: true } } } } },
    });
    if (!cls) throw new NotFoundException('Class not found');

    const fiches = await this.prisma.gradeFiche.findMany({
      where: { classId, academicYear, termNumber, signedAt: { not: null } },
      select: { subjectId: true },
    });
    const signed = new Set(fiches.map((f) => f.subjectId));
    const unsignedSubjects = cls.subjects.filter((s) => !signed.has(s.subjectId)).map((s) => s.subject.nameFr);

    const byStatus = await this.prisma.reportCard.groupBy({
      by: ['status'],
      where: { classId, academicYear, termNumber },
      _count: true,
    });
    const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;

    return {
      subjects: cls.subjects.length,
      signedSubjects: cls.subjects.length - unsignedSubjects.length,
      unsignedSubjects,
      allSigned: cls.subjects.length > 0 && unsignedSubjects.length === 0,
      reports: { draft: count('DRAFT'), review: count('REVIEW'), published: count('PUBLISHED') },
    };
  }

  /**
   * Dès que toutes les fiches de notes d'une classe sont signées pour le trimestre, les bulletins
   * sont générés automatiquement : un bulletin par élève inscrit (créé s'il manque) passe
   * « à relire » (REVIEW). Le titulaire les relit, ajoute ses observations et les publie.
   */
  @OnEvent('fiche.signed')
  async prepareClassBulletins(payload: { classId: string; academicYear: string; termNumber: number; institutionId: string }) {
    const { classId, academicYear, termNumber, institutionId } = payload;
    try {
      const status = await this.classStatus(classId, academicYear, termNumber, institutionId);
      if (!status.allSigned) return { prepared: 0 };

      const enrolled = await this.prisma.classStudent.findMany({
        where: { classId, academicYear },
        select: { studentId: true },
      });
      const existing = await this.prisma.reportCard.findMany({
        where: { classId, academicYear, termNumber },
        select: { studentId: true, termName: true, termType: true },
      });
      const have = new Set(existing.map((r) => r.studentId));
      const termName = existing[0]?.termName ?? `${termNumber === 1 ? '1er' : `${termNumber}e`} Trimestre`;
      const termType = existing[0]?.termType ?? 'TRIMESTRE';

      const missing = enrolled.filter((e) => !have.has(e.studentId));
      if (missing.length) {
        await this.prisma.reportCard.createMany({
          data: missing.map((e) => ({
            studentId: e.studentId, classId, academicYear, termNumber, termName, termType,
            securityCode: generateSecurityCode(academicYear, termNumber),
          })),
          skipDuplicates: true,
        });
      }

      const { count } = await this.prisma.reportCard.updateMany({
        where: { classId, academicYear, termNumber, status: 'DRAFT' },
        data: { status: 'REVIEW' },
      });
      this.logger.log(`Class ${classId} T${termNumber}: all fiches signed — ${count} bulletin(s) ready for review`);
      await this.generateMissingTitulaireComments(classId, academicYear, termNumber, institutionId);
      return { prepared: count };
    } catch (err: any) {
      this.logger.error(`prepareClassBulletins failed for class ${classId}: ${err?.message ?? err}`);
      return { prepared: 0 };
    }
  }

  /** Une signature retirée : les bulletins non publiés de la classe repassent en brouillon. */
  @OnEvent('fiche.unsigned')
  async revertClassBulletins(payload: { classId: string; academicYear: string; termNumber: number }) {
    const { classId, academicYear, termNumber } = payload;
    await this.prisma.reportCard.updateMany({
      where: { classId, academicYear, termNumber, status: 'REVIEW' },
      data: { status: 'DRAFT' },
    });
  }

  // ─── Observation du titulaire générée par l'IA ───────────────────────────

  async generateTitulaireComment(reportId: string, institutionId: string, userId: string, role: Role) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id: reportId, class: { institutionId } },
      include: {
        student: { select: { sex: true, admissionNumber: true, user: { select: { name: true } } } },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true, sex: true } } } },
        grades: { include: { subject: { select: { nameFr: true, maxScore: true, category: true } } }, orderBy: { coefficient: 'desc' } },
      },
    });
    if (!report) throw new NotFoundException('Report card not found');
    await this.assertTitulaireOrAdmin(report.classId, institutionId, userId, role);
    if (report.status === 'PUBLISHED') throw new BadRequestException('Ce bulletin est déjà publié');

    return { comment: await this.createTitulaireComment(report) };
  }

  private async createTitulaireComment(report: TitulaireCommentReport): Promise<string> {
    const graded = report.grades
      .map((g) => {
        const calculated = calculerMoyenneBulletin(
            [g.noteInterro1, g.noteInterro2, g.noteInterro3, g.noteInterro4],
            g.noteDevoir, g.noteComposition, g.coefficient ?? 1,
            isPrimaryLevel(report.class.level) ? g.subject.maxScore ?? 20 : 20,
          ).moyenneMatiere;
        return { subject: g.subject.nameFr, score: calculated as number, coefficient: g.coefficient, maxScore: g.subject.maxScore };
      })
      .filter((g) => g.score != null);
    if (!graded.length) throw new BadRequestException("Aucune note n'est encore saisie pour cet élève");

    // Moyenne : celle du bulletin si déjà calculée, sinon moyenne pondérée des matières
    const avg = isPrimaryLevel(report.class.level)
      // Primaire : total des points ÷ total des barèmes (chaque matière sur 10 ou sur 20)
      ? (this.computeOverallAverage(report.grades as any, report.class.level) ?? 0)
      : (this.computeOverallAverage(report.grades as any, report.class.level) ?? 0);

    if (!this.ai.isEnabled) {
      throw new ServiceUnavailableException("L'assistant IA n'est pas configuré sur cette plateforme.");
    }
    const comment = await this.ai.generateReportComment({
      studentName: report.student.user?.name ?? report.student.admissionNumber,
      sex: (report.student.sex as 'M' | 'F' | null) ?? null,
      teacherSex: (report.class.teacher?.sex as 'M' | 'F' | null) ?? null,
      className: report.class.name,
      termName: report.termName,
      isPrimary: isPrimaryLevel(report.class.level),
      avg,
      mention: computeMention(avg, report.class.level),
      rank: report.classRank,
      classSize: report.classSize,
      classAverage: report.classAverage,
      conduct: report.conductRating ? CONDUCT_LABELS_FR[report.conductRating] ?? null : null,
      absentDays: report.attendanceAbsent,
      lateHours: report.attendanceLateMinutes != null
        ? String(Math.round((report.attendanceLateMinutes / 60) * 10) / 10).replace('.', ',')
        : null,
      grades: graded,
    }).catch((err: Error) => {
      // Message lisible côté titulaire (sinon « Internal server error »)
      throw new ServiceUnavailableException(err?.message ?? "Impossible de générer l'observation.");
    });
    return comment;
  }

  private async generateMissingTitulaireComments(
    classId: string,
    academicYear: string,
    termNumber: number,
    institutionId: string,
  ) {
    if (!this.ai.isEnabled) {
      this.logger.warn(`Automatic report observations skipped for class ${classId}: AI is not configured`);
      return;
    }

    const reports = await this.prisma.reportCard.findMany({
      where: {
        classId,
        academicYear,
        termNumber,
        status: 'REVIEW',
        OR: [{ teacherComment: null }, { teacherComment: '' }],
      },
      include: {
        student: { select: { sex: true, admissionNumber: true, user: { select: { name: true } } } },
        class: { select: { name: true, level: true, teacher: { select: { sex: true } } } },
        grades: { include: { subject: { select: { nameFr: true, maxScore: true, category: true } } }, orderBy: { coefficient: 'desc' } },
      },
    });

    for (const report of reports) {
      if (!report.grades.length) {
        this.logger.warn(`Automatic report observation skipped for report ${report.id}: no grades are available`);
        continue;
      }

      try {
        const comment = await this.createTitulaireComment(report);
        await this.prisma.reportCard.updateMany({
          where: {
            id: report.id,
            status: 'REVIEW',
            OR: [{ teacherComment: null }, { teacherComment: '' }],
          },
          data: { teacherComment: comment },
        });
      } catch (err: any) {
        this.logger.error(`Automatic report observation failed for report ${report.id}: ${err?.message ?? err}`);
      }
    }
  }

  async bulkZip(dto: BulkZipDto, institutionId: string): Promise<Buffer> {
    const reports = await this.prisma.reportCard.findMany({
      where: {
        status: 'PUBLISHED',
        academicYear: dto.academicYear,
        termNumber: dto.termNumber,
        class: { institutionId },
        ...(dto.classId ? { classId: dto.classId } : {}),
      },
      include: {
        student: { include: { user: { select: { name: true, profileImage: true } } } },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true } } } },
        grades: { include: { subject: { select: { nameFr: true, passMark: true, maxScore: true, category: true } } } },
      },
      orderBy: [{ class: { name: 'asc' } }, { student: { admissionNumber: 'asc' } }],
    });

    if (!reports.length) throw new NotFoundException('Aucun bulletin publié trouvé pour ces critères');

    const institution = await this.prisma.institution.findUnique({
      where: { id: institutionId },
      select: { name: true, country: true, countryMotto: true, address: true, phone: true, email: true, website: true, motto: true, logo: true, crest: true, stamp: true, brandingSettings: true, academicSettings: true },
    });
    if (!institution) throw new NotFoundException('Institution introuvable');
    const directorSex = await this.directorSex(institutionId);

    // Fetch all grade fiches once per class
    const classCombos = [...new Set(reports.map((r) => `${r.classId}|${r.academicYear}|${r.termNumber}`))];
    const fichesByCombo = new Map<string, Map<string, any>>();
    for (const combo of classCombos) {
      const [cId, ay, tn] = combo.split('|');
      const fiches = await this.prisma.gradeFiche.findMany({
        where: { classId: cId, academicYear: ay, termNumber: Number(tn) },
      });
      fichesByCombo.set(combo, new Map(fiches.map((f) => [f.subjectId, f])));
    }

    // Build ZIP in memory
    return new Promise((resolve, reject) => {
      const zip = archiver('zip', { zlib: { level: 6 } });
      const chunks: Buffer[] = [];
      zip.on('data', (c: Buffer) => chunks.push(c));
      zip.on('end', () => resolve(Buffer.concat(chunks)));
      zip.on('error', reject);

      const addNext = async (idx: number) => {
        if (idx >= reports.length) { zip.finalize(); return; }
        const r = reports[idx];
        try {
          const ficheKey = `${r.classId}|${r.academicYear}|${r.termNumber}`;
          const ficheMap = fichesByCombo.get(ficheKey) ?? new Map();
          const buf = await this.pdf.generateReportCardPdfBuffer({
            stampDelivery: 'PRINT',
            directorSex,
            termRecap: await this.termRecap(r as any, institutionId),
            report: {
              id: r.id, termName: (r as any).termName, academicYear: r.academicYear, termNumber: r.termNumber, termType: (r as any).termType,
              overallAverage: (r as any).overallAverage, classRank: (r as any).classRank, classSize: (r as any).classSize,
              classHighest: (r as any).classHighest ?? null, classLowest: (r as any).classLowest ?? null,
              classAverage: (r as any).classAverage ?? null, mention: (r as any).mention,
              conductRating: (r as any).conductRating, teacherComment: (r as any).teacherComment,
              principalComment: (r as any).principalComment, attendanceDays: (r as any).attendanceDays,
              attendancePresent: (r as any).attendancePresent, attendanceLate: (r as any).attendanceLate ?? null,
              attendanceAbsent: (r as any).attendanceAbsent ?? null, attendanceAbsentHours: (r as any).attendanceAbsentHours ?? null,
              attendanceExcused: (r as any).attendanceExcused ?? null, attendanceLateMinutes: (r as any).attendanceLateMinutes ?? null,
              honorCouncil: (r as any).honorCouncil ?? null, commendations: (r as any).commendations ?? null,
              warnings: (r as any).warnings ?? null, annualAverage: (r as any).annualAverage ?? null,
              councilDecision: (r as any).councilDecision ?? null,
              securityCode: (r as any).securityCode ?? null,
              status: (r as any).status,
            },
            student: { admissionNumber: r.student.admissionNumber, dateOfBirth: (r.student as any).dateOfBirth, sex: (r.student as any).sex ?? null, user: r.student.user },
            className: r.class.name,
            classLevel: (r.class as any).level ?? null,
            classTeacherName: (r.class as any).teacher?.name ?? null,
            classTeacherSignature: await this.titulaireSignature((r.class as any).teacher?.id, r.classId, r.academicYear, r.termNumber),
            grades: r.grades.map((g: any) => ({
              score: g.score, moyenneMatiere: g.moyenneMatiere, coefficient: g.coefficient, weightedScore: g.weightedScore,
              noteInterro1: g.noteInterro1, noteInterro2: g.noteInterro2, noteInterro3: g.noteInterro3, noteInterro4: g.noteInterro4,
              noteDevoir: g.noteDevoir, noteComposition: g.noteComposition, rangMatiere: g.rangMatiere,
              appreciation: g.appreciation, teacherComment: g.teacherComment, teacherName: g.teacherName,
              ficheSignedAt: ficheMap.get(g.subjectId)?.signedAt ?? null,
              signatureData: ficheMap.get(g.subjectId)?.signatureData ?? null,
              subject: { nameFr: g.subject.nameFr, passMark: g.subject.passMark, maxScore: g.subject.maxScore, category: (g.subject as any).category ?? null },
            })),
            institution,
          });
          const safeName = (r.student.user?.name ?? r.student.admissionNumber).replace(/[^a-zA-Z0-9\s\-\u00C0-\u00FF]/g, '').trim();
          const folder = dto.classId ? '' : `${r.class.name}/`;
          zip.append(buf, { name: `${folder}${safeName}.pdf` });
        } catch (err) {
          this.logger.error(`ZIP: skipping report ${r.id}`, err);
        }
        await addNext(idx + 1);
      };

      addNext(0).catch(reject);
    });
  }

  async downloadPdf(id: string, institutionId: string, userId: string, role: Role, englishOnly = false): Promise<{ buffer: Buffer; filename: string }> {
    const canPreviewUnpublishedEnglish = englishOnly && role === Role.ADMIN;
    const report = await this.prisma.reportCard.findFirst({
      where: {
        id,
        class: { institutionId },
        status: canPreviewUnpublishedEnglish ? { in: ['DRAFT', 'REVIEW', 'PUBLISHED'] } : 'PUBLISHED',
      },
      include: {
        grades: {
          include: { subject: { select: { nameFr: true, nameEn: true, code: true, passMark: true, maxScore: true, category: true } } },
          orderBy: { coefficient: 'desc' },
        },
        student: { include: { user: { select: { name: true, profileImage: true } } } },
        class: { select: { name: true, level: true, teacher: { select: { id: true, name: true } } } },
      },
    });
    if (!report) throw new NotFoundException('Published report card not found');
    if (report.status !== 'PUBLISHED' && !canPreviewUnpublishedEnglish) {
      throw new NotFoundException('Published report card not found');
    }
    if (englishOnly && (!isPrimaryLevel(report.class?.level) || !report.grades.some((g: any) => isPrimaryEnglish(g.subject)))) {
      throw new NotFoundException('No primary English grades found');
    }
    if (report.status === 'PUBLISHED') await this.ensureSecurityCode(report);

    if (role === Role.PARENT) {
      const child = await this.prisma.student.findFirst({ where: { id: report.studentId, parentId: userId } });
      if (!child) throw new ForbiddenException('You do not have access to this report');
    }
    if (role === Role.STUDENT) {
      const student = await this.prisma.student.findFirst({ where: { id: report.studentId, userId } });
      if (!student) throw new ForbiddenException('You do not have access to this report');
    }

    const institution = await this.prisma.institution.findUnique({
      where: { id: institutionId },
      select: { name: true, country: true, countryMotto: true, address: true, phone: true, email: true, website: true, motto: true, logo: true, crest: true, stamp: true, brandingSettings: true, academicSettings: true },
    });
    if (!institution) throw new NotFoundException('Institution not found');
    const directorSex = await this.directorSex(institutionId);

    const fiches = await this.prisma.gradeFiche.findMany({
      where: { classId: report.classId, academicYear: report.academicYear, termNumber: report.termNumber },
    });
    const ficheMap = new Map(fiches.map((f) => [f.subjectId, f]));

    const r = report as any;
    const classmates = await this.prisma.reportCard.findMany({
      where: { classId: r.classId, academicYear: r.academicYear, termNumber: r.termNumber,
        ...(r.status === 'PUBLISHED' ? { status: 'PUBLISHED' } : {}) },
      include: { grades: { include: { subject: { select: { maxScore: true, nameFr: true, nameEn: true, code: true, category: true } } } } },
    });
    const classStats = classStatistics(classmates.map((peer: any) => ({ id: peer.id, average: this.computeOverallAverage(peer.grades, r.class.level) })));
    const enrolments = await this.prisma.classStudent.findMany({
      where: { classId: r.classId, academicYear: r.academicYear },
      select: { studentId: true },
    }) ?? [];
    classStats.classSize = enrolments.length || classStats.classSize;
    const correctedAverage = this.computeOverallAverage(r.grades, r.class.level);
    const classRank = classStats.ranks.get(r.id) ?? null;
    const calcGrade = (g: any) => this.calculateSubject(g, r.class.level);
    const correctedGrades = r.grades.map((g: any) => {
      const calc = calcGrade(g);
      const peers = classmates.map((peer: any) => ({ id: peer.id, average: (() => { const pg = peer.grades.find((x: any) => x.subjectId === g.subjectId); return pg ? calcGrade(pg).moyenneMatiere : null; })() }))
        .filter((x: any) => x.average != null).sort((a: any, b: any) => b.average - a.average);
      const pos = peers.findIndex((x: any) => x.id === r.id);
      let subjectRank: number | null = pos < 0 ? null : pos + 1;
      while (subjectRank != null && subjectRank > 1 && peers[subjectRank - 2].average === peers[pos].average) subjectRank--;
      return { grade: g, calc, subjectRank };
    });
    const buffer = await this.pdf.generateReportCardPdfBuffer({
      englishOnly,
      draftPreview: report.status !== 'PUBLISHED',
      stampDelivery: role === Role.PARENT || role === Role.STUDENT ? 'ELECTRONIC' : 'PRINT',
      directorSex,
      termRecap: await this.termRecap(r as any, institutionId),
      report: {
        id: r.id, termName: r.termName, academicYear: r.academicYear, termNumber: r.termNumber, termType: (r as any).termType,
        overallAverage: correctedAverage, classRank, classSize: classStats.classSize,
        classHighest: classStats.classHighest, classLowest: classStats.classLowest, classAverage: classStats.classAverage,
        mention: correctedAverage == null ? null : computeMention(correctedAverage, r.class.level), conductRating: r.conductRating, teacherComment: r.teacherComment,
        principalComment: r.principalComment, attendanceDays: r.attendanceDays, attendancePresent: r.attendancePresent,
        attendanceLate: r.attendanceLate ?? null, attendanceAbsent: r.attendanceAbsent ?? null,
        attendanceAbsentHours: r.attendanceAbsentHours ?? null, honorCouncil: r.honorCouncil ?? null,
        attendanceExcused: r.attendanceExcused ?? null, attendanceLateMinutes: r.attendanceLateMinutes ?? null,
        commendations: r.commendations ?? null, warnings: r.warnings ?? null,
        annualAverage: r.annualAverage ?? null, councilDecision: r.councilDecision ?? null,
        securityCode: r.securityCode ?? null,
        status: r.status,
      },
      student: { admissionNumber: r.student.admissionNumber, dateOfBirth: r.student.dateOfBirth, sex: r.student.sex ?? null, user: r.student.user },
      className: r.class.name,
      classLevel: r.class.level ?? null,
      classTeacherName: r.class.teacher?.name ?? null,
      classTeacherSignature: await this.titulaireSignature(r.class.teacher?.id, r.classId, r.academicYear, r.termNumber),
      grades: correctedGrades.map(({ grade: g, calc, subjectRank }: any) => ({
        score: calc.moyenneMatiere, moyenneMatiere: calc.moyenneMatiere, coefficient: calc.coefficient, weightedScore: calc.weightedScore,
        noteInterro1: g.noteInterro1, noteInterro2: g.noteInterro2, noteInterro3: g.noteInterro3, noteInterro4: g.noteInterro4,
        noteDevoir: g.noteDevoir, noteComposition: g.noteComposition, rangMatiere: subjectRank,
        appreciation: g.appreciation, teacherComment: g.teacherComment, teacherName: g.teacherName,
        ficheSignedAt: ficheMap.get(g.subjectId)?.signedAt ?? null,
        signatureData: ficheMap.get(g.subjectId)?.signatureData ?? null,
        subject: { nameFr: g.subject.nameFr, nameEn: g.subject.nameEn, code: g.subject.code, passMark: g.subject.passMark, maxScore: g.subject.maxScore, category: (g.subject as any).category ?? null },
      })),
      institution,
    });

    const studentName = (r.student.user?.name ?? r.student.admissionNumber).replace(/[^a-zA-Z0-9]/g, '-');
    const filename = `${englishOnly ? 'english-report' : 'bulletin'}-${studentName}-T${r.termNumber}-${r.academicYear}.pdf`;
    return { buffer, filename };
  }

  private async ensureEditable(id: string, institutionId: string, userId: string, role: Role) {
    const report = await this.prisma.reportCard.findFirst({
      where: { id, class: { institutionId } },
    });
    if (!report) throw new NotFoundException('Report card not found');
    // Un bulletin publié n'est plus modifiable… sauf par l'administrateur (correction d'une erreur)
    if (report.status === 'PUBLISHED' && role !== Role.ADMIN) throw new ForbiddenException('Cannot edit a published report');

    if (role !== Role.ADMIN) {
      const cls = await this.prisma.class.findFirst({ where: { id: report.classId, teacherId: userId } });
      if (!cls && report.createdById !== userId) {
        throw new ForbiddenException('You do not have access to this report');
      }
    }
    return report;
  }
}
