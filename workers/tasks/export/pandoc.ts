import type { FileResult } from 'tmp-promise';

import type { DocJson } from 'types';
import type { PandocTarget } from 'utils/export/formats';

import type { NotesData, PubMetadata } from './types';

import { emitPandocJson, fromProsemirror } from '@pubpub/prosemirror-pandoc';
import { convertExport } from 'converter/client';
import {
	ConversionError,
	type ExportMetadata,
	type ExportTarget,
	exportEmbedsMedia,
	exportTargets,
} from 'converter/protocol';
import dateFormat from 'dateformat';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { editorSchema, getReactedDocFromJson } from 'components/Editor';
import { normalizeOrcid } from 'utils/orcid';

import { createFragments } from '../import/fragments';
import { rules } from '../import/rules';
import { fetchExportMedia } from './media';
import {
	getPandocNotesById,
	modifyJatsContentToIncludeUnstructuredNotes,
	type PandocNotes,
} from './notes';
import { runTransforms } from './transforms';
import { getAffiliations, getDedupedAffliations } from './util';

const cslJsonReferences = (notes: PandocNotes) =>
	Object.values(notes).map((note) => {
		if (!note.id && note.structuredHtml) {
			note.id = note.structuredHtml;
		}
		return note.cslJson;
	});

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
const optionalText = (value: unknown) =>
	value === null || value === undefined || value === '' ? undefined : String(value);

/** The metadata pandoc gets for an export, built only from these fields. */
export const getExportMetadata = (
	pubMetadata: PubMetadata,
	pandocTarget: ExportTarget,
): ExportMetadata => {
	const {
		title,
		slug,
		attributions,
		publishedDateString,
		primaryCollectionMetadata,
		communityTitle,
		publisher,
		doi,
		license,
		pubUrl,
	} = pubMetadata;
	const dedupedAffiliations = getDedupedAffliations(attributions);
	const author = attributions.map((attr) => {
		if (pandocTarget === 'jats_archiving') {
			const publicEmail = 'publicEmail' in attr.user ? attr.user.publicEmail : null;
			return {
				surname: optionalText(attr.user.lastName),
				'given-names': optionalText(attr.user.firstName),
				email: optionalText(publicEmail),
				orcid: optionalText(normalizeOrcid(attr.user.orcid)),
				affiliation: attr.affiliation
					? getAffiliations(attr).map((aff) => dedupedAffiliations.indexOf(aff))
					: undefined,
			};
		}
		return text(attr.user.fullName);
	});
	const collection = primaryCollectionMetadata ?? {};
	return {
		title: text(title),
		author,
		...(publishedDateString && {
			date: {
				day: dateFormat(publishedDateString, 'dd'),
				month: dateFormat(publishedDateString, 'mm'),
				year: dateFormat(publishedDateString, 'yyyy'),
			},
		}),
		journal: {
			title: text(communityTitle),
			pissn: optionalText(collection.printIssn),
			eissn: optionalText(collection.electronicIssn),
			'publisher-name': text(publisher || communityTitle),
		},
		copyright: {
			text: text(license.full),
			type: text(license.short),
			link: optionalText(license.link),
		},
		affiliation: dedupedAffiliations.map((organization, id) => ({
			id,
			organization: text(organization),
		})),
		uri: text(pubUrl),
		article: {
			doi: optionalText(doi),
			'elocation-id': text(slug),
			issue: optionalText(collection.issue),
			volume: optionalText(collection.volume),
		},
	};
};

const createResources = (pandocNotes: PandocNotes) => {
	return {
		note: (id: string) => {
			return pandocNotes[id];
		},
	};
};

const reactPubDoc = (options: ExportWithPandocOptions) => {
	const { pubDoc, pubMetadata, notesData } = options;
	return getReactedDocFromJson(
		pubDoc,
		editorSchema,
		notesData.noteManager,
		pubMetadata.nodeLabels,
	);
};

type ExportWithPandocOptions = {
	pubDoc: DocJson;
	pandocTarget: PandocTarget;
	pubMetadata: PubMetadata;
	tmpFile: FileResult;
	notesData: NotesData;
};

const isExportTarget = (target: string): target is ExportTarget =>
	exportTargets.includes(target as ExportTarget);

/** Converts a doc to pandoc JSON, asking the converter for fragments until none are missing. */
export const toPandocJson = async (pubDoc: DocJson, pandocNotes: PandocNotes) => {
	const fragments = createFragments();
	const resources = { ...createResources(pandocNotes), fragments };
	const transform = () =>
		fromProsemirror(pubDoc, rules, { prosemirrorDocWidth: 675, resources }).asNode();
	let pandocAst = transform();
	for (let round = 0; round < 3; round++) {
		// biome-ignore lint/performance/noAwaitInLoops: each round converts what the last one found
		if (!(await fragments.convertMissing())) {
			break;
		}
		pandocAst = transform();
	}
	return emitPandocJson(runTransforms(pandocAst));
};

export const exportWithPandoc = async (options: ExportWithPandocOptions) => {
	const { pandocTarget, pubMetadata, tmpFile, notesData } = options;
	if (!isExportTarget(pandocTarget)) {
		throw new ConversionError('unsupported_format');
	}
	const pandocNotes = getPandocNotesById(notesData);
	const references = cslJsonReferences(pandocNotes);
	const pandocJson = await toPandocJson(reactPubDoc(options), pandocNotes);
	const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'export-'));
	try {
		const { document, media } = exportEmbedsMedia(pandocTarget)
			? await fetchExportMedia(pandocJson, workDir)
			: { document: pandocJson, media: [] };
		const output = await convertExport({
			target: pandocTarget,
			document,
			references,
			media,
			metadata: getExportMetadata(pubMetadata, pandocTarget),
			citationStyle: pubMetadata.citationStyle,
			workDir,
		});
		await fs.promises.writeFile(tmpFile.path, output);
	} finally {
		await fs.promises.rm(workDir, { recursive: true, force: true });
	}
	if (pandocTarget === 'jats_archiving') {
		const pandocOutput = fs.readFileSync(tmpFile.path).toString();
		const transformedOutput = modifyJatsContentToIncludeUnstructuredNotes(
			pandocOutput,
			pandocNotes,
		);
		fs.writeFileSync(tmpFile.path, transformedOutput);
	}
};
