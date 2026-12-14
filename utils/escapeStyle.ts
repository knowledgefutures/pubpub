/** Keeps text placed inside a <style> element from closing it. */
export const escapeStyleContent = (css: string) => css.replace(/<\/(style)/gi, '<\\/$1');
