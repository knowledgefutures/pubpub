import { execFileSync, spawnSync } from 'child_process';
import Cite from 'citation-js';
import fs from 'fs';
import path from 'path';

import { converterEnv } from '../../utils/converterEnv';
import { getTmpFileForExtension } from '../export/util';
import { extensionFor } from './util';

const jatsToBibTransformerPath = path.join(__dirname, 'xslt', 'jats-to-bib.xsl');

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

const extractCitationsUsingPandoc = (bibliographyTmpPath, docx = false) => {
	const pandocOptions = ['--sandbox', bibliographyTmpPath, '-t', 'csljson'];
	if (docx) {
		pandocOptions.push('-f', 'docx+citations');
	}
	const proc = spawnSync('pandoc', ['+RTS', '-M1g', '-RTS', ...pandocOptions], {
		env: converterEnv(),
		timeout: 60 * 1000,
		killSignal: 'SIGKILL',
	});
	const output = proc.stdout.toString();
	const cslJson = JSON.parse(output);
	return Object.fromEntries(
		cslJson.map((entry) => {
			const structuredValue = new Cite(entry).format('bibtex');
			return [entry.id, { structuredValue }];
		}),
	);
};

const getBibPathFromXslTransform = async (documentTmpPath) => {
	if (/<!ENTITY/i.test(fs.readFileSync(documentTmpPath, 'utf8'))) {
		throw new Error('XML entity declarations are not supported');
	}
	const { path: bibFilePath } = await getTmpFileForExtension('bib');
	execFileSync(
		'xsltproc',
		['--novalid', '--nonet', '-o', bibFilePath, jatsToBibTransformerPath, documentTmpPath],
		{ env: converterEnv() },
	);
	return bibFilePath;
};

export const extractBibliographyItems = async ({ bibliography, document, extractBibFromJats }) => {
	if (bibliography) {
		return extractCitationsUsingPandoc(bibliography.tmpPath);
	}
	if (document && extensionFor(document.tmpPath) === 'xml' && extractBibFromJats) {
		const generatedBibPath = await getBibPathFromXslTransform(document.tmpPath);
		return extractCitationsUsingPandoc(generatedBibPath);
	}
	if (document && extensionFor(document.tmpPath) === 'docx') {
		return extractCitationsUsingPandoc(document.tmpPath, true);
	}
	return {};
};
