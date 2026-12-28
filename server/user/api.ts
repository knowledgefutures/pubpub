import { Router } from 'express';
import { z } from 'zod';

import { getCommunityIdsFromOrgMemberships } from 'server/orgMember/queries';
import { BadRequestError, NotFoundError } from 'server/utils/errors';
import { handleHoneypotTriggered, isHoneypotFilled } from 'server/utils/honeypot';
import { wrap } from 'server/wrap';

import { Collection, Community, Member, Pub } from '../models';
import { getPermissions } from './permissions';
import { getSuggestedEditsUserInfo, updateUser } from './queries';

export const router = Router();

const getRequestIds = (req) => {
	const user = req.user || {};
	return {
		userId: user.id,
		submittedUserId: req.body.userId,
		email: req.body.email ? req.body.email.toLowerCase().trim() : null,
		hash: req.body.hash || null,
	};
};

const uuidParser = z.string().uuid();

router.get(
	'/api/users/communities',
	wrap(async (req, res) => {
		if (!req.user?.id) {
			throw new BadRequestError();
		}
		const members = await Member.findAll({
			where: { userId: req.user.id },
			attributes: [],
			include: [
				{ model: Community, as: 'community', required: false },
				{
					model: Pub,
					as: 'pub',
					required: false,
					attributes: [],
					include: [{ model: Community, as: 'community' }],
				},
				{
					model: Collection,
					as: 'collection',
					required: false,
					attributes: [],
					include: [{ model: Community, as: 'community' }],
				},
			],
		});
		const orgCommunityIds = await getCommunityIdsFromOrgMemberships(req.user.id);
		const orgCommunities = orgCommunityIds.length
			? await Community.findAll({ where: { id: orgCommunityIds } })
			: [];
		const seen = new Set<string>();
		const communities = [
			...members.map((m) => m.community ?? m.pub?.community ?? m.collection?.community),
			...orgCommunities,
		]
			.filter((c): c is Community => {
				if (!c || seen.has(c.id)) return false;
				seen.add(c.id);
				return true;
			})
			.sort((a, b) => a.title.localeCompare(b.title))
			.map((c) => ({
				id: c.id,
				title: c.title,
				subdomain: c.subdomain,
				domain: c.domain,
				avatar: c.avatar,
				headerLogo: c.headerLogo,
				accentColorDark: c.accentColorDark,
			}));

		return res.status(200).json(communities);
	}),
);

router.get(
	'/api/users/:id',
	wrap(async (req, res) => {
		const { id } = req.params;
		if (!id || !uuidParser.safeParse(id).success) {
			throw new BadRequestError();
		}

		const userInfo = await getSuggestedEditsUserInfo(id);
		if (!userInfo) {
			throw new NotFoundError();
		}

		return res.status(201).json(userInfo);
	}),
);

router.put('/api/users', (req, res) => {
	getPermissions(getRequestIds(req))
		.then((permissions) => {
			if (!permissions.update) {
				throw new Error('Not Authorized');
			}
			return updateUser(req.body, permissions.update, req);
		})
		.then((updatedValues) => res.status(201).json(updatedValues))
		.catch((err) => {
			console.error('Error in putUser: ', err);
			return res.status(500).json(err instanceof Error ? err.message : 'Error');
		});
});

router.put('/api/users/fromForm', async (req, res) => {
	try {
		const permissions = await getPermissions(getRequestIds(req));
		if (!permissions.update) {
			throw new Error('Not Authorized');
		}
		if (isHoneypotFilled(req.body)) {
			if (req.user?.id)
				await handleHoneypotTriggered(req.user.id, 'edit-user', req.body._honeypot, {
					content: req.body.fullName ? `name: ${req.body.fullName}` : undefined,
				});
		}
		const body = { ...req.body };
		delete body._honeypot;
		const updatedValues = await updateUser(body, permissions.update, req);
		return res.status(201).json(updatedValues);
	} catch (err) {
		console.error('Error in putUser fromForm: ', err);
		return res.status(500).json(err instanceof Error ? err.message : 'Error');
	}
});
