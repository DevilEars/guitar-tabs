/**
 * Adapter from the documented tab-engine HTTP score contract
 * (`tab-engine/score@0.1`, schema/score.schema.json in DevilEars/tab-engine)
 * to this package's Score model used by renderScore / MIDI / MusicXML.
 *
 * Types are written against that JSON contract. This file is not a copy of
 * tab-engine source.
 */

import type { Duration, DurationType, Pitch, Score, ScoreNote, TabNote } from './types';

export const TAB_ENGINE_SCORE_SCHEMA = 'tab-engine/score@0.1' as const;

export type ScoreDocumentPitch = {
  midi: number;
  step: string;
  alter: number;
  octave: number;
};

export type ScoreDocumentNoteValue = {
  type: 'w' | 'h' | 'q' | '8' | '16' | '32';
  dots: 0 | 1 | 2;
};

export type ScoreDocumentNote = {
  id: string;
  string: number;
  fret: number | null;
  pitch: ScoreDocumentPitch | null;
  techniques: unknown[];
  tie?: 'start' | 'stop' | 'both';
};

export type ScoreDocumentEvent = {
  id: string;
  onset: number;
  duration: number;
  noteValue?: ScoreDocumentNoteValue;
  notes: ScoreDocumentNote[];
};

export type ScoreDocumentBar = {
  index: number;
  start: number;
  duration: number;
  time: { beats: number; beatType: number };
  events: ScoreDocumentEvent[];
};

export type ScoreDocumentDiagnostic = {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  span?: { line: number; column: number; length: number };
};

export type ScoreDocument = {
  schema: typeof TAB_ENGINE_SCORE_SCHEMA;
  divisions: number;
  instrument: {
    kind: string;
    tuning: ScoreDocumentPitch[];
    capo: number;
    tuningSource: string;
  };
  tempo?: { at: number; bpm: number }[];
  bars: ScoreDocumentBar[];
  diagnostics: ScoreDocumentDiagnostic[];
  meta?: { title?: string; artist?: string };
};

const DURATION_TYPES: DurationType[] = ['w', 'h', 'q', '8', '16'];
const QUARTERS: Record<DurationType, number> = { w: 4, h: 2, q: 1, '8': 0.5, '16': 0.25 };

/** Written duration for a Score note, from noteValue when it fits, otherwise ticks. */
export function durationFromDocument(ticks: number, divisions: number, noteValue?: ScoreDocumentNoteValue): Duration {
  if (noteValue && (DURATION_TYPES as string[]).includes(noteValue.type) && (noteValue.dots === 0 || noteValue.dots === 1)) {
    return { type: noteValue.type as DurationType, dots: noteValue.dots };
  }
  const quarters = divisions > 0 ? ticks / divisions : 0.5;
  let best: Duration = { type: '8', dots: 0 };
  let bestErr = Infinity;
  for (const type of DURATION_TYPES) {
    for (const dots of [0, 1] as const) {
      const err = Math.abs(QUARTERS[type] * (dots ? 1.5 : 1) - quarters);
      if (err < bestErr) {
        bestErr = err;
        best = { type, dots };
      }
    }
  }
  return best;
}

export function pitchFromDocument(p: ScoreDocumentPitch): Pitch {
  const acc = p.alter === 1 ? '#' : p.alter === -1 ? 'b' : '';
  return { midi: p.midi, step: p.step, alter: p.alter, octave: p.octave, name: `${p.step}${acc}${p.octave}` };
}

export function isScoreDocument(value: unknown): value is ScoreDocument {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const d = value as Partial<ScoreDocument>;
  return d.schema === TAB_ENGINE_SCORE_SCHEMA
    && typeof d.divisions === 'number'
    && d.instrument !== undefined
    && Array.isArray(d.instrument.tuning)
    && Array.isArray(d.bars);
}

export function tuningFromScoreDocument(doc: ScoreDocument): number[] {
  return doc.instrument.tuning.map((p) => p.midi);
}

export interface ScoreDocumentToScoreOptions {
  /** Overrides the document tempo (editor tempo). */
  tempo?: number;
}

/** Map a tab-engine ScoreDocument onto the Score that renderScore and exporters expect. */
export function scoreDocumentToScore(doc: ScoreDocument, opts: ScoreDocumentToScoreOptions = {}): Score {
  const time = doc.bars[0]?.time ?? { beats: 4, beatType: 4 };
  const tempo = opts.tempo ?? doc.tempo?.[0]?.bpm ?? 100;
  const measures = doc.bars.map((bar) => {
    const notes: ScoreNote[] = bar.events.map((ev) => {
      const sounding = ev.notes
        .filter((n) => n.pitch)
        .sort((a, b) => (a.pitch?.midi ?? 0) - (b.pitch?.midi ?? 0));
      const pitches = sounding.map((n) => pitchFromDocument(n.pitch as ScoreDocumentPitch));
      const positions: (TabNote | undefined)[] = sounding.map((n) => ({
        string: n.string,
        fret: n.fret ?? 0,
      }));
      return {
        pitches,
        duration: durationFromDocument(ev.duration, doc.divisions, ev.noteValue),
        ...(pitches.length ? { positions } : {}),
      };
    });
    return { notes };
  });
  return { measures, time, tempo };
}
