/** Escapes LIKE/ILIKE wildcards (and the escape character) so input matches literally. */
export const escapeLikePattern = (input: string) => input.replace(/[\\%_]/g, '\\$&');
