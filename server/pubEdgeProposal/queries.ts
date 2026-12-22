import cheerio from 'cheerio';
import { Op } from 'sequelize';

import { Community, Pub } from 'server/models';
import { canViewPub } from 'server/pub/permissions';
import { fetchPublicUrl } from 'server/utils/publicFetch';
import { getOptionsForIncludedPub } from 'server/utils/queryHelpers/pubEdgeOptions';
import { stripAccessHashes } from 'server/utils/queryHelpers/stripAccessHashes';
import { pubEdgeQueries, runQueries } from 'server/utils/scrape';
import { expect } from 'utils/assert';
import { extractDoiFromUrl } from 'utils/crossref/parseDoi';
import { assignNotNull } from 'utils/objects';
import { parseUrl } from 'utils/urls';

const ensureFullUrlForExternalPublication = (externalPublication, responseUrl: string) => {
	const { origin } = expect(parseUrl(responseUrl));

	if (externalPublication.url && /^\//.test(externalPublication.url)) {
		const url = new URL(externalPublication.url, origin);

		return { ...externalPublication, url };
	}
	return { ...externalPublication, url: responseUrl.toString() };
};

export const createExternalPublicationFromCrossrefDoi = async (doi) => {
	const response = await fetch(`https://api.crossref.org/works/${doi}?mailto=dev@pubpub.org`);

	if (!response.ok) {
		return null;
	}

	const { message } = await response.json();
	const {
		abstract,
		author,
		DOI,
		title,
		URL,
		'published-online': publishedOnline,
		'published-print': publishedPrint,
	} = message;
	const contributors = author ? author.map(({ given, family }) => `${given} ${family}`) : [];

	let publicationDate: Date | null = null;

	const date = publishedOnline || publishedPrint;

	if (date) {
		publicationDate = new Date(date['date-parts']);
	}

	return {
		avatar: null,
		contributors,
		description: abstract,
		doi: DOI,
		publicationDate,
		title: Array.isArray(title) ? title[0] : title,
		url: URL,
	};
};

export const createPubEdgeProposalFromCrossrefDoi = async (doi: string) => {
	const externalPublication = await createExternalPublicationFromCrossrefDoi(doi);

	return externalPublication
		? {
				externalPublication,
			}
		: {
				externalPublication: {
					doi,
				},
			};
};

export const createExternalPublicationFromMicrodata = ($: ReturnType<typeof cheerio.load>) => {
	const script = $('script[type="application/ld+json"]').get(0);

	if (script) {
		try {
			const parsed = JSON.parse(expect($(script).html()));

			return {
				title: parsed.headline || parsed.alternativeHeadline || null,
				description: parsed.description || null,
				contributors: parsed.author
					? parsed.author.map((personOrOrganization) => personOrOrganization.name)
					: [],
				image: parsed.image ? parsed.image.url : null,
				publicationDate: parsed.datePublished ? new Date(parsed.datePublished) : null,
			};
		} catch (_error) {
			return {};
		}
	}

	return {};
};

export const createPubEdgeProposalFromArbitraryUrl = async (url: string) => {
	let response: Response;

	try {
		response = await fetchPublicUrl(url);
	} catch (e) {
		console.error('error fetching url', e);
		return null;
	}

	if (!response.ok) {
		// mayyyybe we can still get the DOI from here
		// if we get to this point, it makes no sense to fetch the doi again, this is just to set the doi param of the edge
		const doi = extractDoiFromUrl(parseUrl(url));
		if (doi) {
			return {
				externalPublication: {
					doi,
				},
			};
		}

		return null;
	}
	const $ = cheerio.load(await response.text());
	const externalPublicationFromSelectors = runQueries($, pubEdgeQueries);
	const externalPublicationFromMicrodata = createExternalPublicationFromMicrodata($);

	let externalPublication = assignNotNull(
		{},
		externalPublicationFromMicrodata,
		externalPublicationFromSelectors,
	);

	const { doi } = externalPublication;

	if (doi) {
		const externalPublicationFromCrossrefDoi =
			await createExternalPublicationFromCrossrefDoi(doi);

		externalPublication = assignNotNull(
			{},
			externalPublicationFromCrossrefDoi,
			externalPublication,
		);
	}

	return {
		externalPublication: ensureFullUrlForExternalPublication(externalPublication, response.url),
	};
};

export const getPubDataFromUrl = async (url: URL, userId: string) => {
	const { hostname, pathname } = url;
	const matches = pathname.match(/^\/pub\/(\w+)/);

	if (!matches) {
		return null;
	}

	const communityName = hostname.split('.')[0];
	const slug = matches[1];

	const community = await Community.findOne({
		where: {
			[Op.or]: [{ domain: hostname }, { subdomain: communityName }],
		},
	});

	if (!community) {
		return null;
	}

	const pub = await Pub.findOne({
		where: {
			communityId: community.id,
			slug,
		},
		include: getOptionsForIncludedPub({ includeCommunity: false }),
	});

	if (!pub || !(await canViewPub({ userId, pubId: pub.id }))) {
		return null;
	}

	return stripAccessHashes(pub);
};
