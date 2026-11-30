import { useMemo, useRef } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { useTemplateWorkspace } from '../hooks/useTemplateWorkspace.js';
import {
  Badge, Button, Chip, DataCell, DataHead, DataTable, EmptyState,
  StateBadge,
  IconButton, Inline, LoadingState, Mono, ResourceToolbar, SearchField, Select, TableEmpty, Text, type BadgeTone
} from '../../../components/ui/index.js';
import { TemplateIcon } from './TemplateIcon.js';
import { TemplateRowMenu } from './TemplateRowMenu.js';
import type { Template } from '../model/types.js';

const STATUS_BADGE_TONE: Record<string, BadgeTone> = {
  PUBLISHED: 'success',
  DRAFT: 'neutral',
  DISABLED: 'warning',
  ARCHIVED: 'neutral',
};

function formatDate(value: string | undefined, locale: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(locale === 'th' ? 'th-TH' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TemplateLibrary() {
  const { t, locale } = useLocale();
  const {
    permissions,
    templates, templatesResource,
    search, setSearch, chip, setChip, sortDesc, setSortDesc,
    page, setPage, pageSize, setPageSize,
    selectedId, startEdit, newTemplate, duplicate, renderServerPreview, publish,
    setPendingDelete
  } = useTemplateWorkspace();

  const libraryRef = useRef<HTMLDivElement | null>(null);
  // Localized reason carried by every control this role may not use. It never
  // names a permission token.
  const permissionHint = t('permission.disabledHint');

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tpl of templates) counts[tpl.status] = (counts[tpl.status] ?? 0) + 1;
    return counts;
  }, [templates]);

  const engineCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tpl of templates) counts[tpl.engine] = (counts[tpl.engine] ?? 0) + 1;
    return counts;
  }, [templates]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = templates.filter((tpl) => {
      if (chip !== 'ALL' && tpl.status !== chip && tpl.engine !== chip) return false;
      if (!needle) return true;
      const haystack = `${tpl.templateCode} ${tpl.name} ${tpl.engine} ${tpl.status}`.toLowerCase();
      return haystack.includes(needle);
    });
    return rows.sort((a, b) => {
      const av = a.updatedAt ?? a.createdAt ?? '';
      const bv = b.updatedAt ?? b.createdAt ?? '';
      return sortDesc ? bv.localeCompare(av) : av.localeCompare(bv);
    });
  }, [templates, chip, search, sortDesc]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const from = filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const to = Math.min(currentPage * pageSize, filtered.length);
  
  const visiblePages = useMemo<(number | 'gap-start' | 'gap-end')[]>(() => {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(pageCount - 1, currentPage + 1);
    const items: (number | 'gap-start' | 'gap-end')[] = [1];
    if (start > 2) items.push('gap-start');
    for (let pageNumber = start; pageNumber <= end; pageNumber += 1) items.push(pageNumber);
    if (end < pageCount - 1) items.push('gap-end');
    items.push(pageCount);
    return items;
  }, [currentPage, pageCount]);

  return (
    <div ref={libraryRef} className="ui-table-card tpl-library-container">
      <ResourceToolbar
        ariaLabel={t('page.templates.listTitle')}
        actions={(
          <IconButton
            label={t('page.templates.sortByUpdated')}
            title={t('page.templates.updated')}
            onClick={() => setSortDesc(!sortDesc)}
            aria-pressed={sortDesc}
          >
            <TemplateIcon name={sortDesc ? 'sortDesc' : 'sortAsc'} />
          </IconButton>
        )}
      >
        <SearchField
          label={t('page.templates.searchPlaceholder')}
          placeholder={t('page.templates.searchPlaceholder')}
          value={search}
          onValueChange={setSearch}
        />
        <Inline gap="xs" aria-label={t('page.templates.filters')}>
          <Chip selected={chip === 'ALL'} onClick={() => setChip('ALL')}>
            {t('page.templates.filterAll')} <Text size="label" weight="bold">{templates.length}</Text>
          </Chip>
          {Object.entries(statusCounts).map(([status, count]) => (
            <Chip key={status} selected={chip === status} onClick={() => setChip(status)}>
              {status} <Text size="label" weight="bold">{count}</Text>
            </Chip>
          ))}
          {Object.entries(engineCounts).map(([engine, count]) => (
            <Chip key={engine} selected={chip === engine} onClick={() => setChip(engine)}>
              {engine} <Text size="label" weight="bold">{count}</Text>
            </Chip>
          ))}
        </Inline>
      </ResourceToolbar>

      {templatesResource.loading && templatesResource.data === undefined ? (
        <LoadingState />
      ) : templatesResource.error != null && templatesResource.data === undefined ? null : templates.length === 0 ? (
        <EmptyState
          title={t('page.templates.emptyTitle')}
          hint={t('page.templates.emptyHint')}
          action={<Button onClick={newTemplate} disabled={!permissions.canCreate} title={permissions.canCreate ? undefined : permissionHint}><TemplateIcon name="plus" /> {t('page.templates.newTemplate')}</Button>}
        />
      ) : <>
        <DataTable label={t('page.templates.listTitle')} responsive>
          <thead>
            <tr>
              <DataHead>{t('page.templates.code')}</DataHead>
              <DataHead>{t('page.templates.name')}</DataHead>
              <DataHead>{t('page.templates.engine')}</DataHead>
              <DataHead>{t('page.templates.version')}</DataHead>
              <DataHead>{t('page.templates.status')}</DataHead>
              <DataHead>{t('page.templates.updated')}</DataHead>
              <DataHead>{t('page.templates.actions')}</DataHead>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((tpl: Template) => (
              <tr key={tpl.id} className={tpl.id === selectedId ? 'is-selected' : undefined}>
                <DataCell label={t('page.templates.code')}>
                  {/* Codes are operator-defined, so this cell must be allowed to
                      wrap: `nowrap` makes the full code the column's minimum
                      width, and one long code then pushes the Actions column off
                      the frame at 1024px. */}
                  <Mono>{tpl.templateCode}</Mono>
                </DataCell>
                <DataCell label={t('page.templates.name')}>
                  <Text truncate title={tpl.name}>{tpl.name}</Text>
                </DataCell>
                <DataCell label={t('page.templates.engine')}><Badge>{tpl.engine}</Badge></DataCell>
                <DataCell label={t('page.templates.version')}><Mono>{tpl.version}</Mono></DataCell>
                <DataCell label={t('page.templates.status')}>
                  {tpl.status === 'DISABLED'
                    ? <StateBadge value={false} onLabel={tpl.status} offLabel={tpl.status} />
                    : <Badge tone={STATUS_BADGE_TONE[tpl.status] ?? 'neutral'}>{tpl.status}</Badge>}
                </DataCell>
                <DataCell label={t('page.templates.updated')}>
                  <Text size="label" tone="muted" nowrap>{formatDate(tpl.updatedAt ?? tpl.createdAt, locale)}</Text>
                </DataCell>
                <DataCell label={t('page.templates.actions')} actions className="ui-data-cell--nowrap">
                  <Inline gap="xs">
                    <IconButton
                      size="sm"
                      label={t('page.templates.previewTemplate').replace('{name}', tpl.name)}
                      title={t('common.preview')}
                      onClick={() => void renderServerPreview(tpl)}
                    ><TemplateIcon name="preview" /></IconButton>
                    <IconButton
                      size="sm"
                      label={t('page.templates.duplicateTemplate').replace('{name}', tpl.name)}
                      title={permissions.canCreate ? t('page.templates.duplicate') : undefined}
                      onClick={() => void duplicate(tpl)}
                      disabled={!permissions.canCreate}
                      disabledReason={permissions.canCreate ? undefined : permissionHint}
                    ><TemplateIcon name="duplicate" /></IconButton>
                    <IconButton
                      size="sm"
                      label={t('page.templates.editTemplateNamed').replace('{name}', tpl.name)}
                      title={t('page.templates.edit')}
                      onClick={() => startEdit(tpl)}
                    ><TemplateIcon name="edit" /></IconButton>
                    <TemplateRowMenu
                      label={t('page.templates.moreTemplateActions').replace('{name}', tpl.name)}
                      icon={<TemplateIcon name="more" />}
                      items={[
                        {
                          id: 'publish',
                          label: t('common.publish'),
                          icon: <TemplateIcon name="check" />,
                          disabled: !permissions.canPublish,
                          disabledReason: permissions.canPublish ? undefined : permissionHint,
                          onSelect: () => void publish(tpl.id),
                        },
                        {
                          id: 'delete',
                          label: t('page.templates.delete'),
                          icon: <TemplateIcon name="delete" />,
                          danger: true,
                          restoreFocus: false,
                          disabled: !permissions.canDelete,
                          disabledReason: permissions.canDelete ? undefined : permissionHint,
                          onSelect: () => setPendingDelete(tpl),
                        },
                      ]}
                    />
                  </Inline>
                </DataCell>
              </tr>
            ))}
            {pageRows.length === 0 && (
              <TableEmpty columns={7}>
                <EmptyState title={t('page.templates.noResults')} />
              </TableEmpty>
            )}
          </tbody>
        </DataTable>

        <Inline className="tpl-pagination">
          <Text size="label" tone="muted">
            {t('page.templates.showing')
              .replace('{from}', String(from))
              .replace('{to}', String(to))
              .replace('{total}', String(filtered.length))}
          </Text>
          <Inline gap="xs">
            <IconButton
              size="sm"
              label={t('page.templates.previousPage')}
              onClick={() => setPage((p: number) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
            ><TemplateIcon name="back" /></IconButton>
            {visiblePages.map((item) => typeof item === 'number' ? (
              <Chip
                key={item}
                selected={item === currentPage}
                aria-current={item === currentPage ? 'page' : undefined}
                aria-label={t('page.templates.pageNumber').replace('{n}', String(item))}
                onClick={() => setPage(item)}
              >{item}</Chip>
            ) : <Text key={item} tone="muted" aria-hidden="true">…</Text>
            )}
            <IconButton
              size="sm"
              label={t('page.templates.nextPage')}
              onClick={() => setPage((p: number) => Math.min(pageCount, p + 1))}
              disabled={currentPage >= pageCount}
            ><TemplateIcon name="next" /></IconButton>
          </Inline>
          <Select
            controlSize="sm"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            aria-label={t('page.templates.rowsPerPage').replace('{n}', String(pageSize))}
          >
            {[10, 25, 50].map((n) => (
              <option key={n} value={n}>{t('page.templates.rowsPerPage').replace('{n}', String(n))}</option>
            ))}
          </Select>
        </Inline>
      </>}
    </div>
  );
}
