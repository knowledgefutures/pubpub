import type { BibliographyFormat } from 'converter/protocol';

import Cite from 'citation-js';
import { convertBibliography } from 'converter/client';
import { promises as fs } from 'fs';

import { jatsToBibtex } from './jatsBibliography';
import { extensionFor } from './util';

export const extractRefBlocks = (pandocAst) => {
	const refsBlock = pandocAst.blocks.find(
		(block) => block.attrs && block.attrs.identifier === 'refs',
	);
	if (refsBlock) {
		return {
			pandocAst: {
				...pandocAst,
				blocks: pandocAst.blocks.filter((block) => block !== refsBlock),
			},
			refBlocks: refsBlock.content,
		};
	}
	return { pandocAst, refBlocks: null };
};

const formatForExtension: Record<string, BibliographyFormat> = {
	bib: 'biblatex',
	bibtex: 'bibtex',
	json: 'csljson',
	ris: 'ris',
	xml: 'endnotexml',
};

/** Bibliography items by citation id, from CSL JSON items. */
export const toBibliographyItems = (references: unknown[]) =>
	Object.fromEntries(
		references.flatMap((entry) => {
			const id = (entry as { id?: unknown })?.id;
			if (
				!entry ||
				typeof entry !== 'object' ||
				Array.isArray(entry) ||
				typeof id !== 'string'
			) {
				return [];
			}
			try {
				return [[id, { structuredValue: new Cite(entry).format('bibtex') }]];
			} catch {
				return [];
			}
		}),
	);

export const extractBibliographyItems = async ({
	bibliography,
	document,
	extractBibFromJats,
	documentReferences,
}: {
	bibliography?: { tmpPath: string };
	document?: { tmpPath: string };
	extractBibFromJats: boolean;
	documentReferences?: unknown[];
}) => {
	if (bibliography) {
		const format = formatForExtension[extensionFor(bibliography.tmpPath)];
		return format
			? toBibliographyItems(await convertBibliography(bibliography.tmpPath, format))
			: {};
	}
	if (document && extensionFor(document.tmpPath) === 'xml' && extractBibFromJats) {
		const bibPath = `${document.tmpPath}.references.bib`;
		await fs.writeFile(bibPath, jatsToBibtex(await fs.readFile(document.tmpPath)));
		return toBibliographyItems(await convertBibliography(bibPath, 'bibtex'));
	}
	if (documentReferences) {
		return toBibliographyItems(documentReferences);
	}
	return {};
};
