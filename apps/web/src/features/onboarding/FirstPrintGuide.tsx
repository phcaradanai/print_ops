import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocale } from '../../i18n/index.js';
import { Button, Panel, Stack, StatusDot, Text } from '../../components/ui/index.js';
import {
  buildFirstPrintSteps,
  firstPrintProgress,
  type FirstPrintFacts,
} from './firstPrint.js';
import './firstPrintGuide.css';

const DISMISSED_KEY = 'printops.firstPrintGuide.dismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The one thing a fresh station needs: the shortest path to a real label.
 * Four steps, each one click from here, each marked done from live API data —
 * so the operator never has to remember which page holds the missing piece.
 * Dismissible, and it disappears by itself once all four are true.
 */
export function FirstPrintGuide({ facts }: { facts: FirstPrintFacts }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState(readDismissed);

  const steps = buildFirstPrintSteps(facts);
  const progress = firstPrintProgress(steps);
  if (dismissed || progress.complete) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Private mode: the guide simply comes back next session.
    }
  };

  return (
    <Panel padding="md" className="first-print" role="region" aria-label={t('firstPrint.ariaLabel')}>
      <Stack gap="md">
        <div className="first-print__head">
          <div className="first-print__intro">
            <Text as="h2" size="title" weight="semibold">{t('firstPrint.title')}</Text>
            <Text as="p" size="label" tone="muted">{t('firstPrint.subtitle')}</Text>
          </div>
          <Button variant="ghost" size="sm" onClick={dismiss}>
            {t('firstPrint.dismiss')}
          </Button>
        </div>

        <Text as="p" size="label" weight="semibold" className="first-print__progress">
          {t('firstPrint.progress')
            .replace('{done}', String(progress.done))
            .replace('{total}', String(progress.total))}
        </Text>

        <ol className="first-print__steps">
          {steps.map((step, index) => (
            <li key={step.id} className={`first-print__step${step.done ? ' first-print__step--done' : ''}`}>
              <span className="first-print__marker" aria-hidden="true">
                {step.done ? <StatusDot tone="ok" /> : index + 1}
              </span>
              <span className="first-print__body">
                <Text as="span" size="body" weight="semibold">{t(step.titleKey)}</Text>
                <Text as="span" size="label" tone="muted">{t(step.hintKey)}</Text>
              </span>
              <span className="first-print__action">
                {step.done ? (
                  <Text size="label" tone="muted">{t('firstPrint.done')}</Text>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(step.to)}
                  >
                    {t(step.actionKey)}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ol>
      </Stack>
    </Panel>
  );
}
