import type * as types from 'types';

import React from 'react';

import { Router } from 'express';
import { Op } from 'sequelize';

import { filtersById as spamFiltersById } from 'client/containers/SuperAdminDashboard/CommunitySpam/filters';
import { filtersById as spamUsersFiltersById } from 'client/containers/SuperAdminDashboard/UserSpam/filters';
import {
	getContentMentionsForDomain,
	getContentSearchCounts,
	getContentSearchPubs,
	getContentSearchPubsByPhrase,
} from 'server/community/contentSearchQueries';
import {
	getActivityFeed,
	getEduCollaborators,
	getEduDomainDetailData,
	getEduDomainSummaries,
} from 'server/community/eduQueries';
import { getAllTemplates } from 'server/communityTemplate/queries';
import { getRedepositPlan, RedepositError, type RedepositResult } from 'server/doi/redeposit';
import { env } from 'server/env';
import { getExploreCommunities } from 'server/exploreFeatured/queries';
import {
	clearedFtpTargetCredentials,
	encryptFtpTargetSecret,
	getFtpTargetAuthMethod,
	getFtpTargetSecrets,
} from 'server/ftpTarget/secrets';
import Html from 'server/Html';
import { APP_URL } from 'server/kf/oidc.server';
import { isAppHost } from 'server/kf/sessionTransfer';
import { getLandingPageFeatures } from 'server/landingPageFeature/queries';
import { Community, DepositTarget, FtpTarget, SpamTag, User, WorkerTask } from 'server/models';
// NOTE: Suggested Orgs SSR returns an empty shell; summaries are fetched client-side on mount.
import { getAllOrgsWithCommunityCounts } from 'server/org/queries';
import { queryCommunitiesForSpamManagement } from 'server/spamTag/communityDashboard';
import { queryUsersForSpamManagement } from 'server/spamTag/userDashboard';
import {
	addCustomHostname,
	isCloudflareConfigured,
	removeCustomHostname,
} from 'server/utils/cloudflareCustomHostnames';
import {
	BadRequestError,
	ForbiddenError,
	HTTPStatusError,
	handleErrors,
	NotFoundError,
} from 'server/utils/errors';
import { getInitialData } from 'server/utils/initData';
import { redirectUncached } from 'server/utils/redirectUncached';
import { assetsClient, scamClient } from 'server/utils/s3';
import { normalizePrivateKey, testSftpConnection } from 'server/utils/sftp';
import { generateMetaComponents, renderToNodeStream } from 'server/utils/ssr';
import { addWorkerTask } from 'server/utils/workers';
import {
	purgeFastlyUrl as fastlyPurgeByUrl,
	getCloudFrontInvalidationStatus,
	invalidateCloudFrontUrl,
	isCachePurgeConfigured,
	isCloudFrontConfigured,
	purgeCloudflarePrefixes,
} from 'utils/caching/purge';
import { aes256Decrypt, aes256Encrypt } from 'utils/crypto';
import {
	getSuperAdminTabUrl,
	isSuperAdminTabKind,
	type SuperAdminTabKind,
	superAdminTabKinds,
} from 'utils/superAdmin';

export const router = Router();

const parseSpamFieldFilterParam = (
	value: string | undefined,
): types.SpamFieldsFilterKey[] | undefined => {
	if (!value) {
		return undefined;
	}

	const values = value
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean) as types.SpamFieldsFilterKey[];

	if (values.length === 0) {
		return undefined;
	}

	return values;
};

const getTabProps = async (tabKind: SuperAdminTabKind, locationData: types.LocationData) => {
	if (tabKind === 'customDomains') {
		const communities = await Community.findAll({
			where: { domain: { [Op.ne]: null } },
			attributes: ['id', 'subdomain', 'domain', 'title'],
			order: [['domain', 'ASC']],
			raw: true,
		});
		return { communities, cloudflareConfigured: isCloudflareConfigured() };
	}
	if (tabKind === 'depositTargets') {
		const targets = await DepositTarget.findAll({
			include: [
				{
					model: Community,
					as: 'community',
					attributes: ['id', 'title', 'subdomain'],
				},
			],
			order: [['createdAt', 'DESC']],
		});
		return {
			depositTargets: targets.map((t) => ({
				id: t.id,
				communityId: t.communityId,
				doiPrefix: t.doiPrefix,
				service: t.service,
				hasCredentials: Boolean(t.username),
				communityTitle: t.community?.title ?? '(unknown)',
				communitySubdomain: t.community?.subdomain ?? '(unknown)',
			})),
		};
	}
	if (tabKind === 'ftpTargets') {
		const targets = await FtpTarget.findAll({
			include: [
				{
					model: Community,
					as: 'community',
					attributes: ['id', 'title', 'subdomain'],
				},
			],
			order: [['createdAt', 'DESC']],
		});
		return {
			ftpTargets: targets.map(sanitizeFtpTarget),
		};
	}
	if (tabKind === 'exploreCommunities') {
		return { communities: await getExploreCommunities() };
	}
	if (tabKind === 'landingPageFeatures') {
		return { landingPageFeatures: await getLandingPageFeatures({ onlyValidItems: false }) };
	}
	if (tabKind === 'orgs') {
		return { orgs: await getAllOrgsWithCommunityCounts() };
	}
	if (tabKind === 'suggestedOrgs') {
		// Return empty shell — summaries are fetched client-side for fast SSR
		return {};
	}
	if (tabKind === 'templates') {
		return { templates: await getAllTemplates() };
	}
	if (tabKind === 'spam') {
		const searchTerm = locationData.query.q ?? null;
		const { query } = spamFiltersById[searchTerm ? 'recent' : 'unreviewed'];
		const { communities, totalCount } = await queryCommunitiesForSpamManagement({
			limit: 100,
			searchTerm,
			...query!,
		});
		return {
			searchTerm,
			communities,
			totalCount,
		};
	}
	if (tabKind === 'scamFiles') {
		return {
			cachePurgeConfigured: isCachePurgeConfigured(),
			cloudFrontConfigured: isCloudFrontConfigured(),
		};
	}
	if (tabKind === 'spamUsers') {
		const searchTerm = locationData.query.q ?? null;
		const filterId = (locationData.query.filter as string) ?? 'all';
		const baseFilter = spamUsersFiltersById[filterId] ?? spamUsersFiltersById.all;
		const sortParam = locationData.query.sort as string | undefined;
		const ordering = sortParam
			? {
					field: sortParam.split(':')[0],
					direction: sortParam.split(':')[1] || 'DESC',
				}
			: baseFilter.query!.ordering;

		const spamFieldsIncludeParam =
			(locationData.query.spamFieldsInclude as string | undefined) ??
			(locationData.query.spamFields as string | undefined);
		const spamFieldsExcludeParam = locationData.query.spamFieldsExclude as string | undefined;
		const spamFieldsInclude = parseSpamFieldFilterParam(spamFieldsIncludeParam);
		const spamFieldsExclude = parseSpamFieldFilterParam(spamFieldsExcludeParam);
		const hasSpamFieldFiltersInQuery =
			spamFieldsIncludeParam != null || spamFieldsExcludeParam != null;

		const spamFieldsFilter = hasSpamFieldFiltersInQuery
			? {
					include: spamFieldsInclude,
					exclude: spamFieldsExclude,
				}
			: {
					exclude: ['automatedScan'] as types.SpamFieldsFilterKey[],
				};

		const users = await queryUsersForSpamManagement({
			limit: 50,
			searchTerm,
			includeAffiliation: true,
			...baseFilter.query!,
			ordering: ordering as any,
			communitySubdomain: (locationData.query.community as string) || undefined,
			createdAfter: (locationData.query.createdAfter as string) || undefined,
			createdBefore: (locationData.query.createdBefore as string) || undefined,
			activeAfter: (locationData.query.activeAfter as string) || undefined,
			activeBefore: (locationData.query.activeBefore as string) || undefined,
			minActivities: locationData.query.minActivities
				? Number(locationData.query.minActivities)
				: undefined,
			maxActivities: locationData.query.maxActivities
				? Number(locationData.query.maxActivities)
				: undefined,
			spamFieldsFilter,
		});
		return {
			searchTerm,
			users,
		};
	}
	return {};
};

router.use('/superadmin', (req, res, next) => {
	if (isAppHost(req)) {
		return next();
	}
	return redirectUncached(res, `${APP_URL}${req.originalUrl}`);
});

router.use('/api/superadmin', (req, _res, next) => next(isAppHost(req) ? undefined : 'router'));

router.get('/superadmin', async (_, res) => {
	const [firstTab] = superAdminTabKinds;
	return res.redirect(getSuperAdminTabUrl(firstTab));
});

// ── Custom Domains API ──────────────────────────────────────────────────────

router.post('/api/superadmin/custom-domains', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { communityId, domain } = req.body;
		if (!communityId || !domain) {
			throw new BadRequestError(new Error('communityId and domain are required'));
		}

		const hostname = String(domain).toLowerCase().trim();
		if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(hostname)) {
			throw new BadRequestError(new Error('Invalid domain format'));
		}

		const identifier = String(communityId).trim();
		// Support both UUID and subdomain
		const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			identifier,
		);
		const community = isUuid
			? await Community.findByPk(identifier)
			: await Community.findOne({ where: { subdomain: identifier } });
		if (!community) {
			throw new NotFoundError(new Error('Community not found'));
		}

		// Check if domain is already in use
		const existing = await Community.findOne({ where: { domain: hostname } });
		if (existing && existing.id !== community.id) {
			throw new BadRequestError(new Error('Domain is already in use by another community'));
		}

		// Add to Cloudflare first
		await addCustomHostname(hostname);

		// Update the community
		await community.update({ domain: hostname });

		return res.json({
			id: community.id,
			subdomain: community.subdomain,
			domain: hostname,
			title: community.title,
		});
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.delete('/api/superadmin/custom-domains', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { communityId } = req.body;
		if (!communityId) {
			throw new BadRequestError(new Error('communityId is required'));
		}

		const community = await Community.findByPk(communityId);
		if (!community) {
			throw new NotFoundError(new Error('Community not found'));
		}

		if (community.domain) {
			// Remove from Cloudflare first
			await removeCustomHostname(community.domain);
		}

		// Clear the domain
		await community.update({ domain: null });

		return res.json({ success: true });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// ── Deposit Targets API ────────────────────────────────────────────────────

const resolveCommunity = async (identifier: string) => {
	const trimmed = String(identifier).trim();
	const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
	const community = isUuid
		? await Community.findByPk(trimmed)
		: await Community.findOne({ where: { subdomain: trimmed } });
	if (!community) {
		throw new NotFoundError(new Error('Community not found'));
	}
	return community;
};

const sanitizeFtpTarget = (t: FtpTarget) => ({
	id: t.id,
	communityId: t.communityId,
	name: t.name ?? '',
	ftpType: t.ftpType,
	port: t.port,
	host: t.host,
	filePath: t.filePath,
	hasCredentials: Boolean(t.username),
	authMethod: getFtpTargetAuthMethod(t),
	communityTitle: t.community?.title ?? '(unknown)',
	communitySubdomain: t.community?.subdomain ?? '(unknown)',
});

const parsePrivateKeyOrThrow = (raw: unknown) => {
	const key = normalizePrivateKey(String(raw));
	if (!key) {
		throw new BadRequestError(
			new Error(
				'The private key must be a PEM or OpenSSH key ("-----BEGIN ... PRIVATE KEY-----")',
			),
		);
	}
	return key;
};

const sanitizeDepositTarget = (t: DepositTarget) => ({
	id: t.id,
	communityId: t.communityId,
	doiPrefix: t.doiPrefix,
	service: t.service,
	hasCredentials: Boolean(t.username),
	communityTitle: t.community?.title ?? '(unknown)',
	communitySubdomain: t.community?.subdomain ?? '(unknown)',
});

router.get('/api/superadmin/communities/search', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const q = String(req.query.q ?? '')
			.trim()
			.toLowerCase();
		if (!q) {
			return res.json([]);
		}

		const excludeWithDepositTarget = req.query.excludeWithDepositTarget === 'true';
		const excludeWithFtpTarget = req.query.excludeWithFtpTarget === 'true';

		const communities = await Community.findAll({
			where: {
				[Op.or]: [
					{ title: { [Op.iLike]: `%${q}%` } },
					{ subdomain: { [Op.iLike]: `%${q}%` } },
				],
			},
			attributes: ['id', 'title', 'subdomain'],
			limit: 20,
			order: [['title', 'ASC']],
		});

		if (!excludeWithDepositTarget && !excludeWithFtpTarget) {
			return res.json(communities);
		}

		const communityIds = communities.map((c) => c.id);
		const excludedIds = new Set<string | null>();

		if (excludeWithDepositTarget) {
			const existingTargets = await DepositTarget.findAll({
				where: { communityId: communityIds },
				attributes: ['communityId'],
			});
			existingTargets.forEach((t) => excludedIds.add(t.communityId));
		}

		if (excludeWithFtpTarget) {
			const existingFtpTargets = await FtpTarget.findAll({
				where: { communityId: communityIds },
				attributes: ['communityId'],
			});
			existingFtpTargets.forEach((t) => excludedIds.add(t.communityId));
		}

		return res.json(communities.filter((c) => !excludedIds.has(c.id)));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/deposit-targets', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const { communityId, doiPrefix, service, username, password } = req.body;
		if (!communityId || !doiPrefix) {
			throw new BadRequestError(new Error('communityId and doiPrefix are required'));
		}
		if (service && !['crossref', 'datacite'].includes(service)) {
			throw new BadRequestError(new Error('service must be "crossref" or "datacite"'));
		}

		const community = await resolveCommunity(communityId);
		const existingTarget = await DepositTarget.findOne({
			where: { communityId: community.id },
		});
		if (existingTarget) {
			throw new BadRequestError(
				new Error('A deposit target already exists for this community'),
			);
		}

		const createData: Record<string, any> = {
			communityId: community.id,
			doiPrefix: String(doiPrefix).trim(),
			service: service || 'crossref',
		};

		if (username && password) {
			const { encryptedText, initVec } = aes256Encrypt(password, env.AES_ENCRYPTION_KEY!);
			createData.username = username;
			createData.password = encryptedText;
			createData.passwordInitVec = initVec;
		}

		const target = await DepositTarget.create(createData as any);
		const reloaded = await DepositTarget.findByPk(target.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.json(sanitizeDepositTarget(reloaded!));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.put('/api/superadmin/deposit-targets/:id', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const target = await DepositTarget.findByPk(req.params.id);
		if (!target) {
			throw new NotFoundError(new Error('Deposit target not found'));
		}

		const { doiPrefix, service, username, password } = req.body;
		const updates: Record<string, any> = {};

		if (doiPrefix !== undefined) {
			updates.doiPrefix = String(doiPrefix).trim();
		}
		if (service !== undefined) {
			if (!['crossref', 'datacite'].includes(service)) {
				throw new BadRequestError(new Error('service must be "crossref" or "datacite"'));
			}
			updates.service = service;
		}

		if (username !== undefined) {
			if (username === '') {
				updates.username = null;
				updates.password = null;
				updates.passwordInitVec = null;
			} else {
				updates.username = username;
				if (password) {
					const { encryptedText, initVec } = aes256Encrypt(
						password,
						env.AES_ENCRYPTION_KEY!,
					);
					updates.password = encryptedText;
					updates.passwordInitVec = initVec;
				}
			}
		} else if (password) {
			const { encryptedText, initVec } = aes256Encrypt(password, env.AES_ENCRYPTION_KEY!);
			updates.password = encryptedText;
			updates.passwordInitVec = initVec;
		}

		await target.update(updates);
		const reloaded = await DepositTarget.findByPk(target.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.json(sanitizeDepositTarget(reloaded!));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.delete('/api/superadmin/deposit-targets/:id', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const target = await DepositTarget.findByPk(req.params.id);
		if (!target) {
			throw new NotFoundError(new Error('Deposit target not found'));
		}

		await target.update({ username: null, password: null, passwordInitVec: null });
		const reloaded = await DepositTarget.findByPk(target.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});
		return res.json(sanitizeDepositTarget(reloaded!));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/deposit-targets/:id/copy', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const source = await DepositTarget.findByPk(req.params.id);
		if (!source) {
			throw new NotFoundError(new Error('Source deposit target not found'));
		}

		const { communityId, copyCredentials } = req.body;
		if (!communityId) {
			throw new BadRequestError(new Error('communityId is required'));
		}

		const destCommunity = await resolveCommunity(communityId);

		const existing = await DepositTarget.findOne({
			where: { communityId: destCommunity.id },
		});
		if (existing) {
			throw new BadRequestError(
				new Error('Destination community already has a deposit target'),
			);
		}

		const createData: Record<string, any> = {
			communityId: destCommunity.id,
			doiPrefix: source.doiPrefix,
			service: source.service,
		};

		if (copyCredentials && source.username && source.password && source.passwordInitVec) {
			const plaintext = aes256Decrypt(
				source.password,
				env.AES_ENCRYPTION_KEY!,
				source.passwordInitVec,
			);
			const { encryptedText, initVec } = aes256Encrypt(plaintext, env.AES_ENCRYPTION_KEY!);
			createData.username = source.username;
			createData.password = encryptedText;
			createData.passwordInitVec = initVec;
		}

		const newTarget = await DepositTarget.create(createData as any);
		const reloaded = await DepositTarget.findByPk(newTarget.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.json(sanitizeDepositTarget(reloaded!));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// ── FTP Targets API ────────────────────────────────────────────────────────

router.post('/api/superadmin/ftp-targets', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const { communityId, name, ftpType, port, host, filePath, username, password, privateKey } =
			req.body;
		if (!communityId || !host) {
			throw new BadRequestError(new Error('communityId and host are required'));
		}
		if (!ftpType || !['sftp', 'ftps'].includes(ftpType)) {
			throw new BadRequestError(new Error('ftpType must be "sftp" or "ftps"'));
		}

		const community = await resolveCommunity(communityId);

		const createData: Record<string, any> = {
			communityId: community.id,
			name: name ? String(name).trim() : '',
			ftpType,
			host: String(host).trim(),
			port: port != null ? Number(port) : null,
			filePath: filePath ? String(filePath).trim() : null,
		};

		const key = privateKey ? parsePrivateKeyOrThrow(privateKey) : null;
		if (username && (key || password)) {
			await testSftpConnection(
				{
					host: createData.host,
					port: createData.port,
					username,
					password: key ? null : password,
					privateKey: key,
				},
				createData.filePath,
			).catch((err) => {
				throw new BadRequestError(new Error(err.message));
			});
			createData.username = username;
			Object.assign(
				createData,
				key
					? encryptFtpTargetSecret('privateKey', key)
					: encryptFtpTargetSecret('password', password),
			);
		}

		const target = await FtpTarget.create(createData as any);
		const reloaded = await FtpTarget.findByPk(target.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.status(201).json(sanitizeFtpTarget(reloaded!));
	} catch (err) {
		if (err instanceof HTTPStatusError) {
			return res.status(err.status).json({ error: err.message });
		}
		return next(err);
	}
});

router.put('/api/superadmin/ftp-targets/:id', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const target = await FtpTarget.findByPk(req.params.id);
		if (!target) {
			throw new NotFoundError(new Error('FTP target not found'));
		}

		const { name, ftpType, port, host, filePath, username, password, privateKey } = req.body;
		const updates: Record<string, any> = {};

		if (name !== undefined) {
			updates.name = String(name).trim();
		}
		if (ftpType !== undefined) {
			if (!['sftp', 'ftps'].includes(ftpType)) {
				throw new BadRequestError(new Error('ftpType must be "sftp" or "ftps"'));
			}
			updates.ftpType = ftpType;
		}
		if (host !== undefined) {
			updates.host = String(host).trim();
		}
		if (port !== undefined) {
			updates.port = port !== null ? Number(port) : null;
		}
		if (filePath !== undefined) {
			updates.filePath = filePath ? String(filePath).trim() : null;
		}

		if (username === '') {
			Object.assign(updates, clearedFtpTargetCredentials);
		} else {
			if (username !== undefined) {
				updates.username = String(username).trim();
			}
			// A new key or password replaces whichever secret the target had.
			const key = privateKey ? parsePrivateKeyOrThrow(privateKey) : null;
			let secrets: { password: string | null; privateKey: string | null };
			if (key) {
				Object.assign(updates, encryptFtpTargetSecret('privateKey', key));
				secrets = { password: null, privateKey: key };
			} else if (password) {
				Object.assign(updates, encryptFtpTargetSecret('password', password));
				secrets = { password, privateKey: null };
			} else {
				secrets = getFtpTargetSecrets(target);
			}

			const effective = <K extends 'host' | 'port' | 'filePath' | 'ftpType' | 'username'>(
				field: K,
			) => (updates[field] !== undefined ? updates[field] : target[field]);
			const connectionChanged =
				Boolean(key || password) ||
				(['host', 'port', 'filePath', 'ftpType', 'username'] as const).some(
					(field) => effective(field) !== target[field],
				);
			const effectiveUsername = effective('username');

			if (
				connectionChanged &&
				effectiveUsername &&
				(secrets.password || secrets.privateKey)
			) {
				await testSftpConnection(
					{
						host: effective('host'),
						port: effective('port'),
						username: effectiveUsername,
						...secrets,
					},
					effective('filePath'),
				).catch((err) => {
					throw new BadRequestError(new Error(err.message));
				});
			}
		}

		await target.update(updates);
		const reloaded = await FtpTarget.findByPk(target.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.json(sanitizeFtpTarget(reloaded!));
	} catch (err) {
		if (err instanceof HTTPStatusError) {
			return res.status(err.status).json({ error: err.message });
		}
		return next(err);
	}
});

router.delete('/api/superadmin/ftp-targets/:id', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const target = await FtpTarget.findByPk(req.params.id);
		if (!target) {
			throw new NotFoundError(new Error('FTP target not found'));
		}

		await target.destroy();
		return res.json({ id: req.params.id });
	} catch (err) {
		if (err instanceof HTTPStatusError) {
			return res.status(err.status).json({ error: err.message });
		}
		return next(err);
	}
});

router.post('/api/superadmin/ftp-targets/:id/copy', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const source = await FtpTarget.findByPk(req.params.id);
		if (!source) {
			throw new NotFoundError(new Error('Source FTP target not found'));
		}

		const { communityId, copyCredentials } = req.body;
		if (!communityId) {
			throw new BadRequestError(new Error('communityId is required'));
		}

		const destCommunity = await resolveCommunity(communityId);

		const createData: Record<string, any> = {
			communityId: destCommunity.id,
			name: source.name ?? '',
			ftpType: source.ftpType,
			port: source.port,
			host: source.host,
			filePath: source.filePath,
		};

		if (copyCredentials && source.username) {
			const { password, privateKey } = getFtpTargetSecrets(source);
			if (privateKey || password) {
				createData.username = source.username;
				Object.assign(
					createData,
					privateKey
						? encryptFtpTargetSecret('privateKey', privateKey)
						: encryptFtpTargetSecret('password', password!),
				);
			}
		}

		const newTarget = await FtpTarget.create(createData as any);
		const reloaded = await FtpTarget.findByPk(newTarget.id, {
			include: [
				{ model: Community, as: 'community', attributes: ['id', 'title', 'subdomain'] },
			],
		});

		return res.json(sanitizeFtpTarget(reloaded!));
	} catch (err) {
		if (err instanceof HTTPStatusError) {
			return res.status(err.status).json({ error: err.message });
		}
		return next(err);
	}
});

// JSON API for lazy-loading suggested-orgs sidebar summaries
router.get('/api/superadmin/suggested-orgs-summaries', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const summaries = await getEduDomainSummaries({ publicOnly: true });
		return res.json(summaries);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// JSON API for lazy-loading suggested-orgs domain detail
router.get('/api/superadmin/suggested-orgs/:domain', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { domain } = req.params;
		const results = await getEduDomainDetailData({ domain, publicOnly: true });
		const group = results[0] ?? null;
		return res.json(group);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// JSON API for lazy-loading suggested-orgs collaborators (fetched on-demand)
router.get('/api/superadmin/suggested-orgs/:domain/collaborators', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { domain } = req.params;
		const collaborators = await getEduCollaborators(domain, { publicOnly: true });
		return res.json(collaborators);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// JSON API for lazy-loading suggested-orgs activity feed (fetched on-demand)
router.get('/api/superadmin/suggested-orgs/:domain/activity', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { domain } = req.params;
		const feed = await getActivityFeed(domain, { publicOnly: true });
		return res.json(feed);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// JSON API for known search term content mentions for a domain (cross-reference)
router.get('/api/superadmin/suggested-orgs/:domain/content-mentions', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const { domain } = req.params;
		const mentions = await getContentMentionsForDomain(domain);
		return res.json(mentions);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// ── Scam Files API ────────────────────────────────────────────────────────

const parseAssetKey = (rawUrl: unknown): string => {
	if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
		throw new BadRequestError(new Error('Missing URL'));
	}
	let url = rawUrl.trim();
	url = url.replace(/hxxps?/gi, 'https').replace(/\[\.\]/g, '.');
	if (!/^https?:\/\//i.test(url)) {
		url = `https://${url}`;
	}

	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new BadRequestError(new Error('Invalid URL'));
	}
	if (parsed.hostname !== 'assets.pubpub.org') {
		throw new BadRequestError(new Error('URL must be on assets.pubpub.org'));
	}

	let key: string;
	try {
		key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
	} catch {
		throw new BadRequestError(new Error('Could not decode asset key from URL'));
	}
	if (!key) {
		throw new BadRequestError(new Error('Could not parse asset key from URL'));
	}
	return key;
};

router.post('/api/superadmin/scam-files/copy', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		const exists = await assetsClient.checkIfFileExists(key);
		if (!exists) {
			throw new BadRequestError(new Error(`File not found in assets bucket: ${key}`));
		}
		await assetsClient.copyObjectTo(key, scamClient.bucket);
		const copiedExists = await scamClient.checkIfFileExists(key);
		return res.json({ key, copied: copiedExists });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/scam-files/delete', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		await assetsClient.deleteObject(key);
		const stillExists = await assetsClient.checkIfFileExists(key);
		return res.json({ key, deleted: !stillExists });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/scam-files/invalidate-cloudfront', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		const { invalidationId } = req.body;
		const result =
			typeof invalidationId === 'string' && invalidationId
				? await getCloudFrontInvalidationStatus(invalidationId)
				: await invalidateCloudFrontUrl(`https://assets.pubpub.org/${key}`);
		return res.json({ key, ...result });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/scam-files/purge-fastly', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		const fullUrl = `https://assets.pubpub.org/${key}`;
		const result = await fastlyPurgeByUrl(fullUrl);
		return res.json({ key, purged: true, fastlyId: result.id });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/scam-files/purge-cloudflare', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		const fullUrl = `https://assets.pubpub.org/${key}`;
		await purgeCloudflarePrefixes([fullUrl]);
		return res.json({ key, purged: true });
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// Keys follow the pattern: c{communityId}/p{pubId}/u{userId}/filename
// The /p{pubId} segment is optional.
const parseIdsFromKey = (key: string) => {
	const communityMatch = key.match(/^(?:_testing\/)?c([0-9a-f-]{36})\//i);
	const userMatch = key.match(/\/u([0-9a-f-]{36})\//i);
	const pubMatch = key.match(/\/p([0-9a-f-]{36})\//i);
	return {
		communityId: communityMatch?.[1] ?? null,
		userId: userMatch?.[1] ?? null,
		pubId: pubMatch?.[1] ?? null,
	};
};

router.post('/api/superadmin/scam-files/check', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		const key = parseAssetKey(req.body.url);
		const fullUrl = `https://assets.pubpub.org/${key}`;
		const { communityId, userId } = parseIdsFromKey(key);

		const lookups: Promise<any>[] = [
			assetsClient.checkIfFileExists(key),
			scamClient.checkIfFileExists(key),
		];

		if (userId) {
			lookups.push(
				User.findByPk(userId, {
					attributes: ['id', 'fullName', 'slug', 'email', 'spamTagId'],
					include: [{ model: SpamTag, as: 'spamTag', required: false }],
				}),
			);
		} else {
			lookups.push(Promise.resolve(null));
		}

		if (communityId) {
			lookups.push(
				Community.findByPk(communityId, {
					attributes: ['id', 'title', 'subdomain', 'spamTagId'],
					include: [{ model: SpamTag, as: 'spamTag', required: false }],
				}),
			);
		} else {
			lookups.push(Promise.resolve(null));
		}

		const [s3Assets, s3Scam, user, community] = await Promise.all(lookups);

		let cdnStatus: {
			httpStatus: number;
			cfCacheStatus: string | null;
			fastlyCacheStatus: string | null;
			servedBy: string | null;
			age: string | null;
		} | null = null;

		try {
			const cdnRes = await fetch(fullUrl, { method: 'HEAD', redirect: 'follow' });
			cdnStatus = {
				httpStatus: cdnRes.status,
				cfCacheStatus: cdnRes.headers.get('cf-cache-status'),
				fastlyCacheStatus: cdnRes.headers.get('x-cache'),
				servedBy: cdnRes.headers.get('x-served-by'),
				age: cdnRes.headers.get('age'),
			};
		} catch {
			cdnStatus = null;
		}

		return res.json({
			key,
			s3Assets,
			s3Scam,
			cdn: cdnStatus,
			associations: {
				users: user
					? [
							{
								id: user.id,
								fullName: user.fullName,
								slug: user.slug,
								email: user.email,
								spamStatus: user.spamTag?.status ?? null,
							},
						]
					: [],
				communities: community
					? [
							{
								id: community.id,
								title: community.title,
								subdomain: community.subdomain,
								spamStatus: community.spamTag?.status ?? null,
							},
						]
					: [],
			},
		});
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// ── Content Search APIs ─────────────────────────────────────────────────────

const CONTENT_SEARCH_CACHE_TTL_MS = 60 * 60 * 1000;
let cachedContentSearchCounts: { data: any; expiresAt: number } | null = null;

// GET /api/superadmin/content-search — known search term counts
router.get('/api/superadmin/content-search', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		if (cachedContentSearchCounts && Date.now() < cachedContentSearchCounts.expiresAt) {
			return res.json(cachedContentSearchCounts.data);
		}

		const terms = await getContentSearchCounts();
		const data = { terms };
		cachedContentSearchCounts = { data, expiresAt: Date.now() + CONTENT_SEARCH_CACHE_TTL_MS };
		return res.json(data);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// GET /api/superadmin/content-search/:termIndex/pubs — pubs for a known term
router.get('/api/superadmin/content-search/:termIndex/pubs', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const termIndex = parseInt(req.params.termIndex, 10);
		if (Number.isNaN(termIndex) || termIndex < 0) {
			return res.status(400).json({ error: 'Invalid term index' });
		}

		const limit = Math.min(parseInt(req.query.limit as string, 10) || 50, 100);
		const offset = parseInt(req.query.offset as string, 10) || 0;

		const result = await getContentSearchPubs(termIndex, { limit, offset });
		return res.json(result);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// GET /api/superadmin/content-search/adhoc/pubs?q=phrase — ad-hoc phrase search
router.get('/api/superadmin/content-search/adhoc/pubs', async (req, res, next) => {
	try {
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}

		const phrase = (req.query.q as string) || '';
		if (!phrase.trim()) {
			return res.json({ pubs: [], total: 0 });
		}

		const limit = Math.min(parseInt(req.query.limit as string, 10) || 50, 100);
		const offset = parseInt(req.query.offset as string, 10) || 0;

		const result = await getContentSearchPubsByPhrase(phrase, { limit, offset });
		return res.json(result);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

// ── DOI Redeposit API ───────────────────────────────────────────────────────

const assertSuperAdmin = async (req) => {
	const initialData = await getInitialData(req);
	if (!initialData.loginData.isSuperAdmin) {
		throw new ForbiddenError();
	}
};

const summarizeRedepositTask = (task: WorkerTask) => {
	const output = (task.output ?? {}) as any;
	const { results = [], ...rest } = output as { results?: RedepositResult[] };
	const counts: Record<string, number> = {};
	results.forEach((result) => {
		counts[result.status] = (counts[result.status] ?? 0) + 1;
	});
	return {
		id: task.id,
		createdAt: task.createdAt,
		isProcessing: Boolean(task.isProcessing),
		error: task.error,
		input: task.input,
		output: {
			...rest,
			counts,
			// The dashboard lists every item that needs attention, and a sample of the rest.
			needsAttention: results.filter(
				(result) => !['succeeded', 'submitted', 'ready'].includes(result.status),
			),
			succeeded: results.filter((result) => result.status === 'succeeded').slice(0, 5),
			changed: results.filter((result) => result.changes?.length).slice(0, 20),
		},
	};
};

const sendRedepositError = (res, err) => {
	if (err instanceof RedepositError) {
		res.status(400).json({ message: err.message });
		return true;
	}
	return false;
};

const getRedepositTasks = (communityId: string) =>
	WorkerTask.findAll({
		where: { type: 'redepositDois', input: { communityId } },
		order: [['createdAt', 'DESC']],
		limit: 5,
	});

router.get('/api/superadmin/doi-redeposit', async (req, res, next) => {
	try {
		await assertSuperAdmin(req);
		const communityId = String(req.query.communityId ?? '');
		if (!communityId) {
			return res.status(400).json({ message: 'communityId is required' });
		}
		const [plan, tasks] = await Promise.all([
			getRedepositPlan(communityId),
			getRedepositTasks(communityId),
		]);
		const { items, ...rest } = plan;
		return res.json({
			...rest,
			collectionCount: items.filter((item) => item.kind === 'collection').length,
			pubCount: items.filter((item) => item.kind === 'pub').length,
			firstPub: items.find((item) => item.kind === 'pub') ?? null,
			tasks: tasks.map(summarizeRedepositTask),
		});
	} catch (err) {
		if (sendRedepositError(res, err)) return undefined;
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/doi-redeposit', async (req, res, next) => {
	try {
		await assertSuperAdmin(req);
		const { communityId, pubSlug, limit, checkOnly } = req.body;
		if (!communityId) {
			return res.status(400).json({ message: 'communityId is required' });
		}
		const running = await WorkerTask.findOne({
			where: { type: 'redepositDois', input: { communityId }, isProcessing: true },
		});
		if (running) {
			return res
				.status(409)
				.json({ message: 'A redeposit is already running for this community.' });
		}
		// Surface plan-level problems (no such community, a DataCite community) before queueing.
		const options = {
			pubSlug: pubSlug ? String(pubSlug) : undefined,
			limit: limit ? Number(limit) : undefined,
		};
		const plan = await getRedepositPlan(communityId, options);
		if (!plan.items.length) {
			return res.status(400).json({
				message: pubSlug
					? `No pub with slug "${pubSlug}" has a DOI that PubPub deposited.`
					: 'Nothing to redeposit for this community.',
			});
		}
		const task = await addWorkerTask({
			type: 'redepositDois',
			input: {
				communityId,
				...(options.pubSlug && { pubSlug: options.pubSlug }),
				...(options.limit && { limit: options.limit }),
				...(checkOnly && { checkOnly: true }),
			},
			userId: req.user?.id,
		});
		return res.json(summarizeRedepositTask(task));
	} catch (err) {
		if (sendRedepositError(res, err)) return undefined;
		return handleErrors(req, res, next)(err);
	}
});

router.get('/api/superadmin/doi-redeposit/tasks/:taskId', async (req, res, next) => {
	try {
		await assertSuperAdmin(req);
		const task = await WorkerTask.findOne({
			where: { id: req.params.taskId, type: 'redepositDois' },
		});
		if (!task) {
			throw new NotFoundError();
		}
		return res.json(summarizeRedepositTask(task));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.post('/api/superadmin/doi-redeposit/tasks/:taskId/stop', async (req, res, next) => {
	try {
		await assertSuperAdmin(req);
		const task = await WorkerTask.findOne({
			where: { id: req.params.taskId, type: 'redepositDois' },
		});
		if (!task) {
			throw new NotFoundError();
		}
		// The task checks this between deposits and between rounds of log reads.
		await task.update({ input: { ...(task.input as object), stopRequested: true } });
		return res.json(summarizeRedepositTask(task));
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

router.get('/superadmin/:tabKind', async (req, res, next) => {
	try {
		const { tabKind } = req.params;
		if (!isSuperAdminTabKind(tabKind)) {
			throw new NotFoundError();
		}
		const initialData = await getInitialData(req);
		if (!initialData.loginData.isSuperAdmin) {
			throw new ForbiddenError();
		}
		return renderToNodeStream(
			res,
			<Html
				chunkName="SuperAdminDashboard"
				initialData={initialData}
				viewData={{
					tabKind,
					tabProps: await getTabProps(tabKind, initialData.locationData),
				}}
				headerComponents={generateMetaComponents({
					initialData,
					title: 'SuperAdmin · PubPub',
					unlisted: true,
				})}
			/>,
		);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});
