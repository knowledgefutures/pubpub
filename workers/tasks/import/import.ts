import type { BaseSourceFile, ImporterFlags, SourceFile } from 'utils/api/schemas/import';

import { fromPandoc, parsePandocJson } from '@pubpub/prosemirror-pandoc';
import { spawnSync } from 'child_process';
import path from 'path';

import { env } from 'server/env';
import { extensionToPandocFormat, type PandocFormat } from 'utils/import/formats';

import { converterEnv } from '../../utils/converterEnv';
import { extractBibliographyItems } from './bibliography';
import { downloadAndConvertFiles } from './download';
import { uploadExtractedMedia } from './extractedMedia';
import { downgradeFigures } from './figures';
import { getProposedMetadata, getRawMetadata } from './metadata';
import { createTransformResources } from './resources';
import { rules } from './rules';
import { getTmpDirectoryPath } from './tmpDirectory';
import { runTransforms } from './transforms';
import { extensionFor } from './util';

const dataRoot = env.NODE_ENV === 'production' ? '/app/.apt/usr/share/pandoc/data ' : '';

const createPandocArgs = (
	pandocFormat: PandocFormat,
	tmpDirPath: string,
	metadataPath?: string,
) => {
	const shouldExtractMedia = ['odt', 'docx+citations', 'epub'].includes(pandocFormat);
	return [
		['--sandbox'],
		dataRoot && [`--data-dir=${dataRoot}`],
		['-f', pandocFormat],
		['-t', 'json'],
		metadataPath && [`--metadata-file=${metadataPath}`],
		shouldExtractMedia && [`--extract-media=${path.join(tmpDirPath, 'media')}`],
		pandocFormat === 'latex' && ['--verbose'],
		pandocFormat === 'docx+citations' && ['--citeproc', '-M', 'suppress-bibliography:true'],
	]
		.filter((x): x is string[] => !!x)
		.reduce((acc, next) => [...acc, ...next], []);
};

const callPandoc = (tmpDirPath: string, files, args) => {
	const proc = spawnSync('pandoc', ['+RTS', '-M2g', '-RTS', ...files, ...args], {
		maxBuffer: 1024 * 1024 * 25,
		cwd: tmpDirPath,
		env: converterEnv(),
		timeout: 2 * 60 * 1000,
		killSignal: 'SIGKILL',
	});
	const output = proc.stdout.toString();
	const error = proc.stderr.toString();
	return { output, error };
};

export const categorizeSourceFiles = <T extends BaseSourceFile>(sourceFiles: T[]) => {
	const preambles = sourceFiles.filter((file) => file.label === 'preamble');
	const document = sourceFiles.find((file) => file.label === 'document');
	const metadata = sourceFiles.find((file) => file.label === 'metadata');
	const bibliography = sourceFiles.find((file) => file.label === 'bibliography');
	const supplements = sourceFiles.filter((file) => file.label === 'supplement');
	if (!document) {
		throw new Error('No target document specified.');
	}
	return {
		preambles,
		document,
		bibliography,
		supplements,
		metadata,
	};
};

const getPandocAst = ({
	documentPath,
	preamblePaths,
	supplementPaths,
	metadataPath,
	tmpDirPath,
	importerFlags,
}: {
	documentPath: string;
	tmpDirPath: string;
	importerFlags: ImporterFlags;
	preamblePaths: string[];
	supplementPaths: string[];
	metadataPath?: string;
}) => {
	const extension = extensionFor(documentPath);
	const pandocFormat = importerFlags.pandocFormat || extensionToPandocFormat[extension];
	if (!pandocFormat) {
		throw new Error(`Cannot find Pandoc format for .${extension} file.`);
	}
	let pandocRawAst;
	let pandocError;
	try {
		const pandocResult = callPandoc(
			path.dirname(documentPath),
			[...preamblePaths, documentPath, ...supplementPaths],
			createPandocArgs(pandocFormat, tmpDirPath, metadataPath),
		);
		pandocError = pandocResult.error;
		pandocRawAst = JSON.parse(pandocResult.output);
	} catch (_err) {
		throw new Error(
			`Conversion from ${path.basename(documentPath)} failed. Pandoc says: ${pandocError}`,
		);
	}
	return {
		pandocErrorOutput: pandocError,
		pandocAst: runTransforms(parsePandocJson(downgradeFigures(pandocRawAst)), importerFlags),
	};
};

export const importFiles = async ({
	sourceFiles,
	tmpDirPath,
	provideRawMetadata = false,
	importerFlags = {},
}: {
	sourceFiles: (BaseSourceFile & { tmpPath: string })[];
	tmpDirPath: string;
	provideRawMetadata?: boolean;
	importerFlags?: ImporterFlags;
}) => {
	const { keepStraightQuotes, skipJatsBibExtraction } = importerFlags;
	const { preambles, document, bibliography, supplements, metadata } =
		categorizeSourceFiles(sourceFiles);
	const { pandocAst, pandocErrorOutput } = getPandocAst({
		documentPath: document.tmpPath,
		metadataPath: metadata && metadata.tmpPath,
		preamblePaths: preambles.map((p) => p.tmpPath),
		supplementPaths: supplements.map((s) => s.tmpPath),
		tmpDirPath,
		importerFlags,
	});
	const [extractedMedia, bibliographyItems] = await Promise.all([
		uploadExtractedMedia(tmpDirPath),
		extractBibliographyItems({
			bibliography,
			document,
			extractBibFromJats: !skipJatsBibExtraction,
		}),
	]);
	const resources = createTransformResources({
		sourceFiles: [...sourceFiles, ...extractedMedia],
		document,
		bibliographyItems,
	});
	const prosemirrorDoc = fromPandoc(pandocAst, rules, {
		resources,
		useSmartQuotes: !keepStraightQuotes,
		prosemirrorDocWidth: 675,
	}).asNode();
	const [proposedMetadata] = await Promise.all([
		getProposedMetadata(pandocAst.meta),
		resources.uploadPendingResources(),
	]);
	return {
		doc: prosemirrorDoc,
		warnings: resources.getWarnings(),
		pandocErrorOutput,
		proposedMetadata,
		...(provideRawMetadata && { rawMetadata: getRawMetadata(pandocAst.meta) }),
	};
};

export const importTask = async ({
	sourceFiles: clientSourceFilesList,
	importerFlags,
}: {
	sourceFiles: SourceFile[];
	importerFlags: ImporterFlags;
}) => {
	const tmpDirPath = await getTmpDirectoryPath();
	const sourceFiles = await downloadAndConvertFiles(clientSourceFilesList, tmpDirPath);
	return importFiles({
		sourceFiles,
		importerFlags,
		tmpDirPath,
	}).catch((error) => ({
		error: {
			message: error.toString(),
			stack: error.stack.toString(),
		},
	}));
};
