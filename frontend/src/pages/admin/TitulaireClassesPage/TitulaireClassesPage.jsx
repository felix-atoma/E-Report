import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { classesService } from '../../../services/classesService';
import AppShell from '../../../components/layout/AppShell/AppShell';
import PageHeader from '../../../components/layout/PageHeader/PageHeader';
import Loading from '../../../components/common/Loading/Loading';

export default function TitulaireClassesPage() {
  const { t } = useTranslation();
  const { data: classes = [], isLoading } = useQuery({
    queryKey: ['classes'],
    queryFn: () => classesService.list().then((response) => response.data),
  });

  if (isLoading) return <AppShell title={t('nav.titulaireReview')}><Loading /></AppShell>;

  return (
    <AppShell title={t('nav.titulaireReview')}>
      <PageHeader title={t('nav.titulaireReview')} subtitle={t('titulaireReview.subtitle')} />
      {classes.length === 0 ? (
        <p>{t('titulaireReview.empty')}</p>
      ) : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
          {classes.map((cls) => (
            <article key={cls.id} style={{ padding: '1rem', border: '1px solid #e5e7eb', borderRadius: '0.75rem' }}>
              <h2>{cls.name}</h2>
              <p>{[cls.level, cls.academicYear, cls.teacher?.name].filter(Boolean).join(' · ')}</p>
              <Link to={`/teacher/classes/${cls.id}/titulaire`}>
                {t('titulaireReview.open')}
              </Link>
            </article>
          ))}
        </div>
      )}
    </AppShell>
  );
}
