import { LuSearch } from 'react-icons/lu';
import { Card } from './ui';
import DateLine from './DateLine';

/**
 * Standard page header card, the same height on every page: title over
 * today's date (or `subtitle`) on the left;
 * search, then any action buttons (children) on the right.
 */
export default function PageHeader({
  title,
  subtitle,
  search,
  onSearch,
  searchPlaceholder = 'eg; search exam...',
  children,
}) {
  return (
    <Card className="v2-page-header">
      <div>
        <h1 className="h1">{title}</h1>
        {subtitle ? <p className="v2-dateline">{subtitle}</p> : <DateLine />}
      </div>

      <div className="v2-page-header__actions">
        {onSearch && (
          <label className="v2-page-search">
            <LuSearch aria-hidden="true" />
            <input
              type="search"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              aria-label={`Search ${title}`}
            />
          </label>
        )}
        {children}
      </div>
    </Card>
  );
}
