/**
 * A name as a slug of `a-z`, `0-9` and hyphens. Letters with a mark (`Ñandú`) and the few that have none to take off
 * (`ß`, `ø`, `đ`, `ł`) become their plain letters (`nandu`), instead of being dropped: "Mi Tienda Ñandú" is
 * `mi-tienda-nandu`, not `mi-tienda-and` (#648).
 */
export function toSlug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[œŒ]/g, 'oe')
    .replace(/[øØ]/g, 'o')
    .replace(/[đĐ]/g, 'd')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
