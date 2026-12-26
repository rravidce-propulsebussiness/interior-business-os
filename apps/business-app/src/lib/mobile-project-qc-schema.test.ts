import { describe, expect, it } from 'vitest';
import {
  canonicalProjectStageQcNotes,
  projectStageQcCommandSchema,
  projectStageQcFormSchema,
  projectStageQcPhotoSchema,
  projectStageQcSourceSchema,
  projectStageQcUploadFilename,
} from '../app/dashboard/projects/project-stage-qc-schema';
import { qcCommand, qcPhoto, qcTarget } from './mobile-project-qc-fixtures';
describe('exact original on-site QC wire', () => {
  it('accepts existing and new evidence without manufacturing on-site confirmation', () => {
    expect(projectStageQcCommandSchema.parse(qcCommand())).toEqual(qcCommand());
    expect(projectStageQcCommandSchema.parse(qcCommand(true))).toEqual(
      qcCommand(true),
    );
    expect(
      projectStageQcFormSchema.parse({
        decision: '',
        notes: '  raw draft  ',
        onsite: false,
        photo: null,
      }),
    ).toEqual({
      decision: '',
      notes: '  raw draft  ',
      onsite: false,
      photo: null,
    });
  });
  it.each([
    { operation: 'stage_execution' },
    { operation: 'stage_qc', current: true },
    { target: { ...qcTarget, version: 2147483641 } },
    { target: { ...qcTarget, fieldActor: undefined } },
    { target: { ...qcTarget, context: qcTarget.context.toUpperCase() } },
    { target: { ...qcTarget, status: 'completed' } },
    { target: { ...qcTarget, title: 'bad\u0000title' } },
    { target: { ...qcTarget, stageTitle: 'bad\ud800' } },
    { values: { ...qcCommand().values, onsite: false } },
    { values: { ...qcCommand().values, onsite: 'yes' } },
    { values: { ...qcCommand().values, notes: ' retained spaces ' } },
    { values: { ...qcCommand().values, notes: 'a'.repeat(2001) } },
    { values: { ...qcCommand().values, decision: '' } },
    { values: { ...qcCommand().values, decision: 'completed' } },
    { values: { ...qcCommand().values, photo: null } },
    {
      values: {
        ...qcCommand().values,
        photo: { kind: 'existing', ...qcPhoto, version: -1 },
      },
    },
    {
      values: {
        ...qcCommand().values,
        photo: { kind: 'existing', ...qcPhoto, sha256: 'A'.repeat(64) },
      },
    },
    {
      values: {
        ...qcCommand().values,
        photo: { kind: 'existing', ...qcPhoto, byteSize: 8388609 },
      },
    },
  ])('rejects changed or malformed authority %#', (patch) =>
    expect(
      projectStageQcCommandSchema.safeParse({ ...qcCommand(), ...patch })
        .success,
    ).toBe(false),
  );
  it('allows optional Unicode notes with PostgreSQL-compatible ASCII space trimming', () => {
    const notes = '\t' + '🏗️'.repeat(600) + '\n';
    expect(canonicalProjectStageQcNotes('  ' + notes + '  ')).toBe(notes);
    expect(
      projectStageQcCommandSchema.safeParse({
        ...qcCommand(),
        values: { ...qcCommand().values, notes },
      }).success,
    ).toBe(true);
  });
  it('preserves valid Unicode names on existing evidence while canonicalizing new native filenames', () => {
    expect(
      projectStageQcPhotoSchema.parse({ ...qcPhoto, filename: 'स्थल-🏗️.png' })
        .filename,
    ).toBe('स्थल-🏗️.png');
    expect(projectStageQcUploadFilename('folder\\site/🏗️.png')).toBe('___.png');
    expect(projectStageQcUploadFilename('   ')).toBe('attachment');
    expect(projectStageQcUploadFilename('a'.repeat(200) + '.png')).toHaveLength(
      150,
    );
  });
  it('keeps high-water source history readable but without a new submission grant', () => {
    const source = {
      ...qcTarget,
      version: 2147483647,
      decisions: [],
      blockers: ['Revision limit reached'],
    };
    expect(projectStageQcSourceSchema.safeParse(source).success).toBe(true);
    expect(
      projectStageQcSourceSchema.safeParse({ ...source, decisions: ['failed'] })
        .success,
    ).toBe(false);
  });
  it('permits failed findings for a not-yet-passed check without pretending it can be approved', () => {
    const command = {
      ...qcCommand(),
      target: { ...qcTarget, fieldStatus: 'pending', fieldActor: null },
      values: { ...qcCommand().values, decision: 'failed' },
    };
    expect(projectStageQcCommandSchema.safeParse(command).success).toBe(true);
    expect(
      projectStageQcCommandSchema.safeParse({
        ...command,
        values: { ...command.values, decision: 'passed' },
      }).success,
    ).toBe(false);
  });
});
