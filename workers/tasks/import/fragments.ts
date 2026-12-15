import type { FragmentConversion } from 'converter/protocol';

import { emitPandocJson, parsePandocJson, transformUtils } from '@pubpub/prosemirror-pandoc';
import { convertFragments } from 'converter/client';

type Kind = 'htmlToBlocks' | 'htmlToInlines' | 'inlinesToHtml' | 'inlinesToPlain' | 'blocksToHtml';
type Need = { kind: Kind; value: any };

const conversionFor: Record<Kind, FragmentConversion> = {
	htmlToBlocks: 'htmlToJson',
	htmlToInlines: 'htmlToJson',
	inlinesToHtml: 'jsonToHtml',
	inlinesToPlain: 'jsonToPlain',
	blocksToHtml: 'jsonToHtml',
};

const isEmpty = ({ value }: Need) => !value || value.length === 0;

const emptyResult = (kind: Kind) => (kind === 'htmlToBlocks' || kind === 'htmlToInlines' ? [] : '');

const inputFor = ({ kind, value }: Need) => {
	if (kind === 'htmlToBlocks' || kind === 'htmlToInlines') {
		return value as string;
	}
	const blocks = kind === 'blocksToHtml' ? value : [{ type: 'Para', content: value }];
	return JSON.stringify(emitPandocJson({ type: 'Doc', blocks, meta: {} } as any));
};

const keyFor = (need: Need) => `${conversionFor[need.kind]}\u0000${inputFor(need)}`;

const parseBlocks = (json: string): any[] => {
	try {
		return parsePandocJson(JSON.parse(json)).blocks;
	} catch {
		return [];
	}
};

/** What the import rules ask pandoc for when they meet this node. */
const needsOf = (node: any): Need[] => {
	switch (node.type) {
		case 'RawBlock':
			return node.format === 'html' ? [{ kind: 'htmlToBlocks', value: node.content }] : [];
		case 'RawInline':
			return node.format === 'html' ? [{ kind: 'htmlToInlines', value: node.content }] : [];
		case 'Image':
			return [{ kind: 'inlinesToHtml', value: node.content }];
		case 'Cite':
			return [{ kind: 'inlinesToPlain', value: node.content }];
		case 'Note':
			return [{ kind: 'blocksToHtml', value: node.content }];
		default:
			return [];
	}
};

// The rules turn these nodes' children into strings without transforming them.
const opaque = new Set(['Image', 'Cite', 'Note']);

const walk = (node: unknown, visit: (node: any) => void) => {
	if (Array.isArray(node)) {
		node.forEach((child) => walk(child, visit));
		return;
	}
	if (!node || typeof node !== 'object') {
		return;
	}
	const record = node as { type?: unknown };
	if (typeof record.type === 'string') {
		visit(record);
		if (opaque.has(record.type)) {
			return;
		}
	}
	Object.values(record).forEach((child) => walk(child, visit));
};

/** Fragments the rules need, converted ahead of time since the rules are synchronous. */
export const createFragments = () => {
	const converted = new Map<string, string | null>();
	const missing = new Map<string, { conversion: FragmentConversion; input: string }>();

	const lookup = (need: Need) => {
		if (isEmpty(need)) {
			return emptyResult(need.kind);
		}
		const key = keyFor(need);
		const raw = converted.get(key);
		if (raw === undefined) {
			missing.set(key, { conversion: conversionFor[need.kind], input: inputFor(need) });
		}
		if (raw === undefined || raw === null) {
			return emptyResult(need.kind);
		}
		switch (need.kind) {
			case 'htmlToBlocks':
				return parseBlocks(raw);
			case 'htmlToInlines':
				return transformUtils.flatten(
					parseBlocks(raw)
						.filter((block) => block.type === 'Plain' || block.type === 'Para')
						.map((block) => block.content),
				);
			default:
				return raw.trim();
		}
	};

	/** Converts every fragment the rules will ask for in `blocks`, and in what those fragments become. */
	const prepare = async (blocks: unknown[]) => {
		let pending: unknown[] = [blocks];
		for (let round = 0; round < 3 && pending.length; round++) {
			const needed = new Map<string, { conversion: FragmentConversion; input: string }>();
			walk(pending, (node) => {
				for (const need of needsOf(node)) {
					const key = keyFor(need);
					if (!isEmpty(need) && !converted.has(key)) {
						needed.set(key, {
							conversion: conversionFor[need.kind],
							input: inputFor(need),
						});
					}
				}
			});
			const entries = [...needed.entries()];
			// biome-ignore lint/performance/noAwaitInLoops: each round reads the last one's output
			const results = await convertFragments(entries.map(([, item]) => item));
			entries.forEach(([key], index) => converted.set(key, results[index]));
			pending = entries
				.map(([key], index) => (key.startsWith('htmlToJson') ? results[index] : null))
				.filter((json): json is string => !!json)
				.map(parseBlocks);
		}
	};

	/** Converts what lookups asked for and didn't have; false when there was nothing to convert. */
	const convertMissing = async () => {
		const entries = [...missing.entries()];
		missing.clear();
		if (!entries.length) {
			return false;
		}
		const results = await convertFragments(entries.map(([, item]) => item));
		entries.forEach(([key], index) => converted.set(key, results[index]));
		return true;
	};

	return {
		prepare,
		convertMissing,
		htmlToBlocks: (html: string) => lookup({ kind: 'htmlToBlocks', value: html }) as any[],
		htmlToInlines: (html: string) => lookup({ kind: 'htmlToInlines', value: html }) as any[],
		inlinesToHtml: (inlines: any[]) =>
			lookup({ kind: 'inlinesToHtml', value: inlines }) as string,
		inlinesToPlain: (inlines: any[]) =>
			lookup({ kind: 'inlinesToPlain', value: inlines }) as string,
		blocksToHtml: (blocks: any[]) => lookup({ kind: 'blocksToHtml', value: blocks }) as string,
	};
};

export type Fragments = ReturnType<typeof createFragments>;
