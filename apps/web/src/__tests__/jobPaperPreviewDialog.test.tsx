import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { JobDetailDrawer, type DrawerJob } from '../features/job-list/JobDetailDrawer.js';
import { JobPaperPreviewDialog } from '../features/job-list/JobPaperPreviewDialog.js';

const SAMPLE_JOB: DrawerJob = {
  id: 'job-preview-1',
  requestId: 'REQ-9001',
  status: 'SUCCESS',
  copies: 1,
  createdAt: '2026-11-24T06:00:00.000Z',
  printerId: 'p1',
  printerCode: 'ZEBRA_OPD_01',
  templateCode: 'DRUG_LABEL',
  payload: { patient_name: 'สมชาย ใจดี' },
};

function withLocale(locale: 'en' | 'th', fn: () => string): string {
  const store = new Map<string, string>([['printops-locale', locale]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  return fn();
}

describe('JobPaperPreviewDialog and JobDetailDrawer preview action', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the preview button in JobDetailDrawer when onPreviewPaper is provided (EN & TH)', () => {
    const enHtml = withLocale('en', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobDetailDrawer
            job={SAMPLE_JOB}
            canReprint={false}
            canReview={false}
            onClose={vi.fn()}
            onReprint={vi.fn()}
            onPreviewPaper={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(enHtml).toContain('Preview paper');

    const thHtml = withLocale('th', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobDetailDrawer
            job={SAMPLE_JOB}
            canReprint={false}
            canReview={false}
            onClose={vi.fn()}
            onReprint={vi.fn()}
            onPreviewPaper={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(thHtml).toContain('ตัวอย่างกระดาษ');
  });

  it('omits the preview button in JobDetailDrawer when onPreviewPaper is not provided', () => {
    const html = withLocale('en', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobDetailDrawer
            job={SAMPLE_JOB}
            canReprint={false}
            canReview={false}
            onClose={vi.fn()}
            onReprint={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(html).not.toContain('Preview paper');
  });

  it('renders JobPaperPreviewDialog modal shell with read-only notice and job metadata', () => {
    const html = withLocale('th', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobPaperPreviewDialog
            job={SAMPLE_JOB}
            stationName="OPD ชั้น 2"
            loadPreview={vi.fn()}
            onClose={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(html).toContain('wcj-paper-preview-dialog');
    expect(html).toContain('ตัวอย่างกระดาษที่พิมพ์');
    expect(html).toContain('REQ-9001');
    expect(html).toContain('ZEBRA_OPD_01 ที่ OPD ชั้น 2');
    expect(html).toContain('DRUG_LABEL');
    expect(html).toContain('ตัวอย่างสำหรับตรวจสอบเท่านั้น');
  });

  it('renders nothing when job is null', () => {
    const html = withLocale('en', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobPaperPreviewDialog
            job={null}
            loadPreview={vi.fn()}
            onClose={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(html).toBe('');
  });
});
