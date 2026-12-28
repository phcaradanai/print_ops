import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '../ui/index.js';
import './SpatialOverview.css';

export type SpatialStatTone = 'obsidian' | 'ok' | 'info' | 'warn' | 'neutral';

export interface SpatialStatItem {
  label: string;
  value: string | number;
  hint?: string;
  tone?: SpatialStatTone;
}

export function SpatialStatStrip({
  label,
  items,
  className = '',
}: {
  label: string;
  items: readonly SpatialStatItem[];
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={`spatial-stats${className ? ` ${className}` : ''}`}
      role="region"
      aria-label={label}
    >
      {items.map((item, idx) => {
        const tone = item.tone ?? 'neutral';
        return (
          <div key={`${item.label}-${idx}`} className={`spatial-stat spatial-stat--${tone}`}>
            <span className="spatial-stat__label">{item.label}</span>
            <strong className="spatial-stat__value">{item.value}</strong>
            {item.hint && <span className="spatial-stat__hint">{item.hint}</span>}
          </div>
        );
      })}
    </div>
  );
}

export interface SpatialPipelineNode {
  title: string;
  desc: string;
  meta?: string;
  accent?: boolean;
}

export function SpatialPipelineBanner({
  title,
  subtitle,
  badgeText,
  badgeTone = 'info',
  nodes,
  className = '',
}: {
  title: string;
  subtitle?: string;
  badgeText?: string;
  badgeTone?: BadgeTone;
  nodes: readonly SpatialPipelineNode[];
  className?: string;
}) {
  if (nodes.length === 0) return null;
  return (
    <div
      className={`spatial-pipeline${className ? ` ${className}` : ''}`}
      role="region"
      aria-label={title}
    >
      <div className="spatial-pipeline__head">
        <div>
          <h2 className="spatial-pipeline__title">{title}</h2>
          {subtitle && <p className="spatial-pipeline__subtitle">{subtitle}</p>}
        </div>
        {badgeText && <Badge tone={badgeTone}>{badgeText}</Badge>}
      </div>
      <div className="spatial-pipeline__nodes">
        {nodes.map((node, idx) => (
          <div key={`${node.title}-${idx}`} className="spatial-pipeline__step">
            {idx > 0 && (
              <span className="spatial-pipeline__arrow" aria-hidden="true">→</span>
            )}
            <div className={`spatial-pipeline__node${node.accent ? ' spatial-pipeline__node--accent' : ''}`}>
              <span className="spatial-pipeline__node-title">{node.title}</span>
              <span className="spatial-pipeline__node-desc">{node.desc}</span>
              {node.meta && <span className="spatial-pipeline__node-meta">{node.meta}</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SpatialHeroCard({
  label,
  surface = 'obsidian',
  visual,
  title,
  subtitle,
  badge,
  children,
  className = '',
}: {
  label: string;
  surface?: 'obsidian' | 'ceramic';
  visual?: ReactNode;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`spatial-hero spatial-hero--${surface}${visual ? ' spatial-hero--with-visual' : ''}${className ? ` ${className}` : ''}`}
      role="region"
      aria-label={label}
    >
      {visual && <div className="spatial-hero__visual">{visual}</div>}
      <div className="spatial-hero__body">
        <div className="spatial-hero__head">
          <div>
            <h2 className="spatial-hero__title">{title}</h2>
            {subtitle && <p className="spatial-hero__subtitle">{subtitle}</p>}
          </div>
          {badge}
        </div>
        {children}
      </div>
    </div>
  );
}
