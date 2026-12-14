import { appreciationOn20 } from '../../common/utils/appreciation.util';
import { isPrimaryLevel } from '../pdf/pdf.service';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { parentPhone } from '../fees/fee-reminders.service';
import { feeReminderMessage } from '../../common/utils/parent-messages.util';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { AttendanceService } from '../attendance/attendance.service';
import { schoolIdentity } from '../../common/utils/school-identity.util';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
    private readonly sms: SmsService,
    private readonly attendance: AttendanceService,
  ) {}

  async getOverview(institutionId: string) {
    const [students, classes, teachers, subjects, publishedReports, heldNotifications, latestClass] =
      await Promise.all([
        this.prisma.student.count({ where: { institutionId } }),
        this.prisma.class.count({ where: { institutionId, isActive: true } }),
        this.prisma.user.count({ where: { institutionId, role: 'TEACHER', isActive: true } }),
        this.prisma.subject.count({ where: { institutionId, isActive: true } }),
        this.prisma.reportCard.count({ where: { class: { institutionId }, status: 'PUBLISHED' } }),
        this.prisma.notificationLog.count({
          where: { status: { in: ['HELD_UNPAID', 'HELD_PARTIAL'] }, student: { institutionId } },
        }),
        this.prisma.class.findFirst({
          where: { institutionId, isActive: true },
          select: { academicYear: true },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    return {
      totalStudents: students,
      totalTeachers: teachers,
      totalClasses: classes,
      subjects,
      publishedReports,
      pendingPayments: heldNotifications,
      academicYear: latestClass?.academicYear ?? null,
    };
  }

  private currentAcademicYear(): string {
    const now = new Date();
    const y = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    return `${y}-${y + 1}`;
  }

  async getPaymentSummary(institutionId: string, academicYear?: string) {
    const year = academicYear || this.currentAcademicYear();

    const [fees, payments] = await Promise.all([
      this.prisma.studentFee.findMany({
        where: { student: { institutionId }, academicYear: year },
        select: { studentId: true, amountDue: true, isExempt: true },
      }),
      this.prisma.payment.findMany({
        where: { institutionId, academicYear: year },
        select: { studentId: true, amount: true },
      }),
    ]);

    // Aggregate per student: due amount and paid amount
    type StudentEntry = { due: number; paid: number; allExempt: boolean; hasNonExempt: boolean };
    const byStudent = new Map<string, StudentEntry>();

    for (const fee of fees) {
      const e = byStudent.get(fee.studentId) ?? { due: 0, paid: 0, allExempt: true, hasNonExempt: false };
      if (fee.isExempt) {
        // exempt fee — don't add to due
      } else {
        e.hasNonExempt = true;
        e.allExempt = false;
        e.due += (fee.amountDue as any).toNumber();
      }
      byStudent.set(fee.studentId, e);
    }

    for (const payment of payments) {
      const e = byStudent.get(payment.studentId) ?? { due: 0, paid: 0, allExempt: false, hasNonExempt: false };
      e.paid += (payment.amount as any).toNumber();
      byStudent.set(payment.studentId, e);
    }

    let paidCount = 0, partialCount = 0, unpaidCount = 0, exemptCount = 0;
    let totalDue = 0, totalCollected = 0;

    for (const s of byStudent.values()) {
      if (!s.hasNonExempt) {
        exemptCount++;
        continue;
      }
      totalDue += s.due;
      const contributed = Math.min(s.paid, s.due);
      totalCollected += contributed;
      if (s.paid >= s.due) paidCount++;
      else if (s.paid > 0) partialCount++;
      else unpaidCount++;
    }

    const collectionRate = totalDue > 0 ? Math.min(100, Math.round((totalCollected / totalDue) * 100)) || 0 : 0;

    return {
      academicYear: year,
      paidCount,
      partialCount,
      unpaidCount,
      exemptCount,
      collectionRate,
      totalDue,
      totalPaid: totalCollected,
      totalPending: Math.max(0, totalDue - totalCollected),
    };
  }

  async getReportStats(institutionId: string, academicYear?: string) {
    const where: any = { class: { institutionId } };
    if (academicYear) where.academicYear = academicYear;

    const [draft, review, published] = await Promise.all([
      this.prisma.reportCard.count({ where: { ...where, status: 'DRAFT' } }),
      this.prisma.reportCard.count({ where: { ...where, status: 'REVIEW' } }),
      this.prisma.reportCard.count({ where: { ...where, status: 'PUBLISHED' } }),
    ]);

    return { draftCount: draft, reviewCount: review, publishedCount: published, total: draft + review + published };
  }

  async remindUnpaid(institutionId: string, academicYear?: string) {
    const year = academicYear || this.currentAcademicYear();

    const institution = await this.prisma.institution.findUnique({
      where: { id: institutionId },
      select: { name: true, country: true },
    });
    const schoolName = institution?.name ?? 'l\'établissement';

    const [fees, payments] = await Promise.all([
      this.prisma.studentFee.findMany({
        where: { student: { institutionId }, academicYear: year, isExempt: false },
        select: {
          studentId: true,
          amountDue: true,
          student: {
            select: {
              admissionNumber: true,
              fatherPhone: true,
              motherPhone: true,
              emergencyContactPhone: true,
              user:   { select: { name: true } },
              parent: { select: { whatsappNumber: true, name: true } },
            },
          },
        },
      }),
      this.prisma.payment.findMany({
        where: { institutionId, academicYear: year },
        select: { studentId: true, amount: true },
      }),
    ]);

    // Aggregate paid amount per student
    const paidMap = new Map<string, number>();
    for (const p of payments) {
      paidMap.set(p.studentId, (paidMap.get(p.studentId) ?? 0) + (p.amount as any).toNumber());
    }

    // Sum due per student
    type FeeEntry = { due: number; student: (typeof fees)[0]['student'] };
    const dueMap = new Map<string, FeeEntry>();
    for (const f of fees) {
      const entry = dueMap.get(f.studentId) ?? { due: 0, student: f.student };
      entry.due += (f.amountDue as any).toNumber();
      dueMap.set(f.studentId, entry);
    }

    let sent = 0, skipped = 0, failed = 0;

    for (const [studentId, { due, student }] of dueMap) {
      const paid = paidMap.get(studentId) ?? 0;
      if (paid >= due) continue; // fully paid — skip

      const remaining = Math.max(0, due - paid);
      const phone = parentPhone(student);
      if (!phone) { skipped++; continue; }

      const studentName = student.user?.name ?? student.admissionNumber;
      const fmt = (n: number) => n.toLocaleString('fr-FR');
      // Français puis anglais, avec le nom du parent
      const message = feeReminderMessage({ severity: 'FRIENDLY', parentName: (student as any).parent?.name, studentName, balance: remaining, school: schoolName });

      // WhatsApp et SMS (selon ce qui est configuré) ; sans envoi automatique, le rappel est compté « échoué »
      const wa = this.whatsapp.enabled && await this.whatsapp.sendText(phone, message, institution?.country).catch(() => false);
      const smsText = message.replace(/\*/g, '').replace(/\n+/g, ' ');
      const sms = this.sms.enabled && await this.sms.sendText(phone, smsText, institution?.country).catch(() => false);
      if (wa || sms) sent++; else failed++;
    }

    return { sent, skipped, failed, academicYear: year };
  }

  async getAtRiskStudents(institutionId: string, academicYear?: string) {
    const year = academicYear || this.currentAcademicYear();

    // Get all published report cards for both terms in the year
    const reports = await this.prisma.reportCard.findMany({
      where: { class: { institutionId }, academicYear: year, status: 'PUBLISHED' },
      select: {
        studentId: true,
        termNumber: true,
        overallAverage: true,
        classRank: true,
        student: {
          select: {
            admissionNumber: true,
            user: { select: { name: true } },
            classes: {
              include: { class: { select: { id: true, name: true } } },
              orderBy: { academicYear: 'desc' },
              take: 1,
            },
          },
        },
      },
      orderBy: { termNumber: 'asc' },
    });

    // Group by student → termNumber → average
    type TermEntry = { avg: number; rank: number | null; termNumber: number };
    const byStudent = new Map<string, { student: (typeof reports)[0]['student']; terms: TermEntry[] }>();

    for (const r of reports) {
      if (r.overallAverage == null) continue;
      const entry = byStudent.get(r.studentId) ?? { student: r.student, terms: [] };
      entry.terms.push({ avg: Number(r.overallAverage), rank: r.classRank, termNumber: r.termNumber });
      byStudent.set(r.studentId, entry);
    }

    const atRisk: {
      studentId: string;
      studentName: string;
      admissionNumber: string;
      className: string;
      currentAvg: number;
      previousAvg: number;
      drop: number;
      currentTerm: number;
      isFailingNow: boolean;
    }[] = [];

    for (const [studentId, { student, terms }] of byStudent) {
      if (terms.length < 2) continue;
      const sorted = terms.sort((a, b) => a.termNumber - b.termNumber);
      const prev    = sorted[sorted.length - 2];
      const current = sorted[sorted.length - 1];
      const drop    = Math.round((prev.avg - current.avg) * 100) / 100;

      // Flag if dropped more than 1.5 points OR now failing (< 10)
      if (drop > 1.5 || current.avg < 10) {
        atRisk.push({
          studentId,
          studentName:    student.user?.name ?? student.admissionNumber,
          admissionNumber: student.admissionNumber,
          className:      student.classes?.[0]?.class?.name ?? '—',
          currentAvg:     current.avg,
          previousAvg:    prev.avg,
          drop,
          currentTerm:    current.termNumber,
          isFailingNow:   current.avg < 10,
        });
      }
    }

    atRisk.sort((a, b) => b.drop - a.drop);
    return { academicYear: year, count: atRisk.length, students: atRisk };
  }

  private buildReminderMessage(
    schoolName: string,
    studentName: string,
    academicYear: string,
    due: number,
    paid: number,
    remaining: number,
    fmt: (n: number) => string,
  ): string {
    if (paid > 0) {
      // Partial payer — thank them, show progress, ask to finish
      const pct = Math.round((paid / due) * 100);
      return (
        `Madame / Monsieur,\n\n` +
        `Nous vous contactons au sujet des frais scolaires de *${studentName}* pour l'année *${academicYear}* — *${schoolName}*.\n\n` +
        `✅ *Paiement reçu :* ${fmt(paid)} XOF (${pct} % du total)\n` +
        `🔄 *Reste à payer :* ${fmt(remaining)} XOF sur ${fmt(due)} XOF\n\n` +
        `Nous tenons à vous remercier sincèrement pour vos efforts et votre sérieux. Votre paiement a bien été enregistré et nous vous en sommes reconnaissants.\n\n` +
        `Afin de finaliser la situation de votre enfant et de lever toute retenue éventuelle du bulletin, nous vous invitons à régler le solde restant de *${fmt(remaining)} XOF* dès que cela vous sera possible.\n\n` +
        `Nous restons disponibles pour tout renseignement.\n` +
        `🏫 *${schoolName}*`
      );
    } else {
      // No payment at all — polite but firm reminder
      return (
        `Madame / Monsieur,\n\n` +
        `Nous vous contactons au sujet des frais scolaires de *${studentName}* pour l'année *${academicYear}* — *${schoolName}*.\n\n` +
        `💰 *Montant dû :* ${fmt(due)} XOF\n` +
        `⚠️ *Aucun paiement enregistré à ce jour.*\n\n` +
        `Nous vous invitons à régulariser cette situation dans les meilleurs délais afin d'éviter toute retenue du bulletin scolaire de votre enfant.\n\n` +
        `Si vous rencontrez des difficultés, n'hésitez pas à nous contacter directement pour trouver une solution adaptée.\n\n` +
        `Merci pour votre compréhension et votre collaboration.\n` +
        `🏫 *${schoolName}*`
      );
    }
  }

  async getRecordsSummary(institutionId: string) {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear  = new Date(now.getFullYear(), 0, 1);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const [
      disciplinaryUnresolved,
      overdueLoans,
      healthThisMonth,
      alumniCount,
      transfersThisYear,
      inventoryActive,
      examAdmis,
      examTotal,
    ] = await Promise.all([
      this.prisma.disciplinaryRecord.count({ where: { institutionId, resolved: false } }),
      this.prisma.libraryLoan.count({ where: { institutionId, isReturned: false, dueDate: { lt: today } } }),
      this.prisma.healthRecord.count({ where: { institutionId, date: { gte: startOfMonth } } }),
      this.prisma.alumniRecord.count({ where: { institutionId } }),
      this.prisma.studentTransfer.count({ where: { institutionId, transferDate: { gte: startOfYear } } }),
      this.prisma.inventoryItem.count({ where: { institutionId, isActive: true } }),
      this.prisma.nationalExamResult.count({ where: { institutionId, result: 'ADMIS' } }),
      this.prisma.nationalExamResult.count({ where: { institutionId } }),
    ]);

    return {
      disciplinaryUnresolved,
      overdueLoans,
      healthThisMonth,
      alumniCount,
      transfersThisYear,
      inventoryActive,
      examPassRate: examTotal > 0 ? Math.round((examAdmis / examTotal) * 100) : null,
      examTotal,
    };
  }

  /**
   * Fiche de statistiques du titulaire (une par classe et par trimestre) :
   * répartition des moyennes (≥ 10, 9–9,99, 8–8,99, 7–7,99, < 7) en nombre et pourcentage,
   * moyenne la plus forte / la plus faible (et qui), moyenne de la classe, progrès par rapport
   * au trimestre précédent, et les 5 premiers. Prend tous les bulletins du trimestre qui ont une
   * moyenne (publiés ou non) : le titulaire la prépare en même temps que les bulletins.
   */
  async getStatsSheet(institutionId: string, classId: string, academicYear: string, termNumber: number) {
    const cls = await this.prisma.class.findFirst({
      where: { id: classId, institutionId },
      select: { name: true, level: true, teacher: { select: { id: true, name: true } },
        institution: { select: { name: true, logo: true, crest: true, address: true, phone: true, email: true, website: true, country: true, countryMotto: true, brandingSettings: true } } },
    });
    if (!cls) throw new NotFoundException('Classe introuvable');

    const load = (term: number) => this.prisma.reportCard.findMany({
      where: { classId, academicYear, termNumber: term, overallAverage: { not: null } },
      select: { studentId: true, overallAverage: true, classRank: true, termName: true,
        attendanceAbsent: true, attendanceExcused: true, attendanceLate: true, attendanceLateMinutes: true,
        student: { select: { admissionNumber: true, user: { select: { name: true } } } } },
    });
    const [current, previous, enrolled] = await Promise.all([
      load(termNumber),
      termNumber > 1 ? load(termNumber - 1) : Promise.resolve([] as Awaited<ReturnType<typeof load>>),
      this.prisma.classStudent.count({ where: { classId, academicYear } }).catch(() => 0),
    ]);

    const [classTeacherFiche, directorSex] = await Promise.all([
      cls.teacher?.id ? (async () => {
        // Prefer the titular's signature for this class and term; reuse their latest
        // saved handwritten signature when this term's grade fiche has not been signed yet.
        const signedByTeacher = {
          signedById: cls.teacher!.id,
          signedAt: { not: null },
          signatureData: { not: null },
          NOT: { signatureData: 'ADMIN_VERIFIED' },
        };
        const sameTerm = await this.prisma.gradeFiche.findFirst({
          where: { ...signedByTeacher, classId, academicYear, termNumber },
          orderBy: { signedAt: 'desc' },
          select: { signatureData: true },
        });
        if (sameTerm?.signatureData) return sameTerm.signatureData;
        // Signatures can also be saved on a mock-exam fiche; use the same shared
        // signature source as the grade-entry workflow when no term fiche is signed.
        const [latestGrade, latestExam] = await Promise.all([
          this.prisma.gradeFiche.findFirst({
            where: signedByTeacher,
            orderBy: { signedAt: 'desc' },
            select: { signatureData: true, signedAt: true },
          }),
          this.prisma.mockExamSubjectFiche.findFirst({
            where: signedByTeacher,
            orderBy: { signedAt: 'desc' },
            select: { signatureData: true, signedAt: true },
          }),
        ]);
        const latest = [latestGrade, latestExam]
          .filter((fiche) => fiche?.signatureData)
          .sort((a, b) => +new Date(b!.signedAt!) - +new Date(a!.signedAt!))[0];
        return latest?.signatureData ?? null;
      })() : Promise.resolve(null),
      this.prisma.user.findFirst({ where: { institutionId, role: 'ADMIN', isActive: true }, select: { sex: true } }),
    ]);

    const round2 = (v: number) => Math.round(v * 100) / 100;
    // Moyennes primaires et secondaires sont désormais stockées sur leur échelle d'affichage.
    const scale = isPrimaryLevel(cls.level) ? 10 : 20;
    const k = 1;
    const bandScale = scale / 20;
    const sv = (v: number) => round2(v * k);
    const num = (v: number) => String(round2(v * k)).replace('.', ',');
    const rows = current
      .map((r) => ({ name: r.student.user?.name ?? r.student.admissionNumber, avg: Number(r.overallAverage), storedRank: r.classRank }))
      .sort((a, b) => b.avg - a.avg);
    const n = rows.length;
    const pct = (k: number) => (n ? Math.round((k / n) * 1000) / 10 : 0);   // une décimale

    const bands = [
      { label: `Moyenne ≥ ${num(10 * bandScale)}`,                test: (a: number) => a >= 10 * bandScale },
      { label: `${num(9 * bandScale)} ≤ moyenne < ${num(10 * bandScale)}`, test: (a: number) => a >= 9 * bandScale && a < 10 * bandScale },
      { label: `${num(8 * bandScale)} ≤ moyenne < ${num(9 * bandScale)}`, test: (a: number) => a >= 8 * bandScale && a < 9 * bandScale },
      { label: `${num(7 * bandScale)} ≤ moyenne < ${num(8 * bandScale)}`, test: (a: number) => a >= 7 * bandScale && a < 8 * bandScale },
      { label: `Moyenne < ${num(7 * bandScale)}`, test: (a: number) => a < 7 * bandScale },
    ].map((b) => { const count = rows.filter((r) => b.test(r.avg)).length; return { label: b.label, count, percentage: pct(count) }; });
    // Seuils cumulatifs selon la fiche modèle : primaire sur 10, collège sur 20.
    const thresholdStart = scale === 10 ? 5 : 10;
    const thresholds = Array.from({ length: thresholdStart }, (_, index) => thresholdStart - index).map((threshold, index) => {
      const count = rows.filter((r) => r.avg >= threshold).length;
      return { label: `${threshold} et plus${index === 0 ? ' (ont la moyenne)' : ''}`, count, percentage: pct(count) };
    });

    const classAverage = n ? round2(rows.reduce((s, r) => s + r.avg, 0) / n) : null;
    const highest = n ? { value: round2(rows[0].avg), names: rows.filter((r) => r.avg === rows[0].avg).map((r) => r.name) } : null;
    const lowest = n ? { value: round2(rows[n - 1].avg), names: rows.filter((r) => r.avg === rows[n - 1].avg).map((r) => r.name) } : null;
    // Élève(s) ayant exactement la moyenne de la classe (au centième), sinon le ou les plus proches
    let atClassAverage: { exact: boolean; names: string[]; value: number | null } | null = null;
    if (classAverage != null) {
      const exact = rows.filter((r) => round2(r.avg) === classAverage);
      if (exact.length) atClassAverage = { exact: true, names: exact.map((r) => r.name), value: classAverage };
      else {
        const gap = Math.min(...rows.map((r) => Math.abs(r.avg - classAverage)));
        const closest = rows.filter((r) => Math.abs(Math.abs(r.avg - classAverage) - gap) < 1e-9);
        atClassAverage = { exact: false, names: closest.map((r) => r.name), value: round2(closest[0].avg) };
      }
    }

    const prevAverages = previous.map((r) => Number(r.overallAverage));
    const previousClassAverage = prevAverages.length ? round2(prevAverages.reduce((s, a) => s + a, 0) / prevAverages.length) : null;
    const progress = termNumber > 1 && classAverage != null && previousClassAverage != null
      ? round2(classAverage - previousClassAverage) : null;

    // Rang : celui du bulletin, sinon calculé (ex æquo au même rang)
    let rank = 0;
    const ranked = rows.map((r, i) => {
      if (i === 0 || r.avg !== rows[i - 1].avg) rank = i + 1;
      return { rank: r.storedRank ?? rank, name: r.name, average: round2(r.avg), appreciation: appreciationOn20(r.avg / bandScale, 'fr') };
    });
    const top5 = ranked.filter((r) => r.rank <= 5).slice(0, Math.max(5, ranked.filter((r) => r.rank <= 5).length));

    // ── Absences et retards du trimestre ─────────────────────────────────────
    // Même calcul que le bulletin : depuis les appels des professeurs ; sans appel saisi sur le
    // trimestre, les valeurs entrées par le titulaire sur les bulletins.
    let perStudent: Array<{ absent: number; excused: number; late: number; lateMinutes: number }> = [];
    let attendanceSource: 'APPELS' | 'BULLETINS' | 'AUCUNE' = 'AUCUNE';
    const fromCalls = await this.attendance.computeTermAttendance(classId, academicYear, 'TRIMESTRE', termNumber, institutionId).catch(() => new Map());
    if (fromCalls.size) {
      attendanceSource = 'APPELS';
      perStudent = [...fromCalls.values()].map((a: any) => ({ absent: a.absentDays, excused: a.excusedDays, late: a.lateCount, lateMinutes: a.lateMinutes }));
    } else {
      const filled = current.filter((r) => r.attendanceAbsent != null || r.attendanceExcused != null || r.attendanceLate != null);
      if (filled.length) {
        attendanceSource = 'BULLETINS';
        perStudent = filled.map((r) => ({ absent: r.attendanceAbsent ?? 0, excused: r.attendanceExcused ?? 0, late: r.attendanceLate ?? 0, lateMinutes: r.attendanceLateMinutes ?? 0 }));
      }
    }
    const sum = (k: 'absent' | 'excused' | 'late' | 'lateMinutes') => perStudent.reduce((s, x) => s + (x[k] || 0), 0);
    const who = (k: 'absent' | 'excused' | 'late') => perStudent.filter((x) => (x[k] || 0) > 0).length;
    const attendanceStats = {
      source: attendanceSource,
      absentDays: sum('absent'), absentStudents: who('absent'),
      excusedDays: sum('excused'), excusedStudents: who('excused'),
      lateCount: sum('late'), lateMinutes: sum('lateMinutes'), lateStudents: who('late'),
    };

    const termLabel = termNumber === 1 ? '1er trimestre' : `${termNumber}e trimestre`;
    // Valeurs déjà stockées sur le barème de la classe.
    const scaleBack = (v: number | null) => (v == null ? null : v);
    const identity = schoolIdentity(cls.institution.brandingSettings, cls.institution.name, cls.level);
    return {
      scale,
      institution: { ...cls.institution, name: identity.name, directorName: identity.directorName, directorSignature: identity.directorSignature },
      className: cls.name.trim(),
      classTeacher: cls.teacher?.name ?? null,
      classTeacherSignature: classTeacherFiche,
      directorSex: directorSex?.sex ?? null,
      academicYear,
      termNumber,
      termLabel,
      enrolled: enrolled || n,
      classified: n,
      bands,
      thresholds,
      passing: bands[0],
      highest: highest && { ...highest, value: sv(highest.value) },
      lowest: lowest && { ...lowest, value: sv(lowest.value) },
      classAverage: scaleBack(classAverage),
      atClassAverage: atClassAverage && { ...atClassAverage, value: scaleBack(atClassAverage.value) },
      previousClassAverage: scaleBack(previousClassAverage),
      progress: scaleBack(progress),
      top5: top5.map((t) => ({ ...t, average: sv(t.average) })),
      attendance: attendanceStats,
    };
  }

  async getClassStats(institutionId: string, classId: string, academicYear: string, termNumber: number) {
    const clsLevel = await this.prisma.class.findFirst({ where: { id: classId, institutionId }, select: { level: true } });
    // Moyennes primaires sont stockées sur 10.
    const scale = isPrimaryLevel(clsLevel?.level) ? 10 : 20;
    const k = 1;
    const bandScale = scale / 20;
    const [currentReports, previousReports] = await Promise.all([
      this.prisma.reportCard.findMany({
        where: { classId, academicYear, termNumber, overallAverage: { not: null }, class: { institutionId } },
        select: {
          studentId: true,
          overallAverage: true,
          classRank: true,
          student: { select: { admissionNumber: true, user: { select: { name: true } } } },
        },
      }),
      termNumber > 1
        ? this.prisma.reportCard.findMany({
            where: { classId, academicYear, termNumber: termNumber - 1, overallAverage: { not: null }, class: { institutionId } },
            select: { studentId: true, overallAverage: true },
          })
        : Promise.resolve([]),
    ]);

    const prevMap = new Map(previousReports.map((r) => [r.studentId, r.overallAverage]));

    let progressed = 0, declined = 0, stable = 0, noPrevious = 0;
    let bestProgress: { studentName: string; admissionNumber: string; delta: number; currentAvg: number; previousAvg: number } | null = null;
    let worstDecline: { studentName: string; admissionNumber: string; delta: number; currentAvg: number; previousAvg: number } | null = null;

    for (const r of currentReports) {
      const currAvg = r.overallAverage != null ? Number(r.overallAverage) : null;
      if (currAvg == null) continue;

      const prevRaw = prevMap.get(r.studentId);
      if (prevRaw == null) { noPrevious++; continue; }
      const prevAvg = Number(prevRaw);
      const delta = Math.round((currAvg - prevAvg) * 100) / 100;
      const studentName = r.student.user?.name ?? r.student.admissionNumber;
      const admissionNumber = r.student.admissionNumber;

      if (delta > 0) {
        progressed++;
        if (!bestProgress || delta * k > bestProgress.delta)
          bestProgress = { studentName, admissionNumber, delta: Math.round(delta * k * 100) / 100, currentAvg: Math.round(currAvg * k * 100) / 100, previousAvg: Math.round(prevAvg * k * 100) / 100 };
      } else if (delta < 0) {
        declined++;
        if (!worstDecline || delta * k < worstDecline.delta)
          worstDecline = { studentName, admissionNumber, delta: Math.round(delta * k * 100) / 100, currentAvg: Math.round(currAvg * k * 100) / 100, previousAvg: Math.round(prevAvg * k * 100) / 100 };
      } else {
        stable++;
      }
    }

    const withPrevious = progressed + declined + stable;
    const pct = (n: number) => withPrevious > 0 ? Math.round((n / withPrevious) * 100) : 0;

    // ── Statistical measures on current term averages ──────────────────────
    const averages = currentReports
      .map((r) => (r.overallAverage != null ? Number(r.overallAverage) : null))
      .filter((a): a is number => a != null);

    const n = averages.length;
    const round2 = (v: number) => Math.round(v * 100) / 100;

    const classAverage = n > 0 ? round2(averages.reduce((s, a) => s + a, 0) / n) : null;

    const sorted = [...averages].sort((a, b) => a - b);
    const classMedian = n > 0
      ? round2(n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)])
      : null;

    const classMin = n > 0 ? round2(sorted[0]) : null;
    const classMax = n > 0 ? round2(sorted[n - 1]) : null;

    const classStdDev =
      n > 1 && classAverage != null
        ? round2(Math.sqrt(averages.reduce((s, a) => s + Math.pow(a - classAverage, 2), 0) / n))
        : null;

    // Répartition selon le barème des appréciations (7 niveaux)
    const distribution = {
      EX:        averages.filter((a) => a >= 18 * bandScale).length,
      TB:        averages.filter((a) => a >= 16 * bandScale && a < 18 * bandScale).length,
      B:         averages.filter((a) => a >= 14 * bandScale && a < 16 * bandScale).length,
      AB:        averages.filter((a) => a >= 12 * bandScale && a < 14 * bandScale).length,
      P:         averages.filter((a) => a >= 10 * bandScale && a < 12 * bandScale).length,
      Insuf:     averages.filter((a) => a >= 8 * bandScale && a < 10 * bandScale).length,
      TresInsuf: averages.filter((a) => a < 8 * bandScale).length,
    };

    const passingCount = averages.filter((a) => a >= 10 * bandScale).length;
    const passingRate = n > 0 ? Math.round((passingCount / n) * 100) : null;
    const failingCount = n - passingCount;   // moyenne < 10 (toutes tranches confondues)

    return {
      classId,
      academicYear,
      termNumber,
      totalStudents: currentReports.length,
      withPreviousTerm: withPrevious,
      noPreviousTerm: noPrevious,
      progressed: { count: progressed, percentage: pct(progressed) },
      declined:   { count: declined,   percentage: pct(declined)   },
      stable:     { count: stable,     percentage: pct(stable)     },
      bestProgress,
      worstDecline,
      scale,
      classAverage: classAverage == null ? null : round2(classAverage * k),
      classMedian: classMedian == null ? null : round2(classMedian * k),
      classMin: classMin == null ? null : round2(classMin * k),
      classMax: classMax == null ? null : round2(classMax * k),
      classStdDev: classStdDev == null ? null : round2(classStdDev * k),
      distribution,
      passingRate,
      passingCount,
      failingCount,
    };
  }
}
