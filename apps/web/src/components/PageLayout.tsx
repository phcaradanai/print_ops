import type { HTMLAttributes, ReactNode } from 'react';
import { PageHeader } from './molecules/PageHeader/index.js';
import { BackButton } from './molecules/BackButton/index.js';
import {
  PageScaffold,
  type PageContentPadding,
  type PageDensity,
  type PageWidth,
} from './organisms/PageScaffold/index.js';

export { PageFooter, type PageFooterProps } from './molecules/PageFooter/index.js';
export { PageSection, type PageSectionProps } from './molecules/PageSection/index.js';
export type { PageContentPadding, PageDensity, PageWidth } from './organisms/PageScaffold/index.js';

export interface PageLayoutProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  header?: ReactNode;
  detail?: ReactNode;
  footer?: ReactNode;
  width?: PageWidth;
  density?: PageDensity;
  /**
   * `none` drops the page's outer gutters and its width cap so a workspace that
   * owns its own surface (the Paper Studio) can fill the shell's content region
   * edge to edge. Every other route keeps the default page padding.
   */
  contentPadding?: PageContentPadding;
  /**
   * Detail pages pass the parent list route here (e.g. '/jobs'). The layout
   * renders a Back button that pops in-app history when available and falls
   * back to this route on a deep link.
   */
  backTo?: string;
  backLabel?: string;
  children: ReactNode;
}

/**
 * Backward-compatible page composition facade.
 *
 * Existing routes keep the same API while the implementation is composed from
 * a reusable header molecule and scaffold organism. New page-level behavior
 * belongs in those bounded components instead of accumulating here.
 */
export function PageLayout({
  title,
  description,
  actions,
  header,
  detail,
  footer,
  width = 'wide',
  density = 'comfortable',
  contentPadding = 'default',
  className = '',
  backTo,
  backLabel,
  children,
  ...rest
}: PageLayoutProps) {
  const hasHeader = header != null || title != null || description != null || actions != null;
  const headerRegion = !hasHeader
    ? undefined
    : header != null
      ? <header className="ops-page__header ui-page-header">{header}</header>
      : <PageHeader title={title} description={description} actions={actions} />;

  const headerWithBack = headerRegion == null
    ? undefined
    : (
      <>
        {backTo != null && <BackButton to={backTo} label={backLabel} />}
        {headerRegion}
      </>
    );

  return (
    <PageScaffold
      {...rest}
      header={headerWithBack}
      detail={detail}
      footer={footer}
      width={width}
      density={density}
      contentPadding={contentPadding}
      className={className}
    >
      {children}
    </PageScaffold>
  );
}
