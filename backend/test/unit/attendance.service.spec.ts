import { AttendanceService } from '../../src/modules/attendance/attendance.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('AttendanceService term summary', () => {
  const prisma = {
    institution: {
      findUnique: jest.fn().mockResolvedValue({ academicSettings: { termType: 'TRIMESTRE' } }),
    },
    attendance: {
      findMany: jest.fn().mockResolvedValue([
        { studentId: 'student-1', date: new Date('2026-09-01T00:00:00.000Z'), status: 'PRESENT', minutesLate: null },
        { studentId: 'student-1', date: new Date('2026-09-01T00:00:00.000Z'), status: 'LATE', minutesLate: 12 },
        { studentId: 'student-1', date: new Date('2026-09-02T00:00:00.000Z'), status: 'ABSENT', minutesLate: null },
        { studentId: 'student-1', date: new Date('2026-09-02T00:00:00.000Z'), status: 'PRESENT', minutesLate: null },
        { studentId: 'student-1', date: new Date('2026-09-03T00:00:00.000Z'), status: 'EXCUSED', minutesLate: null },
      ]),
    },
  } as unknown as PrismaService;

  it('counts unique attendance days, present days, absences, excused days, and lateness', async () => {
    const service = new AttendanceService(prisma);

    const summary = await service.computeTermAttendance(
      'class-1', '2026-2027', 'TRIMESTRE', 1, 'institution-1',
    );

    expect(summary.get('student-1')).toEqual({
      studentId: 'student-1',
      attendanceDays: 3,
      presentDays: 1,
      absentDays: 1,
      excusedDays: 1,
      lateCount: 1,
      lateMinutes: 12,
    });
  });
});
