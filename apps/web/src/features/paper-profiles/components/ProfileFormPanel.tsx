import { useEffect, useRef } from 'react';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfilePersistence } from '../hooks/usePaperProfilePersistence.js';
import type { PaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import type { SectionKey } from '../state/editorState.js';
import type { PaperProfile } from '../model/types.js';
import { BasicInfoSection } from './BasicInfoSection.js';
import { CalibrationSection } from './CalibrationSection.js';
import { DimensionsSection } from './DimensionsSection.js';
import { DynamicFieldsSection } from './DynamicFieldsSection.js';
import { MarginsSection } from './MarginsSection.js';
import { PaperProfileCommandBar } from './PaperProfileCommandBar.js';
import { focusSaveTarget, sectionForSaveTarget } from './saveValidationFocus.js';
import type { Translate } from './types.js';

export function ProfileFormPanel({ editor, persistence, popups, t, onNotice, onSaved, onCancel, profiles }: {
  editor: PaperProfileEditor;
  persistence: PaperProfilePersistence;
  popups: PaperProfilePopups;
  t: Translate;
  onNotice: (message: string) => void;
  onSaved: () => void;
  onCancel: () => void;
  profiles: PaperProfile[];
}) {
  const basicInfo = useRef<HTMLDivElement>(null);
  const dimensions = useRef<HTMLDivElement>(null);
  const margins = useRef<HTMLDivElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const calibration = useRef<HTMLDivElement>(null);
  const refs = { basicInfo, dimensions, margins, fields };
  const scrollTo = (section: SectionKey) => {
    if (!editor.state.sectionsOpen[section]) editor.setSection(section, true);
    refs[section].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const saveValidation = persistence.saveValidation;
  const attempt = saveValidation?.attempt;
  const setSection = editor.setSection;
  const sectionsOpen = editor.state.sectionsOpen;
  useEffect(() => {
    const target = saveValidation?.firstTarget;
    if (!target) return;
    // A collapsed section renders no controls: open it, then wait two frames
    // (one to mount, one to lay out) before focusing, so the scroll target is
    // measured against the real layout.
    const section = sectionForSaveTarget(target);
    if (!sectionsOpen[section]) setSection(section, true);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => { focusSaveTarget(target); });
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
    // Only a new failed save should move focus: `attempt` changes per failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const fieldErrors = saveValidation?.fieldMessages;
  return (
    <div className="pp-form-panel">
      <PaperProfileCommandBar editor={editor} persistence={persistence} popups={popups} t={t}
        scrollTo={scrollTo} onSaved={onSaved} onCancel={onCancel} />
      <div className="pp-form-scroll">
        <BasicInfoSection editor={editor} t={t} anchorRef={basicInfo} fieldErrors={fieldErrors} />
        <DimensionsSection editor={editor} t={t} anchorRef={dimensions} fieldErrors={fieldErrors} />
        <MarginsSection editor={editor} t={t} anchorRef={margins} fieldErrors={fieldErrors} />
        <CalibrationSection profiles={profiles} defaultProfileId={editor.state.editingProfileId}
          anchorRef={calibration} defaultOpen={false} t={t} />
        <DynamicFieldsSection editor={editor} t={t} anchorRef={fields} onNotice={onNotice} />
      </div>
    </div>
  );
}
