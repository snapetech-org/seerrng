import { Link } from 'react-router-dom';
import { useApi } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';

export default function TvCollectionLinks({ id }: { id: number }) {
  const { t } = useLumenLocale();
  // asked for up front so a series in no collection shows no empty box
  const { data } = useApi<{
    collections: { id: number; name: string }[];
  }>(`/collection-catalog/tv/for-series/${id}`);
  if (!data?.collections?.length) return null;
  return (
    <details className="adv">
      <summary>
        <Icon name="layers" />
        <span>{t('lumen.tv.collections.title', 'Series Collections')}</span>
        <span className="dopts-chev">
          <Icon name="chev" size="sm" />
        </span>
      </summary>
      {
        <div className="toolbar">
          {data.collections.map((group) => (
            <Link
              className="btn btn-tonal btn-sm"
              key={group.id}
              to={`/collections/tv/${group.id}`}
            >
              {group.name}
            </Link>
          ))}
        </div>
      }
    </details>
  );
}
