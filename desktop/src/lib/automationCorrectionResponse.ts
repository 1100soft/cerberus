export type CorrectionResponse = {
  diagnosis: string;
  disposition: 'retry' | 'delete' | 'keep';
  replacement: string | null;
  handoffs?: Record<string, unknown>;
};

export class CorrectionResponseError extends Error {
  constructor(public readonly response: string, reason: string) {
    super(reason);
  }
}

/** Accept a complete JSON answer or one unambiguous JSON code block. */
export function parseCorrectionResponse(reply: string, outputs: {name: string}[]): CorrectionResponse {
  function invalid(reason: string): never {
    throw new CorrectionResponseError(reply, reason);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.trim());
  } catch {
    const blocks = [...reply.matchAll(/^[ \t]*(`{3,})(?:json)?[ \t]*\r?\n([\s\S]*?)^[ \t]*\1[ \t]*\r?$/gim)];
    if (blocks.length !== 1) invalid('The correction agent must return one JSON diagnosis.');
    try {
      parsed = JSON.parse(blocks[0][2]);
    } catch {
      invalid('The correction agent returned malformed JSON.');
    }
  }

  if (!parsed || typeof parsed !== 'object' ||
      !('diagnosis' in parsed) || typeof parsed.diagnosis !== 'string' || !parsed.diagnosis.trim() ||
      !('replacement' in parsed) || (parsed.replacement !== null && typeof parsed.replacement !== 'string')) {
    return invalid('The correction agent returned an invalid diagnosis.');
  }

  const replacement = parsed.replacement;
  if (replacement !== null && (!replacement.trim() || new TextEncoder().encode(replacement).length > 60_000)) {
    return invalid('The proposed action is empty or exceeds the size limit.');
  }

  const disposition = 'disposition' in parsed ? parsed.disposition : replacement === null ? 'keep' : 'retry';
  if (disposition !== 'retry' && disposition !== 'delete' && disposition !== 'keep') {
    return invalid('The correction agent returned an invalid failed-run disposition.');
  }
  if (disposition !== 'retry' && replacement !== null) {
    return invalid('Only retry can include a replacement.');
  }

  const handoffs = 'handoffs' in parsed && parsed.handoffs && typeof parsed.handoffs === 'object' && !Array.isArray(parsed.handoffs)
    ? Object.fromEntries(outputs.filter(({name}) => Object.hasOwn(parsed.handoffs as object, name))
      .map(({name}) => [name, (parsed.handoffs as Record<string, unknown>)[name]]))
    : undefined;
  return {diagnosis: parsed.diagnosis, replacement, disposition, handoffs};
}
