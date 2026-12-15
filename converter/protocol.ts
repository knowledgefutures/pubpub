import { z } from 'zod';

import { citationStyles } from 'utils/citations';
import { pandocFormatArray } from 'utils/import/formats';

export const conversionErrorCodes = [
	'conversion_failed',
	'unsupported_format',
	'too_large',
	'timed_out',
	'busy',
	'bad_request',
	'unavailable',
	'wrong_file_type',
] as const;

export type ConversionErrorCode = (typeof conversionErrorCodes)[number];

const messages: Record<ConversionErrorCode, string> = {
	conversion_failed: 'The file could not be converted.',
	unsupported_format: 'This file format is not supported.',
	too_large: 'The file is too large to convert.',
	timed_out: 'Converting the file took too long.',
	busy: 'The converter is busy. Please try again in a few minutes.',
	bad_request: 'The file could not be converted.',
	unavailable: 'The converter is unavailable. Please try again later.',
	wrong_file_type: "The file's contents don't match its type.",
};

export const isConversionErrorCode = (value: unknown): value is ConversionErrorCode =>
	conversionErrorCodes.includes(value as ConversionErrorCode);

/** A failed conversion. Its message is the code; `userMessage` is safe to show. */
export class ConversionError extends Error {
	readonly code: ConversionErrorCode;

	constructor(code: ConversionErrorCode) {
		super(code);
		this.name = 'ConversionError';
		this.code = code;
	}

	get userMessage() {
		return messages[this.code];
	}
}

export const conversionErrorMessage = (code: ConversionErrorCode) => messages[code];

export const limits = {
	requestBytes: 120 * 1024 * 1024,
	files: 250,
	exportMedia: 200,
	exportMediaBytes: 80 * 1024 * 1024,
	exportReferences: 5000,
	mediaFiles: 500,
	mediaBytes: 200 * 1024 * 1024,
	fragments: 500,
	fragmentBytes: 1024 * 1024,
	metadataString: 5000,
	metadataItems: 200,
};

/** Names files have on the wire: no paths, nothing pandoc would read as an option. */
export const fileNamePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(\.[A-Za-z0-9]{1,10})?$/;

/** Extracted media are returned under this directory. */
export const mediaDirectory = '_extracted';
export const mediaNamePattern = /^_extracted\/\d{1,4}\.[a-z]{3,4}$/;

const metadataString = z
	.string()
	.max(limits.metadataString)
	.or(z.number().or(z.boolean()).transform(String));

type PlainValue = string | PlainValue[] | { [key: string]: PlainValue };

const plainValue: z.ZodType<PlainValue, z.ZodTypeDef, unknown> = z.lazy(() =>
	z.union([
		metadataString,
		z.array(plainValue).max(limits.metadataItems),
		z
			.record(z.string().max(100), plainValue)
			.refine((record) => Object.keys(record).length <= limits.metadataItems),
	]),
);

const author = z.union([
	metadataString,
	z
		.record(z.string().max(100), metadataString)
		.refine((record) => Object.keys(record).length <= 20),
]);

/** The only metadata the importer reads; pandoc gets nothing else from the user. */
export const importMetadataSchema = z
	.object({
		title: metadataString,
		subtitle: metadataString,
		date: metadataString,
		slug: metadataString,
		author: z.array(author).max(limits.metadataItems),
		authors: z.array(author).max(limits.metadataItems),
		pubMetadata: plainValue,
	})
	.partial()
	.strict();

export type ImportMetadata = z.infer<typeof importMetadataSchema>;

export const bibliographyFormats = ['biblatex', 'bibtex', 'csljson', 'ris', 'endnotexml'] as const;
export type BibliographyFormat = (typeof bibliographyFormats)[number];

export const fragmentConversions = ['htmlToJson', 'jsonToHtml', 'jsonToPlain'] as const;
export type FragmentConversion = (typeof fragmentConversions)[number];

const fileName = z.string().regex(fileNamePattern);

export const exportTargets = [
	'docx',
	'epub',
	'markdown',
	'odt',
	'plain',
	'jats_archiving',
	'latex',
	'json',
] as const;
export type ExportTarget = (typeof exportTargets)[number];

/** Targets that embed images, which the worker fetches and sends along. */
export const exportEmbedsMedia = (target: ExportTarget) =>
	target === 'docx' || target === 'epub' || target === 'odt';

const text = z.string().max(limits.metadataString);
const optionalText = text.optional();

/** Everything export passes to pandoc as metadata. */
export const exportMetadataSchema = z
	.object({
		title: text,
		author: z
			.array(
				z.union([
					text,
					z
						.object({
							surname: optionalText,
							'given-names': optionalText,
							email: optionalText,
							orcid: optionalText,
							affiliation: z.array(z.number().int().min(0)).max(100).optional(),
						})
						.strict(),
				]),
			)
			.max(limits.metadataItems * 5),
		date: z.object({ day: text, month: text, year: text }).strict().optional(),
		journal: z
			.object({
				title: text,
				pissn: optionalText,
				eissn: optionalText,
				'publisher-name': text,
			})
			.strict(),
		copyright: z.object({ text, type: text, link: optionalText }).strict(),
		affiliation: z
			.array(z.object({ id: z.number().int().min(0), organization: text }).strict())
			.max(limits.metadataItems * 5),
		uri: text,
		article: z
			.object({
				doi: optionalText,
				'elocation-id': text,
				issue: optionalText,
				volume: optionalText,
			})
			.strict(),
	})
	.strict();

export type ExportMetadata = z.infer<typeof exportMetadataSchema>;

const citationStyle = z.string().refine((key) => citationStyles.some((style) => style.key === key));

export const converterRequestSchema = z.discriminatedUnion('op', [
	z
		.object({
			op: z.literal('document'),
			format: z.enum(pandocFormatArray),
			document: fileName,
			preambles: z.array(fileName).max(20).default([]),
			supplements: z.array(fileName).max(20).default([]),
			metadata: importMetadataSchema.optional(),
			references: z.boolean().default(false),
		})
		.strict(),
	z
		.object({
			op: z.literal('bibliography'),
			format: z.enum(bibliographyFormats),
			file: fileName,
		})
		.strict(),
	z
		.object({
			op: z.literal('image'),
			from: z.enum(['pdf', 'tiff']),
			file: fileName,
		})
		.strict(),
	z
		.object({
			op: z.literal('fragments'),
			items: z
				.array(
					z
						.object({
							conversion: z.enum(fragmentConversions),
							input: z.string().max(limits.fragmentBytes),
						})
						.strict(),
				)
				.max(limits.fragments),
		})
		.strict(),
	z
		.object({
			op: z.literal('export'),
			target: z.enum(exportTargets),
			document: fileName,
			references: fileName.optional(),
			media: z.array(fileName).max(limits.exportMedia).default([]),
			metadata: exportMetadataSchema,
			citationStyle,
		})
		.strict(),
]);

export type ConverterRequest = z.input<typeof converterRequestSchema>;
export type ParsedConverterRequest = z.infer<typeof converterRequestSchema>;

const cslItems = z.array(z.record(z.unknown()));

export const converterResultSchemas = {
	document: z.object({
		ast: z.record(z.unknown()),
		references: cslItems.optional(),
	}),
	bibliography: z.object({ references: cslItems }),
	image: z.object({ file: fileName }),
	fragments: z.object({ results: z.array(z.string().nullable()) }),
	export: z.object({ file: fileName }),
};

export type ConverterResult<Op extends ConverterRequest['op']> = z.infer<
	(typeof converterResultSchemas)[Op]
>;
