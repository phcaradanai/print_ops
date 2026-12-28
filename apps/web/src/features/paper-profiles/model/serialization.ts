import type { DynamicField, PaperForm, PaperProfile } from './types.js';

/**
 * The body a save sends: the paper form, the resolved code and the editor's
 * fields exactly as edited.
 *
 * Built here rather than inline in the persistence hook so the payload contract is
 * a pure function a unit test can hold: every field property the API stores -
 * including a field's own quarter turn - has to travel with the save, not just
 * live in the editor's state.
 */
export function buildPaperProfileSavePayload(
  form: PaperForm,
  fields: DynamicField[],
  code: string = form.code,
): PaperForm & { fields: DynamicField[] } {
  return { ...form, code, fields };
}

export interface PaperProfileExport {
  version: '1.0';
  type: 'paper_profile_export';
  exportedAt: string;
  profiles: Array<
    Pick<
      PaperProfile,
      | 'code'
      | 'name'
      | 'widthMm'
      | 'heightMm'
       | 'gapMm'
      | 'marginTopMm'
      | 'marginRightMm'
      | 'marginBottomMm'
      | 'marginLeftMm'
      | 'dpi'
      | 'orientation'
      | 'unit'
      | 'rotation'
      | 'flipHorizontal'
      | 'flipVertical'
      | 'outputPolicy'
      | 'layout'
      | 'repeatGroups'
      | 'fields'
    >
  >;
}

export function serializeProfiles(
  profiles: PaperProfile[],
  exportedAt = new Date().toISOString(),
): PaperProfileExport {
  return {
    version: '1.0',
    type: 'paper_profile_export',
    exportedAt,
    profiles: profiles.map((profile) => ({
      code: profile.code,
      name: profile.name,
      widthMm: profile.widthMm,
      ...(profile.gapMm !== undefined ? { gapMm: profile.gapMm } : {}),
      heightMm: profile.heightMm,
      marginTopMm: profile.marginTopMm,
      marginRightMm: profile.marginRightMm,
      marginBottomMm: profile.marginBottomMm,
      marginLeftMm: profile.marginLeftMm,
      dpi: profile.dpi,
      orientation: profile.orientation,
      unit: profile.unit,
      ...(profile.rotation !== undefined ? { rotation: profile.rotation } : {}),
      ...(profile.flipHorizontal !== undefined ? { flipHorizontal: profile.flipHorizontal } : {}),
      ...(profile.flipVertical !== undefined ? { flipVertical: profile.flipVertical } : {}),
      ...(profile.outputPolicy !== undefined ? { outputPolicy: profile.outputPolicy } : {}),
      ...(profile.layout ? { layout: { ...profile.layout } } : {}),
      ...(profile.repeatGroups && profile.repeatGroups.length > 0
        ? { repeatGroups: profile.repeatGroups.map((group) => ({ ...group })) }
        : {}),
      fields: profile.fields ?? [],
    })),
  };
}

export function stringifyProfiles(profiles: PaperProfile[], exportedAt?: string): string {
  return JSON.stringify(serializeProfiles(profiles, exportedAt), null, 2);
}
