/**
 * Mock of the generated block texts. Tests that need per-language names replace BLOCK_TEXTS
 * with jest.mock('@nextsparkjs/registries/block-texts', ...).
 */
export const BLOCK_TEXTS: Record<string, { name?: Record<string, string>; description?: Record<string, string> }> = {}
