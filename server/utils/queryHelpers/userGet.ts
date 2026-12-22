import { attributesPublicUser, Pub, PubAttribution, SpamTag, User } from 'server/models';
import { getInitialDataForPubs } from 'server/pub/queryMany';

import buildPubOptions from './pubOptions';
import sanitizePub from './pubSanitize';

const publicProfileAttributes = [
	...attributesPublicUser,
	'bio',
	'location',
	'website',
	'facebook',
	'twitter',
	'github',
	'instagram',
	'mastodon',
	'linkedin',
	'bluesky',
	'googleScholar',
	'createdAt',
];

/* The visitor's rights in the current scope don't apply to pubs outside it */
const getInitialDataByPubId = async (initialData, pubs) => {
	const { communityData, scopeData, loginData, locationData } = initialData;
	const pubIds = pubs.filter((pub) => pub.communityId === communityData.id).map((pub) => pub.id);
	const outsideData = {
		...initialData,
		loginData: locationData.isBasePubPub ? loginData : {},
		scopeData: { ...scopeData, activePermissions: {} },
	};
	if (!pubIds.length) {
		return () => outsideData;
	}
	const getInitialDataInCommunity = await getInitialDataForPubs(initialData, pubIds);
	return (pubId: string) =>
		pubIds.includes(pubId) ? getInitialDataInCommunity(pubId) : outsideData;
};

export default async (slug, initialData) => {
	const sanitizedSlug = slug.toLowerCase();
	const isSuperAdmin = !!initialData.loginData?.isSuperAdmin;
	const userData = await User.findOne({
		where: {
			slug: sanitizedSlug,
		},
		attributes: publicProfileAttributes,
		include: [
			{
				model: PubAttribution,
				as: 'attributions',
				required: false,
				include: [
					{
						model: Pub,
						as: 'pub',
						...buildPubOptions({
							isPreview: true,
							getMembers: true,
							getCommunity: true,
							getCollections: true,
						}),
					},
				],
			},
			...(isSuperAdmin ? [{ model: SpamTag, as: 'spamTag', required: false }] : []),
		],
	});

	if (!userData) {
		throw new Error('User Not Found');
	}

	const serializedUserData = userData.toJSON();
	const getInitialDataForPub = await getInitialDataByPubId(
		initialData,
		(serializedUserData.attributions || []).map((attribution) => attribution.pub),
	);
	const finalUserData = {
		...serializedUserData,
		attributions: (serializedUserData.attributions || [])
			.map((attribution) => {
				const sanitizedPub = sanitizePub(
					attribution.pub,
					getInitialDataForPub(attribution.pubId),
				);
				return {
					...attribution,
					pub: sanitizedPub,
				};
			})
			.filter((attribution) => {
				return !!attribution.pub;
			}),
	};

	return finalUserData;
};
