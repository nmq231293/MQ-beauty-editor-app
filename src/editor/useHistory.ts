import { useCallback, useReducer } from 'react';
import { editsEqual, NEUTRAL_EDIT, type EditState } from './editState';

const MAX_HISTORY = 200;

interface State {
  past: EditState[];
  /** Last committed state (top of the undo stack). */
  committed: EditState;
  /** What is shown; differs from `committed` while a slider is being dragged. */
  present: EditState;
  future: EditState[];
}

type Action =
  | { type: 'preview'; edit: EditState }
  | { type: 'commit'; edit?: EditState }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; edit: EditState };

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'preview':
      return { ...s, present: a.edit };
    case 'commit': {
      const next = a.edit ?? s.present;
      if (editsEqual(next, s.committed)) return { ...s, present: s.committed };
      const past = [...s.past, s.committed].slice(-MAX_HISTORY);
      return { past, committed: next, present: next, future: [] };
    }
    case 'undo': {
      if (!s.past.length) return s;
      const prev = s.past[s.past.length - 1];
      return { past: s.past.slice(0, -1), committed: prev, present: prev, future: [s.committed, ...s.future] };
    }
    case 'redo': {
      if (!s.future.length) return s;
      const [next, ...rest] = s.future;
      return { past: [...s.past, s.committed], committed: next, present: next, future: rest };
    }
    case 'reset':
      return { past: [], committed: a.edit, present: a.edit, future: [] };
  }
}

/** Undo/redo over edit states. `preview` updates live; `commit` creates one undo step. */
export function useHistory() {
  const [s, dispatch] = useReducer(reducer, {
    past: [],
    committed: NEUTRAL_EDIT,
    present: NEUTRAL_EDIT,
    future: [],
  });

  return {
    edit: s.present,
    committed: s.committed,
    canUndo: s.past.length > 0,
    canRedo: s.future.length > 0,
    steps: s.past.length,
    preview: useCallback((edit: EditState) => dispatch({ type: 'preview', edit }), []),
    commit: useCallback((edit?: EditState) => dispatch({ type: 'commit', edit }), []),
    undo: useCallback(() => dispatch({ type: 'undo' }), []),
    redo: useCallback(() => dispatch({ type: 'redo' }), []),
    reset: useCallback((edit: EditState = NEUTRAL_EDIT) => dispatch({ type: 'reset', edit }), []),
  };
}
