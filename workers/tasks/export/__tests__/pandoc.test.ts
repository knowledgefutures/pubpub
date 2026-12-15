import { spawnSync } from 'child_process';
import { convertExport } from 'converter/client';
import { exportMetadataSchema } from 'converter/protocol';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';

import { editorSchema } from 'components/Editor';

import { fetchExportMedia } from '../media';
import { isAllowedExportMediaUrl } from '../mediaUrls';
import { getExportMetadata, toPandocJson } from '../pandoc';

const docWithImage = (url: string) =>
	editorSchema
		.nodeFromJSON({
			type: 'doc',
			content: [
				{ type: 'image', attrs: { id: 'img', url, altText: 'Alt words', caption: '' } },
			],
		})
		.toJSON();

const imageJson = async (url: string) => JSON.stringify(await toPandocJson(docWithImage(url), {}));

describe('isAllowedExportMediaUrl', () => {
	it('allows only https URLs', () => {
		expect(isAllowedExportMediaUrl('https://assets.pubpub.org/abc/image.png')).toBe(true);
		expect(isAllowedExportMediaUrl('http://assets.pubpub.org/abc/image.png')).toBe(false);
		expect(isAllowedExportMediaUrl('/tmp/image.png')).toBe(false);
		expect(isAllowedExportMediaUrl('image.png')).toBe(false);
		expect(isAllowedExportMediaUrl('file:///tmp/image.png')).toBe(false);
		expect(isAllowedExportMediaUrl('https:///tmp/image.png')).toBe(false);
		expect(isAllowedExportMediaUrl(null)).toBe(false);
	});
});

describe('image export rule', () => {
	it('keeps https images', async () => {
		const json = await imageJson('https://assets.pubpub.org/abc/image.png');
		expect(json).toContain('"t":"Image"');
		expect(json).toContain('https://assets.pubpub.org/abc/image.png');
	});

	it('replaces other image sources with their alt text', async () => {
		const json = await imageJson('/tmp/image.png');
		expect(json).not.toContain('"t":"Image"');
		expect(json).not.toContain('/tmp/image.png');
		expect(json).toContain('Alt');
	});
});

const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
	'base64',
);

const pubMetadata = {
	communityId: 'c',
	title: 'Exported title',
	slug: 'slug',
	pubUrl: 'https://example.pubpub.org/pub/slug',
	doi: null,
	publishedDateString: null,
	updatedDateString: null,
	communityTitle: 'Community',
	accentColor: '#000',
	attributions: [],
	citationStyle: 'apa',
	citationInlineStyle: 'count',
	nodeLabels: {},
	license: { full: 'CC-BY 4.0', short: 'CC-BY', link: 'https://creativecommons.org/' },
	hostname: 'example.pubpub.org',
} as any;

const richDoc = editorSchema
	.nodeFromJSON({
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: [
					{ type: 'text', text: 'Some ' },
					{ type: 'text', text: 'code', marks: [{ type: 'code' }] },
					{
						type: 'citation',
						attrs: { id: 'n1', value: '', unstructuredValue: '<b>Cited</b>' },
					},
					{ type: 'footnote', attrs: { id: 'n2', value: '<p>Footnote words</p>' } },
				],
			},
			{
				type: 'image',
				attrs: {
					id: 'i1',
					url: 'https://assets.pubpub.org/a/one.png',
					altText: '<em>Alt one</em>',
					caption: '<p>Caption words</p>',
				},
			},
			{
				type: 'image',
				attrs: {
					id: 'i2',
					url: 'https://assets.pubpub.org/a/missing.png',
					altText: 'Alt two',
					caption: '',
				},
			},
		],
	})
	.toJSON();

const notes = {
	n1: { id: 'n1', unstructuredHtml: '<b>Cited</b>', structuredHtml: '', cslJson: { id: 'n1' } },
	n2: {
		id: 'n2',
		unstructuredHtml: '<p>Footnote words</p>',
		structuredHtml: '',
		cslJson: { id: 'n2' },
	},
} as any;

describe('export through the converter', () => {
	let dir: string;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-test-'));
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('converts every fragment the export rules need', async () => {
		const json = JSON.stringify(await toPandocJson(richDoc, notes));
		expect(json).toContain('"t":"Code"');
		expect(json).toContain('"code"');
		expect(json).toContain('"Cited"');
		expect(json).toContain('"Footnote"');
		expect(json).toContain('"Caption"');
		expect(json).toContain('"t":"Emph"');
	});

	it('embeds fetched images and turns the rest into alt text', async () => {
		const pandocJson = await toPandocJson(richDoc, notes);
		const fetchFile = vi.fn(async (url: string | URL) => {
			if (String(url).endsWith('one.png')) {
				return png;
			}
			throw new Error('Address not allowed');
		});
		const { document, media } = await fetchExportMedia(pandocJson, dir, { fetchFile });
		expect(fetchFile).toHaveBeenCalledTimes(2);
		expect(media.map((file) => file.name)).toEqual(['m0.png']);
		const output = await convertExport({
			target: 'docx',
			document,
			references: [],
			media,
			metadata: getExportMetadata(pubMetadata, 'docx'),
			citationStyle: 'apa',
			workDir: dir,
		});
		fs.writeFileSync(path.join(dir, 'out.docx'), output);
		const unzip = spawnSync('unzip', ['-l', path.join(dir, 'out.docx')]);
		expect(unzip.stdout.toString()).toMatch(/word\/media\/.+\.png/);
		const text = spawnSync('unzip', [
			'-p',
			path.join(dir, 'out.docx'),
			'word/document.xml',
		]).stdout.toString();
		expect(text).toContain('Alt two');
		expect(text).not.toContain('missing.png');
	});

	it('drops images that are not https or embedded, and raw media', async () => {
		const document = {
			'pandoc-api-version': [1, 23, 1],
			meta: {},
			blocks: [
				{ t: 'RawBlock', c: ['html', '<img src="/tmp/local.png">'] },
				{
					t: 'Para',
					c: [
						{ t: 'Image', c: [['', [], []], [], ['file:///tmp/local.png', '']] },
						{
							t: 'Image',
							c: [['', [], []], [], ['https://assets.pubpub.org/a.png', '']],
						},
					],
				},
			],
		};
		const output = await convertExport({
			target: 'json',
			document,
			references: [],
			media: [],
			metadata: getExportMetadata(pubMetadata, 'json'),
			citationStyle: 'apa',
			workDir: dir,
		});
		const text = output.toString();
		expect(text).not.toContain('/tmp/local.png');
		expect(text).toContain('https://assets.pubpub.org/a.png');
	});

	it('takes metadata only from the request', async () => {
		const canary = path.join(dir, 'canary.json');
		fs.writeFileSync(
			canary,
			JSON.stringify([{ id: 'k', type: 'book', title: 'CANARY-TITLE' }]),
		);
		const cite = {
			t: 'Cite',
			c: [
				[
					{
						citationId: 'k',
						citationPrefix: [],
						citationSuffix: [],
						citationMode: { t: 'NormalCitation' },
						citationNoteNum: 1,
						citationHash: 0,
					},
				],
				[{ t: 'Str', c: '[k]' }],
			],
		};
		const str = (value: string) => ({ t: 'MetaInlines', c: [{ t: 'Str', c: value }] });
		const document = {
			'pandoc-api-version': [1, 23, 1],
			meta: {
				bibliography: str(canary),
				csl: str(canary),
				'citation-abbreviations': str(canary),
			},
			blocks: [{ t: 'Para', c: [cite] }],
		};
		const output = await convertExport({
			target: 'plain',
			document,
			references: [],
			media: [],
			metadata: getExportMetadata(pubMetadata, 'plain'),
			citationStyle: 'apa',
			workDir: dir,
		});
		expect(output.toString()).not.toContain('CANARY');
		expect(output.toString()).toContain('Exported title');
	});

	it('refuses metadata keys outside the allowlist', () => {
		const metadata = getExportMetadata(pubMetadata, 'jats_archiving');
		expect(exportMetadataSchema.safeParse(metadata).success).toBe(true);
		for (const key of ['csl', 'bibliography', 'citation-style', 'citation-abbreviations']) {
			expect(
				exportMetadataSchema.safeParse({ ...metadata, [key]: '/etc/hosts' }).success,
			).toBe(false);
		}
	});
});
