'use client';
import { DraftPdf } from '../draft-pdf';

import {
  phoneOffline,
  phoneRows,
  storeEstimate,
  savePricingDraft,
  saveSavedSftDraft,
  hasPhone,
} from '../phone-editor';
import { isSavedConstructionPackage } from './construction-package-selection';
import { refreshQuotationPackageSections } from './package-spec-refresh';
import { quotedSteelSpecification } from '@business-os/core/construction-boq';

import { STEEL_GRADES } from '@business-os/core/construction-boq';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  calculateSftEstimate,
  editableSftRows,
  type SftEstimateDetails,
} from '@business-os/core/sft-quotation';
import type { ConstructionRate } from '@business-os/database/construction-rates';
import type { ConstructionPackage } from '@business-os/database/construction-packages';
import { QuotationPdfControls } from './quotation-pdf-controls';
import {
  FLOOR_RATE_TITLE,
  readFloorRateDefaults,
  readPackageFloorHeight,
  resolveSnapshotFloorHeight,
} from '../pricing/construction/floor-rate-rules';
import {
  propagateFloorChanges,
  followPreviousFloor,
  restoreFloorFollowing,
} from './construction-floor-inheritance';
import { sftEstimateInputSchema } from '@business-os/core/sft-quotation';
import {
  normalizePenthouseFloors,
  selectPenthouseFloor,
  selectNormalFloor,
} from './penthouse-floor-selection';
import { workUnitChange } from './work-unit-change';

type Unit =
  'sqft' | 'wall_sqft' | 'running_ft' | 'cubic_ft' | 'piece' | 'lumpsum';
type Work = {
  kind: 'floor' | 'additional';
  name: string;
  lengthFeet: string;
  widthFeet: string;
  heightFeet?: string;
  quantity?: string | undefined;
  unit?: Unit;
  ratePerSqft: string;
  inheritFromPrevious?: boolean | undefined;
};
type Material = {
  title: string;
  description: string;
  brand?: string;
  grade?: string;
  allowancePerSqft?: string;
  // Package pricing basis, carried into the quote so the project BOQ can
  // price allowances (e.g. ₹10,000 per door).
  unit?: SectionUnit;
  pricingTreatment?: 'included' | 'allowance' | 'extra' | 'excluded';
  allowanceValue?: string;
};
type SectionUnit = NonNullable<
  NonNullable<SftEstimateDetails['sections']>[number]['unit']
>;
const allowanceAmount = (value: string | undefined) =>
  /^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$/.test((value ?? '').trim())
    ? (value ?? '').trim()
    : '';
const suggestedAllowanceUnit = (title: string): SectionUnit => {
  const name = title.toLowerCase();
  if (/railing|handrail|balustrade/.test(name)) return 'running_ft';
  if (/door/.test(name)) return 'door';
  if (
    /bathroom|sanitary|cp fitting/.test(name) &&
    /fitting|sanitary|accessor|fixture/.test(name)
  )
    return 'bathroom';
  if (/window|til|granite|flooring|platform|countertop|paint/.test(name))
    return 'sqft';
  if (/sink|gate|shutter|tank|sump/.test(name)) return 'piece';
  if (/electric|wiring|switch/.test(name)) return 'point';
  return 'sqft';
};
const names = [
  'Ground Floor',
  'First Floor',
  'Second Floor',
  'Third Floor',
  'Fourth Floor',
  'Fifth Floor',
  'Sixth Floor',
  'Seventh Floor',
];
type FloorZone = 'construction' | 'parking' | 'penthouse';
const floorLabel = (level: number) => names[level] ?? 'Floor';
const floorZoneName = (level: number, zone: FloorZone) =>
  floorLabel(level) +
  (zone === 'construction'
    ? ''
    : zone === 'parking'
      ? ' — Parking'
      : ' — Penthouse');
const floorLevel = (name: string) =>
  names.findIndex((n) => name === n || name.startsWith(n + ' — '));
const floorZone = (name: string): FloorZone =>
  name.endsWith(' — Parking')
    ? 'parking'
    : name.endsWith(' — Penthouse')
      ? 'penthouse'
      : 'construction';
const commonWorks: { name: string; unit: Unit }[] = [
  { name: 'Shelves & Sajjas', unit: 'sqft' },
  { name: 'Compound Wall', unit: 'wall_sqft' },
  { name: 'Staircase / Headroom', unit: 'lumpsum' },
  { name: 'External Portico / Canopy', unit: 'sqft' },
  { name: 'Overhead Tank Platform', unit: 'sqft' },
  { name: 'Elevation Works', unit: 'sqft' },
  { name: 'Water Sump', unit: 'lumpsum' },
  { name: 'Septic Tank', unit: 'piece' },
  { name: 'Borewell', unit: 'running_ft' },
  { name: 'Rainwater Harvesting', unit: 'lumpsum' },
  { name: 'Retaining Wall', unit: 'wall_sqft' },
  { name: 'Lift', unit: 'piece' },
  { name: 'Other Work', unit: 'sqft' },
];
const fmt = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);
const work = (name: string, unit: Unit, rate = ''): Work => ({
  kind: 'additional',
  name,
  unit,
  ratePerSqft: rate,
  lengthFeet: unit === 'piece' || unit === 'lumpsum' ? '1' : '',
  widthFeet: unit === 'sqft' || unit === 'cubic_ft' ? '' : '1',
  heightFeet: '',
  quantity: unit === 'piece' || unit === 'lumpsum' ? '1' : '',
});
const floor = (name: string, rate = ''): Work => ({
  kind: 'floor',
  name,
  lengthFeet: '',
  widthFeet: '',
  heightFeet: '',
  unit: 'sqft',
  ratePerSqft: rate,
});
const defaultSpecs = [
  'Architectural plans & drawings',
  'Foundation, footings & structural work',
  'Steel',
  'Cement',
  'Bricks, sand & aggregate',
  'Kitchen & platform',
  'Doors, windows & hardware',
  'Bathroom, plumbing & waterproofing',
  'Flooring, tiles & staircase',
  'Interior & exterior painting',
  'Electrical work',
  'Elevation, railings & metal works',
  'Water tanks, sump & miscellaneous',
  'Exclusions, warranty & site handover',
];
const labelUnit = (unit: Unit) =>
  ({
    sqft: 'SFT',
    wall_sqft: 'SFT',
    running_ft: 'RFT',
    cubic_ft: 'CFT',
    piece: 'Nos',
    lumpsum: 'LS',
  })[unit];
const measured = (row: Work) => {
  const L = Number(row.lengthFeet),
    W = Number(row.widthFeet),
    H = Number(row.heightFeet),
    Q = Number(row.quantity);
  const unit = row.unit ?? 'sqft';
  if (unit === 'lumpsum') return 1;
  if (unit === 'piece') return Number.isFinite(Q) ? Q : 0;
  if (unit === 'running_ft') return Number.isFinite(L) ? L : 0;
  if (unit === 'wall_sqft')
    return (Number.isFinite(L) ? L : 0) * (Number.isFinite(H) ? H : 0);
  if (unit === 'cubic_ft')
    return (
      (Number.isFinite(L) ? L : 0) *
      (Number.isFinite(W) ? W : 0) *
      (Number.isFinite(H) ? H : 0)
    );
  return (Number.isFinite(L) ? L : 0) * (Number.isFinite(W) ? W : 0);
};
const nonempty = (s: string | undefined) => Boolean(s?.trim());

export function PremiumSftBuilder({
  rates,
  packages,
  initialSchedule,
  initialFloorCount,
  revisionId,
  version,
  selectedPackageId,
  quoteNumber,
  canSharePdf,
  recoverSavedDraft = false,
  recoveredDraft = null,
  recoveryReady = true,
  recoveryBlocked = false,
}: {
  rates: ConstructionRate[];
  packages: ConstructionPackage[];
  initialSchedule: SftEstimateDetails | null;
  initialFloorCount?: number | null;
  revisionId: string;
  version: number;
  selectedPackageId?: string;
  quoteNumber: string;
  canSharePdf: boolean;
  recoverSavedDraft?: boolean;
  recoveredDraft?: Record<string, unknown> | null;
  recoveryReady?: boolean;
  recoveryBlocked?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const activePackages = packages.filter((p) => p.status === 'active');
  const previousMatches = activePackages.filter((p) =>
    initialSchedule?.package?.id
      ? p.id === initialSchedule.package.id
      : p.code === initialSchedule?.package?.code &&
        p.name === initialSchedule?.package?.name,
  );
  const previous =
    previousMatches.length === 1 ? previousMatches[0] : undefined;
  const selectedPackage =
    activePackages.find((p) => p.id === selectedPackageId) ?? previous;
  const changedPackage = Boolean(
    selectedPackage && previous?.id !== selectedPackage.id,
  );
  const packageRate = selectedPackage?.ratePerSqft ?? '';
  const floorRateDefaults = readFloorRateDefaults(
    selectedPackage?.specSections ?? [],
  );
  const [packageFloorHeight, setPackageFloorHeight] = useState(() =>
    resolveSnapshotFloorHeight(
      changedPackage ? [] : (initialSchedule?.sections ?? []),
      readPackageFloorHeight(selectedPackage?.specSections ?? []),
      changedPackage ? undefined : initialSchedule?.packageFloorHeightFeet,
    ),
  );
  const activeRates = rates.filter((r) => r.status === 'active');
  const [rows, setRows] = useState<Work[]>(() => {
    const initial = initialSchedule
      ? editableSftRows(initialSchedule)
      : undefined;
    if (!initial?.length) {
      const count =
        initialFloorCount && initialFloorCount >= 1 && initialFloorCount <= 8
          ? initialFloorCount
          : 1;
      return Array.from({ length: count }, (_, level) => ({
        ...floor(floorLabel(level), packageRate),
        heightFeet: packageFloorHeight,
        inheritFromPrevious: level > 0,
      }));
    }
    return normalizePenthouseFloors(
      initial.map((item, index) => ({
        // Existing legacy floor rows remain editable; special zone names are
        // persisted inside the existing signed floor-wise quotation schedule.
        ...item,
        name:
          (item.kind ?? 'floor') === 'floor' && floorLevel(item.name) < 0
            ? floorLabel(index)
            : item.name,
        kind: item.kind ?? 'floor',
        unit: item.unit ?? 'sqft',
        heightFeet:
          item.heightFeet ||
          ((item.kind ?? 'floor') === 'floor' ? packageFloorHeight : ''),
        quantity: item.quantity ?? '',
        inheritFromPrevious:
          (item.kind ?? 'floor') === 'floor' &&
          floorLevel(item.name) > 0 &&
          floorZone(item.name) === 'construction'
            ? item.inheritFromPrevious !== false
            : item.inheritFromPrevious,
        ratePerSqft:
          changedPackage && (item.kind ?? 'floor') === 'floor'
            ? floorZone(item.name) === 'parking'
              ? // A separately agreed parking rate survives a package change
                // unless the new package defines its own parking rate.
                floorRateDefaults.parking || item.ratePerSqft || packageRate
              : packageRate
            : item.ratePerSqft,
      })),
    );
  });
  const [sections, setSections] = useState<Material[]>(() => {
    if (
      selectedPackage &&
      (changedPackage || !initialSchedule?.sections?.length)
    ) {
      const packageSpecs = selectedPackage.specSections.filter(
        (s) => s.title !== FLOOR_RATE_TITLE,
      );
      const configured = packageSpecs.length
        ? packageSpecs.map((s) => ({
            title: s.title,
            description: s.description,
            brand: s.brand,
            grade: s.grade,
            allowancePerSqft: s.allowancePerSqft,
            ...(s.unit ? { unit: s.unit } : {}),
            ...(s.pricingTreatment
              ? { pricingTreatment: s.pricingTreatment }
              : {}),
            ...(allowanceAmount(s.allowanceValue)
              ? { allowanceValue: allowanceAmount(s.allowanceValue) }
              : {}),
          }))
        : defaultSpecs.map((title) => ({
            title,
            description: '',
            brand: '',
            grade: '',
            allowancePerSqft: '',
          }));
      return [
        ...(configured.length < 32
          ? [
              {
                title: 'Package scope & inclusions',
                description: selectedPackage.description,
              },
            ]
          : []),
        ...configured,
      ].slice(0, 32);
    }
    return (
      initialSchedule?.sections
        ?.filter((s) => s.title !== FLOOR_RATE_TITLE)
        .map((s) => ({ ...s })) ?? []
    );
  });
  const [slabThicknessIn, setSlabThicknessIn] = useState(
    initialSchedule?.slabThicknessIn ?? '',
  );
  const [materialIds, setMaterialIds] = useState<string[]>(() => {
    if (changedPackage) return [];
    return (initialSchedule?.materials ?? []).flatMap((m) => {
      const found = activeRates.find(
        (r) =>
          r.category === m.category &&
          r.name === m.name &&
          r.specification === m.specification,
      );
      return found ? [found.id] : [];
    });
  });
  const [drawer, setDrawer] = useState(false);
  const [editingMaterialIndex, setEditingMaterialIndex] = useState<
    number | null
  >(null);
  const [draftSections, setDraftSections] = useState<Material[]>([]);
  const openMaterials = (index: number | null = null) => {
    setDraftSections(sections.map((s) => ({ ...s })));
    setEditingMaterialIndex(index);
    setDrawer(true);
  };
  const cancelMaterials = () => {
    setDraftSections([]);
    setEditingMaterialIndex(null);
    setDrawer(false);
  };
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(Boolean(initialSchedule));
  // An older quote with newly populated package heights must be savable
  // without forcing the user to make an unrelated edit.
  const [dirty, setDirtyState] = useState(() =>
    Boolean(
      packageFloorHeight &&
      initialSchedule?.rows.some(
        (row) =>
          (row.kind ?? 'floor') === 'floor' && !(Number(row.heightFeet) > 0),
      ),
    ),
  );
  // Switching package is an unsaved change even before any row is edited.
  const unsaved = dirty || changedPackage;
  const [savedVersion, setSavedVersion] = useState(version);
  const touched = useRef(false);
  const draftSubmitting = useRef(false);
  const setDirty = (value: boolean) => {
    touched.current = value;
    if (value) draftSubmitting.current = false;
    setDirtyState(value);
  };
  const [phoneCopy, setPhoneCopy] = useState(false);
  useEffect(() => {
    if (!hasPhone() || recoverSavedDraft) return;
    let live = true;
    void phoneRows()
      .then((records) => {
        const local = records.find(
          (row) => row.key === revisionId && row.state !== 'done',
        );
        if (!live || !local || touched.current) return;
        const scratch =
          local.state === 'draft' ? local.pricingDraft : undefined;
        const value = (scratch ??
          local.estimate ??
          (local.kind === 'sft' ? local.input.input : null)) as {
          rows: Work[];
          packageId?: string;
          materialIds: string[];
          slabThicknessIn?: string;
          packageFloorHeightFeet?: unknown;
          sections: Material[];
        } | null;
        if (
          !value ||
          (value.packageId ?? '') !== (selectedPackageId ?? '') ||
          !Array.isArray(value.rows)
        )
          return;
        setRows(value.rows);
        setSections(value.sections);
        setPackageFloorHeight((current) =>
          resolveSnapshotFloorHeight(
            value.sections ?? [],
            current,
            value.packageFloorHeightFeet,
          ),
        );
        setMaterialIds(value.materialIds);
        setSlabThicknessIn(value.slabThicknessIn ?? '');
        setPhoneCopy(!scratch);
        setSaved(false);
        setDirtyState(Boolean(scratch));
        setMessage(
          scratch
            ? 'Restored an unfinished quotation. Review and save to queue it.'
            : local.error || 'Saved on this phone. Pending sync.',
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [revisionId, selectedPackageId, recoverSavedDraft]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect synchronizes browser, server, or event state with the component.
    setSavedVersion(version);
  }, [version]);
  useEffect(() => {
    if (
      !recoverSavedDraft ||
      !recoveryReady ||
      recoveryBlocked ||
      !recoveredDraft ||
      touched.current
    )
      return;
    const draft = recoveredDraft;
    if (
      (draft.packageId ?? '') !== (selectedPackageId ?? '') ||
      !Array.isArray(draft.rows) ||
      !Array.isArray(draft.sections) ||
      !Array.isArray(draft.materialIds)
    )
      return;
    // The native/helper boundary already binds this unfinished draft to the
    // exact saved revision version. It remains unqueued until explicit Save.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore the authorized native draft after its asynchronous read.
    setRows(draft.rows as Work[]);
    setSections(draft.sections as Material[]);
    setPackageFloorHeight((current) =>
      resolveSnapshotFloorHeight(
        draft.sections as Material[],
        current,
        draft.packageFloorHeightFeet,
      ),
    );
    setMaterialIds(draft.materialIds as string[]);
    setSlabThicknessIn(
      typeof draft.slabThicknessIn === 'string' ? draft.slabThicknessIn : '',
    );
    setPhoneCopy(false);
    setSaved(false);
    setDirtyState(true);
    setMessage(
      'Restored unfinished measurements. Review and save to queue this quotation.',
    );
  }, [
    recoverSavedDraft,
    recoveryReady,
    recoveryBlocked,
    recoveredDraft,
    selectedPackageId,
  ]);
  const floors = rows.filter((r) => r.kind === 'floor');
  const extras = rows.filter((r) => r.kind === 'additional');
  const levels = names
    .map((name, level) => ({
      level,
      name,
      portions: floors.filter((r) => floorLevel(r.name) === level),
      isPenthouse: floors.some(
        (r) =>
          r.kind === 'floor' && r.name === floorZoneName(level, 'penthouse'),
      ),
    }))
    .filter((g) => g.portions.length > 0);
  const floorCount = levels.length;
  const usedMaterials = activeRates
    .filter((r) => materialIds.includes(r.id))
    .map((r) => ({
      category: r.category,
      name: r.name,
      specification: r.specification,
    }));
  const stale = (
    changedPackage ? [] : (initialSchedule?.materials ?? [])
  ).filter(
    (m) =>
      !activeRates.some(
        (r) =>
          r.category === m.category &&
          r.name === m.name &&
          r.specification === m.specification,
      ) &&
      !sections.some(
        (s) =>
          s.title.toLowerCase().includes(m.category.toLowerCase()) &&
          nonempty(s.brand),
      ),
  );
  const savePayload = {
    rows,
    materialIds,
    packageFloorHeightFeet: packageFloorHeight,
    // Reuse only the package identifier from this same saved quote when the
    // source package was archived; the server verifies it against the snapshot.
    packageId:
      selectedPackage?.id ??
      (initialSchedule?.package?.id === selectedPackageId
        ? selectedPackageId
        : null),
    ...(slabThicknessIn ? { slabThicknessIn } : {}),
    sections: sections.filter(
      (s) =>
        nonempty(s.description) ||
        nonempty(s.brand) ||
        nonempty(s.grade) ||
        nonempty(s.allowancePerSqft) ||
        nonempty(s.allowanceValue),
    ),
  };
  useEffect(() => {
    if (
      !hasPhone() ||
      (!recoverSavedDraft && quoteNumber !== 'Phone quotation') ||
      (recoverSavedDraft && (!recoveryReady || recoveryBlocked)) ||
      !dirty ||
      !touched.current ||
      phoneCopy
    )
      return;
    let written = false;
    const flush = () => {
      if (written || draftSubmitting.current) return;
      written = true;
      const input = {
        rows,
        sections,
        materialIds,
        slabThicknessIn,
        packageFloorHeightFeet: packageFloorHeight,
        packageId: selectedPackageId ?? '',
      };
      const write = recoverSavedDraft
        ? saveSavedSftDraft(revisionId, version, quoteNumber, input)
        : savePricingDraft(revisionId, input);
      void write.catch(() => {
        setMessage(
          'Automatic recovery failed. Save this quotation before leaving.',
        );
      });
    };
    const hide = () => {
      if (document.hidden) flush();
    };
    const timer = window.setTimeout(flush, 200);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      if (recoverSavedDraft) flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [
    dirty,
    phoneCopy,
    quoteNumber,
    revisionId,
    rows,
    sections,
    materialIds,
    slabThicknessIn,
    packageFloorHeight,
    selectedPackageId,
    recoverSavedDraft,
    recoveryReady,
    recoveryBlocked,
    version,
  ]);
  const estimate = (() => {
    try {
      return calculateSftEstimate(savePayload, usedMaterials);
    } catch {
      return null;
    }
  })();
  const total =
    floors.reduce(
      (sum, r) => sum + measured(r) * Number(r.ratePerSqft || 0),
      0,
    ) +
    extras.reduce(
      (sum, r) => sum + measured(r) * Number(r.ratePerSqft || 0),
      0,
    );
  const area = floors.reduce((sum, r) => sum + measured(r), 0);
  const displayedTotal = estimate ? Number(estimate.total) : total;
  const parsedInput = sftEstimateInputSchema.safeParse(savePayload);
  const validationMessage = (() => {
    if (!parsedInput.success) {
      const problem = parsedInput.error.issues[0];
      const index =
        typeof problem?.path[1] === 'number' && problem.path[0] === 'rows'
          ? problem.path[1]
          : null;
      const name = index !== null ? rows[index]?.name : null;
      const field = problem?.path.at(-1);
      const fieldLabel =
        field === 'lengthFeet'
          ? 'length'
          : field === 'widthFeet'
            ? 'width'
            : field === 'heightFeet'
              ? 'height'
              : field === 'ratePerSqft'
                ? 'rate'
                : field === 'name'
                  ? 'work description'
                  : 'details';
      return (
        (name ? name + ': ' : '') +
        'Please enter a valid ' +
        fieldLabel +
        ' before saving the quotation.'
      );
    }
    const missingHeight = floors.find((row) => !(Number(row.heightFeet) > 0));
    if (missingHeight)
      return (
        missingHeight.name +
        ': Set the floor height in the selected package or enter it in the work table.'
      );
    if (stale.length)
      return 'A previously selected material is unavailable. Update it before saving.';
    if (
      activePackages.length &&
      !selectedPackage &&
      !isSavedConstructionPackage(initialSchedule, selectedPackageId)
    )
      return 'Choose a construction package before saving.';
    if (!estimate)
      return 'Enter valid areas and a positive construction amount before saving.';
    return '';
  })();
  const touch = () => {
    setSaved(false);
    setDirty(true);
    setMessage('');
  };
  const updateRow = (index: number, patch: Partial<Work>) => {
    setRows((current) => propagateFloorChanges(current, index, patch));
    touch();
  };
  const restoreFollowing = (level: number) => {
    setRows((current) => restoreFloorFollowing(current, level));
    touch();
  };
  const setFloors = (num: number) => {
    const count = Math.max(1, Math.min(8, num));
    const kept = floors.filter((r) => {
      const level = floorLevel(r.name);
      return level < 0 || level < count;
    });
    const next = [...kept];
    for (let level = 0; level < count; level++) {
      if (next.some((r) => floorLevel(r.name) === level)) continue;
      const previous = next.filter((r) => floorLevel(r.name) === level - 1);
      const construction = previous.find(
        (r) => floorZone(r.name) === 'construction',
      );
      const combinedArea = previous.reduce((sum, r) => sum + measured(r), 0);
      const copied =
        construction && previous.length === 1
          ? {
              lengthFeet: construction.lengthFeet,
              widthFeet: construction.widthFeet,
            }
          : combinedArea > 0
            ? {
                lengthFeet: String(Number(combinedArea.toFixed(2))),
                widthFeet: '1',
              }
            : { lengthFeet: '', widthFeet: '' };
      next.push({
        ...floor(
          floorZoneName(level, 'construction'),
          construction?.ratePerSqft || packageRate,
        ),
        ...copied,
        heightFeet:
          construction?.heightFeet ||
          previous.find((r) => r.heightFeet)?.heightFeet ||
          packageFloorHeight,
        inheritFromPrevious: level > 0,
      });
    }
    if (next.length + extras.length > 18) {
      setMessage('Too many floor portions and extra works (maximum 18 rows).');
      return;
    }
    const restored = [...next, ...extras];
    // Carry linked floor-area changes through every newly added upper floor.
    let propagated = restored;
    for (let level = 1; level < count; level++)
      propagated = followPreviousFloor(propagated, level);
    setRows(propagated);
    touch();
  };
  const addFloorZone = (level: number, zone: FloorZone) => {
    if (zone === 'penthouse') {
      setRows((current) => selectPenthouseFloor(current, level));
      touch();
      return;
    }
    if (rows.length >= 18) return;
    if (floors.some((r) => r.name === floorZoneName(level, zone))) return;
    const defaultRate =
      zone === 'parking'
        ? floorRateDefaults.parking || packageRate
        : floors.find(
            (r) =>
              floorLevel(r.name) === level &&
              floorZone(r.name) === 'construction',
          )?.ratePerSqft || packageRate;
    const sameLevel = floors.find(
      (row) => floorLevel(row.name) === level && Number(row.heightFeet) > 0,
    );
    const item = {
      ...floor(floorZoneName(level, zone), defaultRate),
      heightFeet: sameLevel?.heightFeet || packageFloorHeight,
    };
    const where = rows.reduce(
      (index, r, i) =>
        r.kind === 'floor' && floorLevel(r.name) === level ? i : index,
      -1,
    );
    setRows((current) => [
      ...current.slice(0, where + 1),
      item,
      ...current.slice(where + 1),
    ]);
    touch();
  };
  const addExtra = (name: string) => {
    if (!name || rows.length >= 18) return;
    const preset = commonWorks.find((x) => x.name === name);
    setRows([...rows, work(name, preset?.unit ?? 'sqft')]);
    touch();
  };
  const refreshPackageSpecifications = () => {
    if (!selectedPackage) return;
    try {
      setSections(
        refreshQuotationPackageSections(
          sections,
          selectedPackage.specSections.map((s) => ({
            ...s,
            unit: s.unit ?? 'none',
            pricingTreatment: s.pricingTreatment ?? 'included',
            allowanceValue: s.allowanceValue ?? '',
          })),
        ),
      );
      setPackageFloorHeight(
        readPackageFloorHeight(selectedPackage.specSections),
      );
      setMaterialIds([]);
      touch();
      setMessage(
        'Latest package specifications loaded. Review the brands, grades and allowances, then save this quotation. Floor dimensions and agreed rates are unchanged.',
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to load package specifications.',
      );
    }
  };
  const steelSpecification = quotedSteelSpecification(sections);
  const updateMaterial = (index: number, patch: Partial<Material>) => {
    setDraftSections((curr) =>
      curr.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    );
  };
  const applyMaterials = () => {
    // Snapshot changed specifications on the quotation only; master package
    // definitions and prices remain intact.
    const changed = sections.filter((previous, i) => {
      const current = draftSections[i];
      return (
        current &&
        (current.brand !== previous.brand ||
          current.description !== previous.description ||
          current.grade !== previous.grade)
      );
    });
    setSections(draftSections.map((m) => ({ ...m })));
    if (changed.length)
      setMaterialIds((curr) =>
        curr.filter((id) => {
          const rate = activeRates.find((r) => r.id === id);
          return (
            !rate ||
            !changed.some((spec) =>
              spec.title.toLowerCase().includes(rate.category.toLowerCase()),
            )
          );
        }),
      );
    setDrawer(false);
    setDraftSections([]);
    setEditingMaterialIndex(null);
    touch();
  };
  const save = () => {
    if (pending) return;
    if (validationMessage) {
      setMessage(validationMessage);
      setSaved(false);
      return;
    }
    startTransition(async () => {
      try {
        if (phoneOffline() || phoneCopy || quoteNumber === 'Phone quotation') {
          try {
            // A queued explicit save owns this draft; a pending recovery timer
            // must not race it back into an unfinished state.
            draftSubmitting.current = true;
            await storeEstimate(
              revisionId,
              quoteNumber,
              savedVersion,
              savePayload,
            );
            setPhoneCopy(true);
            setSaved(false);
            setDirty(false);
            setMessage(
              'Saved on this phone. The official PDF is available after sync.',
            );
          } catch (error) {
            setMessage(
              error instanceof Error
                ? error.message
                : 'Could not save this quotation on your phone.',
            );
          }
          return;
        }
        const response = await fetch(
          '/dashboard/quotations/' + revisionId + '/sft-save',
          {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ version: savedVersion, input: savePayload }),
          },
        );
        const result: unknown = await response.json().catch(() => null);
        const data =
          result && typeof result === 'object'
            ? (result as {
                message?: string;
                id?: string;
                version?: number;
                reference?: string;
              })
            : null;
        if (!response.ok) {
          setSaved(false);
          const detail =
            data?.message ||
            'Save request failed (HTTP ' + response.status + ').';
          setMessage(
            detail + (data?.reference ? ' [' + data.reference + ']' : ''),
          );
          return;
        }
        if (!data?.id) {
          setSaved(false);
          setMessage('The server returned no saved quotation. Please retry.');
          return;
        }
        setMessage(data.message || 'Quotation saved successfully.');
        setSaved(true);
        setSavedVersion(data.version ?? savedVersion + 1);
        setDirty(false);
        setDrawer(false);
        router.refresh();
      } catch (error) {
        setSaved(false);
        const message =
          error instanceof Error && error.name === 'TypeError'
            ? 'Network error connecting to the quotation save endpoint.'
            : 'Could not process the quotation save response.';
        setMessage(message + ' Check your internet connection and try again.');
      }
    });
  };
  return (
    <div className="qs-workflow">
      <section className="qs-work-card qs-work-card-table">
        <div className="qs-work-heading">
          <div className="qs-work-heading-icon">▥</div>
          <div>
            <h3>Work details</h3>
            <p>
              Add floors and construction items with exact dimensions and rates.
            </p>
          </div>
          <span className="qs-work-unit-badge">
            SFT <span>· ft</span>
          </span>
        </div>
        <div
          className="qs-work-floor-tabs"
          role="group"
          aria-label="Construction floors"
        >
          {[1, 2, 3, 4].map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={floorCount === n}
              className={floorCount === n ? 'active' : ''}
              onClick={() => setFloors(n)}
            >
              {n === 1 ? 'G only' : 'G+' + (n - 1)}
            </button>
          ))}
          <button
            type="button"
            disabled={floorCount >= 8 || rows.length >= 18}
            onClick={() => setFloors(floorCount + 1)}
          >
            + Add floor
          </button>
        </div>
        <div className="qs-work-floor-splits">
          {levels.map((group) => (
            <div className="qs-work-split" key={group.level}>
              <div>
                <strong>
                  {group.isPenthouse
                    ? 'Penthouse (' + group.name + ')'
                    : group.name}
                </strong>
                <small>
                  {group.portions
                    .reduce((sum, r) => sum + measured(r), 0)
                    .toLocaleString('en-IN', {
                      maximumFractionDigits: 2,
                    })}{' '}
                  SFT ·{' '}
                  {group.isPenthouse
                    ? 'Penthouse construction at standard rate'
                    : 'Construction / parking priced separately'}
                </small>
              </div>
              <div className="qs-work-split-buttons">
                {group.level > 0 &&
                  group.portions.some(
                    (r) => floorZone(r.name) === 'construction',
                  ) && (
                    <label className="qs-work-floor-follow">
                      <input
                        type="checkbox"
                        aria-label={group.name + ' follow previous floor'}
                        checked={
                          group.portions.find(
                            (r) => floorZone(r.name) === 'construction',
                          )?.inheritFromPrevious !== false
                        }
                        onChange={(event) => {
                          if (event.target.checked)
                            restoreFollowing(group.level);
                          else {
                            setRows((current) =>
                              current.map((row) =>
                                row.kind === 'floor' &&
                                floorLevel(row.name) === group.level &&
                                floorZone(row.name) === 'construction'
                                  ? { ...row, inheritFromPrevious: false }
                                  : row,
                              ),
                            );
                            touch();
                          }
                        }}
                      />
                      Follow lower floor
                    </label>
                  )}
                {group.isPenthouse ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRows((current) =>
                        selectNormalFloor(current, group.level),
                      );
                      touch();
                    }}
                  >
                    ↩ Normal floor
                  </button>
                ) : (
                  <>
                    {!group.portions.some(
                      (r) => floorZone(r.name) === 'construction',
                    ) && (
                      <button
                        type="button"
                        disabled={rows.length >= 18}
                        onClick={() =>
                          addFloorZone(group.level, 'construction')
                        }
                      >
                        ＋ Construction
                      </button>
                    )}
                    {!group.portions.some(
                      (r) => floorZone(r.name) === 'parking',
                    ) && (
                      <button
                        type="button"
                        disabled={rows.length >= 18}
                        onClick={() => addFloorZone(group.level, 'parking')}
                      >
                        ＋ Parking
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => addFloorZone(group.level, 'penthouse')}
                    >
                      Make penthouse
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="qs-work-add">
          <label>
            RCC slab thickness (inches, from structural drawing)
            <input
              type="number"
              min="3"
              max="12"
              step="0.25"
              inputMode="decimal"
              aria-label="RCC slab thickness in inches"
              placeholder="Enter from approved structural design (e.g. 5)"
              value={slabThicknessIn}
              onChange={(event) => {
                setSlabThicknessIn(event.target.value);
                touch();
              }}
            />
          </label>
        </div>
        <div
          className="qs-work-table-scroll"
          role="region"
          aria-label="Work quantities and rates"
          tabIndex={0}
        >
          <table className="qs-work-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Work item</th>
                <th>Length (ft)</th>
                <th>Width (ft)</th>
                <th title="Floors: floor-to-floor (slab) height, used for the project BOQ. Not billed.">
                  Height (ft)
                </th>
                <th>Area / Qty</th>
                <th>Rate (₹)</th>
                <th>Amount (₹)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const u = r.unit ?? 'sqft';
                const qty = measured(r);
                const amount = qty * Number(r.ratePerSqft || 0);
                const piece = u === 'piece' || u === 'lumpsum';
                const lengthUsed = !piece;
                const widthUsed = u === 'sqft' || u === 'cubic_ft';
                // Floor rows record floor-to-floor (slab) height for the
                // project BOQ steel and masonry. It is never billed on SFT.
                const heightUsed =
                  u === 'wall_sqft' || u === 'cubic_ft' || r.kind === 'floor';
                return (
                  <tr key={r.kind + ':' + r.name + ':' + i}>
                    <td>
                      <span className="qs-work-index">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                    </td>
                    <td className="qs-work-name">
                      <input
                        aria-label={'Item ' + (i + 1) + ' name'}
                        value={r.name}
                        maxLength={90}
                        readOnly={r.kind === 'floor'}
                        onChange={(e) => updateRow(i, { name: e.target.value })}
                      />
                      {r.kind === 'additional' && (
                        <select
                          aria-label={'Unit for ' + r.name}
                          value={u}
                          onChange={(e) =>
                            updateRow(
                              i,
                              workUnitChange(r, e.target.value as Unit),
                            )
                          }
                        >
                          <option value="sqft">SFT</option>
                          <option value="wall_sqft">Wall SFT</option>
                          <option value="running_ft">Running ft</option>
                          <option value="cubic_ft">Cubic ft</option>
                          <option value="piece">Per piece</option>
                          <option value="lumpsum">Lump sum</option>
                        </select>
                      )}
                    </td>
                    {(
                      [
                        ['lengthFeet', lengthUsed],
                        ['widthFeet', widthUsed],
                        ['heightFeet', heightUsed],
                      ] as const
                    ).map(([field, used]) => (
                      <td key={field}>
                        <input
                          aria-label={r.name + ' ' + field}
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          max="9999.99"
                          step="0.01"
                          disabled={!used}
                          title={
                            field === 'heightFeet' && r.kind === 'floor'
                              ? 'Floor-to-floor (slab) height for the BOQ. Not billed.'
                              : undefined
                          }
                          placeholder={
                            !used
                              ? '—'
                              : field === 'heightFeet' && r.kind === 'floor'
                                ? 'Enter height'
                                : '0'
                          }
                          value={used ? (r[field] ?? '') : ''}
                          onChange={(e) =>
                            updateRow(i, { [field]: e.target.value })
                          }
                        />
                      </td>
                    ))}
                    <td>
                      {piece ? (
                        <input
                          type="number"
                          aria-label={r.name + ' quantity'}
                          inputMode="decimal"
                          min=".01"
                          max="9999.99"
                          step=".01"
                          value={u === 'lumpsum' ? '1' : (r.quantity ?? '')}
                          disabled={u === 'lumpsum'}
                          onChange={(e) =>
                            updateRow(i, { quantity: e.target.value })
                          }
                        />
                      ) : (
                        <strong className="qs-work-qty">
                          {qty > 0
                            ? Number(qty.toFixed(2)).toLocaleString('en-IN')
                            : '—'}
                        </strong>
                      )}
                      <small className="qs-work-unit">{labelUnit(u)}</small>
                    </td>
                    <td>
                      <input
                        type="number"
                        aria-label={r.name + ' rate'}
                        inputMode="decimal"
                        min="0"
                        max="999999.99"
                        step=".01"
                        placeholder="₹/unit"
                        value={r.ratePerSqft}
                        onChange={(e) =>
                          updateRow(i, { ratePerSqft: e.target.value })
                        }
                      />
                    </td>
                    <td className="qs-work-amount">
                      {amount > 0 ? fmt(amount) : '—'}
                    </td>
                    <td>
                      {(r.kind === 'additional' ||
                        (r.kind === 'floor' &&
                          (floorZone(r.name) !== 'construction' ||
                            floors.filter(
                              (f) => floorLevel(f.name) === floorLevel(r.name),
                            ).length > 1))) && (
                        <button
                          type="button"
                          className="qs-work-remove"
                          aria-label={'Remove ' + r.name}
                          onClick={() => {
                            setRows((old) => old.filter((_, j) => j !== i));
                            touch();
                          }}
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="qs-work-add">
          <label>
            <span className="qs-work-plus">＋</span>
            <span>Add work item</span>
            <select
              aria-label="Add construction work item"
              value=""
              disabled={rows.length >= 18}
              onChange={(e) => addExtra(e.target.value)}
            >
              <option value="">Choose item…</option>
              {commonWorks.map((item) => (
                <option value={item.name} key={item.name}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <small>
            Shelves &amp; Sajjas, compound wall, staircase, portico and more
          </small>
        </div>
      </section>

      <section className="qs-work-card">
        <div className="qs-work-heading">
          <div className="qs-work-heading-icon">◇</div>
          <div>
            <h3>Material brands</h3>
            <p>Edit every package specification for this quotation only.</p>
          </div>
          <button
            type="button"
            className="qs-work-edit"
            onClick={() => openMaterials()}
          >
            ✎ Edit all materials
          </button>
        </div>
        {selectedPackage && (
          <button
            type="button"
            className="qs-work-edit"
            onClick={refreshPackageSpecifications}
          >
            Load latest package specifications
          </button>
        )}
        <p className="qs-work-alert">
          Steel: {steelSpecification?.brand || 'Select brand'} ·{' '}
          {steelSpecification?.grade || 'Select grade'}. Steel brand and grade
          carry into the BOQ automatically after saving.
        </p>
        <div className="qs-work-material-grid">
          {sections
            .map((s, index) => ({ s, index }))
            .filter(
              ({ s }) =>
                s.title !== 'Package scope & inclusions' &&
                s.title !== FLOOR_RATE_TITLE,
            )
            .map(({ s, index }) => (
              <button
                type="button"
                key={s.title + ':' + index}
                className="qs-work-material"
                onClick={() => openMaterials(index)}
              >
                <span className="qs-work-material-icon">▣</span>
                <span>
                  <strong>{s.title}</strong>
                  <small>
                    {[s.brand, s.grade].filter(Boolean).join(' · ') ||
                      s.description ||
                      'As per package'}
                  </small>
                  <em>Quote-only editable</em>
                </span>
                <span className="qs-work-chevron">⌄</span>
              </button>
            ))}
          <button
            type="button"
            className="qs-work-material-add"
            onClick={() => openMaterials()}
          >
            ＋ Add / Edit more materials
          </button>
        </div>
        {stale.length > 0 && (
          <p className="qs-work-alert">
            Some previous company-rate choices are inactive. Update affected
            material specifications before saving.
          </p>
        )}
      </section>

      <section
        className="qs-work-card qs-work-preview-card"
        aria-label="Quotation PDF actions"
      >
        <div className="qs-work-heading">
          <div className="qs-work-heading-icon">▤</div>
          <div>
            <h3>Quotation PDF</h3>
            <p>
              {canSharePdf
                ? 'View, download or send the saved PDF directly through WhatsApp.'
                : 'View or download the saved quotation PDF.'}
            </p>
          </div>
        </div>
        {estimate && !validationMessage && (
          <DraftPdf
            title="Construction quotation"
            rows={() => [
              ['Quotation', quoteNumber],
              ['Package', selectedPackage?.name || 'Custom'],
              ...estimate.rows.map((r): [string, string] => [
                r.name,
                r.areaSqft +
                  ' ' +
                  (r.unit ?? 'sqft') +
                  ' × ₹' +
                  r.ratePerSqft +
                  ' = ₹' +
                  r.amount,
              ]),
              ['Built-up area', estimate.totalAreaSqft + ' sqft'],
              ['Estimated total', '₹' + estimate.total],
              ...sections
                .filter(
                  (s) =>
                    s.title !== FLOOR_RATE_TITLE &&
                    (s.brand || s.grade || s.description),
                )
                .map((s): [string, string] => [
                  s.title,
                  [s.brand, s.grade, s.description].filter(Boolean).join(' · '),
                ]),
            ]}
          />
        )}
        {phoneCopy || quoteNumber === 'Phone quotation' ? (
          <p>Official PDF available after sync.</p>
        ) : (
          <QuotationPdfControls
            revisionId={revisionId}
            version={version}
            quoteNumber={quoteNumber}
            dirty={unsaved}
            canShare={canSharePdf}
          />
        )}
      </section>

      <div
        className="qs-work-summary"
        aria-label="Construction quotation total"
      >
        <div className="qs-work-summary-info">
          <small>
            Total estimate · {floorCount} floors ·{' '}
            {area.toLocaleString('en-IN', { maximumFractionDigits: 2 })} SFT
          </small>
          <strong>
            {displayedTotal > 0 ? fmt(displayedTotal) : 'Enter dimensions'}
          </strong>
        </div>
        <button
          data-studio-save="quote"
          type="button"
          className={
            'qs-work-summary-save' + (saved && !unsaved ? ' is-saved' : '')
          }
          onClick={save}
          disabled={pending || (saved && !unsaved)}
        >
          {pending
            ? 'Saving…'
            : saved && !unsaved
              ? '✓ Saved'
              : '▣ Save quotation →'}
        </button>
        {message && (
          <p className="qs-work-save-message" role="status">
            {message}
          </p>
        )}
        {saved && (
          <p className="qs-work-save-message">
            Saved. Your PDF preview is ready to open.
          </p>
        )}
      </div>

      {drawer && (
        <div
          className="qs-work-drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) cancelMaterials();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Edit quotation materials"
            className="qs-work-drawer"
          >
            <div className="qs-work-drawer-head">
              <div>
                <h3>
                  {editingMaterialIndex === null
                    ? 'Edit all material specifications'
                    : 'Edit ' +
                      (draftSections[editingMaterialIndex]?.title ??
                        'material specification')}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close materials editor"
                onClick={cancelMaterials}
              >
                ✕
              </button>
            </div>
            <div className="qs-work-drawer-scroll">
              {draftSections
                .map((s, i) => ({ s, i }))
                .filter(
                  ({ i }) =>
                    editingMaterialIndex === null || editingMaterialIndex === i,
                )
                .map(({ s, i }) => (
                  <details
                    key={i}
                    className="qs-work-spec-entry"
                    open={editingMaterialIndex === i}
                  >
                    <summary>
                      {s.title}
                      <span>⌄</span>
                    </summary>
                    <div>
                      <label>
                        Specification name
                        <input
                          maxLength={90}
                          value={s.title}
                          onChange={(e) =>
                            updateMaterial(i, { title: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        {/\b(steel|tmt|reinforcement)\b/i.test(s.title)
                          ? 'Steel brand'
                          : 'Brand / manufacturer'}
                        <input
                          maxLength={120}
                          value={s.brand ?? ''}
                          list={'qs-material-options-' + i}
                          onChange={(e) =>
                            updateMaterial(i, { brand: e.target.value })
                          }
                        />
                      </label>
                      <datalist id={'qs-material-options-' + i}>
                        {[
                          ...new Set(
                            activeRates
                              .filter(
                                (rate) =>
                                  rate.category
                                    .toLowerCase()
                                    .includes(s.title.toLowerCase()) ||
                                  s.title
                                    .toLowerCase()
                                    .includes(rate.category.toLowerCase()),
                              )
                              .map((rate) => rate.name),
                          ),
                        ].map((v) => (
                          <option key={v} value={v} />
                        ))}
                      </datalist>
                      <label>
                        {/\b(steel|tmt|reinforcement)\b/i.test(s.title)
                          ? 'Steel grade'
                          : 'Grade / model'}
                        <input
                          maxLength={120}
                          value={s.grade ?? ''}
                          list={
                            /\b(steel|tmt|reinforcement)\b/i.test(s.title)
                              ? 'quote-steel-grades-' + i
                              : undefined
                          }
                          onChange={(e) =>
                            updateMaterial(i, { grade: e.target.value })
                          }
                        />
                        {/\b(steel|tmt|reinforcement)\b/i.test(s.title) && (
                          <datalist id={'quote-steel-grades-' + i}>
                            {STEEL_GRADES.map((grade) => (
                              <option key={grade} value={grade} />
                            ))}
                          </datalist>
                        )}
                      </label>
                      <label>
                        Pricing treatment
                        <select
                          aria-label={s.title + ' pricing treatment'}
                          value={
                            s.pricingTreatment ??
                            (Number(
                              s.allowanceValue || s.allowancePerSqft || 0,
                            ) > 0
                              ? 'allowance'
                              : 'included')
                          }
                          onChange={(event) =>
                            updateMaterial(i, {
                              pricingTreatment: event.target
                                .value as NonNullable<
                                Material['pricingTreatment']
                              >,
                            })
                          }
                        >
                          <option value="included">
                            Included (no separate allowance)
                          </option>
                          <option value="allowance">
                            Included up to a price limit
                          </option>
                          <option value="extra">
                            Extra / separately chargeable
                          </option>
                          <option value="excluded">Excluded</option>
                        </select>
                      </label>
                      <label>
                        Allowance unit
                        <select
                          aria-label={s.title + ' allowance unit'}
                          value={
                            s.unit && s.unit !== 'none'
                              ? s.unit
                              : suggestedAllowanceUnit(s.title)
                          }
                          onChange={(event) =>
                            updateMaterial(i, {
                              unit: event.target.value as SectionUnit,
                            })
                          }
                        >
                          <option value="sqft">₹ per sq ft</option>
                          <option value="running_ft">₹ per running ft</option>
                          <option value="door">₹ per door</option>
                          <option value="bathroom">₹ per bathroom</option>
                          <option value="piece">₹ per piece</option>
                          <option value="point">₹ per point</option>
                          <option value="kg">₹ per kg</option>
                          <option value="tonne">₹ per tonne</option>
                          <option value="bag">₹ per bag</option>
                          <option value="cubic_meter">₹ per m³</option>
                          <option value="meter">₹ per metre</option>
                          <option value="bhk">₹ per BHK</option>
                          <option value="lumpsum">₹ lump sum</option>
                        </select>
                      </label>
                      <label>
                        Price limit (₹ / selected unit)
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max="99999999.99"
                          step="0.01"
                          aria-label={s.title + ' price limit'}
                          placeholder="Leave blank when no price is agreed"
                          value={
                            s.allowanceValue ??
                            allowanceAmount(s.allowancePerSqft)
                          }
                          onChange={(event) => {
                            const value = event.target.value;
                            updateMaterial(i, {
                              allowanceValue: value,
                              unit:
                                s.unit && s.unit !== 'none'
                                  ? s.unit
                                  : suggestedAllowanceUnit(s.title),
                              allowancePerSqft: '',
                              ...(Number(value) > 0 &&
                              (!s.pricingTreatment ||
                                s.pricingTreatment === 'included')
                                ? { pricingTreatment: 'allowance' as const }
                                : {}),
                            });
                          }}
                        />
                      </label>
                      {s.allowancePerSqft &&
                        !allowanceAmount(s.allowancePerSqft) && (
                          <small>
                            Earlier allowance text: {s.allowancePerSqft}. Enter
                            a numeric limit above for BOQ pricing.
                          </small>
                        )}
                      <label className="qs-work-spec-wide">
                        Description / included materials
                        <textarea
                          rows={3}
                          maxLength={1100}
                          value={s.description}
                          onChange={(e) =>
                            updateMaterial(i, { description: e.target.value })
                          }
                        />
                      </label>
                    </div>
                  </details>
                ))}
              {editingMaterialIndex === null && draftSections.length < 32 && (
                <button
                  type="button"
                  className="qs-work-add-material"
                  onClick={() => {
                    setDraftSections((prev) => [
                      ...prev,
                      {
                        title: 'New material',
                        description: '',
                        brand: '',
                        grade: '',
                        allowancePerSqft: '',
                      },
                    ]);
                  }}
                >
                  ＋ Add another material / specification
                </button>
              )}
            </div>
            <div className="qs-work-drawer-actions">
              <button type="button" onClick={cancelMaterials}>
                Cancel
              </button>
              <button type="button" onClick={applyMaterials}>
                Apply to this quotation
              </button>
            </div>
            <p className="qs-work-drawer-footer">
              Tap Save quotation to persist changes.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
