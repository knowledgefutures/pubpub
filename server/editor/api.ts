import { Router } from 'express';

import { getStructuredCitations } from 'server/utils/citations';
import { renderToKatexString } from 'utils/katex';

export const router = Router();

const maxStructuredValues = 100;

// The ID at the end of a gist's URL, or on its own
const gistIdPattern = /(?:^|\/)([0-9a-f]+)\/?(?:[?#].*)?$/i;

router.post('/api/editor/citation-format', (req, res) => {
	const { structuredValues, citationStyleKind, inlineStyleKind } = req.body;
	if (
		!Array.isArray(structuredValues) ||
		structuredValues.length > maxStructuredValues ||
		!structuredValues.every((value) => typeof value === 'string')
	) {
		return res.status(400).json({ error: 'Invalid citations' });
	}
	return getStructuredCitations(structuredValues, citationStyleKind, inlineStyleKind)
		.then((output) => res.status(200).json(output))
		.catch((err) => res.status(500).json(err));
});

router.post('/api/editor/latex-render', (req, res) => {
	try {
		const renderedHTML = renderToKatexString(req.body.value, {
			displayMode: req.body.isBlock,
			throwOnError: false,
		});
		return res.status(200).json(renderedHTML);
	} catch (_err) {
		return res.status(201).json('<div class="pub-latex-error">Error rendering equation</div>');
	}
});

router.get('/api/editor/embed', (req, res) => {
	const { type, input } = req.query;
	if (typeof input !== 'string') {
		return res.status(400).json('Invalid input');
	}
	const url = encodeURIComponent(input);
	const oembedUrls = {
		youtube: `https://www.youtube.com/oembed?url=${url}&format=json`,
		codepen: `https://codepen.io/api/oembed?url=${url}&format=json`,
		vimeo: `https://vimeo.com/api/oembed.json?url=${url}`,
		soundcloud: `https://soundcloud.com/oembed?url=${url}&format=json`,
		twitter: `https://publish.twitter.com/oembed?url=${url}&format=json`,
	};
	const oembedUrl = oembedUrls[type as string];
	if (!oembedUrl) {
		if (type === 'github') {
			const gistId = input.match(gistIdPattern)?.[1];
			if (!gistId) {
				return res.status(400).json('Invalid input');
			}
			// GitHub API requests require a user agent: https://developer.github.com/v3/#user-agent-required
			return fetch(`https://api.github.com/gists/${gistId}`, {
				headers: {
					'User-Agent': 'pubpub',
				},
			})
				.then((r) => {
					if (!r.ok) throw new Error(`GitHub API error: ${r.status}`);
					return r.json();
				})
				.then((result) => {
					return res.status(200).json({
						title: `${result.description}`,
						html: `<html><head></head><body><style type="text/css">.gist-file .gist-data {max-height: 730px;}</style><script src="${result.html_url}.js"></script></body></html>`,
					});
				})
				.catch((err) => {
					console.warn(err);
					return res.status(500).json(err);
				});
		}
		return res.status(400).json('Type not supported');
	}

	return fetch(oembedUrl)
		.then((r) => {
			if (!r.ok) throw new Error(`Oembed error: ${r.status}`);
			return r.json();
		})
		.then((result) => {
			return res.status(200).json(result);
		})
		.catch((err) => {
			return res.status(500).json(err);
		});
});
