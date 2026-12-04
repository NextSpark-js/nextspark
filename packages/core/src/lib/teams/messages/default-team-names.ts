// The name of a user's personal team, one text per language (a `messages` folder, so the check for Spanish left in code skips it)
export const NAMES: Record<string, { owned: (owner: string) => string; anonymous: string }> = {
  en: { owned: (owner) => `${owner}'s Team`, anonymous: 'My Team' },
  es: { owned: (owner) => `Equipo de ${owner}`, anonymous: 'Mi equipo' },
  fr: { owned: (owner) => `Équipe de ${owner}`, anonymous: 'Mon équipe' },
  de: { owned: (owner) => `Team von ${owner}`, anonymous: 'Mein Team' },
  it: { owned: (owner) => `Team di ${owner}`, anonymous: 'Il mio team' },
  pt: { owned: (owner) => `Equipe de ${owner}`, anonymous: 'Minha equipe' },
}
