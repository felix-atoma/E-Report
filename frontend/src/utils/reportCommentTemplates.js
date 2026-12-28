const BANDS = [
  {
    min: 18,
    title: '🟣 18 à 20 — Excellent',
    mention: 'mention.excellent',
    female: [
      'Élève excellente et très investie, elle fait preuve d’une maîtrise remarquable des matières.',
      'Les résultats sont excellents. Élève appliquée et régulière, elle peut poursuivre sur cette voie.',
      'Excellent trimestre : son sérieux et sa participation sont remarquables.',
    ],
    male: [
      'Élève excellent et très investi, il fait preuve d’une maîtrise remarquable des matières.',
      'Les résultats sont excellents. Élève appliqué et régulier, il peut poursuivre sur cette voie.',
      'Excellent trimestre : son sérieux et sa participation sont remarquables.',
    ],
    neutral: [
      'Les résultats sont excellents. La maîtrise des matières et la qualité du travail sont remarquables.',
      'Excellent trimestre. Le travail fourni témoigne d’une grande régularité et d’une très bonne maîtrise des matières.',
      'Les résultats et la participation en classe sont remarquables. Il convient de poursuivre sur cette voie.',
    ],
  },
  {
    min: 16,
    title: '🟢 16 à 17,99 — Très bien',
    mention: 'mention.tresBien',
    female: ['Très bons résultats. Elle maîtrise les notions et doit poursuivre ses efforts.', 'Excellent travail régulier. Elle peut approfondir les matières pour viser l’excellence.', 'Élève appliquée, elle obtient de très bons résultats.'],
    male: ['Très bons résultats. Il maîtrise les notions et doit poursuivre ses efforts.', 'Excellent travail régulier. Il peut approfondir les matières pour viser l’excellence.', 'Élève appliqué, il obtient de très bons résultats.'],
    neutral: ['Très bons résultats et bonne maîtrise des notions. Le travail régulier est à poursuivre.', 'Le trimestre est très satisfaisant. Des efforts constants permettront de viser l’excellence.', 'Les résultats sont très bons dans l’ensemble.'],
  },
  {
    min: 14,
    title: '🔵 14 à 15,99 — Bien',
    mention: 'mention.bien',
    female: [
      'Élève sérieuse et appliquée, elle obtient de bons résultats. Qu’elle poursuive ses efforts.',
      'Bon trimestre. Elle doit maintenir sa régularité et approfondir certaines matières pour progresser.',
      'Les résultats sont satisfaisants. Une participation plus active lui permettra d’atteindre l’excellence.',
    ],
    male: [
      'Élève sérieux et appliqué, il obtient de bons résultats. Qu’il poursuive ses efforts.',
      'Bon trimestre. Il doit maintenir sa régularité et approfondir certaines matières pour progresser.',
      'Les résultats sont satisfaisants. Une participation plus active lui permettra d’atteindre l’excellence.',
    ],
    neutral: [
      'Les résultats sont bons. La régularité et l’approfondissement de certaines matières permettront de progresser.',
      'Bon trimestre. Des efforts constants aideront à atteindre l’excellence.',
      'Les résultats sont satisfaisants. Une participation plus active en classe permettra de progresser.',
    ],
  },
  {
    min: 12,
    title: '🟡 12 à 13,99 — Assez bien',
    mention: 'mention.assezBien',
    female: [
      'Élève sérieuse, elle obtient des résultats assez satisfaisants. Un travail plus régulier l’aidera à progresser.',
      'Trimestre encourageant. Elle doit consolider ses acquis et approfondir les matières où des difficultés persistent.',
      'Les résultats sont assez bons, mais elle peut mieux faire en participant davantage et en travaillant régulièrement.',
    ],
    male: [
      'Élève sérieux, il obtient des résultats assez satisfaisants. Un travail plus régulier l’aidera à progresser.',
      'Trimestre encourageant. Il doit consolider ses acquis et approfondir les matières où des difficultés persistent.',
      'Les résultats sont assez bons, mais il peut mieux faire en participant davantage et en travaillant régulièrement.',
    ],
    neutral: [
      'Les résultats sont assez satisfaisants. Un travail plus régulier aidera à progresser.',
      'Trimestre encourageant. Les acquis doivent être consolidés et les matières difficiles davantage travaillées.',
      'Les résultats peuvent progresser grâce à une participation plus active et à un travail régulier.',
    ],
  },
  {
    min: 10,
    title: '🟠 10 à 11,99 — Passable',
    mention: 'mention.passable',
    female: [
      'Élève volontaire, elle atteint la moyenne, mais ses résultats restent fragiles. Un travail plus régulier est nécessaire.',
      'Trimestre passable. Elle doit reprendre les notions mal maîtrisées et participer davantage en classe.',
      'Les résultats sont justes. Elle est encouragée à fournir des efforts constants pour progresser.',
    ],
    male: [
      'Élève volontaire, il atteint la moyenne, mais ses résultats restent fragiles. Un travail plus régulier est nécessaire.',
      'Trimestre passable. Il doit reprendre les notions mal maîtrisées et participer davantage en classe.',
      'Les résultats sont justes. Il est encouragé à fournir des efforts constants pour progresser.',
    ],
    neutral: [
      'La moyenne est atteinte, mais les résultats restent fragiles. Un travail plus régulier est nécessaire.',
      'Trimestre passable. Les notions mal maîtrisées doivent être reprises et la participation en classe renforcée.',
      'Les résultats sont justes. Des efforts constants sont nécessaires pour progresser.',
    ],
  },
  {
    min: 8,
    title: '🔴 8 à 9,99 — Insuffisant',
    mention: 'mention.insuffisant',
    female: [
      'Élève en difficulté, elle n’atteint pas la moyenne. Un travail régulier et un soutien dans les matières fragiles sont indispensables.',
      'Les résultats sont insuffisants. Elle doit redoubler d’efforts et reprendre les bases pour combler ses lacunes.',
      'Trimestre difficile. Elle est encouragée à demander de l’aide et à travailler avec davantage de régularité.',
    ],
    male: [
      'Élève en difficulté, il n’atteint pas la moyenne. Un travail régulier et un soutien dans les matières fragiles sont indispensables.',
      'Les résultats sont insuffisants. Il doit redoubler d’efforts et reprendre les bases pour combler ses lacunes.',
      'Trimestre difficile. Il est encouragé à demander de l’aide et à travailler avec davantage de régularité.',
    ],
    neutral: [
      'Les résultats sont insuffisants. Un travail régulier et un soutien dans les matières fragiles sont indispensables.',
      'Les bases doivent être reprises afin de combler les lacunes et de progresser.',
      'Trimestre difficile. Un accompagnement et davantage de régularité dans le travail sont recommandés.',
    ],
  },
  {
    min: 0,
    title: '🔴 0 à 7,99 — Très insuffisant',
    mention: 'mention.tresInsuffisant',
    female: [
      'Élève en très grande difficulté, elle doit reprendre les bases avec un accompagnement soutenu et fournir un travail quotidien.',
      'Les résultats sont très insuffisants. Elle est encouragée à solliciter de l’aide et à s’investir davantage dans son travail.',
      'Trimestre très préoccupant. Une remise au travail immédiate et régulière est indispensable pour combler les lacunes.',
    ],
    male: [
      'Élève en très grande difficulté, il doit reprendre les bases avec un accompagnement soutenu et fournir un travail quotidien.',
      'Les résultats sont très insuffisants. Il est encouragé à solliciter de l’aide et à s’investir davantage dans son travail.',
      'Trimestre très préoccupant. Une remise au travail immédiate et régulière est indispensable pour combler les lacunes.',
    ],
    neutral: [
      'Les résultats sont très insuffisants. Une reprise des bases avec un accompagnement soutenu et un travail quotidien sont indispensables.',
      'Un accompagnement est nécessaire pour reprendre les bases et combler les lacunes.',
      'Trimestre très préoccupant. Une remise au travail immédiate et régulière est indispensable.',
    ],
  },
];

export function teacherCommentBandFor(average) {
  const score = Number(average);
  if (average == null || !Number.isFinite(score)) return null;
  return BANDS.find(({ min }) => score >= min) ?? null;
}

export function teacherCommentTemplatesFor(sex, average, averageScale = 20) {
  const averageOn20 = average == null ? null : Number(average) * (averageScale === 10 ? 2 : 1);
  const band = teacherCommentBandFor(averageOn20);
  if (!band) return {};
  const phrases = sex === 'F' ? band.female : sex === 'M' ? band.male : band.neutral;
  return { [band.title]: phrases };
}
