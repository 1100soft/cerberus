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

/** Details of one failure that a shared action must not pick up from its correction. */
function addedSpecific(before: string, replacement: string, specifics: string[]) {
  return specifics.find(detail => {
    const mentions = (text: string) => /^[0-9a-f]{40}$/.test(detail)
      ? [...text.matchAll(/\b[0-9a-f]{7,40}\b/g)].some(([commit]) => detail.startsWith(commit))
      : new RegExp(`(?<![\\w-])${detail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(text);
    return mentions(replacement) && !mentions(before);
  });
}

/** Accept a complete JSON answer or one unambiguous JSON code block. */
export function parseCorrectionResponse(reply: string, outputs: {name: string}[], before?: string, specifics: string[] = []): CorrectionResponse {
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

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
      !('diagnosis' in parsed) || typeof parsed.diagnosis !== 'string' || !parsed.diagnosis.trim() ||
      !('replacement' in parsed) || (parsed.replacement !== null && typeof parsed.replacement !== 'string')) {
    return invalid('The correction agent returned an invalid diagnosis.');
  }

  if (new TextEncoder().encode(parsed.diagnosis).length > 4000) invalid('The diagnosis exceeds the size limit.');
  const allowed=['diagnosis','disposition','replacement','handoffs','patch'];
  if(Object.keys(parsed).some(key=>!allowed.includes(key))) invalid('The correction contains undeclared fields.');
  let replacement = parsed.replacement;
  if('patch' in parsed){
    const patch=parsed.patch;
    if(replacement!==null||!before||!patch||typeof patch!=='object'||Array.isArray(patch)||
      !('find' in patch)||typeof patch.find!=='string'||!patch.find||
      !('replace' in patch)||typeof patch.replace!=='string'||Object.keys(patch).length!==2) return invalid('Invalid minimal action patch.');
    const at=before.indexOf(patch.find);
    if(at<0||before.indexOf(patch.find,at+1)>=0)return invalid('The action patch must identify exactly one occurrence.');
    replacement=before.slice(0,at)+patch.replace+before.slice(at+patch.find.length);
  }
  if (replacement !== null && (!replacement.trim() || new TextEncoder().encode(replacement).length > 60_000)) {
    return invalid('The proposed action is empty or exceeds the size limit.');
  }
  const specific = replacement !== null && before ? addedSpecific(before, replacement, specifics) : undefined;
  if (specific) return invalid(`The proposed action names ${specific}, which belongs to this one failure. Propose a change that holds for every project and run, or keep the action.`);

  const disposition = 'disposition' in parsed ? parsed.disposition : replacement === null ? 'keep' : 'retry';
  if (disposition !== 'retry' && disposition !== 'delete' && disposition !== 'keep') {
    return invalid('The correction agent returned an invalid failed-run disposition.');
  }
  if (disposition !== 'retry' && replacement !== null) {
    return invalid('Only retry can include a replacement.');
  }

  if('handoffs' in parsed&&(!parsed.handoffs||typeof parsed.handoffs!=='object'||Array.isArray(parsed.handoffs)||
      Object.keys(parsed.handoffs).some(name=>!outputs.some(output=>output.name===name)))) return invalid('The correction contains undeclared handoffs.');
  const handoffs = 'handoffs' in parsed && parsed.handoffs && typeof parsed.handoffs === 'object' && !Array.isArray(parsed.handoffs)
    ? Object.fromEntries(outputs.filter(({name}) => Object.hasOwn(parsed.handoffs as object, name))
      .map(({name}) => [name, (parsed.handoffs as Record<string, unknown>)[name]]))
    : undefined;
  return {diagnosis: parsed.diagnosis, replacement, disposition, handoffs};
}
