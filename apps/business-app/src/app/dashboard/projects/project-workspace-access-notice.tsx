import type { WorkspaceData } from './project-v2-data';
/** Only explicit canonical permission denials appear here. A failed transport
 * never supplies an empty panel or reaches this display-only explanation. */
export function ProjectWorkspaceAccessNotice({
  deniedPanels,
}: {
  deniedPanels: WorkspaceData['deniedPanels'];
}) {
  if (!deniedPanels?.length) return null;
  return (
    <section className="pv2-hint" aria-label="Project panel access" role="note">
      <h3>Current access excludes these project panels</h3>
      <ul>
        {[...new Set(deniedPanels)].map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
      <p>
        Records from these panels are not available with your current access. An
        empty list on this page does not confirm that no records exist.
      </p>
    </section>
  );
}
