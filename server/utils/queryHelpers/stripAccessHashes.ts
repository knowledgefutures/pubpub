const accessHashKeys = new Set(['viewHash', 'editHash', 'reviewHash', 'commentHash']);

const strip = (item: unknown): unknown => {
	if (Array.isArray(item)) {
		return item.map(strip);
	}
	if (!item || typeof item !== 'object' || item instanceof Date) {
		return item;
	}
	if (typeof (item as { toJSON?: unknown }).toJSON === 'function') {
		return strip((item as { toJSON: () => unknown }).toJSON());
	}
	const proto = Object.getPrototypeOf(item);
	if (proto !== Object.prototype && proto !== null) {
		return item;
	}
	const res: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(item)) {
		res[key] = accessHashKeys.has(key) ? null : strip(value);
	}
	return res;
};

/** Serializes model data, nulling access hashes at every depth. */
export const stripAccessHashes = <T>(value: T): T => strip(value) as T;
