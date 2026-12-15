/** Keys under a user's own upload prefix: `[_testing/]c<community>[/p<pub>]/u<user>/<file>`. */
export const isOwnUploadKey = (key: string, userId: string) =>
	new RegExp(`^(_testing/)?c[^/]+(/p[^/]+)?/u${userId}/[^/]+$`).test(key);
