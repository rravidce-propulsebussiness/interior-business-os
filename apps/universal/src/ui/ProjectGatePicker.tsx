import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { createProjectGateProjectsTransport } from '../auth/client';
import type { ProjectGateProjectsTransport } from '../auth/project-gate-projects-transport';
import { safeAuthError } from '../auth/errors';
import { Button, Card, Notice, ui } from './components';

type Choice = Readonly<{ id: string; name: string; code: string | null }>;
/** No UUID entry and no generic project directory permission is required. */
export function ProjectGatePicker({
  busy,
  online,
  selected,
  onSelect,
}: {
  busy: boolean;
  online: boolean;
  selected?: string;
  onSelect(projectId: string): void;
}) {
  const current = useRef<ProjectGateProjectsTransport | null>(null);
  const mounted = useRef(false);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState<{
    owner: ProjectGateProjectsTransport;
    projects: readonly Choice[];
  } | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      current.current?.close();
      current.current = null;
    };
  }, []);
  async function load() {
    if (busy || loading || !online) return;
    current.current?.close();
    const owner = createProjectGateProjectsTransport();
    current.current = owner;
    owner.subscribeRetirement(() => {
      if (mounted.current && current.current === owner) {
        setPage(null);
        setLoading(false);
      }
    });
    setLoading(true);
    setMessage('');
    setPage(null);
    try {
      const result = await owner.load();
      owner.assertCurrent();
      if (mounted.current && current.current === owner)
        setPage({ owner, projects: result.projects });
    } catch (error) {
      if (mounted.current && current.current === owner)
        setMessage(safeAuthError(error, 'NETWORK_UNAVAILABLE').message);
    } finally {
      if (mounted.current && current.current === owner) setLoading(false);
    }
  }
  // Only the latest request can publish this state. The retained owner itself
  // rejects a replaced scope or lifecycle; refs stay in event/effect guards.
  let visible = page;
  try {
    visible?.owner.assertCurrent();
  } catch {
    visible = null;
  }
  return (
    <Card title="Assigned site projects">
      <Text style={ui.muted}>
        Choose a project to record a gate entry or check an earlier submission.
      </Text>
      <Button
        title={visible ? 'Refresh site projects' : 'Choose a site project'}
        secondary
        busy={loading}
        disabled={busy || !online}
        onPress={() => {
          void load();
        }}
      />
      {visible && (
        <View style={{ gap: 10 }}>
          {visible.projects.length === 0 && (
            <Text style={ui.muted}>
              No reviewed site projects are available for this account.
            </Text>
          )}
          {visible.projects.map((project) => (
            <Button
              key={project.id}
              title={
                project.code
                  ? `${project.name} · ${project.code}`
                  : project.name
              }
              secondary={selected !== project.id}
              disabled={busy || !online}
              onPress={() => {
                try {
                  visible.owner.assertCurrent();
                } catch {
                  return;
                }
                onSelect(project.id);
              }}
            />
          ))}
          {visible.projects.length === 50 && (
            <Text style={ui.muted}>
              Showing the first 50 assigned projects available for this staging
              review.
            </Text>
          )}
        </View>
      )}
      {!!message && <Notice error>{message}</Notice>}
    </Card>
  );
}
