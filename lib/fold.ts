/** Text to search in: lower case, without accents ("Réka" is found by "reka"). */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
