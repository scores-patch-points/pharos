// safecopy: "Who keeps the safe copy?" as three choices, resolved from locators announced IN THE SPACE. There is no built-in server: if no
// default keeper has been announced, "We keep it" is unavailable and says so. Portable (core + locator).
import * as core from './core.mjs';
import { locators } from './locator.mjs';

const SEES = { ip: 'your network address', timing: 'when you sync', size: 'how big your space is', membership: 'who is in your space' };
export function ensureKinds(h) {
  if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'safe-copy')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:safe-copy', body: { name: 'safe-copy', cell: 'DEF·Pattern' } });
}
/** what the keeper can see, in plain words, from its descriptor */
export function sees(descriptor) {
  const items = descriptor.exposes.map((x) => SEES[x]).filter(Boolean);
  return `${items.length ? `Whoever keeps it can see ${items.join(', ')}.` : 'It can see nothing about you beyond that it exists.'} They cannot see what is inside.`;
}
const CARDS = [{ id: 'we', role: 'default', title: 'We keep it', note: 'Easiest. Nothing for you to set up.' }, { id: 'device', role: 'device', title: 'A device you own keeps it', note: 'A home computer or spare phone that stays on.' }, { id: 'own', role: 'own', title: 'Your own server keeps it', note: 'For people who already run one.' }];

export function options(h, scope, registry) {
  const locs = locators(h, scope);
  return CARDS.map((c) => {
    const loc = locs.find((l) => l.caps && l.caps.role === c.role);
    if (!loc) return { ...c, available: false, locator: null, why: c.role === 'default' ? 'no default keeper has been configured for this space' : `no ${c.title.toLowerCase()} has been set up yet` };
    const d = registry[String(loc.uri).split(':')[0]];
    if (!d) return { ...c, available: false, locator: loc, why: `unknown transport "${String(loc.uri).split(':')[0]}"` };
    return { ...c, available: true, locator: loc, descriptor: d, sees: sees(d) };
  });
}
/** record the choice; refuses an option that is not available */
export function choose(h, scope, optionId, registry) {
  const card = options(h, scope, registry).find((c) => c.id === optionId);
  if (!card || !card.available) throw new core.PharosError('NOT_AVAILABLE', `option "${optionId}" is not available: ${card ? card.why : 'unknown option'}`);
  ensureKinds(h);
  return core.weave(h, { cell: 'DEF·Pattern', kind: 'safe-copy', addr: `safe-copy:${scope}`, body: { scope, option: optionId, uri: card.locator.uri } });
}
export function chosen(h, scope) { const e = core.fold(h).entries.filter((x) => x.kind === 'safe-copy' && x.body && x.body.scope === scope).at(-1); return e ? { option: e.body.option, uri: e.body.uri } : null; }
