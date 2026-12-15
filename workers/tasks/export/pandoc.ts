import type { FileResult } from 'tmp-promise';

import type { DocJson } from 'types';
import type { PandocTarget } from 'utils/export/formats';

import type { NotesData, PandocFlag, PubMetadata } from './types';

import { emitPandocJson, fromProsemirror } from '@pubpub/prosemirror-pandoc';
import { ConversionError } from 'converter/protocol';
import { runTool } from 'converter/run';
import dateFormat from 'dateformat';
import fs from 'fs';
import os from 'os';
import path from 'path';
import YAML from 'yaml';

import { editorSchema, getReactedDocFromJson } from 'components/Editor';
import { getPathToCslFileForCitationStyleKind } from 'server/utils/citations';
import { normalizeOrcid } from 'utils/orcid';

import { rules } from '../import/rules';
import {
	getPandocNotesById,
	modifyJatsContentToIncludeUnstructuredNotes,
	type PandocNotes,
} from './notes';
import { runTransforms } from './transforms';
import { getAffiliations, getDedupedAffliations, getTmpFileForExtension } from './util';

const formatToTemplateExtension = {
	epub: 'epub3',
};

const getTemplatePath = (pandocTarget: string) => {
	const targetExtension = formatToTemplateExtension[pandocTarget] || pandocTarget;
	return path.join(__dirname, 'templates', `default.${targetExtension}`);
};

const httpsMediaOnlyFilterPath = path.join(__dirname, 'filters', 'httpsMediaOnly.lua');

export const createPandocArgs = (
	pandocTarget: PandocTarget,
	pandocFlags: PandocFlag[],
	tmpFilePath: string,
	metadataFilePath?: string,
	bibliographyFilePath?: string,
) => {
	// pandoc inexplicably does not include a default template for docx or odt
	const template = pandocTarget !== 'docx' && pandocTarget !== 'odt' && pandocTarget !== 'json';
	const targetPlusFlags =
		pandocTarget + pandocFlags.map((f) => `${f.enabled ? '+' : '-'}${f.name}`).join('');
	return [
		['-f', 'json'],
		['-t', targetPlusFlags],
		['-o', tmpFilePath],
		template && [`--template=${getTemplatePath(pandocTarget)}`],
		metadataFilePath && [`--metadata-file=${metadataFilePath}`],
		bibliographyFilePath && [`--bibliography=${bibliographyFilePath}`],
		['--citeproc'],
		[`--lua-filter=${httpsMediaOnlyFilterPath}`],
	]
		.filter((x): x is string[] => !!x)
		.reduce((acc, next) => [...acc, ...next], []);
};

const createCslJsonBibliographyFile = async (notes: PandocNotes) => {
	const cslJson = Object.values(notes).map((note) => {
		if (!note.id && note.structuredHtml) {
			note.id = note.structuredHtml;
		}
		return note.cslJson;
	});
	const file = await getTmpFileForExtension('json');
	fs.writeFileSync(file.path, JSON.stringify(cslJson));
	return file.path;
};

const createYamlMetadataFile = async (pubMetadata: PubMetadata, pandocTarget: PandocTarget) => {
	const {
		title,
		slug,
		attributions,
		publishedDateString,
		primaryCollectionMetadata,
		communityTitle,
		publisher,
		doi,
		citationStyle,
		license,
		pubUrl,
	} = pubMetadata;
	const cslFile = getPathToCslFileForCitationStyleKind(citationStyle);
	const dedupedAffiliations = getDedupedAffliations(attributions);
	const formattedAffiliations = dedupedAffiliations.map((aff, affIndex) => {
		return { id: affIndex, organization: aff };
	});
	const formattedAttributions = attributions.map((attr) => {
		if (pandocTarget === 'jats_archiving') {
			const publicEmail = 'publicEmail' in attr.user ? attr.user.publicEmail : null;
			const affiliationIds = getAffiliations(attr).map((aff) => {
				return dedupedAffiliations.indexOf(aff);
			});
			const orcid = normalizeOrcid(attr.user.orcid);

			return {
				...(attr.user.lastName && { surname: attr.user.lastName }),
				...(attr.user.firstName && { 'given-names': attr.user.firstName }),
				...(publicEmail && { email: publicEmail }),
				...(orcid && { orcid }),
				...(attr.affiliation && { affiliation: affiliationIds }),
			};
		}
		return attr.user.fullName;
	});
	const metadata = YAML.stringify({
		title,
		author: formattedAttributions,
		...(publishedDateString && {
			date: {
				day: dateFormat(publishedDateString, 'dd'),
				month: dateFormat(publishedDateString, 'mm'),
				year: dateFormat(publishedDateString, 'yyyy'),
			},
		}),
		journal: {
			title: communityTitle,
			...(primaryCollectionMetadata && {
				...(primaryCollectionMetadata.printIssn && {
					pissn: primaryCollectionMetadata.printIssn,
				}),
				...(primaryCollectionMetadata.electronicIssn && {
					eissn: primaryCollectionMetadata.electronicIssn,
				}),
			}),
			'publisher-name': publisher || communityTitle,
		},
		copyright: {
			text: license.full,
			type: license.short,
			...(license.link && { link: license.link }),
		},
		affiliation: formattedAffiliations,
		uri: pubUrl,
		article: {
			...(doi && { doi }),
			'elocation-id': slug,
			...(primaryCollectionMetadata && {
				...(primaryCollectionMetadata.issue && { issue: primaryCollectionMetadata.issue }),
				...(primaryCollectionMetadata.volume && {
					volume: primaryCollectionMetadata.volume,
				}),
			}),
		},
		'link-citations': true, // See https://github.com/jgm/pandoc/issues/6013#issuecomment-921409135
		...(cslFile && { csl: cslFile }),
	});
	const file = await getTmpFileForExtension('yaml');
	fs.writeFileSync(file.path, metadata);
	return file.path;
};

const createResources = (pandocNotes: PandocNotes) => {
	return {
		note: (id: string) => {
			return pandocNotes[id];
		},
	};
};

const getPandocFlags = (options: ExportWithPandocOptions): PandocFlag[] => {
	const { pandocTarget } = options;
	if (pandocTarget === 'jats_archiving') {
		return [{ name: 'element_citations', enabled: true }];
	}
	return [];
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

const callPandoc = async (pandocJson: object, args: string[]) => {
	const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'export-'));
	try {
		const result = await runTool('pandoc', ['+RTS', '-M2g', '-RTS', ...args], {
			cwd: home,
			stdin: JSON.stringify(pandocJson),
			timeoutMs: 5 * 60 * 1000,
			label: 'export pandoc',
		});
		if (!result.ok) {
			throw new ConversionError(
				result.reason === 'timed_out' ? 'timed_out' : 'conversion_failed',
			);
		}
	} finally {
		await fs.promises.rm(home, { recursive: true, force: true });
	}
};

type ExportWithPandocOptions = {
	pubDoc: DocJson;
	pandocTarget: PandocTarget;
	pubMetadata: PubMetadata;
	tmpFile: FileResult;
	notesData: NotesData;
};

export const exportWithPandoc = async (options: ExportWithPandocOptions) => {
	const { pandocTarget, pubMetadata, tmpFile, notesData } = options;
	const pandocNotes = getPandocNotesById(notesData);
	const pubDoc = reactPubDoc(options);
	const metadataFile = await createYamlMetadataFile(pubMetadata, pandocTarget);
	const bibliographyFile = await createCslJsonBibliographyFile(pandocNotes);
	const pandocFlags = getPandocFlags(options);
	const pandocArgs = createPandocArgs(
		pandocTarget,
		pandocFlags,
		tmpFile.path,
		metadataFile,
		bibliographyFile,
	);
	const preTransformedPandocAst = fromProsemirror(pubDoc, rules, {
		prosemirrorDocWidth: 675,
		resources: createResources(pandocNotes),
	}).asNode();
	const pandocAst = runTransforms(preTransformedPandocAst);
	const pandocJson = emitPandocJson(pandocAst);
	await callPandoc(pandocJson, pandocArgs);
	// At this point, pandoc has written the document to our temp file. Here
	// we do some additional post-processing.
	if (pandocTarget === 'jats_archiving') {
		const pandocOutput = fs.readFileSync(tmpFile.path).toString();
		const transformedOutput = modifyJatsContentToIncludeUnstructuredNotes(
			pandocOutput,
			pandocNotes,
		);
		fs.writeFileSync(tmpFile.path, transformedOutput);
	}
};
