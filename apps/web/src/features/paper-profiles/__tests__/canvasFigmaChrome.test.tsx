// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../../../i18n/index.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import {
  gripStyle,
  RESIZE_GRIPS,
  resizeGripStyle,
  ROTATE_GRIP_CORNER,
  scaledResizeGripStyle,
  scaledRotateGripStyle,
} from '../model/gesture.js';
import type { DynamicField } from '../model/types.js';
import { CanvasSelectionBar } from '../studio/CanvasSelectionBar.js';
import { StudioRail } from '../studio/StudioRail.js';

const BASE_FIELD: DynamicField = {
  id: 'fld-1',
  key: 'patient_name',
  label: 'Patient name',
  defaultValue: 'Somchai',
  type: 'text',
  xMm: 10,
  yMm: 12,
  fontSize: 12,
  bold: false,
  color: '#111827',
  align: 'left',
};

let mounted: { root: Root; container: HTMLDivElement } | null = null;

afterEach(() => {
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => root.unmount());
  container.remove();
  mounted = null;
});

function mount(node: JSX.Element): HTMLDivElement {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mounted = { root, container };
  act(() => { root.render(node); });
  return container;
}

describe('scaledResizeGripStyle and scaledRotateGripStyle', () => {
  it('preserves legacy 12px/6px geometry when zoom is omitted', () => {
    for (const grip of RESIZE_GRIPS) {
      expect(scaledResizeGripStyle(grip)).toEqual(resizeGripStyle(grip));
    }
    expect(scaledRotateGripStyle(ROTATE_GRIP_CORNER)).toEqual(gripStyle(ROTATE_GRIP_CORNER));
  });

  it('keeps rendered screen size constant across zoom levels', () => {
    for (const zoom of [0.5, 1, 3.2]) {
      const corner = scaledResizeGripStyle('nw', zoom);
      const edgeH = scaledResizeGripStyle('n', zoom);
      const edgeV = scaledResizeGripStyle('e', zoom);
      const rotate = scaledRotateGripStyle(ROTATE_GRIP_CORNER, zoom);

      expect(corner.width * zoom).toBeCloseTo(9, 5);
      expect(corner.height * zoom).toBeCloseTo(9, 5);
      expect(edgeH.width * zoom).toBeCloseTo(15, 5);
      expect(edgeH.height * zoom).toBeCloseTo(6, 5);
      expect(edgeV.width * zoom).toBeCloseTo(6, 5);
      expect(edgeV.height * zoom).toBeCloseTo(15, 5);
      expect(rotate.width * zoom).toBeCloseTo(14, 5);
      expect(rotate.height * zoom).toBeCloseTo(14, 5);
    }
  });
});

describe('CanvasSelectionBar', () => {
  function editorFor(selectedField: DynamicField | null, selectedFieldIds: string[]) {
    return {
      selectedField,
      selectedFieldIds,
      updateField: vi.fn(),
      duplicateField: vi.fn(),
      toggleLock: vi.fn(),
      deleteField: vi.fn(),
    } as unknown as PaperProfileEditor;
  }

  it('renders nothing when 0 or multiple fields are selected', () => {
    const c0 = mount(<CanvasSelectionBar editor={editorFor(null, [])} t={(k) => k} />);
    expect(c0.querySelector('.pp-studio__selection-bar')).toBeNull();

    const c2 = mount(<CanvasSelectionBar editor={editorFor(BASE_FIELD, ['fld-1', 'fld-2'])} t={(k) => k} />);
    expect(c2.querySelector('.pp-studio__selection-bar')).toBeNull();
  });

  it('renders role="group" quick actions (not role="toolbar") when 1 field is selected', () => {
    const editor = editorFor(BASE_FIELD, ['fld-1']);
    const container = mount(<CanvasSelectionBar editor={editor} t={(k) => k} />);
    const bar = container.querySelector('.pp-studio__selection-bar');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('role')).toBe('group');
    expect(container.querySelectorAll('[role="toolbar"]')).toHaveLength(0);

    const incBtn = container.querySelector<HTMLButtonElement>('button[aria-label="studio.selectionBar.increaseFont"]');
    expect(incBtn).not.toBeNull();
    act(() => { incBtn?.click(); });
    expect(editor.updateField).toHaveBeenCalledWith('fld-1', { fontSize: 13 });
  });
});

describe('StudioRail Elements quick-insert palette', () => {
  it('renders all 7 element insert tiles and invokes onAddTyped', () => {
    const onAddTyped = vi.fn();
    const container = mount(
      <LocaleProvider>
        <StudioRail
          layers={[{ id: 'fld-1', name: 'Patient name', type: 'text', selected: true }]}
          onSelect={vi.fn()}
          onAdd={vi.fn()}
          onAddTyped={onAddTyped}
          width={172}
          onWidthChange={vi.fn()}
          onClose={vi.fn()}
        />
      </LocaleProvider>,
    );

    const elementButtons = container.querySelectorAll<HTMLButtonElement>('.pp-studio__element-btn');
    expect(elementButtons).toHaveLength(7);

    const barcodeBtn = container.querySelector<HTMLButtonElement>('[data-element-type="barcode"]');
    expect(barcodeBtn).not.toBeNull();
    act(() => { barcodeBtn?.click(); });
    expect(onAddTyped).toHaveBeenCalledWith('barcode');
  });
});
