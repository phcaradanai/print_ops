import { useCallback, useState } from 'react';
import { apiFetch } from '../api/client.js';
import { errorMessage } from '../api/errors.js';
import { useLocale } from '../i18n/index.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { useApiAction } from '../hooks/useApiAction.js';
import { SpatialPipelineBanner, SpatialStatStrip } from '../components/spatial/index.js';
import {
  Alert,
  Button,
  EditorCanvas,
  EmptyState,
  ErrorState,
  FormField,
  Freshness,
  Inline,
  LoadingState,
  Mono,
  PageLayout,
  Panel,
  RecordCard,
  RecordList,
  Stack,
  StateBadge,
  Text,
} from '../components/ui/index.js';

interface Policy { id: string; policyCode: string; name: string; enabled: boolean }

const DEFAULT_POLICY = `{
  "policyCode": "lab-label-static-2",
  "name": "Lab Label Static",
  "matchRules": { "when": [{ "field": "type", "op": "eq", "value": "lab_label" }] },
  "printerMapping": { "strategy": "static", "printer_code": "LAB_LABEL_01" },
  "templateMapping": { "strategy": "static", "template_code": "LAB_LABEL_DEFAULT" },
  "payloadMapping": { "barcode": "$.barcode", "label": "$.label", "hn_masked": "$.hn" },
  "priorityMapping": { "strategy": "static", "priority": "normal" },
  "enabled": true
}`;

export default function RoutePolicies() {
  const { t } = useLocale();
  const [raw, setRaw] = useState(DEFAULT_POLICY);

  const fetchPolicies = useCallback(() => apiFetch<Policy[]>('/v1/webhook-route-policies'), []);
  const policiesResource = useApiResource(fetchPolicies);
  const policies = policiesResource.data ?? [];

  // `create()` used to be an un-awaited async call with no catch at all: an
  // invalid policy body produced an unhandled promise rejection and a button
  // that looked like it had done nothing.
  const createPolicy = useApiAction(async (body: string) => {
    const created = await apiFetch<Policy>('/v1/webhook-route-policies', { method: 'POST', body });
    policiesResource.refresh();
    return created;
  });

  // Local JSON check first, so a typo is reported here instead of as a 400.
  const jsonError = (() => {
    try {
      JSON.parse(raw);
      return null;
    } catch (err: unknown) {
      return errorMessage(err, t('page.routePolicies.invalidJson'));
    }
  })();

  return (
    <PageLayout
      width="full"
      density="compact"
      title={t('page.routePolicies.title')}
      description={t('page.routePolicies.subtitle')}
      actions={<Freshness
          lastSuccessAt={policiesResource.lastSuccessAt}
          stale={policiesResource.stale}
          refreshing={policiesResource.refreshing}
          onRefresh={policiesResource.refresh}
        />}
    >

      {createPolicy.error != null && (
        <Alert
          tone="error"
          title={t('page.routePolicies.createFailed')}
          onDismiss={createPolicy.reset}
          dismissLabel={t('error.dismiss')}
        >
          {errorMessage(createPolicy.error)}
        </Alert>
      )}

      {createPolicy.result != null && createPolicy.error == null && (
        <Alert tone="success" onDismiss={createPolicy.reset} dismissLabel={t('error.dismiss')}>
          {t('page.routePolicies.createSucceeded').replace('{code}', createPolicy.result.policyCode)}
        </Alert>
      )}

      <Stack gap="lg">
        <SpatialStatStrip
          label={t('page.routePolicies.spatial.title')}
          items={[
            { label: t('page.routePolicies.spatial.total'), value: policies.length, tone: 'obsidian' },
            { label: t('page.routePolicies.spatial.enabled'), value: policies.filter((p) => p.enabled).length, tone: 'ok' },
            {
              label: t('page.routePolicies.spatial.disabled'),
              value: policies.filter((p) => !p.enabled).length,
              tone: policies.some((p) => !p.enabled) ? 'warn' : 'neutral',
            },
          ]}
        />

        <SpatialPipelineBanner
          title={t('page.routePolicies.spatial.title')}
          subtitle={t('page.routePolicies.spatial.subtitle')}
          nodes={[
            { title: t('page.routePolicies.spatial.step1Title'), desc: t('page.routePolicies.spatial.step1Desc') },
            { title: t('page.routePolicies.spatial.step2Title'), desc: t('page.routePolicies.spatial.step2Desc'), accent: true },
            { title: t('page.routePolicies.spatial.step3Title'), desc: t('page.routePolicies.spatial.step3Desc') },
          ]}
        />

        <Panel title={t('page.routePolicies.policies')}>
        {policiesResource.loading && !policiesResource.data ? (
          <LoadingState />
        ) : policiesResource.error != null && !policiesResource.data ? (
          <ErrorState error={policiesResource.error} onRetry={policiesResource.refresh} />
        ) : policies.length === 0 ? (
          <EmptyState title={t('page.routePolicies.noPolicies')} />
        ) : (
          <RecordList>
            {policies.map((policy) => (
              <RecordCard key={policy.id}>
                <Inline gap="md">
                  <Mono>{policy.policyCode}</Mono>
                  <Text weight="semibold" tone="strong">{policy.name}</Text>
                  <StateBadge value={policy.enabled} onLabel={t('status.enabled')} offLabel={t('status.disabled')} />
                </Inline>
              </RecordCard>
            ))}
          </RecordList>
        )}
      </Panel>

      <Panel
        title={t('page.routePolicies.createPolicy')}
        footer={(
          <Button
            onClick={() => createPolicy.run(raw)}
            busy={createPolicy.pending}
            busyLabel={t('page.routePolicies.creatingPolicy')}
            disabled={jsonError !== null}
          >
            {t('page.routePolicies.createPolicy')}
          </Button>
        )}
      >
        <FormField label={t('page.routePolicies.policyJson')} error={jsonError ?? undefined}>
          {(control) => (
            <EditorCanvas
              {...control}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              invalid={jsonError !== null}
              spellCheck={false}
              minHeight="20rem"
            />
          )}
        </FormField>
      </Panel>
      </Stack>
    </PageLayout>
  );
}
