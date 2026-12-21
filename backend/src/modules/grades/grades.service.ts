import { appreciationOn20, subjectLang } from '../../common/utils/appreciation.util';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../prisma/prisma.service';
import { Role } from '../../common/enums/role.enum';
import { byStudentName } from '../../common/utils/student-order.util';
import { BulkGradesDto } from './dto/bulk-grades.dto';
import { SaveClassGradesDto } from './dto/save-class-grades.dto';
import { examTermNumber } from '../../common/utils/exam-term.util';
import { primarySubjectCoefficient, primarySubjectMaxForSubject, isPrimaryEnglish } from '../pdf/pdf.service';
import { calculerMoyenneBulletin, calculerBulletin, calculerBulletinPrimaire } from '../../../../shared/grade-averages.cjs';

const isPrimaryClass = (level?: string | null) => /^\s*(CI|CP\s*[12]?|CE\s*[12]|CM\s*[12])\s*$/i.test(level ?? '');
type PrimarySheetSubject = { nameFr?: string | null; nameEn?: string | null; code?: string | null; category?: string | null; maxScore?: number | null };
const primarySheetMax = (subject: PrimarySheetSubject, level?: string | null) =>
  primarySubjectMaxForSubject(subject, level);
const primarySheetCoefficient = (subject: PrimarySheetSubject, level?: string | null) =>
  primarySubjectCoefficient(subject, level);

/** Appréciation de la moyenne (sur 20) dans la langue de la matière — barème commun (appreciation.util). */
export function computeAppreciation(moy: number | null, subjectName?: string): string | null {
  if (moy === null) return null;
  return appreciationOn20(moy, subjectLang(subjectName));
}

export function computeMoyenneMatiere(
  interrogations: Array<number | null | undefined>,
  devoir: number | null | undefined,
  composition: number | null | undefined,
  maxScore = 20,
): number | null {
  if (!Number.isFinite(maxScore) || maxScore <= 0) return null;
  return calculerMoyenneBulletin(interrogations, devoir, composition, 1, maxScore).moyenneMatiere;
}

@Injectable()
export class GradesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  // ─── Existing: grades by report card ────────────────────────────────────

  async findByReport(reportId: string, requestingUserId: string, requestingRole: Role) {
    const report = await this.prisma.reportCard.findUnique({
      where: { id: reportId },
      include: { class: true },
    });
    if (!report) throw new NotFoundException('Report card not found');
    await this.assertReportAccess(report, requestingUserId, requestingRole);

    const grades = await this.prisma.grade.findMany({
      where: { reportCardId: reportId },
      include: {
        subject: { select: { id: true, nameFr: true, nameEn: true, code: true, passMark: true, maxScore: true, category: true } },
      },
      orderBy: { subject: { nameFr: 'asc' } },
    });
    return grades.map((grade: any) => {
      const result = isPrimaryClass(report.class.level)
        ? calculerBulletinPrimaire([{
          ...grade, maxScore: primarySheetMax(grade.subject, report.class.level),
          coefficient: primarySheetCoefficient(grade.subject, report.class.level),
          english: isPrimaryEnglish(grade.subject),
        }]).subjects[0]
        : calculerBulletin([grade]).subjects[0];
      return { ...grade, moyenneMatiere: result.moyenneMatiere, score: result.moyenneMatiere, weightedScore: result.weightedScore };
    });
  }

  async bulkUpsert(reportId: string, dto: BulkGradesDto, requestingUserId: string, requestingRole: Role) {
    const report = await this.prisma.reportCard.findUnique({ where: { id: reportId } });
    if (!report) throw new NotFoundException('Report card not found');
    if (report.status === 'PUBLISHED') throw new ForbiddenException('Cannot edit grades on a published report');
    await this.assertReportAccess(report, requestingUserId, requestingRole);

    await this.prisma.$transaction(
      dto.grades.map((g) =>
        this.prisma.grade.upsert({
          where: { reportCardId_subjectId: { reportCardId: reportId, subjectId: g.subjectId } },
          create: {
            reportCardId: reportId,
            subjectId: g.subjectId,
            score: g.score,
            moyenneMatiere: g.score,
            coefficient: g.coefficient,
            weightedScore: g.score * g.coefficient,
            teacherComment: g.teacherComment,
          },
          update: {
            score: g.score,
            moyenneMatiere: g.score,
            coefficient: g.coefficient,
            weightedScore: g.score * g.coefficient,
            teacherComment: g.teacherComment,
          },
        }),
      ),
    );

    return this.findByReport(reportId, requestingUserId, requestingRole);
  }

  // ─── NEW: fiche de notes — class × subject grade entry ──────────────────

  async getForClassSubject(
    classId: string,
    subjectId: string,
    academicYear: string,
    termNumber: number,
    requestingUserId: string,
    requestingRole: Role,
  ) {
    await this.assertClassAccess(classId, requestingUserId, requestingRole);

    // Get all students enrolled in this class for this year
    const enrollments = await this.prisma.classStudent.findMany({
      where: { classId, academicYear },
      include: {
        student: {
          select: {
            id: true,
            admissionNumber: true,
            user: { select: { name: true } },
          },
        },
      },
    });
    // Fiche de notes : élèves par ordre alphabétique (accents et majuscules ignorés)
    enrollments.sort(byStudentName((e) => ({ name: e.student.user?.name, admissionNumber: e.student.admissionNumber })));

    // Get subject info
    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: { id: true, nameFr: true, nameEn: true, code: true, passMark: true, maxScore: true, hasCoefficient: true, category: true },
    });
    if (!subject) throw new NotFoundException('Subject not found');
    const cls = await this.prisma.class.findUnique({ where: { id: classId }, select: { level: true } });
    const primary = isPrimaryClass(cls?.level);

    // Get the teacher assigned to this class/subject for name pre-fill
    const classSubject = await this.prisma.classSubject.findUnique({
      where: { classId_subjectId: { classId, subjectId } },
      include: { teacher: { select: { id: true, name: true } } },
    });
    const defaultTeacherName = classSubject?.teacher?.name ?? null;

    // Get fiche signature status
    const fiche = await this.prisma.gradeFiche.findUnique({
      where: { classId_subjectId_academicYear_termNumber: { classId, subjectId, academicYear, termNumber } },
    });

    // For each student, find existing grade (via their report card for this term)
    const results = await Promise.all(
      enrollments.map(async (en) => {
        const reportCard = await this.prisma.reportCard.findUnique({
          where: {
            studentId_academicYear_termNumber: {
              studentId: en.student.id,
              academicYear,
              termNumber,
            },
          },
        });

        const grade = reportCard
          ? await this.prisma.grade.findUnique({
              where: {
                reportCardId_subjectId: { reportCardId: reportCard.id, subjectId },
              },
            })
          : null;

        return {
          studentId: en.student.id,
          admissionNumber: en.student.admissionNumber,
          studentName: en.student.user?.name ?? en.student.admissionNumber,
          reportCardId: reportCard?.id ?? null,
          noteInterro1: grade?.noteInterro1 ?? null,
          noteInterro2: grade?.noteInterro2 ?? null,
          noteInterro3: grade?.noteInterro3 ?? null,
          noteInterro4: grade?.noteInterro4 ?? null,
          noteDevoir: grade?.noteDevoir ?? null,
          noteComposition: grade?.noteComposition ?? null,
          moyenneMatiere: computeMoyenneMatiere(
            [grade?.noteInterro1, grade?.noteInterro2, grade?.noteInterro3, grade?.noteInterro4],
            grade?.noteDevoir,
            grade?.noteComposition,
            isPrimaryClass(cls?.level) ? primarySheetMax(subject, cls?.level) : subject.maxScore ?? 20,
          ),
          coefficient: primary ? primarySheetCoefficient(subject, cls?.level) : (grade?.coefficient ?? 1),
          rangMatiere: grade?.rangMatiere ?? null,
          appreciation: grade?.appreciation ?? null,
          teacherComment: grade?.teacherComment ?? null,
          teacherName: grade?.teacherName ?? defaultTeacherName,
        };
      }),
    );

    // Coefficient de la matière pour cette fiche : celui des notes déjà saisies ; fiche encore vide (nouveau
    // trimestre) : le dernier utilisé pour cette matière dans cette classe, pour imprimer la fiche vierge
    const enteredCoef = await this.prisma.grade.findFirst({
      where: { subjectId, reportCard: { classId, academicYear, termNumber } },
      select: { coefficient: true },
    });
    const lastCoef = enteredCoef ? null : await this.prisma.grade.findFirst({
      where: { subjectId, reportCard: { classId } },
      orderBy: { updatedAt: 'desc' },
      select: { coefficient: true },
    });
    const coefficient = primary
      ? primarySheetCoefficient(subject, cls?.level)
      : (subject.hasCoefficient === false ? 1 : (enteredCoef?.coefficient ?? lastCoef?.coefficient ?? 1));

    return {
      classId,
      classLevel: cls?.level ?? null,
      subjectId,
      subject: { ...subject, maxScore: primary ? primarySheetMax(subject, cls?.level) : subject.maxScore },
      coefficient,
      teacher: classSubject?.teacher ?? null,
      academicYear,
      termNumber,
      students: results,
      fiche: fiche
        ? {
            signedAt: fiche.signedAt,
            signedByName: fiche.signedByName,
            isSigned: !!fiche.signedAt,
            signatureData: fiche.signatureData ?? null,
          }
        : { signedAt: null, signedByName: null, isSigned: false, signatureData: null },
    };
  }

  async importCsvGrades(
    classId: string,
    subjectId: string,
    academicYear: string,
    termNumber: number,
    rows: { studentId: string; devoir?: number; compo?: number }[],
    requestingUserId: string,
    requestingRole: Role,
  ) {
    await this.assertSubjectAccess(classId, subjectId, requestingUserId, requestingRole);

    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: { id: true, nameFr: true, nameEn: true, code: true, maxScore: true, hasCoefficient: true, category: true },
    });
    if (!subject) throw new NotFoundException('Subject not found');

    const cls = await this.prisma.class.findUnique({ where: { id: classId } });
    if (!cls) throw new NotFoundException('Class not found');
    const csvMaxScore = isPrimaryClass(cls.level) ? primarySheetMax(subject, cls.level) : subject.maxScore ?? 20;

    const results: { studentId: string; status: 'ok' | 'error'; message?: string }[] = [];

    for (const row of rows) {
      try {
        if (row.devoir !== undefined && (row.devoir < 0 || row.devoir > csvMaxScore))
          throw new Error(`Devoir hors plage 0–${csvMaxScore}`);
        if (row.compo !== undefined && (row.compo < 0 || row.compo > csvMaxScore))
          throw new Error(`Composition hors plage 0–${csvMaxScore}`);

        // Find or create the student's report card for this term
        let reportCard = await this.prisma.reportCard.findUnique({
          where: { studentId_academicYear_termNumber: { studentId: row.studentId, academicYear, termNumber } },
        });
        if (!reportCard) {
          reportCard = await this.prisma.reportCard.create({
            data: {
              studentId: row.studentId,
              classId,
              academicYear,
              termType: 'TRIMESTRE',
              termNumber,
              termName: `Trimestre ${termNumber}`,
              createdById: requestingUserId,
            },
          });
        }

        const primary = isPrimaryClass(cls.level);
        const coef = primary ? primarySheetCoefficient(subject, cls.level) : 1;
        const calculation = primary
          ? calculerBulletinPrimaire([{
            noteDevoir: row.devoir ?? null, noteComposition: row.compo ?? null,
            coefficient: coef, maxScore: csvMaxScore, english: isPrimaryEnglish(subject),
          }]).subjects[0]
          : calculerMoyenneBulletin([], row.devoir ?? null, row.compo ?? null, coef, csvMaxScore);
        const moy = calculation.moyenneMatiere;
        const gradeData = {
          noteDevoir: row.devoir ?? null,
          noteComposition: row.compo ?? null,
          moyenneMatiere: moy,
          coefficient: coef,
          weightedScore: calculation.weightedScore ?? 0,
          score: moy ?? 0,
          appreciation: computeAppreciation(moy == null ? null : (primary && csvMaxScore <= 10 ? moy * 2 : moy), subject.nameFr),
        };

        await (this.prisma.grade as any).upsert({
          where: { reportCardId_subjectId: { reportCardId: reportCard.id, subjectId } },
          create: { reportCardId: reportCard.id, subjectId, ...gradeData },
          update: gradeData,
        });

        results.push({ studentId: row.studentId, status: 'ok' });
      } catch (e: any) {
        results.push({ studentId: row.studentId, status: 'error', message: e.message });
      }
    }

    const ok = results.filter((r) => r.status === 'ok').length;
    return { imported: ok, failed: results.length - ok, results };
  }

  async saveForClassSubject(
    classId: string,
    subjectId: string,
    dto: SaveClassGradesDto,
    requestingUserId: string,
    requestingRole: Role,
  ) {
    await this.assertSubjectAccess(classId, subjectId, requestingUserId, requestingRole);

    const subject = await this.prisma.subject.findUnique({
      where: { id: subjectId },
      select: { id: true, nameFr: true, nameEn: true, code: true, category: true, maxScore: true, hasCoefficient: true },
    });
    if (!subject) throw new NotFoundException('Subject not found');
    const cls = await this.prisma.class.findUnique({ where: { id: classId } });
    if (!cls) throw new NotFoundException('Class not found');
    const maxScore = isPrimaryClass(cls.level) ? primarySheetMax(subject, cls.level) : subject.maxScore ?? 20;

    // Colonne « Devoir » avant cet enregistrement (report vers la fiche du devoir surveillé)
    const previousDevoir = new Map(
      (await this.prisma.grade.findMany({
        where: { subjectId, reportCard: { classId, academicYear: dto.academicYear, termNumber: dto.termNumber } },
        select: { noteDevoir: true, reportCard: { select: { studentId: true } } },
      })).map((g) => [g.reportCard.studentId, g.noteDevoir]),
    );

    // Block editing a signed fiche (unless admin)
    if (requestingRole !== Role.ADMIN) {
      const existingFiche = await this.prisma.gradeFiche.findUnique({
        where: { classId_subjectId_academicYear_termNumber: { classId, subjectId, academicYear: dto.academicYear, termNumber: dto.termNumber } },
      });
      if (existingFiche?.signedAt) {
        throw new BadRequestException('Cette fiche est signée et verrouillée. Annulez la signature avant de modifier les notes.');
      }
    }

    // Process each student row
    const rows = await Promise.all(
      dto.grades.map(async (row) => {
        // Ensure report card exists for this student/class/term
        let reportCard = await this.prisma.reportCard.findUnique({
          where: {
            studentId_academicYear_termNumber: {
              studentId: row.studentId,
              academicYear: dto.academicYear,
              termNumber: dto.termNumber,
            },
          },
        });

        if (!reportCard) {
          reportCard = await this.prisma.reportCard.create({
            data: {
              studentId: row.studentId,
              classId,
              academicYear: dto.academicYear,
              termType: 'TRIMESTRE',
              termNumber: dto.termNumber,
              termName: dto.termName,
              createdById: requestingUserId,
            },
          });
        }

        // Validate raw note values against the subject's scale
        const rawNotes = [row.noteInterro1, row.noteInterro2, row.noteInterro3, row.noteInterro4, row.noteDevoir, row.noteComposition];
        for (const n of rawNotes) {
          if (n !== undefined && n !== null && n > maxScore) {
            throw new BadRequestException(`Une note dépasse le barème de la matière (/${maxScore})`);
          }
        }

        // Primary school subjects have no coefficient weighting
        const coef = isPrimaryClass(cls.level)
          ? primarySheetCoefficient(subject, cls.level)
          : (subject.hasCoefficient === false ? 1 : (row.coefficient ?? 1));
        const calculation = isPrimaryClass(cls.level)
          ? calculerBulletinPrimaire([{
            noteInterro1: row.noteInterro1, noteInterro2: row.noteInterro2,
            noteInterro3: row.noteInterro3, noteInterro4: row.noteInterro4,
            noteDevoir: row.noteDevoir ?? null, noteComposition: row.noteComposition ?? null,
            coefficient: coef, maxScore, english: isPrimaryEnglish(subject),
          }]).subjects[0]
          : calculerMoyenneBulletin(
            [row.noteInterro1, row.noteInterro2, row.noteInterro3, row.noteInterro4],
            row.noteDevoir ?? null, row.noteComposition ?? null, coef, maxScore,
          );
        const moy = calculation.moyenneMatiere;

        const gradeData = {
          noteInterro1: row.noteInterro1,
          noteInterro2: row.noteInterro2,
          noteInterro3: row.noteInterro3,
          noteInterro4: row.noteInterro4,
          noteDevoir: row.noteDevoir,
          noteComposition: row.noteComposition,
          moyenneMatiere: moy,
          coefficient: coef,
          weightedScore: calculation.weightedScore,
          score: moy ?? 0,
          appreciation: computeAppreciation(moy == null ? null : (isPrimaryClass(cls.level) && maxScore <= 10 ? moy * 2 : moy), subject.nameFr),
          teacherComment: row.teacherComment,
          teacherName: row.teacherName,
        };

        await (this.prisma.grade as any).upsert({
          where: { reportCardId_subjectId: { reportCardId: reportCard.id, subjectId } },
          create: { reportCardId: reportCard.id, subjectId, ...gradeData },
          update: gradeData,
        });

        return { studentId: row.studentId, reportCardId: reportCard.id, moyenneMatiere: moy };
      }),
    );

    // Recompute rangMatiere: rank students by moyenneMatiere desc
    const withMoy = rows.filter((r) => r.moyenneMatiere !== null)
      .sort((a, b) => (b.moyenneMatiere ?? 0) - (a.moyenneMatiere ?? 0));

    let rank = 1;
    for (let i = 0; i < withMoy.length; i++) {
      if (i > 0 && withMoy[i].moyenneMatiere !== withMoy[i - 1].moyenneMatiere) rank = i + 1;
      const grade = await this.prisma.grade.findFirst({
        where: { reportCard: { id: withMoy[i].reportCardId }, subjectId },
      });
      if (grade) {
        await this.prisma.grade.update({ where: { id: grade.id }, data: { rangMatiere: rank } });
      }
    }

    // Correction par l'administrateur (fiche déjà signée possible) : journal, puis les bulletins déjà
    // publiés de la classe sont recalculés (moyennes, rangs) et leurs PDF refaits
    if (requestingRole === Role.ADMIN) {
      const fiche = await this.prisma.gradeFiche.findUnique({
        where: { classId_subjectId_academicYear_termNumber: { classId, subjectId, academicYear: dto.academicYear, termNumber: dto.termNumber } },
        select: { signedAt: true, signedByName: true },
      });
      if (fiche?.signedAt) {
        await this.prisma.auditLog.create({
          data: {
            userId: requestingUserId, action: 'ADMIN_CORRECTION', resource: 'GradeFiche', resourceId: `${classId}:${subjectId}`,
            metadata: { subject: subject.nameFr, academicYear: dto.academicYear, termNumber: dto.termNumber, signedBy: fiche.signedByName,
              coefficients: [...new Set(dto.grades.map((g) => g.coefficient ?? 1))] } as any,
          },
        }).catch(() => undefined);
      }
      this.events.emit('grades.corrected', { classId, academicYear: dto.academicYear, termNumber: dto.termNumber, institutionId: cls.institutionId });
    }

    // Colonne « Devoir » → fiche du devoir surveillé de ce trimestre (si l'administration l'a créé)
    const dsSync = await this.syncDevoirToDs(cls, subject, dto, previousDevoir).catch(() => null);

    // Return the updated fiche
    const fiche = await this.getForClassSubject(classId, subjectId, dto.academicYear, dto.termNumber, requestingUserId, requestingRole);
    return dsSync ? { ...fiche, dsSync } : fiche;
  }

  /**
   * Les notes de la colonne « Devoir » de la fiche du trimestre sont reportées sur la fiche du devoir
   * surveillé de la classe pour ce trimestre (créé par l'administration), dans la même matière — signée
   * ou non. Une note du DS saisie autrement (différente de l'ancienne note « Devoir ») n'est pas écrasée ;
   * une note « Devoir » effacée ne vide pas le DS ; un DS publié n'est pas modifié.
   */
  private async syncDevoirToDs(
    cls: { id: string; institutionId: string },
    subject: { id: string; nameFr: string; maxScore: number | null; hasCoefficient?: boolean | null },
    dto: SaveClassGradesDto,
    previousDevoir: Map<string, number | null>,
  ): Promise<{ label: string; copied: number; kept: number } | null> {
    const rows = dto.grades.filter((g) => g.noteDevoir !== undefined && g.noteDevoir !== null && (g.noteDevoir as any) !== '');
    if (!rows.length) return null;
    const [exams, inst] = await Promise.all([
      this.prisma.mockExam.findMany({
        where: { classId: cls.id, academicYear: dto.academicYear, examType: 'DEVOIR_SURVEILLE' as any, status: { not: 'PUBLISHED' as any } },
        select: { id: true, label: true, examDate: true, academicYear: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.institution.findUnique({ where: { id: cls.institutionId }, select: { academicSettings: true } }),
    ]);
    const exam = exams.find((e) => examTermNumber(e, inst?.academicSettings) === dto.termNumber);
    if (!exam) return null;

    const maxScore = subject.maxScore ?? 20;
    const to20 = (v: number) => Math.round(((v * 20) / maxScore) * 100) / 100; // DS sur 20
    const existing = await this.prisma.mockExamGrade.findMany({
      where: { mockExamId: exam.id, subjectId: subject.id },
      select: { studentId: true, score: true, coefficient: true },
    });
    const byStudent = new Map(existing.map((g) => [g.studentId, g]));
    // Coefficient du DS : celui déjà utilisé sur le DS, sinon celui de la fiche du trimestre
    const coefficient = existing.find((g) => g.coefficient)?.coefficient
      ?? (subject.hasCoefficient === false ? 1 : Math.round(rows[0].coefficient ?? 1));
    let copied = 0;
    let kept = 0;
    for (const r of rows) {
      const score = to20(Number(r.noteDevoir));
      const cur = byStudent.get(r.studentId)?.score;
      const before = previousDevoir.get(r.studentId);
      if (cur != null && Math.abs(cur - score) > 0.001 && (before == null || Math.abs(cur - to20(before)) > 0.001)) { kept++; continue; }
      if (cur != null && Math.abs(cur - score) <= 0.001) continue;
      await this.prisma.mockExamGrade.upsert({
        where: { mockExamId_studentId_subjectId: { mockExamId: exam.id, studentId: r.studentId, subjectId: subject.id } },
        create: { mockExamId: exam.id, studentId: r.studentId, subjectId: subject.id, score, coefficient },
        update: { score },
      });
      copied++;
    }
    return copied || kept ? { label: exam.label, copied, kept } : null;
  }

  // ─── List all fiche statuses for a class/term ────────────────────────────

  async listFiches(classId: string, academicYear: string, termNumber: number, userId: string, role: Role) {
    // ADMIN/TEACHER get the full class-access check.
    // STUDENT/PARENT/BURSAR can read fiche signatures for bulletin display (read-only).
    if (role === Role.ADMIN || role === Role.TEACHER) {
      await this.assertClassAccess(classId, userId, role);
    }

    const classSubjects = await this.prisma.classSubject.findMany({
      where: { classId },
      include: { subject: { select: { id: true, nameFr: true, code: true } } },
    });

    const fiches = await this.prisma.gradeFiche.findMany({
      where: { classId, academicYear, termNumber },
    });

    const ficheMap = new Map(fiches.map((f) => [f.subjectId, f]));

    return classSubjects.map((cs) => {
      const fiche = ficheMap.get(cs.subjectId);
      return {
        subjectId: cs.subjectId,
        subject: cs.subject,
        isSigned: !!fiche?.signedAt,
        signedAt: fiche?.signedAt ?? null,
        signedByName: fiche?.signedByName ?? null,
        signatureData: fiche?.signatureData ?? null,
      };
    });
  }

  // ─── Fiche signature ────────────────────────────────────────────────────

  async signFiche(
    classId: string,
    subjectId: string,
    academicYear: string,
    termNumber: number,
    userId: string,
    role: Role,
    signatureData?: string,
  ) {
    await this.assertSubjectAccess(classId, subjectId, userId, role);

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (!user) throw new NotFoundException('User not found');

    // Check at least one grade exists for this fiche
    const cls = await this.prisma.class.findUnique({
      where: { id: classId },
      include: { students: { where: { academicYear } } },
    });
    if (!cls) throw new NotFoundException('Class not found');

    if (!signatureData) {
      if (role === Role.ADMIN) {
        signatureData = 'ADMIN_VERIFIED';
      } else {
        throw new BadRequestException('Une signature manuscrite est requise pour valider la fiche.');
      }
    }

    const fiche = await this.prisma.gradeFiche.upsert({
      where: { classId_subjectId_academicYear_termNumber: { classId, subjectId, academicYear, termNumber } },
      create: {
        classId,
        subjectId,
        academicYear,
        termNumber,
        termName: `Trimestre ${termNumber}`,
        signedAt: new Date(),
        signedByName: user.name,
        signedById: userId,
        signatureData,
      },
      update: {
        signedAt: new Date(),
        signedByName: user.name,
        signedById: userId,
        signatureData,
      },
    });

    // Dernière fiche signée ? → les bulletins de la classe sont générés (ReportsService)
    this.events.emit('fiche.signed', { classId, academicYear, termNumber, institutionId: cls.institutionId });
    return fiche;
  }

  async unsignFiche(
    classId: string,
    subjectId: string,
    academicYear: string,
    termNumber: number,
    userId: string,
    role: Role,
  ) {
    await this.assertSubjectAccess(classId, subjectId, userId, role);

    const fiche = await this.prisma.gradeFiche.findUnique({
      where: { classId_subjectId_academicYear_termNumber: { classId, subjectId, academicYear, termNumber } },
    });
    if (!fiche || !fiche.signedAt) return { message: 'Fiche was not signed' };

    // Only the signer or admin can retract
    if (role !== Role.ADMIN && fiche.signedById !== userId) {
      throw new ForbiddenException('Seul le signataire peut annuler la signature');
    }

    const updated = await this.prisma.gradeFiche.update({
      where: { id: fiche.id },
      data: { signedAt: null, signedByName: null, signedById: null },
    });
    // Signature retirée : les bulletins non publiés de la classe repassent en brouillon
    this.events.emit('fiche.unsigned', { classId, academicYear, termNumber });
    return updated;
  }

  // ─── Signature enregistrée (réutilisée d'une fiche à l'autre) ────────────

  /** Dernière signature manuscrite de l'utilisateur (fiche de notes ou fiche de DS / composition). */
  async mySignature(userId: string): Promise<{ signatureData: string | null; signedAt: Date | null }> {
    const handwritten = { signedById: userId, signedAt: { not: null }, signatureData: { not: null }, NOT: { signatureData: 'ADMIN_VERIFIED' } };
    const [term, exam] = await Promise.all([
      this.prisma.gradeFiche.findFirst({ where: handwritten, orderBy: { signedAt: 'desc' }, select: { signatureData: true, signedAt: true } }),
      this.prisma.mockExamSubjectFiche.findFirst({ where: handwritten, orderBy: { signedAt: 'desc' }, select: { signatureData: true, signedAt: true } }),
    ]);
    const latest = [term, exam].filter(Boolean).sort((a, b) => +new Date(b!.signedAt!) - +new Date(a!.signedAt!))[0];
    return { signatureData: latest?.signatureData ?? null, signedAt: latest?.signedAt ?? null };
  }

  /**
   * Maître / professeur : signe en une fois toutes SES fiches remplies de la classe pour ce trimestre,
   * avec sa signature enregistrée. Fiches sans aucune note ou déjà signées : laissées telles quelles.
   */
  async signAllMine(classId: string, academicYear: string, termNumber: number, userId: string, role: Role) {
    if (role !== Role.TEACHER) throw new ForbiddenException('Réservé aux enseignants');
    const { signatureData } = await this.mySignature(userId);
    if (!signatureData) throw new BadRequestException('Signez d\'abord une fiche avec votre signature : elle sera ensuite réutilisée.');
    const mine = await this.prisma.classSubject.findMany({
      where: { classId, teacherId: userId },
      select: { subjectId: true, subject: { select: { nameFr: true } } },
    });
    const signed: string[] = []; const empty: string[] = []; const already: string[] = [];
    for (const cs of mine) {
      const name = cs.subject.nameFr.trim();
      const fiche = await this.prisma.gradeFiche.findUnique({
        where: { classId_subjectId_academicYear_termNumber: { classId, subjectId: cs.subjectId, academicYear, termNumber } },
        select: { signedAt: true },
      });
      if (fiche?.signedAt) { already.push(name); continue; }
      const hasMarks = await this.prisma.grade.count({
        where: {
          subjectId: cs.subjectId, reportCard: { classId, academicYear, termNumber },
          OR: [{ noteInterro1: { not: null } }, { noteInterro2: { not: null } }, { noteInterro3: { not: null } },
            { noteInterro4: { not: null } }, { noteDevoir: { not: null } }, { noteComposition: { not: null } }],
        },
      });
      if (!hasMarks) { empty.push(name); continue; }
      await this.signFiche(classId, cs.subjectId, academicYear, termNumber, userId, role, signatureData);
      signed.push(name);
    }
    return { signed, empty, already };
  }

  // ─── Private helpers ─────────────────────────────────────────────────────

  private async assertReportAccess(report: { createdById: string | null; classId: string }, userId: string, role: Role) {
    if (role === Role.ADMIN) return this.assertAdminOwnsClass(report.classId, userId);
    if (role === Role.TEACHER) {
      if (report.createdById === userId) return;
      const cls = await this.prisma.class.findFirst({
        where: {
          id: report.classId,
          OR: [
            { teacherId: userId },
            { subjects: { some: { teacherId: userId } } },
          ],
        },
      });
      if (cls) return;
      throw new ForbiddenException('You do not have access to this report');
    }
    throw new ForbiddenException('Access denied');
  }

  private async assertClassAccess(classId: string, userId: string, role: Role) {
    if (role === Role.ADMIN) return this.assertAdminOwnsClass(classId, userId);
    if (role === Role.TEACHER) {
      const cls = await this.prisma.class.findFirst({
        where: { id: classId, OR: [{ teacherId: userId }, { subjects: { some: { teacherId: userId } } }] },
      });
      if (cls) return;
      throw new ForbiddenException('You do not teach in this class');
    }
    throw new ForbiddenException('Access denied');
  }

  // Admins can act on any class of their own school only (was: any class on the platform).
  private async assertAdminOwnsClass(classId: string, userId: string) {
    const [cls, user] = await Promise.all([
      this.prisma.class.findUnique({ where: { id: classId }, select: { institutionId: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { institutionId: true } }),
    ]);
    if (!cls || !user?.institutionId || cls.institutionId !== user.institutionId) {
      throw new ForbiddenException('Access denied');
    }
  }

  // Teacher must be assigned to the specific subject (or be homeroom teacher) to write/sign
  private async assertSubjectAccess(classId: string, subjectId: string, userId: string, role: Role) {
    if (role === Role.ADMIN) return this.assertAdminOwnsClass(classId, userId);
    if (role === Role.TEACHER) {
      const assigned = await this.prisma.classSubject.findFirst({
        where: { classId, subjectId, teacherId: userId },
      });
      if (assigned) return;
      const homeroom = await this.prisma.class.findFirst({ where: { id: classId, teacherId: userId } });
      if (homeroom) return;
      throw new ForbiddenException('Vous n\'êtes pas affecté à cette matière dans cette classe');
    }
    throw new ForbiddenException('Access denied');
  }
}
