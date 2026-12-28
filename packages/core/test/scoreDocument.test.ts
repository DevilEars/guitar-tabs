import { describe, expect, it } from 'vitest';
import {
  durationFromDocument,
  isScoreDocument,
  pitchFromDocument,
  scoreDocumentToScore,
  tuningFromScoreDocument,
  type ScoreDocument,
} from '../src';
import fixture from './fixtures/parse-open-e-035.json';

/** Real POST /v1/parse body (tab-engine 012f1e2) for e|-0-3-5-| plus five muted-empty strings. */
const parseBody = fixture as { tab: string; score: ScoreDocument; diagnostics: unknown[] };

const renderedNotesFromApiScore = (doc: ScoreDocument) =>
  doc.bars.flatMap((bar) =>
    bar.events.map((ev) => {
      const sounding = ev.notes
        .filter((n) => n.pitch)
        .sort((a, b) => (a.pitch?.midi ?? 0) - (b.pitch?.midi ?? 0));
      return {
        midis: sounding.map((n) => n.pitch!.midi),
        names: sounding.map((n) => pitchFromDocument(n.pitch!).name),
        duration: ev.noteValue
          ? durationFromDocument(ev.duration, doc.divisions, ev.noteValue)
          : durationFromDocument(ev.duration, doc.divisions),
        positions: sounding.map((n) => ({ string: n.string, fret: n.fret ?? 0 })),
      };
    }),
  );

describe('scoreDocumentToScore (tab-engine /v1/parse contract)', () => {
  it('accepts the captured /v1/parse fixture', () => {
    expect(parseBody.tab).toContain('e|-0-3-5-|');
    expect(isScoreDocument(parseBody.score)).toBe(true);
    expect(parseBody.score.schema).toBe('tab-engine/score@0.1');
  });

  it('renders the same notes as the API score (open e, frets 0-3-5)', () => {
    const doc = parseBody.score;
    const score = scoreDocumentToScore(doc);
    const actual = score.measures.flatMap((m) =>
      m.notes.map((n) => ({
        midis: n.pitches.map((p) => p.midi),
        names: n.pitches.map((p) => p.name),
        duration: n.duration,
        positions: n.positions?.map((p) => (p ? { string: p.string, fret: p.fret } : p)),
      })),
    );

    expect(actual).toEqual(renderedNotesFromApiScore(doc));
    expect(actual).toEqual([
      { midis: [64], names: ['E4'], duration: { type: '8', dots: 0 }, positions: [{ string: 1, fret: 0 }] },
      { midis: [67], names: ['G4'], duration: { type: '8', dots: 0 }, positions: [{ string: 1, fret: 3 }] },
      { midis: [69], names: ['A4'], duration: { type: '8', dots: 0 }, positions: [{ string: 1, fret: 5 }] },
    ]);
    expect(score.time).toEqual({ beats: 4, beatType: 4 });
    expect(score.tempo).toBe(100);
    expect(tuningFromScoreDocument(doc)).toEqual([64, 59, 55, 50, 45, 40]);
  });

  it('applies an editor tempo override', () => {
    expect(scoreDocumentToScore(parseBody.score, { tempo: 140 }).tempo).toBe(140);
  });

  it('derives a duration from ticks when noteValue is missing or is 32nd', () => {
    expect(durationFromDocument(480, 480)).toEqual({ type: 'q', dots: 0 });
    expect(durationFromDocument(720, 480)).toEqual({ type: 'q', dots: 1 });
    expect(durationFromDocument(120, 480, { type: '32', dots: 0 })).toEqual({ type: '16', dots: 0 });
  });
});
