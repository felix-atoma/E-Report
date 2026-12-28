import { describe, expect, it } from 'vitest';
import { teacherCommentBandFor, teacherCommentTemplatesFor } from './reportCommentTemplates';

describe('teacher report comment bands', () => {
  it.each([
    [0, 'mention.tresInsuffisant'],
    [7.99, 'mention.tresInsuffisant'],
    [8, 'mention.insuffisant'],
    [9.99, 'mention.insuffisant'],
    [10, 'mention.passable'],
    [11.99, 'mention.passable'],
    [12, 'mention.assezBien'],
    [13.99, 'mention.assezBien'],
    [14, 'mention.bien'],
    [15.99, 'mention.bien'],
    [16, 'mention.tresBien'],
    [17.99, 'mention.tresBien'],
    [18, 'mention.excellent'],
    [20, 'mention.excellent'],
  ])('classifies %s/20 as %s', (average, mention) => {
    expect(teacherCommentBandFor(average).mention).toBe(mention);
  });

  it('offers comments for the matching band and agrees them with the student gender', () => {
    const female = Object.values(teacherCommentTemplatesFor('F', 14))[0];
    const male = Object.values(teacherCommentTemplatesFor('M', 14))[0];
    const neutral = Object.values(teacherCommentTemplatesFor(null, 14))[0];

    expect(female[0]).toContain('sérieuse');
    expect(male[0]).toContain('sérieux');
    expect(neutral[0]).toContain('Les résultats sont bons');
    expect(Object.keys(teacherCommentTemplatesFor('F', 14))[0]).toContain('14 à 15,99');
  });

  it('uses the same comment bands for equivalent averages on 10 and 20', () => {
    expect(teacherCommentTemplatesFor('F', 8, 10)).toEqual(teacherCommentTemplatesFor('F', 16));
    expect(teacherCommentTemplatesFor('F', 8.5, 10)).toEqual(teacherCommentTemplatesFor('F', 17));
  });

  it('does not offer score-based comments without an average', () => {
    expect(teacherCommentBandFor(null)).toBeNull();
    expect(teacherCommentTemplatesFor('F', null)).toEqual({});
  });
});
