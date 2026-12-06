/**
 * Optional client for a local tab-engine HTTP API.
 * Active only when EXPO_PUBLIC_TAB_ENGINE_URL is set (dev). The GitHub Pages
 * build leaves it unset, so the app keeps using the built-in parser.
 */
import {
  isScoreDocument,
  scoreDocumentToScore,
  tuningFromScoreDocument,
  type Score,
  type ScoreDocumentDiagnostic,
} from '@guitar-tabs/core';

export const TAB_ENGINE_URL = (process.env.EXPO_PUBLIC_TAB_ENGINE_URL ?? '').replace(/\/+$/, '');
export const tabEngineEnabled = (): boolean => TAB_ENGINE_URL.length > 0;

/** Request timeout for parse and MusicXML. */
export const TAB_ENGINE_TIMEOUT_MS = 5000;

export type TabEngineDiagnostic = ScoreDocumentDiagnostic;

export type TabEngineParseOk = {
  kind: 'ok';
  score: Score;
  tuning: number[];
  diagnostics: TabEngineDiagnostic[];
};

export type TabEngineFailure = {
  kind: 'error' | 'network';
  error: string;
  diagnostics: TabEngineDiagnostic[];
};

export type TabEngineParseResult = TabEngineParseOk | TabEngineFailure;

const diagnosticsOf = (body: unknown): TabEngineDiagnostic[] => {
  if (!body || typeof body !== 'object') return [];
  const d = (body as { diagnostics?: unknown }).diagnostics;
  if (!Array.isArray(d)) return [];
  return d.filter((x): x is TabEngineDiagnostic =>
    !!x && typeof x === 'object' && typeof (x as TabEngineDiagnostic).message === 'string',
  );
};

const errorMessage = (body: unknown, fallback: string): string => {
  if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
    return (body as { error: string }).error;
  }
  return fallback;
};

async function post(
  base: string,
  path: '/v1/parse' | '/v1/musicxml',
  tab: string,
  signal: AbortSignal,
): Promise<{ res: Response; bodyText: string }> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tab }),
    signal,
  });
  const bodyText = await res.text();
  return { res, bodyText };
}

function withTimeout(parent?: AbortSignal): { signal: AbortSignal; cancel: () => void } {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TAB_ENGINE_TIMEOUT_MS);
  const onParent = () => ac.abort();
  parent?.addEventListener('abort', onParent);
  return {
    signal: ac.signal,
    cancel: () => {
      clearTimeout(t);
      parent?.removeEventListener('abort', onParent);
    },
  };
}

export async function parseViaTabEngine(
  tab: string,
  opts: { tempo?: number; signal?: AbortSignal } = {},
  base: string = TAB_ENGINE_URL,
): Promise<TabEngineParseResult> {
  if (!base) return { kind: 'error', error: 'tab-engine URL is not set', diagnostics: [] };
  const { signal, cancel } = withTimeout(opts.signal);
  try {
    const { res, bodyText } = await post(base, '/v1/parse', tab, signal);
    let body: unknown;
    try {
      body = JSON.parse(bodyText) as unknown;
    } catch {
      return { kind: 'network', error: 'tab-engine returned a non-JSON response', diagnostics: [] };
    }
    if (res.status === 413) {
      return { kind: 'error', error: 'Tab is too large for tab-engine (64 KiB limit).', diagnostics: [] };
    }
    if (!res.ok) {
      const failure: TabEngineFailure = {
        kind: res.status >= 500 ? 'network' : 'error',
        error: errorMessage(body, `tab-engine error (${res.status})`),
        diagnostics: diagnosticsOf(body),
      };
      return failure;
    }
    const scoreDoc = body && typeof body === 'object' ? (body as { score?: unknown }).score : undefined;
    if (!isScoreDocument(scoreDoc)) {
      return { kind: 'network', error: 'tab-engine returned an unexpected score', diagnostics: diagnosticsOf(body) };
    }
    return {
      kind: 'ok',
      score: scoreDocumentToScore(scoreDoc, { tempo: opts.tempo }),
      tuning: tuningFromScoreDocument(scoreDoc),
      diagnostics: diagnosticsOf(body).length ? diagnosticsOf(body) : scoreDoc.diagnostics ?? [],
    };
  } catch (e) {
    const aborted = (e instanceof DOMException && e.name === 'AbortError')
      || (e instanceof Error && e.name === 'AbortError');
    return {
      kind: 'network',
      error: aborted ? 'tab-engine timed out' : (e instanceof Error ? e.message : String(e)),
      diagnostics: [],
    };
  } finally {
    cancel();
  }
}

export type TabEngineMusicXmlResult =
  | { kind: 'ok'; xml: string }
  | { kind: 'network' | 'error'; error: string };

export async function musicXmlViaTabEngine(
  tab: string,
  opts: { signal?: AbortSignal } = {},
  base: string = TAB_ENGINE_URL,
): Promise<TabEngineMusicXmlResult> {
  if (!base) return { kind: 'error', error: 'tab-engine URL is not set' };
  const { signal, cancel } = withTimeout(opts.signal);
  try {
    const { res, bodyText } = await post(base, '/v1/musicxml', tab, signal);
    if (res.status === 413) return { kind: 'error', error: 'Tab is too large for tab-engine (64 KiB limit).' };
    if (!res.ok) {
      let body: unknown;
      try { body = JSON.parse(bodyText) as unknown; } catch { body = undefined; }
      return {
        kind: res.status >= 500 ? 'network' : 'error',
        error: errorMessage(body, `tab-engine error (${res.status})`),
      };
    }
    return { kind: 'ok', xml: bodyText };
  } catch (e) {
    const aborted = (e instanceof DOMException && e.name === 'AbortError')
      || (e instanceof Error && e.name === 'AbortError');
    return {
      kind: 'network',
      error: aborted ? 'tab-engine timed out' : (e instanceof Error ? e.message : String(e)),
    };
  } finally {
    cancel();
  }
}
