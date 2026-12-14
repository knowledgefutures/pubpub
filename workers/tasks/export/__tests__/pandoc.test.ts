import { emitPandocJson, fromProsemirror } from '@pubpub/prosemirror-pandoc';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { editorSchema } from 'components/Editor';

import { rules } from '../../import/rules';
import { isAllowedExportMediaUrl } from '../mediaUrls';
import { createPandocArgs } from '../pandoc';

const docWithImage = (url: string) =>
	editorSchema
		.nodeFromJSON({
			type: 'doc',
			content: [
				{ type: 'image', attrs: { id: 'img', url, altText: 'Alt words', caption: '' } },
			],
		})
		.toJSON();

const toPandocJson = (url: string) =>
	JSON.stringify(
		emitPandocJson(
			fromProsemirror(docWithImage(url), rules, {
				prosemirrorDocWidth: 675,
				resources: { note: () => ({}) },
			}).asNode(),
		),
	);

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
	it('keeps https images', () => {
		const json = toPandocJson('https://assets.pubpub.org/abc/image.png');
		expect(json).toContain('"t":"Image"');
		expect(json).toContain('https://assets.pubpub.org/abc/image.png');
	});

	it('replaces other image sources with their alt text', () => {
		const json = toPandocJson('/tmp/image.png');
		expect(json).not.toContain('"t":"Image"');
		expect(json).not.toContain('/tmp/image.png');
		expect(json).toContain('Alt');
	});
});

describe('pandoc media filter', () => {
	it('drops non-https media from the body and metadata', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pandoc-media-'));
		const outPath = path.join(dir, 'out.json');
		const metadataPath = path.join(dir, 'meta.yaml');
		fs.writeFileSync(
			metadataPath,
			'title: "Title ![x](/tmp/local.png) <img src=\\"/tmp/local.png\\">"\n',
		);
		const input = {
			'pandoc-api-version': [1, 22, 2, 1],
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
		const proc = spawnSync('pandoc', createPandocArgs('json', [], outPath, metadataPath), {
			input: JSON.stringify(input),
		});
		expect(proc.status).toBe(0);
		const output = fs.readFileSync(outPath, 'utf8');
		fs.rmSync(dir, { recursive: true, force: true });
		expect(output).not.toContain('/tmp/local.png');
		expect(output).toContain('https://assets.pubpub.org/a.png');
		expect(output).toContain('Title');
	});
});
