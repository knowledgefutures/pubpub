import type { DOMOutputSpec, Mark, MarkSpec, Node, NodeSpec } from 'prosemirror-model';

import { safeEmbedUrl, safeHref } from 'utils/safeUrls';

const isPlainObject = (value: any) =>
	!!value &&
	typeof value === 'object' &&
	[Object.prototype, null].includes(Object.getPrototypeOf(value));

const cleanAttrs = (tagName: string, attrs: Record<string, any>) => {
	const cleaned = { ...attrs };
	if ('href' in cleaned) {
		cleaned.href = safeHref(cleaned.href);
	}
	if (tagName === 'iframe') {
		cleaned.src = safeEmbedUrl(cleaned.src);
	}
	return cleaned;
};

const cleanOutputSpec = (spec: any, arraysInAttrs: unknown[]) => {
	if (arraysInAttrs.includes(spec)) {
		return String(spec);
	}
	if (!Array.isArray(spec)) {
		return spec;
	}
	const [tagName, ...rest] = spec;
	return [
		tagName,
		...rest.map((entry, index) =>
			index === 0 && isPlainObject(entry) && !('$$typeof' in entry)
				? cleanAttrs(tagName, entry)
				: cleanOutputSpec(entry, arraysInAttrs),
		),
	];
};

/** Limits the URLs in what a node or mark renders, and renders array attributes as text. */
export const withCleanOutput = <Spec extends NodeSpec | MarkSpec>(spec: Spec): Spec => {
	const { toDOM } = spec as { toDOM?: (...args: any[]) => DOMOutputSpec };
	if (!toDOM) {
		return spec;
	}
	return {
		...spec,
		toDOM: (node: Node | Mark, ...restArgs: any[]) =>
			cleanOutputSpec(
				toDOM(node, ...restArgs),
				Object.values(node.attrs ?? {}).filter(Array.isArray),
			),
	};
};
