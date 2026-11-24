import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../i18n/index.js';
import { JobColumnsDialog } from '../features/job-list/JobColumnsDialog.js';
import { JobDetailDrawer, type DrawerJob } from '../features/job-list/JobDetailDrawer.js';
import { PayloadKeyLabelsDialog } from '../features/job-list/PayloadKeyLabelsDialog.js';

function withLocale(locale: 'en' | 'th', fn: () => string): string {
  const store = new Map<string, string>([['printops-locale', locale]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  return fn();
}

describe('PayloadKeyLabelsDialog and mapped label rendering', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders both incoming bound keys and pre-added waiting keys in Thai and English', () => {
    const incoming = [
      { key: 'drug_name', count: 3, sample: 'พาราเซตามอล 500 มก.' },
      { key: 'hn', count: 2, sample: 'HN-001' },
    ];
    const labels = {
      drug_name: 'ชื่อยาภาษาไทย',
      ward_code: 'รหัสหอผู้ป่วย',
    };

    const thHtml = withLocale('th', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <PayloadKeyLabelsDialog
            open
            onClose={vi.fn()}
            labels={labels}
            incomingChoices={incoming}
            onSave={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(thHtml).toContain('drug_name');
    expect(thHtml).toContain('ชื่อยาภาษาไทย');
    expect(thHtml).toContain('ผูกกับข้อมูลแล้ว · 3 งาน');
    expect(thHtml).toContain('ward_code');
    expect(thHtml).toContain('รหัสหอผู้ป่วย');
    expect(thHtml).toContain('เพิ่มไว้ล่วงหน้า');
    expect(thHtml).toContain('ส่งออกไฟล์ (.json)');
    expect(thHtml).toContain('นำเข้าไฟล์');

    const enHtml = withLocale('en', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <PayloadKeyLabelsDialog
            open
            onClose={vi.fn()}
            labels={labels}
            incomingChoices={incoming}
            onSave={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(enHtml).toContain('Incoming field labels');
    expect(enHtml).toContain('Bound · 3 jobs');
    expect(enHtml).toContain('Pre-added · binds when data arrives');
    expect(enHtml).toContain('Export JSON');
    expect(enHtml).toContain('Import file');
  });

  it('displays mapped Thai labels alongside raw keys in JobColumnsDialog and JobDetailDrawer', () => {
    const labels = { drug_name: 'ชื่อยาภาษาไทย' };
    const sampleJob: DrawerJob = {
      id: 'job-1',
      requestId: 'REQ-1',
      status: 'SUCCESS',
      copies: 1,
      createdAt: '2026-11-24T06:00:00.000Z',
      printerId: 'p1',
      printerCode: 'ZEBRA_01',
      payload: { drug_name: 'พาราเซตามอล 500 มก.', hn: 'HN-001' },
    };

    const colsHtml = withLocale('th', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobColumnsDialog
            open
            onClose={vi.fn()}
            columns={['job', 'destination', 'received']}
            incomingChoices={[{ key: 'drug_name', count: 1, sample: 'พาราเซตามอล 500 มก.' }]}
            keyLabels={labels}
            onManageKeyLabels={vi.fn()}
            onToggle={vi.fn()}
            onReset={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(colsHtml).toContain('ชื่อยาภาษาไทย');
    expect(colsHtml).toContain('(drug_name)');

    const drawerHtml = withLocale('th', () =>
      renderToStaticMarkup(
        <LocaleProvider>
          <JobDetailDrawer
            job={sampleJob}
            canReprint={false}
            canReview={false}
            keyLabels={labels}
            onClose={vi.fn()}
            onReprint={vi.fn()}
          />
        </LocaleProvider>,
      ),
    );
    expect(drawerHtml).toContain('ชื่อยาภาษาไทย');
    expect(drawerHtml).toContain('(drug_name)');
  });
});
