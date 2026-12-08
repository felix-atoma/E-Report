import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { classesService } from '../../../services/classesService';
import AppShell from '../../../components/layout/AppShell/AppShell';
import PageHeader from '../../../components/layout/PageHeader/PageHeader';
import Loading from '../../../components/common/Loading/Loading';

export default function TitulaireClassesPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const { data: classes = [], isLoading } = useQuery({
    queryKey: ['classes'],
    queryFn: () => classesService.list().then((response) => response.data),
  });

  const visibleClasses = useMemo(() => classes.filter((cls) =>
    [cls.name, cls.level, cls.academicYear, cls.teacher?.name].filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase('fr').includes(search.toLocaleLowerCase('fr'))),
  ), [classes, search]);

  if (isLoading) return <AppShell title={t('nav.titulaireReview')}><Loading /></AppShell>;

  return (
    <AppShell title={t('nav.titulaireReview')}>
      <PageHeader
        title={t('nav.titulaireReview')}
        subtitle="Choisissez une classe pour saisir les absences et retards, vérifier la conduite, compléter les observations et gérer les bulletins."
      />
      {classes.length === 0 ? (
        <p>{t('titulaireReview.empty')}</p>
      ) : (
        <>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher une classe, un niveau ou un titulaire…" aria-label="Rechercher une classe"
          style={{ width: 'min(100%, 420px)', padding: '.65rem .8rem', border: '1px solid #d1d5db', borderRadius: '.5rem', marginBottom: '1rem' }} />
        {visibleClasses.length === 0 ? <p>Aucune classe ne correspond à la recherche.</p> : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
          {visibleClasses.map((cls) => (
            <article key={cls.id} style={{ padding: '1rem', border: '1px solid #e5e7eb', borderRadius: '0.75rem', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.5rem' }}>
              <h2 style={{ margin: 0 }}>{cls.name}</h2>
              <p style={{ margin: 0, flex: 1 }}>{[cls.level, cls.academicYear, cls.teacher?.name].filter(Boolean).join(' · ')}</p>
              <Link
                to={`/admin/classes/${cls.id}/titulaire`}
                style={{ display: 'inline-flex', alignItems: 'center', padding: '0.65rem 0.9rem', background: '#1d4ed8', color: '#fff', borderRadius: '0.5rem', fontWeight: 600, textDecoration: 'none', marginTop: '0.5rem' }}
              >
                Ouvrir les fonctions titulaire →
              </Link>
            </article>
          ))}
        </div>
        )}
        </>
      )}
    </AppShell>
  );
}
