import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException, BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ReportsService } from '../../src/modules/reports/reports.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PdfService } from '../../src/modules/pdf/pdf.service';
import { AttendanceService } from '../../src/modules/attendance/attendance.service';
import { AiService } from '../../src/modules/ai/ai.service';
import { Role } from '../../src/common/enums/role.enum';
import { createPrismaMock, PrismaMock } from '../helpers/prisma-mock.helper';
import {
  reportCardFixture,
  adminUserFixture,
  classFixture,
  studentFixture,
  teacherUserFixture,
  subjectMathFixture,
  subjectFrFixture,
  institutionFixture,
  parentUserFixture,
} from '../fixtures/institution.fixture';

describe('ReportsService', () => {
  let service: ReportsService;
  let prisma: PrismaMock;
  let events: { emit: jest.Mock };
  let pdf: { generateReportCardPdf: jest.Mock; generateReportCardPdfBuffer: jest.Mock };
  let ai: { isEnabled: boolean; generateReportComment: jest.Mock };

  beforeEach(async () => {
    prisma = createPrismaMock();
    events = { emit: jest.fn() };
    pdf = {
      generateReportCardPdf: jest.fn().mockResolvedValue('http://localhost/uploads/report-001.pdf'),
      generateReportCardPdfBuffer: jest.fn().mockResolvedValue(Buffer.from('pdf')),
    };
    ai = { isEnabled: true, generateReportComment: jest.fn().mockResolvedValue('Élève sérieuse et appliquée.') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
        { provide: PdfService, useValue: pdf },
        { provide: AttendanceService, useValue: { computeTermAttendance: jest.fn().mockResolvedValue(new Map()) } },
        { provide: AiService, useValue: ai },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
  });

  // ─── create ─────────────────────────────────────────────────────────────

  describe('create', () => {
    it('creates report cards for every student in the class', async () => {
      prisma.class.findFirst.mockResolvedValue({
        ...classFixture,
        students: [{ studentId: studentFixture.id }],
      });
      prisma.reportCard.upsert.mockResolvedValue({ ...reportCardFixture, status: 'DRAFT' });

      const result = await service.create(
        {
          classId: classFixture.id,
          academicYear: '2024-2025',
          termType: 'TRIMESTRE' as any,
          termNumber: 1,
          termName: '1er Trimestre',
        },
        institutionFixture.id,
        teacherUserFixture.id,
      );

      expect(result.count).toBe(1);
      expect(prisma.reportCard.upsert).toHaveBeenCalledTimes(1);
    });

    it('throws NotFoundException when class does not belong to institution', async () => {
      prisma.class.findFirst.mockResolvedValue(null);

      await expect(
        service.create(
          { classId: 'bad-id', academicYear: '2024-2025', termType: 'TRIMESTRE' as any, termNumber: 1, termName: 'T1' },
          institutionFixture.id,
          teacherUserFixture.id,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('downloadPdf', () => {
    it('downloads a published report on demand without requiring a stored PDF URL', async () => {
      const publishedReport = {
        ...reportCardFixture,
        status: 'PUBLISHED',
        securityCode: '2026T1-REPORT-CODE',
        pdfUrl: null,
        class: { ...classFixture, name: 'CM2', level: 'CM2', teacher: null },
        student: {
          ...studentFixture,
          sex: 'M',
          user: { name: 'Ama Kofi', profileImage: null },
        },
        grades: [],
      };
      prisma.reportCard.findFirst.mockResolvedValue(publishedReport as any);
      prisma.reportCard.findMany.mockResolvedValue([]);
      prisma.institution.findUnique.mockResolvedValue(institutionFixture as any);
      prisma.gradeFiche.findMany.mockResolvedValue([]);
      pdf.generateReportCardPdfBuffer.mockResolvedValue(Buffer.from('published PDF'));

      const result = await service.downloadPdf(
        publishedReport.id,
        institutionFixture.id,
        adminUserFixture.id,
        Role.ADMIN,
      );

      expect(result.buffer).toEqual(Buffer.from('published PDF'));
      expect(result.filename).toContain('bulletin-');
      expect(pdf.generateReportCardPdfBuffer).toHaveBeenCalledWith(
        expect.objectContaining({ draftPreview: false, englishOnly: false }),
      );
    });

    it('allows an admin to preview an unpublished primary English bulletin without creating a security code', async () => {
      const draftReport = {
        ...reportCardFixture,
        status: 'DRAFT',
        class: { ...classFixture, name: 'Cp1', level: 'CP1', teacher: null },
        student: {
          ...studentFixture,
          sex: 'M',
          user: { name: 'Ama Kofi', profileImage: null },
        },
        grades: [{
          score: 16,
          moyenneMatiere: 16,
          coefficient: 1,
          weightedScore: 16,
          subject: { nameFr: 'English Grammar', nameEn: 'English Grammar', code: 'EG', passMark: 10, maxScore: 20, category: 'ANGLAIS' },
        }],
      };
      prisma.reportCard.findFirst.mockResolvedValue(draftReport as any);
      prisma.reportCard.findMany.mockResolvedValue([]);
      prisma.institution.findUnique.mockResolvedValue(institutionFixture as any);
      prisma.gradeFiche.findMany.mockResolvedValue([]);
      pdf.generateReportCardPdfBuffer.mockResolvedValue(Buffer.from('preview'));

      const result = await service.downloadPdf(draftReport.id, institutionFixture.id, adminUserFixture.id, Role.ADMIN, true);

      expect(result.buffer).toEqual(Buffer.from('preview'));
      expect(prisma.reportCard.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ status: { in: ['DRAFT', 'REVIEW', 'PUBLISHED'] } }),
      }));
      expect(prisma.reportCard.update).not.toHaveBeenCalled();
      expect(pdf.generateReportCardPdfBuffer).toHaveBeenCalledWith(expect.objectContaining({
        englishOnly: true,
        draftPreview: true,
      }));
    });

    it('does not expose unpublished reports to parents through English-only downloads', async () => {
      prisma.reportCard.findFirst.mockResolvedValue(null);

      await expect(
        service.downloadPdf(reportCardFixture.id, institutionFixture.id, parentUserFixture.id, Role.PARENT, true),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.reportCard.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ status: 'PUBLISHED' }),
      }));
    });

    it('does not allow teachers to preview unpublished English bulletins', async () => {
      prisma.reportCard.findFirst.mockResolvedValue(null);

      await expect(
        service.downloadPdf(reportCardFixture.id, institutionFixture.id, teacherUserFixture.id, Role.TEACHER, true),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.reportCard.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ status: 'PUBLISHED' }),
      }));
    });
  });

  // ─── automatic titulaire observations ──────────────────────────────────

  describe('prepareClassBulletins', () => {
    it('generates and saves an observation after all grade sheets are signed', async () => {
      jest.spyOn(service, 'classStatus').mockResolvedValue({
        subjects: 2,
        signedSubjects: 2,
        unsignedSubjects: [],
        allSigned: true,
        reports: { draft: 1, review: 0, published: 0 },
      });
      prisma.classStudent.findMany.mockResolvedValue([{ studentId: studentFixture.id }]);
      prisma.reportCard.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{
          ...reportCardFixture,
          status: 'REVIEW',
          student: {
            ...studentFixture,
            sex: 'F',
            user: { name: 'Ama Kofi' },
          },
          class: { name: classFixture.name, level: classFixture.level, teacher: { sex: 'F' } },
          grades: [{
            moyenneMatiere: 16,
            score: 16,
            noteComposition: 16,
            coefficient: 1,
            subject: { nameFr: 'Mathématiques', maxScore: 20 },
          }],
        }]);
      prisma.reportCard.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.prepareClassBulletins({
        classId: classFixture.id,
        academicYear: '2024-2025',
        termNumber: 1,
        institutionId: institutionFixture.id,
      });

      expect(result).toEqual({ prepared: 1 });
      expect(ai.generateReportComment).toHaveBeenCalledWith(expect.objectContaining({
        sex: 'F',
        teacherSex: 'F',
        grades: [expect.objectContaining({ subject: 'Mathématiques', score: 16 })],
      }));
      expect(prisma.reportCard.updateMany).toHaveBeenLastCalledWith({
        where: {
          id: reportCardFixture.id,
          status: 'REVIEW',
          OR: [{ teacherComment: null }, { teacherComment: '' }],
        },
        data: { teacherComment: 'Élève sérieuse et appliquée.' },
      });
    });

    it('does not request AI comments when the AI service is disabled', async () => {
      ai.isEnabled = false;
      jest.spyOn(service, 'classStatus').mockResolvedValue({
        subjects: 1,
        signedSubjects: 1,
        unsignedSubjects: [],
        allSigned: true,
        reports: { draft: 1, review: 0, published: 0 },
      });
      prisma.classStudent.findMany.mockResolvedValue([{ studentId: studentFixture.id }]);
      prisma.reportCard.findMany.mockResolvedValueOnce([]);
      prisma.reportCard.updateMany.mockResolvedValue({ count: 1 });

      await service.prepareClassBulletins({
        classId: classFixture.id,
        academicYear: '2024-2025',
        termNumber: 1,
        institutionId: institutionFixture.id,
      });

      expect(ai.generateReportComment).not.toHaveBeenCalled();
    });
  });

  // ─── submit ─────────────────────────────────────────────────────────────

  describe('submit', () => {
    it('moves a DRAFT report to REVIEW', async () => {
      prisma.reportCard.findFirst.mockResolvedValue({ ...reportCardFixture, status: 'DRAFT', class: classFixture });
      prisma.reportCard.update.mockResolvedValue({ ...reportCardFixture, status: 'REVIEW' });

      const result = await service.submit(reportCardFixture.id, institutionFixture.id, teacherUserFixture.id, Role.TEACHER);

      expect(prisma.reportCard.update).toHaveBeenCalledWith({
        where: { id: reportCardFixture.id },
        data: { status: 'REVIEW' },
      });
    });

    it('throws BadRequestException when report is not DRAFT', async () => {
      prisma.reportCard.findFirst.mockResolvedValue({ ...reportCardFixture, status: 'REVIEW', class: classFixture });

      await expect(
        service.submit(reportCardFixture.id, institutionFixture.id, teacherUserFixture.id, Role.TEACHER),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ForbiddenException when teacher does not own or teach the report', async () => {
      prisma.reportCard.findFirst.mockResolvedValue({
        ...reportCardFixture,
        status: 'DRAFT',
        createdById: 'other-teacher',
        class: classFixture,
      });
      prisma.class.findFirst.mockResolvedValue(null); // teacher is not the class teacher either

      await expect(
        service.submit(reportCardFixture.id, institutionFixture.id, teacherUserFixture.id, Role.TEACHER),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ─── publish — grade calculation ────────────────────────────────────────

  describe('publish — grade calculation and mention', () => {
    const gradesMathFr = [
      {
        score: 16, coefficient: 3, weightedScore: 48, noteComposition: 16,
        teacherComment: null,
        subject: { nameFr: 'Mathématiques', passMark: 10 },
      },
      {
        score: 12, coefficient: 2, weightedScore: 24, noteComposition: 12,
        teacherComment: null,
        subject: { nameFr: 'Français', passMark: 10 },
      },
    ];
    // average = (48 + 24) / (3 + 2) = 72 / 5 = 14.40 → mention "Bien"

    function buildPublishMocks(grades = gradesMathFr) {
      const reportWithGrades = {
        ...reportCardFixture,
        status: 'REVIEW',
        grades,
        student: {
          ...studentFixture,
          user: { name: 'Ama Kofi' },
          parent: { id: parentUserFixture.id },
        },
        class: { name: classFixture.name },
      };

      prisma.reportCard.findFirst.mockResolvedValue(reportWithGrades);
      prisma.reportCard.findMany.mockResolvedValue([]); // no siblings yet
      prisma.classSubject.findMany.mockResolvedValue([]); // all subjects signed
      prisma.gradeFiche.findMany.mockResolvedValue([]);   // no unsigned fiches
      prisma.reportCard.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...reportCardFixture, ...data }),
      );
      prisma.$transaction.mockImplementation((ops: any[]) => Promise.all(ops));
      prisma.institution.findUnique.mockResolvedValue(institutionFixture);
    }

    it('computes overallAverage correctly (weighted)', async () => {
      buildPublishMocks();

      const result = await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      // Find the final update call (the one that sets status PUBLISHED)
      const finalCall = prisma.reportCard.update.mock.calls.find(
        ([args]) => args.data?.status === 'PUBLISHED',
      );
      expect(finalCall).toBeDefined();
      expect(finalCall![0].data.overallAverage).toBeCloseTo(14.4, 1);
    });

    it('sets mention to "Bien" for average 14.40', async () => {
      buildPublishMocks();

      await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      const finalCall = prisma.reportCard.update.mock.calls.find(
        ([args]) => args.data?.status === 'PUBLISHED',
      );
      expect(finalCall![0].data.mention).toBe('Bien');
    });

    const mentionCases: [number[], string][] = [
      [[18, 1], 'Excellent'],
      [[16, 1], 'Très Bien'],
      [[14, 1], 'Bien'],
      [[12, 1], 'Assez Bien'],
      [[10, 1], 'Passable'],
      [[9, 1], 'Insuffisant'],
    ];

    it.each(mentionCases)('score %s/20 → mention "%s"', async ([score], expectedMention) => {
      buildPublishMocks([{ score, coefficient: 1, weightedScore: score, noteComposition: score, teacherComment: null, subject: { nameFr: 'Test', passMark: 10 } }]);

      await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      const finalCall = prisma.reportCard.update.mock.calls.find(
        ([args]) => args.data?.status === 'PUBLISHED',
      );
      expect(finalCall![0].data.mention).toBe(expectedMention);
    });

    it('assigns classRank=1 when first report published in class', async () => {
      buildPublishMocks();

      await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      const finalCall = prisma.reportCard.update.mock.calls.find(
        ([args]) => args.data?.status === 'PUBLISHED',
      );
      expect(finalCall![0].data.classRank).toBe(1);
      expect(finalCall![0].data.classSize).toBe(1);
    });

    it('ranks higher average first when siblings exist', async () => {
      const siblingId = 'report-002';
      const regeneratePdf = jest.spyOn(service, 'regeneratePdf').mockResolvedValue({ pdfUrl: 'refreshed.pdf' });
      prisma.reportCard.findFirst.mockResolvedValue({
        ...reportCardFixture,
        status: 'REVIEW',
        grades: [{ score: 16, coefficient: 3, weightedScore: 48, noteComposition: 16, teacherComment: null, subject: { nameFr: 'Math', passMark: 10 } }],
        student: {
          ...studentFixture,
          user: { name: 'Ama' },
          parent: { id: parentUserFixture.id },
        },
        class: { name: classFixture.name },
      });
      // Sibling already published with average 10 (lower)
      prisma.reportCard.findMany.mockResolvedValue([{ id: siblingId, overallAverage: 10 }]);
      prisma.classSubject.findMany.mockResolvedValue([]);
      prisma.gradeFiche.findMany.mockResolvedValue([]);
      prisma.reportCard.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...reportCardFixture, ...data }),
      );
      prisma.$transaction.mockImplementation((ops: any[]) => Promise.all(ops));
      prisma.institution.findUnique.mockResolvedValue(institutionFixture);

      await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      // The current report has avg 16 > 10, so it should be rank 1
      const finalCall = prisma.reportCard.update.mock.calls.find(
        ([args]) => args.data?.status === 'PUBLISHED',
      );
      expect(finalCall![0].data.classRank).toBe(1);
      expect(finalCall![0].data.classSize).toBe(2);
      expect(regeneratePdf).toHaveBeenCalledWith(siblingId, institutionFixture.id);
    });

    it('throws ForbiddenException for a teacher who is not the titulaire of the class', async () => {
      prisma.reportCard.findFirst.mockResolvedValue({ ...reportCardFixture, status: 'REVIEW', grades: [] });
      prisma.class.findFirst.mockResolvedValue({ teacherId: 'another-teacher' });

      await expect(
        service.publish(reportCardFixture.id, institutionFixture.id, teacherUserFixture.id, Role.TEACHER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws BadRequestException when report is not in REVIEW status', async () => {
      prisma.reportCard.findFirst.mockResolvedValue({ ...reportCardFixture, status: 'DRAFT', grades: [] });

      await expect(
        service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN),
      ).rejects.toThrow(BadRequestException);
    });

    it('emits report.published event after publishing', async () => {
      buildPublishMocks();

      await service.publish(reportCardFixture.id, institutionFixture.id, '', Role.ADMIN);

      expect(events.emit).toHaveBeenCalledWith('report.published', expect.objectContaining({
        institutionId: institutionFixture.id,
      }));
    });
  });

  // ─── findAll — role scoping ──────────────────────────────────────────────

  describe('findAll — role scoping', () => {
    it('returns all institution reports for ADMIN', async () => {
      prisma.reportCard.findMany.mockResolvedValue([reportCardFixture]);

      const result = await service.findAll(institutionFixture.id, 'admin-id', Role.ADMIN, {});

      expect(prisma.reportCard.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { class: { institutionId: institutionFixture.id } } }),
      );
    });

    it('scopes PARENT to their children only', async () => {
      prisma.student.findMany.mockResolvedValue([{ id: studentFixture.id }]);
      prisma.reportCard.findMany.mockResolvedValue([reportCardFixture]);

      await service.findAll(institutionFixture.id, parentUserFixture.id, Role.PARENT, {});

      expect(prisma.reportCard.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            studentId: { in: [studentFixture.id] },
          }),
        }),
      );
    });

    it('returns a partial weighted average for titulaire observation templates', async () => {
      prisma.student.findMany.mockResolvedValue([{ id: studentFixture.id }]);
      prisma.reportCard.findMany.mockResolvedValue([{
        ...reportCardFixture,
        overallAverage: null,
        class: { id: classFixture.id, name: classFixture.name, level: classFixture.level },
        grades: [
          { score: 15, coefficient: 2, noteComposition: 15 },
          { score: 18, coefficient: 1, noteComposition: 18 },
        ],
      }] as any);

      const result = await service.findAll(
        institutionFixture.id,
        parentUserFixture.id,
        Role.PARENT,
        { classId: classFixture.id, academicYear: '2024-2025', termNumber: 1 },
      );

      expect(prisma.reportCard.findMany).toHaveBeenCalledWith(expect.objectContaining({
        include: expect.objectContaining({
          grades: { include: { subject: { select: { maxScore: true } } } },
        }),
      }));
      expect(result[0].observationAverage).toBe(16);
    });
  });

  describe('findOne — report card mention', () => {
    it.each([
      [11, 'Passable'],
      [12, 'Assez Bien'],
    ])('derives the %s mention from grades before publication', async (average, expectedMention) => {
      const report = {
        ...reportCardFixture,
        overallAverage: null,
        mention: null,
        grades: [{
          score: average,
          moyenneMatiere: average,
          noteComposition: average,
          coefficient: 1,
          weightedScore: average,
          subject: { nameFr: 'Mathématiques', maxScore: 20, category: null },
        }],
        student: { ...studentFixture, user: { name: 'Ama Kofi', profileImage: null }, parent: null },
        class: { ...classFixture, teacher: null, subjects: [] },
        createdBy: null,
      };
      prisma.reportCard.findFirst.mockResolvedValue(report as any);
      jest.spyOn(service as any, 'titulaireSignature').mockResolvedValue(null);
      jest.spyOn(service as any, 'directorSex').mockResolvedValue(null);
      jest.spyOn(service as any, 'termRecap').mockResolvedValue(null);
      jest.spyOn(service as any, 'conductSuggestions').mockResolvedValue(new Map());
      jest.spyOn(service as any, 'autoAttendanceFill').mockResolvedValue({});

      const result = await service.findOne(report.id, institutionFixture.id, adminUserFixture.id, Role.ADMIN);

      expect(result.overallAverage).toBe(average);
      expect(result.mention).toBe(expectedMention);
    });

    it('recalculates Terminale S grades for the titulaire print page instead of returning stale stored values', async () => {
      const grade = {
        noteInterro1: 16, noteInterro2: 8, noteInterro3: null, noteInterro4: null,
        noteDevoir: 7, noteComposition: 12, coefficient: 3,
        moyenneMatiere: 10.33, score: 10.33, weightedScore: 30.99,
        subject: { nameFr: 'Mathématiques', maxScore: 20, category: null },
      };
      const report = {
        ...reportCardFixture,
        overallAverage: 10.33,
        grades: [grade],
        student: { ...studentFixture, user: { name: 'Élève', profileImage: null }, parent: null },
        class: { ...classFixture, level: 'Terminale S', teacher: null, subjects: [] },
        createdBy: null,
      };
      prisma.reportCard.findFirst.mockResolvedValue(report as any);
      jest.spyOn(service as any, 'titulaireSignature').mockResolvedValue(null);
      jest.spyOn(service as any, 'directorSex').mockResolvedValue(null);
      jest.spyOn(service as any, 'termRecap').mockResolvedValue(null);
      jest.spyOn(service as any, 'conductSuggestions').mockResolvedValue(new Map());
      jest.spyOn(service as any, 'autoAttendanceFill').mockResolvedValue({});

      const result = await service.findOne(report.id, institutionFixture.id, adminUserFixture.id, Role.ADMIN);

      expect(result.grades[0]).toEqual(expect.objectContaining({
        moyenneMatiere: 11.17, score: 11.17, weightedScore: 33.51,
      }));
      expect(result.overallAverage).toBe(11.17);
    });
  });

  describe('verifyByCode — corrected published values', () => {
    it('derives points, average, rank, and mention from raw marks instead of stale stored values', async () => {
      const grade = {
        noteInterro1: 16, noteInterro2: 8, noteInterro3: null, noteInterro4: null,
        noteDevoir: 7, noteComposition: 12, coefficient: 3,
        moyenneMatiere: 10.33, score: 10.33, weightedScore: 30.99,
      };
      prisma.reportCard.findFirst.mockResolvedValue({
        id: 'verified-report', securityCode: 'VERIFY-1', academicYear: '2026-2027', termName: 'T1', termNumber: 1,
        overallAverage: 10.33, mention: 'Passable', classRank: 2, classSize: 2, publishedAt: new Date(),
        grades: [grade], student: { admissionNumber: 'A1', user: { name: 'Student' } },
        class: { id: 'class-1', name: '4e A', level: 'Collège' },
      } as any);
      prisma.reportCard.findMany.mockResolvedValue([
        { id: 'verified-report', grades: [grade] },
        { id: 'other-report', grades: [{ moyenneMatiere: 9, score: 9, coefficient: 1, noteComposition: 9 }] },
      ] as any);

      const result = await service.verifyByCode('VERIFY-1');

      expect(result).toEqual(expect.objectContaining({
        overallAverage: 11.17, totalPoints: 33.51, classRank: 1, classSize: 2,
        mention: 'Passable', classAverage: 10.09, classHighest: 11.17, classLowest: 9,
      }));
    });
  });
});
