import { type ImportMetadata, importMetadataSchema } from 'converter/protocol';
import { promises as fs } from 'fs';
import YAML from 'yaml';

const maxBytes = 256 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);

const parseYaml = (text: string): unknown => {
	const [first] = YAML.parseAllDocuments(text, { maxAliasCount: 20, merge: false });
	if (!first || first.errors.length) {
		return null;
	}
	return first.toJSON();
};

/** Only the keys the importer reads, as plain strings, lists and maps; everything else is dropped. */
export const parseImportMetadata = (text: string): ImportMetadata => {
	if (text.length > maxBytes) {
		return {};
	}
	let parsed: unknown;
	try {
		parsed = parseYaml(text);
	} catch {
		return {};
	}
	if (!isRecord(parsed)) {
		return {};
	}
	const picked: Record<string, unknown> = {};
	const ownKeys = new Set(Object.keys(parsed));
	for (const [key, field] of Object.entries(importMetadataSchema.shape)) {
		if (!ownKeys.has(key)) {
			continue;
		}
		const raw = parsed[key];
		const value = (key === 'author' || key === 'authors') && !Array.isArray(raw) ? [raw] : raw;
		const result = field.safeParse(value);
		if (result.success && result.data !== undefined) {
			picked[key] = result.data;
		}
	}
	return picked as ImportMetadata;
};

export const readImportMetadata = async (filePath: string) => {
	const { size } = await fs.stat(filePath);
	if (size > maxBytes) {
		return {};
	}
	return parseImportMetadata(await fs.readFile(filePath, 'utf8'));
};
