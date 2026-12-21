export function calculerMoyenneClasse(interrogations: Array<number | string | null | undefined>, devoir: number | string | null | undefined): number | null;
export function calculerMoyenneMatiere(moyenneClasse: number | string | null | undefined, composition: number | string | null | undefined): number | null;
export function calculerMoyenneBulletin(interrogations: Array<number | string | null | undefined>, devoir: number | string | null | undefined, composition: number | string | null | undefined, coefficient?: number, maxScore?: number): { moyenneClasse: number | null; moyenneMatiere: number | null; weightedScore: number | null };
export function calculerBulletin(grades: Array<Record<string, any>>): { subjects: Array<{ moyenneClasse: number | null; moyenneMatiere: number | null; weightedScore: number | null; coefficient: number }>; totalPoints: number; totalCoefficient: number; overallAverage: number | null };
export function calculerBulletinPrimaire(grades: Array<Record<string, any>>): { subjects: Array<Record<string, any>>; totalPoints: number; totalMaximum: number; totalCoefficient: number; overallAverage: number | null };
export function assertPrimaryBulletinConsistent(grades: Array<Record<string, any>>, result: ReturnType<typeof calculerBulletinPrimaire>): true;
export function classStatistics(students: Array<{ id: string; average: number | null }>): { ranks: Map<string, number>; classSize: number; classAverage: number | null; classHighest: number | null; classLowest: number | null };
export function arrondir2(value: number): number;
