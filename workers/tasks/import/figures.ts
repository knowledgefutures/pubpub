type PandocJson = any;

const isBlank = (inline: PandocJson) => ['Space', 'SoftBreak', 'LineBreak'].includes(inline.t);

const getSoleImage = (blocks: PandocJson[]) => {
	if (blocks.length !== 1 || !['Plain', 'Para'].includes(blocks[0].t)) {
		return null;
	}
	const inlines = blocks[0].c.filter((inline) => !isBlank(inline));
	return inlines.length === 1 && inlines[0].t === 'Image' ? inlines[0] : null;
};

const getCaptionInlines = (blocks: PandocJson[]) =>
	blocks
		.filter((block) => ['Plain', 'Para'].includes(block.t))
		.flatMap((block, index) => (index === 0 ? block.c : [{ t: 'Space' }, ...block.c]));

const figureToLegacyBlock = (figure: PandocJson) => {
	const [attr, [, captionBlocks], content] = figure.c;
	const image = getSoleImage(content);
	if (!image) {
		return { t: 'Div', c: [attr, [...content, ...captionBlocks]] };
	}
	const [[id, classes, keyvals], alt, [src, title]] = image.c;
	const caption = getCaptionInlines(captionBlocks);
	return {
		t: 'Para',
		c: [
			{
				t: 'Image',
				c: [
					[id || attr[0], classes, keyvals],
					caption.length ? caption : alt,
					[src, `fig:${title}`],
				],
			},
		],
	};
};

// Rewrites pandoc 3 Figure blocks into the pandoc 2 implicit figure shape
export const downgradeFigures = (node: PandocJson): PandocJson => {
	if (Array.isArray(node)) {
		return node.map(downgradeFigures);
	}
	if (node && typeof node === 'object') {
		const walked = Object.fromEntries(
			Object.entries(node).map(([key, value]) => [key, downgradeFigures(value)]),
		);
		return walked.t === 'Figure' ? figureToLegacyBlock(walked) : walked;
	}
	return node;
};
