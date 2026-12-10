import { EventEmitter2 } from '@nestjs/event-emitter';
import { GradesService } from '../../src/modules/grades/grades.service';
import { Role } from '../../src/common/enums/role.enum';
import { createPrismaMock } from '../helpers/prisma-mock.helper';

describe('GradesService primary English scale', () => {
  it('accepts a mark above 10 when saving an English-category subject', async () => {
    const prisma = createPrismaMock();
    const service = new GradesService(prisma as any, { emit: jest.fn() } as unknown as EventEmitter2);
    const englishSubject = {
      id: 'english-grammar',
      nameFr: 'Grammaire',
      nameEn: 'English Grammar',
      code: 'GR',
      category: 'ANGLAIS',
      maxScore: 10,
      hasCoefficient: true,
    };

    prisma.classSubject.findFirst.mockResolvedValue({ id: 'class-subject' });
    prisma.subject.findUnique.mockImplementation(async (args: any) => {
      expect(args.select).toMatchObject({ nameEn: true, code: true, category: true });
      return englishSubject;
    });
    prisma.class.findUnique.mockResolvedValue({ id: 'class-1', level: 'CM2', institutionId: 'inst-1' });
    prisma.grade.findMany.mockResolvedValue([]);
    prisma.gradeFiche.findUnique.mockResolvedValue(null);
    prisma.reportCard.findUnique.mockResolvedValue({ id: 'report-1' });
    prisma.grade.upsert.mockResolvedValue({});
    prisma.grade.findFirst.mockResolvedValue(null);
    prisma.mockExam.findMany.mockResolvedValue([]);
    jest.spyOn(service, 'getForClassSubject').mockResolvedValue({} as any);

    await expect(service.saveForClassSubject(
      'class-1',
      englishSubject.id,
      {
        academicYear: '2026-2027',
        termName: '1er trimestre',
        termNumber: 1,
        grades: [{ studentId: 'student-1', noteComposition: 15 }],
      },
      'teacher-1',
      Role.TEACHER,
    )).resolves.toBeDefined();

    expect(prisma.grade.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ noteComposition: 15, moyenneMatiere: 15 }),
    }));
  });
});
