import type { BaseSourceFile, ImporterFlags, SourceFile } from 'utils/api/schemas/import';

import { fromPandoc, parsePandocJson } from '@pubpub/prosemirror-pandoc';
import { ConversionError, convertDocument } from 'converter/client';
import { conversionErrorMessage } from 'converter/protocol';
import { promises as fs } from 'fs';
import path from 'path';

import { extensionToPandocFormat } from 'utils/import/formats';

import { extractBibliographyItems } from './bibliography';
import { downloadAndConvertFiles } from './download';
import { uploadExtractedMedia } from './extractedMedia';
import { downgradeFigures } from './figures';
import { createFragments } from './fragments';
import { getProposedMetadata, getRawMetadata } from './metadata';
import { createTransformResources } from './resources';
import { rules } from './rules';
import { getTmpDirectoryPath } from './tmpDirectory';
import { runTransforms } from './transforms';
import { readImportMetadata } from './userMetadata';
import { extensionFor } from './util';

export const categorizeSourceFiles = <T extends BaseSourceFile>(sourceFiles: T[]) => {
	const preambles = sourceFiles.filter((file) => file.label === 'preamble');
	const document = sourceFiles.find((file) => file.label === 'document');
	const metadata = sourceFiles.find((file) => file.label === 'metadata');
	const bibliography = sourceFiles.find((file) => file.label === 'bibliography');
	const supplements = sourceFiles.filter((file) => file.label === 'supplement');
	if (!document) {
		throw new ConversionError('bad_request');
	}
	return {
		preambles,
		document,
		bibliography,
		supplements,
		metadata,
	};
};

const getPandocAst = async ({
	documentPath,
	preamblePaths,
	supplementPaths,
	metadataPath,
	outputDir,
	importerFlags,
}: {
	documentPath: string;
	outputDir: string;
	importerFlags: ImporterFlags;
	preamblePaths: string[];
	supplementPaths: string[];
	metadataPath?: string;
}) => {
	const extension = extensionFor(documentPath);
	const format = importerFlags.pandocFormat || extensionToPandocFormat[extension];
	if (!format) {
		throw new ConversionError('unsupported_format');
	}
	const { ast, references, media } = await convertDocument({
		format,
		document: documentPath,
		preambles: preamblePaths,
		supplements: supplementPaths,
		metadata: metadataPath ? await readImportMetadata(metadataPath) : undefined,
		references: extension === 'docx',
		outputDir,
	});
	return {
		pandocAst: runTransforms(parsePandocJson(downgradeFigures(ast)), importerFlags),
		references,
		media,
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
	const outputDir = await fs.mkdtemp(path.join(tmpDirPath, '.converted-'));
	const { pandocAst, references, media } = await getPandocAst({
		documentPath: document.tmpPath,
		metadataPath: metadata && metadata.tmpPath,
		preamblePaths: preambles.map((p) => p.tmpPath),
		supplementPaths: supplements.map((s) => s.tmpPath),
		outputDir,
		importerFlags,
	});
	const fragments = createFragments();
	const [extractedMedia, bibliographyItems] = await Promise.all([
		uploadExtractedMedia(media),
		extractBibliographyItems({
			bibliography,
			document,
			extractBibFromJats: !skipJatsBibExtraction,
			documentReferences: references,
		}),
		fragments.prepare(pandocAst.blocks),
	]);
	const resources = createTransformResources({
		sourceFiles: [...sourceFiles, ...extractedMedia],
		document,
		bibliographyItems,
		fragments,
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
		proposedMetadata,
		...(provideRawMetadata && { rawMetadata: getRawMetadata(pandocAst.meta) }),
	};
};

/** What a failed import tells the user: a fixed code and message, never converter output. */
export const importErrorFor = (error: unknown) => {
	const code = error instanceof ConversionError ? error.code : 'conversion_failed';
	return { code, message: conversionErrorMessage(code) };
};

export const importTask = async ({
	sourceFiles: clientSourceFilesList,
	importerFlags,
}: {
	sourceFiles: SourceFile[];
	importerFlags: ImporterFlags;
}) => {
	const tmpDirPath = await getTmpDirectoryPath();
	try {
		const sourceFiles = await downloadAndConvertFiles(clientSourceFilesList, tmpDirPath);
		return await importFiles({ sourceFiles, importerFlags, tmpDirPath });
	} catch (error) {
		if (!(error instanceof ConversionError)) {
			console.error('Import failed:', error);
		}
		return { error: importErrorFor(error) };
	} finally {
		await fs.rm(tmpDirPath, { recursive: true, force: true });
	}
};
