import { batchPath, cutlistId } from '../../../data/cutlist-batch';
import { useState } from 'react';
import { canReviewFinance } from '../../../data/finance-report';
import { rccDraftId } from '../../../data/estimate-drafts';
import { FinanceReport } from '../../../ui/FinanceReport';
import { financeKind } from '../../../data/finance-draft';
import { leadFollowUpDate } from '../../../data/lead-follow-up';
import { localDay } from '../../../data/project-timeline';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { useWorkspaceSearch } from '../../../data/use-workspace-search';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useWorkspace } from '../../../data/WorkspaceProvider';
import { useRegisterPage } from '../../../data/use-register-page';
import { workspaceModule } from '../../../domain/workspace-modules';
import { registerPresentation } from '../../../data/record-presentation';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Notice,
  Screen,
  ui,
} from '../../../ui/components';
import { colors } from '../../../ui/tokens';
import { StagingReadControls } from '../../../ui/StagingReadControls';
import { StagingCallingRead } from '../../../ui/StagingCallingRead';
import { StagingWhatsAppInbox } from '../../../ui/StagingWhatsAppInbox';

export default function Register() {
  const params = useLocalSearchParams<{ module: string }>();
  const id = typeof params.module === 'string' ? params.module : '';
  const { store, online, generation, switching, isCurrentScope } =
    useWorkspace();
  const [calling, setCalling] = useState(false);
  if (id === 'whatsapp' && store?.mode === 'verified')
    return (
      <Screen title="WhatsApp">
        {isCurrentScope(store) && !switching && (
          <>
            <View style={ui.row}>
              <Button
                title="Conversations"
                secondary={calling}
                onPress={() => setCalling(false)}
              />
              <Button
                title="Incoming calls"
                secondary={!calling}
                onPress={() => setCalling(true)}
              />
            </View>
            {calling ? (
              <StagingCallingRead
                key={generation}
                online={online}
                disabled={false}
                workspace={store}
              />
            ) : (
              <StagingWhatsAppInbox
                key={generation}
                online={online}
                disabled={false}
                workspace={store}
              />
            )}
          </>
        )}
      </Screen>
    );
  return <LocalRegister id={id} />;
}

function LocalRegister({ id }: { id: string }) {
  const definition = workspaceModule(id);
  const { store } = useWorkspace();
  const [reportOwner, setReportOwner] = useState<typeof store>(null);
  const reports = id === 'reports' && store && canReviewFinance(store);
  const { search, setSearch, offset, setOffset } = useWorkspaceSearch(id);
  const canFilterFollowUps =
    id === 'leads' && store?.mode === 'fixture' && store.can('draft:read', id);
  const [followUpDate, setFollowUpDate] = useState<string | null>(null);
  const through = canFilterFollowUps ? (followUpDate ?? undefined) : undefined;
  const updateFollowUpDate = (value: string | null) => {
    setOffset(0);
    setFollowUpDate(value);
  };
  const {
    rows: entries,
    hasMore,
    loading,
    error,
    retry,
  } = useRegisterPage(id || 'unknown', search, offset, through);
  if (reports && reportOwner === store)
    return <FinanceReport close={() => setReportOwner(null)} />;
  if (!definition)
    return (
      <Screen title="Module unavailable">
        <Empty
          title="This module is not in the local catalog"
          detail="Choose a module from the workspace navigation."
        />
      </Screen>
    );
  const open = (recordId: string, localDraft = false) => {
    if (id === 'cutlist' && localDraft && cutlistId(recordId)) {
      router.push(batchPath('cutlist', recordId) as Href);
      return;
    }
    if (id === 'quotations' && localDraft && recordId === 'working-quotation') {
      router.push('/quotations');
      return;
    }
    if (id === 'boq' && localDraft && recordId === 'working-boq') {
      router.push('/boq');
      return;
    }
    if (
      id === 'boq' &&
      localDraft &&
      recordId === rccDraftId &&
      store?.mode === 'fixture'
    ) {
      router.push('/rcc');
      return;
    }
    router.push(`/modules/${id}/${recordId}` as Href);
  };
  const rows = entries.map((entry) =>
    entry.kind === 'draft'
      ? { ...entry.row, source: 'Local draft', status: 'draft' }
      : {
          ...entry.row,
          source:
            store?.mode === 'fixture'
              ? 'Synchronized test record'
              : 'Confirmed record',
        },
  );
  return (
    <Screen
      scroll={false}
      title={definition.title}
      headingTestID={
        id === 'leads' ? 'workspace-heading:/modules/leads' : undefined
      }
      subtitle={
        store?.can('draft:write', id)
          ? 'Read and prepare work from the database on this device.'
          : 'View the authorized records saved on this device.'
      }
      actions={
        store?.mode === 'verified' && id === 'leads' ? (
          <Button
            title="Add lead"
            onPress={() => router.push('/lead-create')}
          />
        ) : store?.mode !== 'fixture' ||
          !store.can('draft:write', id) ? undefined : id === 'quotations' ? (
          <Button
            title="Prepare quotation"
            onPress={() => router.push('/quotations')}
            disabled={!store}
          />
        ) : id === 'cutlist' ? (
          <Button
            title="New cutlist"
            onPress={() => open('batch-' + Crypto.randomUUID(), true)}
          />
        ) : id === 'projects' ? (
          <Button
            title="Start from a quotation"
            onPress={() => router.push('/quotations')}
          />
        ) : definition.fields.length ? (
          <Button
            title="New local draft"
            disabled={!store}
            onPress={() => {
              const prefix =
                id === 'salaries'
                  ? 'salary-'
                  : financeKind(id)
                    ? 'financial-'
                    : '';
              open(prefix + Crypto.randomUUID());
            }}
          />
        ) : undefined
      }
    >
      {reports && (
        <Button
          title="Finance draft summary"
          secondary
          onPress={() => setReportOwner(store)}
        />
      )}
      <Field
        label={`Search ${definition.title.toLowerCase()}`}
        value={search}
        onChange={setSearch}
        placeholder={
          store?.can('draft:read', id)
            ? 'Search saved records and drafts'
            : 'Search authorized records'
        }
      />
      {canFilterFollowUps && (
        <View style={ui.row}>
          <Button
            title={through === undefined ? 'Due follow-ups' : 'Show all leads'}
            secondary
            onPress={() =>
              updateFollowUpDate(through === undefined ? localDay() : null)
            }
          />
          {through !== undefined && (
            <Field
              label="Follow-ups due through"
              value={through}
              placeholder="YYYY-MM-DD"
              error={
                leadFollowUpDate(through) ? undefined : 'Use YYYY-MM-DD.'
              }
              onChange={(value) => updateFollowUpDate(value.slice(0, 10))}
            />
          )}
        </View>
      )}
      {id === 'leads' && <StagingReadControls />}
      {error && (
        <View style={ui.row}>
          <Notice error>{error}</Notice>
          <Button title="Retry local records" secondary onPress={retry} />
        </View>
      )}
      <Card style={{ flex: 1, minHeight: 150 }}>
        {loading && !rows.length ? (
          <ActivityIndicator color={colors.primary} />
        ) : error ? (
          <Empty
            title="Local records unavailable"
            detail="Retry the local read without changing your saved work."
          />
        ) : !rows.length ? (
          <Empty
            title={
              through === undefined ? 'No local records' : 'No follow-ups due'
            }
            detail={
              through !== undefined
                ? 'Saved lead drafts with a follow-up on or before the selected date appear here.'
                : store?.mode === 'verified'
                  ? 'No records matched this search in the latest authorized snapshot.'
                  : 'Records appear after authorized synchronization. Drafts stay here until they are submitted and confirmed.'
            }
          />
        ) : (
          <FlatList
            testID="workspace-register-scroll"
            data={rows}
            keyExtractor={(row) => row.id}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            renderItem={({ item }) => {
              const summary = registerPresentation(id, item.data, item.status);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${summary.title}`}
                  onPress={() => open(item.id, item.source === 'Local draft')}
                  style={s.row}
                >
                  <View style={s.copy}>
                    <Text style={s.name}>{summary.title}</Text>
                    {!!summary.subtitle && (
                      <Text style={ui.muted} numberOfLines={2}>
                        {summary.subtitle}
                      </Text>
                    )}
                  </View>
                  <View style={s.badges}>
                    {!!summary.status && item.source !== 'Local draft' && (
                      <Badge>{summary.status}</Badge>
                    )}
                    <Badge
                      tone={item.source === 'Local draft' ? 'warning' : 'muted'}
                    >
                      {item.source}
                    </Badge>
                  </View>
                  <Text style={ui.link}>Open →</Text>
                </Pressable>
              );
            }}
          />
        )}
      </Card>
      <View style={ui.row}>
        <Button
          title="Previous page"
          secondary
          disabled={loading || offset === 0}
          onPress={() => setOffset(Math.max(0, offset - 25))}
        />
        <Text style={ui.muted}>Page {Math.floor(offset / 25) + 1}</Text>
        <Button
          title="Next page"
          secondary
          disabled={loading || !hasMore}
          onPress={() => setOffset(offset + 25)}
        />
      </View>
    </Screen>
  );
}
const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: colors.border,
    minHeight: 76,
  },
  copy: { flex: 1, minWidth: 180, gap: 6 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  name: { fontSize: 15, fontWeight: '600', color: colors.foreground },
});
