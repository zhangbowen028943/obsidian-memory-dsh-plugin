/**
 * Light, automatic user-profile recall.
 *
 * The profile section is rebuilt from the vault and inserted into every system
 * prompt, so the model adapts to the person's habits without a tool round trip.
 * It is deliberately a short digest, and the switch on the configuration page
 * turns it off without touching the stored profile.
 */

export const PROFILE_SECTION_NAME = 'obsidian-memory:user-profile'
export const PROFILE_SECTION_ORDER = 24

export function registerPrompt(ctx, service) {
  const systemPrompt = ctx.get('systemPrompt')
  if (!systemPrompt || typeof systemPrompt.section !== 'function') return () => {}
  return systemPrompt.section({
    name: PROFILE_SECTION_NAME,
    order: PROFILE_SECTION_ORDER,
    text: () => service.state.profilePrompt ?? '',
  })
}
